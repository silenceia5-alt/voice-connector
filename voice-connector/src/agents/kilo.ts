import { spawn, type ChildProcess } from 'node:child_process';
import readline from 'node:readline';
import { abortError } from '../abort.js';
import type { AgentHooks } from '../orchestrator.js';

export interface KiloAgentOptions {
  /** Ejecutable de Kilo. Por defecto `KILO_COMMAND` o `kilo`. */
  command?: string;
  /** Directorio de trabajo del agente. Por defecto `KILO_CWD` o el actual. */
  cwd?: string;
  /** Modelo `proveedor/modelo` opcional (`KILO_MODEL`). */
  model?: string;
  /** Agente de Kilo opcional, por ejemplo `code` (`KILO_AGENT`). */
  agent?: string;
  /** Auto-aprobar permisos no denegados (`KILO_AUTO_APPROVE`, por defecto sí). */
  autoApprove?: boolean;
  log?: (message: string) => void;
}

export interface KiloAgent {
  /** Sesión de Kilo que se reutiliza entre turnos. */
  readonly sessionId: string | undefined;
  send(text: string, hooks?: AgentHooks): Promise<string>;
  close(): Promise<void>;
}

type Json = Record<string, unknown>;

interface KiloEvent {
  type?: string;
  sessionID?: string;
  part?: {
    sessionID?: string;
    messageID?: string;
    id?: string;
    type?: string;
    text?: string;
    tool?: string;
    reason?: string;
    state?: { status?: string };
  };
  error?: unknown;
  message?: unknown;
}

const PROGRESS_BY_TOOL: Record<string, string> = {
  write: 'Editando archivos.',
  edit: 'Editando archivos.',
  patch: 'Editando archivos.',
  multiedit: 'Editando archivos.',
  apply_patch: 'Editando archivos.',
  read: 'Leyendo archivos.',
  bash: 'Ejecutando un comando.',
  glob: 'Revisando el proyecto.',
  grep: 'Revisando el proyecto.',
  list: 'Revisando el proyecto.',
  webfetch: 'Buscando información.',
  websearch: 'Buscando información.',
  todowrite: 'Organizando las tareas.',
  todoread: 'Organizando las tareas.',
  task: 'Delegando una tarea.',
};

/**
 * Agente de código Kilo por CLI (`kilo run --format json`).
 *
 * Mantiene el mismo `sessionID` entre instrucciones para conservar el contexto.
 * Los eventos JSON de stdout dan el progreso y el texto final. Si se aborta la
 * instrucción (barge-in), se termina el proceso de Kilo.
 */
