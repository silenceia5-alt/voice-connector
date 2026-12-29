import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { AgentHooks } from '../orchestrator.js';

export interface FreebuffAgentOptions {
  command?: string;
  args?: string[];
  cwd?: string;
  log?: (message: string) => void;
}

type Json = Record<string, unknown>;

const TERMINAL_STATES = new Set(['completed', 'failed', 'cancelled', 'rate_limited']);

/**
 * Adaptador Freebuff por MCP (`freebuff-mcp` como proceso hijo stdio).
 *
 * Flujo real del puente:
 *   create_thread -> sessionId
 *   send_message  -> turnId (encola y vuelve)
 *   watch_turn    -> páginas de eventos hasta un estado terminal
 *   get_thread_messages -> texto final del asistente
 *
 * Requiere Freebuff Desktop (o CLI) instalado y con sesión iniciada.
 */
export async function createFreebuffAgent(options: FreebuffAgentOptions = {}) {
  const log = options.log ?? (() => {});
  const command = options.command ?? process.env.FREEBUFF_MCP_COMMAND ?? 'npx';
  const args = options.args ?? splitArgs(process.env.FREEBUFF_MCP_ARGS ?? 'freebuff-mcp');
  const cwd = options.cwd ?? process.env.FREEBUFF_CWD;
  const env = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );

  const transport = new StdioClientTransport({
    command,
    args,
    env,
    ...(cwd ? { cwd } : {}),
  });

  const mcp = new Client({ name: 'voice-connector', version: '0.1.0' }, { capabilities: {} });

  // Si la conexión o `create_thread` fallan, se cierra el proceso hijo para
  // que el conector no quede colgado.
  try {
    await mcp.connect(transport);

    const call = async (name: string, input: Json): Promise<Json> => {
      const raw = await mcp.callTool({ name, arguments: input });
      return parseToolResult(raw, name);
    };

    // Hilo worker: sesión del puente en el proyecto configurado.
    const created = await call('create_thread', cwd ? { cwd } : {});
    const sessionId = asString(created.sessionId);
    if (!sessionId) {
      throw new Error('freebuff-mcp no devolvió sessionId en create_thread');
    }
    let threadId = asString(created.threadId) ?? asString(created.backendSessionId);

    const readFinalText = async (fallback: string): Promise<string> => {
      if (threadId) {
        try {
          const history = await call('get_thread_messages', { threadId });
          const messages = Array.isArray(history.messages) ? history.messages : [];
          const text = lastAssistantText(messages);
          if (text) return text;
        } catch {
          // Algunos backends no exponen el historial: se usa el último progreso.
        }
      }
      return fallback;
    };

    return {
      sessionId,

      async send(text: string, hooks?: AgentHooks): Promise<string> {
        hooks?.signal?.throwIfAborted();
        const sent = await call('send_message', { sessionId, text });
        const turnId = asString(sent.turnId);
        if (!turnId) {
          throw new Error('freebuff-mcp no devolvió turnId en send_message');
        }
        threadId = asString(sent.threadId) ?? threadId;

        let cursor = 0;
        let lastMessage = '';

        for (;;) {
          hooks?.signal?.throwIfAborted();
          const snapshot = await call('watch_turn', {
            turnId,
            afterSequence: cursor,
            timeoutMs: 30_000,
          });
          hooks?.signal?.throwIfAborted();

          const next = asNumber(snapshot.nextSequence);
          if (next !== undefined) cursor = next;

          const events = Array.isArray(snapshot.events) ? snapshot.events : [];
          for (const item of events) {
            const event = asJson(item);
            if (!event) continue;
            const progress = asString(event.message) ?? asString(event.text);
            if (progress && progress !== lastMessage && event.type !== 'completed') {
              lastMessage = progress;
              log(`[freebuff] ${progress}`);
              hooks?.onProgress?.(progress);
            }
          }

          const state =
            asString(snapshot.turnState) ??
            asString(snapshot.currentState) ??
            asString(snapshot.state) ??
            '';

          if (state === 'waiting_for_user') {
            throw new Error('Freebuff espera una aprobación en Freebuff Desktop para continuar.');
          }

          if (TERMINAL_STATES.has(state)) {
            if (state !== 'completed') {
              throw new Error(
                asString(snapshot.lastError) ?? `Freebuff terminó el turno con estado ${state}`,
              );
            }
            return readFinalText(lastMessage || 'Listo.');
          }
        }
      },

      async close(): Promise<void> {
        await mcp.close();
      },
    };
  } catch (error) {
    try {
      await mcp.close();
    } catch {
      // La conexión ya estaba cerrada.
    }
    throw error;
  }
}

function parseToolResult(raw: unknown, name: string): Json {
  const result = raw as {
    isError?: boolean;
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: unknown;
  };

  const text = (result.content ?? [])
    .filter((item) => typeof item.text === 'string')
    .map((item) => item.text as string)
    .join('\n')
    .trim();

  let data: unknown = result.structuredContent;
  if (data === undefined && text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
  }

  if (result.isError) {
    throw toToolError(text, name);
  }

  const obj = asJson(data);
  if (obj) {
    if (obj.ok === false) {
      throw bridgeError(obj, name);
    }
    return obj;
  }

  return { text };
}

function toToolError(text: string, name: string): Error {
  if (text) {
    try {
      const obj = asJson(JSON.parse(text));
      if (obj) return bridgeError(obj, name);
    } catch {
      // El error no es JSON.
    }
  }
  return new Error(text || `La herramienta ${name} falló`);
}

function bridgeError(obj: Json, name: string): Error {
  const code = asString(obj.code);
  const message = asString(obj.message) ?? `La herramienta ${name} falló`;
  const recovery = asString(obj.recovery);
  const head = code ? `${code}: ${message}` : message;
  return new Error(recovery ? `${head} (${recovery})` : head);
}

function lastAssistantText(messages: unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = asJson(messages[i]);
    if (!message) continue;
    const role = asString(message.role) ?? asString(message.type) ?? asString(message.author) ?? '';
    if (!/assistant|agent|model|freebuff/i.test(role)) continue;
    const text = extractText(message);
    if (text.trim()) return text.trim();
  }
  return '';
}

function extractText(value: unknown, depth = 0): string {
  if (depth > 6 || value == null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => extractText(item, depth + 1))
      .filter(Boolean)
      .join('\n');
  }
  const obj = asJson(value);
  if (!obj) return '';
  for (const key of ['text', 'content', 'message', 'body', 'parts', 'segments', 'output', 'result']) {
    if (key in obj) {
      const text = extractText(obj[key], depth + 1);
      if (text.trim()) return text;
    }
  }
  return '';
}

function splitArgs(value: string): string[] {
  return value.split(/\s+/).filter(Boolean);
}

function asJson(value: unknown): Json | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Json;
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
