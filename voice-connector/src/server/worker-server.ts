import http from 'node:http';
import { abortError, isAbortError } from '../abort.js';
import type { Agent } from '../orchestrator.js';
import {
  HttpError,
  errorMessage,
  isRecord,
  listen,
  readJson,
  runningServer,
  sendJson,
  type RunningServer,
} from './http.js';

export interface WorkerServerOptions {
  agent: Agent;
  agentName: string;
  port?: number;
  host?: string;
  log?: (message: string) => void;
}

/**
 * Endpoint 2: agente de código por HTTP.
 *
 *   GET  /health  -> estado y agente activo
 *   POST /worker  -> { instruction } responde NDJSON:
 *     { type: 'progress', text }
 *     { type: 'result', ok, agent, result, ms }   (o ok:false + error)
 *
 * El agente es una sola sesión, así que las instrucciones se ejecutan en orden.
 * Si el cliente corta la conexión, se aborta el trabajo del agente.
 */
export async function startWorkerServer(options: WorkerServerOptions): Promise<RunningServer> {
  const host = options.host ?? process.env.WORKER_HOST ?? '127.0.0.1';
  const port = options.port ?? Number(process.env.WORKER_PORT ?? 3001);
  const log = options.log ?? ((message: string) => console.log(message));
  const minProgressMs = Number(process.env.WORKER_PROGRESS_MIN_MS ?? 150);

  let turns = 0;
  let queue: Promise<unknown> = Promise.resolve();

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');

      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, { ok: true, role: 'worker', agent: options.agentName });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/worker') {
        const body = await readJson(req);
        const instruction =
          isRecord(body) && typeof body.instruction === 'string' ? body.instruction.trim() : '';
        if (!instruction) throw new HttpError(400, 'falta "instruction"');

        const id = ++turns;
        const started = Date.now();
        log(`[worker] #${id} instrucción: ${instruction}`);

        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-store',
          'x-accel-buffering': 'no',
        });

        let finished = false;
        const abort = new AbortController();
        let progressTimer: NodeJS.Timeout | undefined;
        let pendingProgress: string | undefined;
        let lastProgressAt = 0;
        let lastProgressText = '';

        const write = (event: Record<string, unknown>) => {
          if (finished || res.writableEnded || res.destroyed) return;
          res.write(`${JSON.stringify(event)}\n`);
        };

        const flushProgress = (text?: string) => {
          if (progressTimer) {
            clearTimeout(progressTimer);
            progressTimer = undefined;
          }
          const next = text ?? pendingProgress;
          pendingProgress = undefined;
          if (!next) return;
          lastProgressText = next;
          lastProgressAt = Date.now();
          write({ type: 'progress', text: next });
        };

        const finish = () => {
          if (finished) return;
          finished = true;
          if (progressTimer) {
            clearTimeout(progressTimer);
            progressTimer = undefined;
          }
          if (!res.writableEnded && !res.destroyed) res.end();
        };

        const onProgress = (text: string) => {
          const clean = text.trim();
          if (!clean || clean === lastProgressText) return;

          // Limita la frecuencia sin perder el último progreso.
          const wait = minProgressMs - (Date.now() - lastProgressAt);
          if (wait <= 0) {
            flushProgress(clean);
            return;
          }
          pendingProgress = clean;
          if (!progressTimer) {
            progressTimer = setTimeout(() => flushProgress(), wait);
            progressTimer.unref();
          }
        };

        res.on('close', () => {
          if (!finished) abort.abort(abortError('cliente cerró la conexión'));
        });

        const run = queue.then(() => {
          abort.signal.throwIfAborted();
          return options.agent.send(instruction, { signal: abort.signal, onProgress });
        });
        queue = run.catch(() => undefined);

        try {
          const result = await run;
          const ms = Date.now() - started;
          log(`[worker] #${id} respuesta en ${ms} ms`);
          flushProgress();
          write({ type: 'result', ok: true, agent: options.agentName, result, ms });
        } catch (error) {
          if (abort.signal.aborted || isAbortError(error)) {
            log(`[worker] #${id} cancelado`);
          } else {
            const message = errorMessage(error);
            log(`[worker:error] #${id} ${message}`);
            write({ type: 'result', ok: false, error: message, ms: Date.now() - started });
          }
        } finally {
          finish();
        }
        return;
      }

      throw new HttpError(404, 'ruta no encontrada');
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 502;
      const message = errorMessage(error);
      if (status >= 500) log(`[worker:error] ${message}`);
      if (res.headersSent) {
        if (!res.writableEnded && !res.destroyed) res.end();
        return;
      }
      sendJson(res, status, { ok: false, error: message });
    }
  };

  const server = http.createServer((req, res) => {
    void handle(req, res);
  });

  await listen(server, port, host);
  return runningServer(server, host, port);
}
