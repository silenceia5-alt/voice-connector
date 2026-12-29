import { createOpencodeClient, type Event, type OpencodeClient } from '@opencode-ai/sdk';
import { abortError } from '../abort.js';
import type { AgentHooks } from '../orchestrator.js';

export interface OpenCodeAgentOptions {
  baseUrl?: string;
  title?: string;
}

/**
 * Sesión worker de OpenCode. Crea una sesión y, por cada instrucción, lanza
 * `prompt_async` y recoge el texto del asistente desde el stream SSE `/event`.
 */
export async function createOpenCodeAgent(options: OpenCodeAgentOptions = {}) {
  const baseUrl = options.baseUrl ?? process.env.OPENCODE_URL ?? 'http://localhost:4096';
  const client = createOpencodeClient({ baseUrl });

  let created;
  try {
    created = await client.session.create({
      body: { title: options.title ?? 'voice-worker' },
    });
  } catch (error) {
    throw new Error(`No se pudo contactar OpenCode en ${baseUrl}: ${describe(error)}`);
  }

  if (created.error || !created.data) {
    throw new Error(`No se pudo crear la sesión de OpenCode: ${describe(created.error)}`);
  }

  const sessionId = created.data.id;

  return {
    sessionId,

    async send(text: string, hooks?: AgentHooks): Promise<string> {
      return ask(client, sessionId, text, hooks);
    },
  };
}

type Outcome = { text?: string; error?: Error };

async function ask(
  client: OpencodeClient,
  sessionId: string,
  text: string,
  hooks?: AgentHooks,
): Promise<string> {
  hooks?.signal?.throwIfAborted();

  // La suscripción SSE se abre antes del prompt para no perder eventos.
  // El AbortController cierra la conexión al terminar el turno.
  const abort = new AbortController();
  const subscription = await client.event.subscribe({ signal: abort.signal });
  const stream = subscription.stream;

  const assistantOrder: string[] = [];
  const assistantIds = new Set<string>();
  const userMessageIds = new Set<string>();
  /** messageID -> (partID -> texto) */
  const partsByMessage = new Map<string, Map<string, string>>();
  /** Partes que llegan antes que su `message.updated`. */
  const pendingParts = new Map<string, Map<string, string>>();

  const recordPart = (messageID: string, partID: string, value: string) => {
    let parts = partsByMessage.get(messageID);
    if (!parts) {
      parts = new Map();
      partsByMessage.set(messageID, parts);
    }
    parts.set(partID, value);
  };

  const finalText = (): string => {
    for (let i = assistantOrder.length - 1; i >= 0; i--) {
      const parts = partsByMessage.get(assistantOrder[i]);
      if (!parts) continue;
      const joined = Array.from(parts.values())
        .map((part) => part.trim())
        .filter(Boolean)
        .join(' ')
        .trim();
      if (joined) return joined;
    }
    return '';
  };

  let lastProgress = '';
  const emitProgress = () => {
    const current = finalText().trim();
    if (!current || current === lastProgress) return;
    lastProgress = current;
    hooks?.onProgress?.(current.length > 200 ? `${current.slice(0, 200)}…` : current);
  };

  /** Devuelve un resultado cuando el turno de esta sesión termina. */
  const handleEvent = (event: Event): Outcome | undefined => {
    switch (event.type) {
      case 'message.updated': {
        const info = event.properties.info;
        if (info.sessionID !== sessionId) return undefined;

        if (info.role === 'user') {
          userMessageIds.add(info.id);
          return undefined;
        }
        if (info.role !== 'assistant') return undefined;

        if (!assistantIds.has(info.id)) {
          assistantIds.add(info.id);
          assistantOrder.push(info.id);
        }
        const pending = pendingParts.get(info.id);
        if (pending) {
          for (const [partId, partText] of pending) recordPart(info.id, partId, partText);
          pendingParts.delete(info.id);
          emitProgress();
        }
        return undefined;
      }

      case 'message.part.updated': {
        const part = event.properties.part;
        if (part.sessionID !== sessionId) return undefined;
        if (part.type !== 'text' || part.synthetic || part.ignored) return undefined;

        const delta = event.properties.delta;

        if (assistantIds.has(part.messageID)) {
          const previous = partsByMessage.get(part.messageID)?.get(part.id) ?? '';
          recordPart(part.messageID, part.id, part.text || previous + (delta ?? ''));
          emitProgress();
          return undefined;
        }

        if (userMessageIds.has(part.messageID)) return undefined;

        // El rol del mensaje todavía no se conoce: se guarda la parte.
        let pending = pendingParts.get(part.messageID);
        if (!pending) {
          pending = new Map();
          pendingParts.set(part.messageID, pending);
        }
        pending.set(part.id, part.text || (delta ?? ''));
        return undefined;
      }

      case 'session.idle': {
        if (event.properties.sessionID === sessionId) return { text: finalText() };
        return undefined;
      }

      case 'session.error': {
        const props = event.properties;
        if (props.sessionID && props.sessionID !== sessionId) return undefined;
        return { error: new Error(`OpenCode informó un error: ${describe(props.error)}`) };
      }

      default:
        return undefined;
    }
  };

  // El stream SSE se consume en paralelo al prompt: el SDK abre la conexión
  // HTTP al primer `next()`, así que debe empezar antes de `promptAsync`.
  let settle!: (outcome: Outcome) => void;
  const outcome = new Promise<Outcome>((resolve) => {
    settle = resolve;
  });

  // Barge-in: al abortar el turno se cierra el stream y no se espera más.
  const onAbort = () => settle({ error: abortError('barge-in') });
  hooks?.signal?.addEventListener('abort', onAbort, { once: true });

  const consumer = (async () => {
    try {
      for await (const event of stream) {
        const result = handleEvent(event);
        if (result) {
          settle(result);
          return;
        }
      }
      // El stream SSE se cerró antes de `session.idle`.
      settle({ text: finalText() });
    } catch (error) {
      settle({ error: error instanceof Error ? error : new Error(String(error)) });
    }
  })();

  try {
    const prompt = await client.session.promptAsync({
      path: { id: sessionId },
      body: { parts: [{ type: 'text', text }] },
    });

    if (prompt.error) {
      throw new Error(`OpenCode rechazó el prompt: ${describe(prompt.error)}`);
    }

    const result = await outcome;
    if (result.error) throw result.error;
    return result.text ?? '';
  } finally {
    hooks?.signal?.removeEventListener('abort', onAbort);
    abort.abort();
    try {
      await stream.return(undefined);
    } catch {
      // El stream ya estaba cerrado.
    }
    await consumer;
  }
}

function describe(error: unknown): string {
  if (error == null) return 'error desconocido';
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