export function createKiloAgent(options: KiloAgentOptions = {}): KiloAgent {
  const command = options.command ?? process.env.KILO_COMMAND ?? 'kilo';
  const cwd = options.cwd ?? process.env.KILO_CWD ?? process.cwd();
  const model = options.model ?? process.env.KILO_MODEL ?? undefined;
  const agentName = options.agent ?? process.env.KILO_AGENT ?? undefined;
  const autoApprove = options.autoApprove ?? envBool(process.env.KILO_AUTO_APPROVE, true);
  const log = options.log ?? (() => {});

  let sessionId: string | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const children = new Set<ChildProcess>();

  const runTurn = async (text: string, hooks?: AgentHooks): Promise<string> => {
    hooks?.signal?.throwIfAborted();

    const args = ['run', '--format', 'json', '--dir', cwd];
    if (model) args.push('--model', model);
    if (agentName) args.push('--agent', agentName);
    if (autoApprove) args.push('--auto');
    if (sessionId) args.push('--session', sessionId);
    args.push('--', text);

    log(`[kilo] ${sessionId ? `sesión ${sessionId}: ` : ''}${text}`);

    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, PWD: cwd },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.add(child);

    return await new Promise<string>((resolve, reject) => {
      let settled = false;
      let aborted = false;
      let stderr = '';
      let streamError: Error | undefined;
      let killTimer: NodeJS.Timeout | undefined;

      /** messageID -> (partID -> texto) */
      const partsByMessage = new Map<string, Map<string, string>>();
      const messageOrder: string[] = [];
      let lastProgress = '';

      const emitProgress = (value: string) => {
        const clean = value.trim();
        if (!clean || clean === lastProgress) return;
        lastProgress = clean;
        hooks?.onProgress?.(clean.length > 200 ? `${clean.slice(0, 200)}…` : clean);
      };

      const messageText = (messageId: string): string => {
        const parts = partsByMessage.get(messageId);
        if (!parts) return '';
        return Array.from(parts.values())
          .map((part) => part.trim())
          .filter(Boolean)
          .join(' ')
          .trim();
      };

      const finalText = (): string => {
        for (let i = messageOrder.length - 1; i >= 0; i--) {
          const text = messageText(messageOrder[i]);
          if (text) return text;
        }
        return '';
      };

      const handleEvent = (event: KiloEvent) => {
        const sid =
          typeof event.sessionID === 'string'
            ? event.sessionID
            : typeof event.part?.sessionID === 'string'
              ? event.part.sessionID
              : undefined;
        if (sid) sessionId = sid;

        if (event.type === 'text') {
          const part = event.part;
          const messageId = part?.messageID;
          const partId = part?.id;
          const value = typeof part?.text === 'string' ? part.text : '';
          if (!messageId || !partId) return;

          let parts = partsByMessage.get(messageId);
          if (!parts) {
            parts = new Map<string, string>();
            partsByMessage.set(messageId, parts);
            messageOrder.push(messageId);
          }
          parts.set(partId, value);
          emitProgress(messageText(messageId));
          return;
        }

        if (event.type === 'tool_use') {
          const tool = event.part?.tool;
          if (!tool) return;
          emitProgress(PROGRESS_BY_TOOL[tool] ?? `Usando ${tool}.`);
          return;
        }

        if (event.type === 'error') {
          const detail = event.error ?? event.message ?? event.part ?? 'error desconocido';
          streamError = new Error(`Kilo informó un error: ${describe(detail)}`);
          return;
        }

        if (event.type === 'step_finish' && event.part?.reason === 'error' && !streamError) {
          streamError = new Error('Kilo terminó el turno con error.');
        }
      };

      const rl = readline.createInterface({ input: child.stdout!, crlfDelay: Infinity });
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          return;
        }
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          handleEvent(parsed as KiloEvent);
        }
      });

      child.stderr?.on('data', (chunk: Buffer | string) => {
        stderr = `${stderr}${chunk.toString()}`.slice(-4000);
      });

      const cleanup = () => {
        hooks?.signal?.removeEventListener('abort', onAbort);
        if (killTimer) clearTimeout(killTimer);
        children.delete(child);
        rl.close();
      };

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn();
      };

      const onAbort = () => {
        aborted = true;
        killTimer = terminate(child);
      };

      hooks?.signal?.addEventListener('abort', onAbort, { once: true });

      child.once('error', (error) => {
        finish(() =>
          reject(new Error(`No se pudo iniciar Kilo (${command}): ${describe(error)}`)),
        );
      });

      child.once('close', (code, signal) => {
        if (aborted || hooks?.signal?.aborted) {
          finish(() => reject(abortError('barge-in')));
          return;
        }
        if (streamError) {
          finish(() => reject(streamError));
          return;
        }
        if (code !== 0) {
          const detail = stderr.trim();
          const status = signal ? `señal ${signal}` : `código ${code}`;
          finish(() =>
            reject(new Error(`Kilo terminó con ${status}${detail ? `: ${detail}` : ''}`)),
          );
          return;
        }
        const result = finalText();
        finish(() => resolve(result));
      });
    });
  };

  return {
    get sessionId() {
      return sessionId;
    },

    send(text: string, hooks?: AgentHooks): Promise<string> {
      hooks?.signal?.throwIfAborted();
      const turn = queue.then(() => runTurn(text, hooks));
      queue = turn.catch(() => undefined);
      return turn;
    },

    async close(): Promise<void> {
      const waits: Promise<void>[] = [];
      for (const child of children) {
        waits.push(
          new Promise<void>((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null) {
              resolve();
              return;
            }
            child.once('close', () => resolve());
            terminate(child);
          }),
        );
      }
      await Promise.all(waits);
    },
  };
}

function terminate(child: ChildProcess): NodeJS.Timeout | undefined {
  if (child.exitCode !== null || child.signalCode !== null) return undefined;
  try {
    child.kill('SIGTERM');
  } catch {
    // El proceso ya terminó.
  }
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill('SIGKILL');
      } catch {
        // El proceso ya terminó.
      }
    }
  }, 2000);
  timer.unref();
  return timer;
}

function envBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return !['0', 'false', 'no', 'off'].includes(value.toLowerCase());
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
