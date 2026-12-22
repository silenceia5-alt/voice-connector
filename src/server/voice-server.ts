import http from 'node:http';
import { abortError, isAbortError } from '../abort.js';
import { createRemoteWorker } from '../agents/http-worker.js';
import { DEMO_PAGE } from '../demo-page.js';
import { chatReply, routeInstruction, type Route } from '../router.js';
import { createTts, type Tts } from '../voice/tts.js';
import {
  HttpError,
  errorMessage,
  isRecord,
  listen,
  readJson,
  runningServer,
  sendHtml,
  sendJson,
  type RunningServer,
} from './http.js';

const ERROR_REPLY = 'Lo siento, no pude completar la solicitud.';

export interface VoiceServerOptions {
  workerUrl?: string;
  port?: number;
  host?: string;
  locale?: string;
  log?: (message: string) => void;
}

interface VoiceTurn {
  transcript: string;
  route: Route;
  delegated: boolean;
  reply: string;
  worker?: { url: string; agent: string | null; ms: number };
}

interface TurnOptions {
  signal: AbortSignal;
  onProgress: (text: string) => void;
  speak: (text: string) => Promise<void>;
}

/**
 * Endpoint 1: voice bot por HTTP + página de demo.
 *
 *   GET  /        -> página web de demo (voz del navegador + texto)
 *   GET  /health  -> estado y URL del endpoint 2
 *   POST /voice   -> { text } responde NDJSON mientras el agente trabaja:
 *     { type: 'route', turnId, route, delegated, worker }
 *     { type: 'progress', text }
 *     { type: 'result', ok, transcript, route, delegated, reply, worker? }
 *
 *   POST /voice/cancel -> { turnId } corta ese turno (barge-in).
 *
 * Si el cliente corta la conexión o llama a /voice/cancel, se aborta el
 * trabajo en el endpoint 2 y se corta el TTS.
 */
export async function startVoiceServer(options: VoiceServerOptions = {}): Promise<RunningServer> {
  const worker = createRemoteWorker({ url: options.workerUrl });
  const host = options.host ?? process.env.VOICE_HOST ?? '127.0.0.1';
  const port = options.port ?? Number(process.env.VOICE_PORT ?? 3002);
  const locale = options.locale ?? process.env.TTS_LOCALE ?? 'es';
  const log = options.log ?? ((message: string) => console.log(message));

  let turns = 0;
  const activeStreams = new Map<string, { abort: AbortController; tts: Tts }>();

  const runTurn = async (
    text: string,
    id: number,
    route: Route,
    opts: TurnOptions,
  ): Promise<VoiceTurn> => {
    const transcript = text.trim();
    log(`[voice] #${id} usuario: ${transcript}`);

    if (route === 'chat') {
      log(`[voice] #${id} ruta: responder en el endpoint 1`);
      const reply = chatReply(transcript);
      await opts.speak(reply);
      return { transcript, route, delegated: false, reply };
    }

    log(`[voice] #${id} ruta: delegar en ${worker.url}`);
    const started = Date.now();
    const { result, agent } = await worker.ask(transcript, {
      signal: opts.signal,
      onProgress: opts.onProgress,
    });
    const ms = Date.now() - started;
    const reply = result.trim() || 'Listo.';
    await opts.speak(reply);
    log(`[voice] #${id} agente ${agent ?? 'worker'} respondió en ${ms} ms`);
    return {
      transcript,
      route,
      delegated: true,
      reply,
      worker: { url: worker.url, agent: agent ?? null, ms },
    };
  };

  const abortActiveTurns = (except?: string): void => {
    for (const [id, entry] of activeStreams) {
      if (id === except) continue;
      log(`[voice] barge-in: corta el turno anterior ${id}`);
      entry.abort.abort(abortError('barge-in'));
      entry.tts.interrupt('barge-in');
    }
  };

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        sendHtml(res, DEMO_PAGE);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, { ok: true, role: 'voice-bot', worker: worker.url });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/voice/cancel') {
        const body = await readJson(req).catch(() => undefined);
        const turnId = isRecord(body) && typeof body.turnId === 'string' ? body.turnId : '';
        const entry = turnId ? activeStreams.get(turnId) : undefined;
        if (entry) {
          log(`[voice] barge-in: corte explícito de ${turnId}`);
          entry.abort.abort(abortError('barge-in'));
          entry.tts.interrupt('barge-in');
        }
        sendJson(res, 200, { ok: true, cancelled: entry ? 1 : 0 });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/voice') {
        const body = await readJson(req);
        const text = isRecord(body) && typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) throw new HttpError(400, 'falta "text"');

        // Barge-in del botón de voz: una nueva instrucción interrumpe el turno
        // que esté en curso, aunque el cliente no haya enviado /voice/cancel.
        abortActiveTurns();

        const route = routeInstruction(text);
        const id = ++turns;
        const turnId = `t${id}`;
        const abort = new AbortController();
        const tts = createTts({
          locale,
          // vocal-stack segmenta el texto; en el demo el habla la pone el navegador.
          playSegment: (segment) => {
            log(`[voice:tts] ${segment}`);
          },
        });
        activeStreams.set(turnId, { abort, tts });

        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-store',
          'x-accel-buffering': 'no',
        });

        let finished = false;
        const write = (event: Record<string, unknown>) => {
          if (finished || res.writableEnded || res.destroyed) return;
          res.write(`${JSON.stringify(event)}\n`);
        };
        const finish = () => {
          if (finished) return;
          finished = true;
          if (!res.writableEnded && !res.destroyed) res.end();
        };

        // Barge-in en HTTP: el cliente corta la petición y se corta todo.
        res.on('close', () => {
          if (finished) return;
          log('[voice] barge-in: el cliente cortó el turno');
          abort.abort(abortError('barge-in'));
          tts.interrupt('barge-in');
        });

        write({
          type: 'route',
          turnId,
          route,
          delegated: route === 'worker',
          worker: { url: worker.url },
        });

        // Evita repetir en voz alta el progreso que ya es el texto final.
        let lastProgress = '';

        try {
          const turn = await runTurn(text, id, route, {
            signal: abort.signal,
            onProgress: (progress) => {
              if (abort.signal.aborted) return;
              const clean = progress.trim();
              if (!clean) return;
              lastProgress = clean;
              write({ type: 'progress', text: clean });
              void tts.speak(clean).catch(() => {});
            },
            speak: (line) => (line.trim() === lastProgress ? Promise.resolve() : tts.speak(line)),
          });
          write({ type: 'result', ok: true, ...turn });
          finish();
        } catch (error) {
          if (abort.signal.aborted || isAbortError(error)) {
            log('[voice] turno cortado por barge-in');
            finish();
            return;
          }
          const message = errorMessage(error);
          log(`[voice:error] ${message}`);
          await tts.speak(ERROR_REPLY).catch(() => {});
          write({
            type: 'result',
            ok: false,
            transcript: text,
            route,
            delegated: route === 'worker',
            error: message,
            reply: ERROR_REPLY,
          });
          finish();
        } finally {
          activeStreams.delete(turnId);
          tts.close();
        }
        return;
      }

      throw new HttpError(404, 'ruta no encontrada');
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const message = errorMessage(error);
      if (status >= 500) log(`[voice:error] ${message}`);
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
