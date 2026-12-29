import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { abortError } from '../abort.js';
import { serveAppAsset } from '../app-assets.js';
import {
  AttachmentError,
  parseAttachments,
  saveAttachments,
  type SavedAttachment,
} from '../attachments.js';
import { renderDemoPage } from '../demo-page.js';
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
} from '../server/http.js';

export interface VoiceBridgeOptions {
  /** Puerto local de la interfaz. Por defecto `VOICE_BRIDGE_PORT` o 3012. */
  port?: number;
  /** Host de escucha. Por defecto `VOICE_BRIDGE_HOST` o 127.0.0.1. */
  host?: string;
  /** Carpeta de adjuntos. Por defecto `ATTACHMENTS_DIR`. */
  attachmentsDir?: string;
  /** Abrir la interfaz en el navegador al arrancar (`VOICE_OPEN=0` la desactiva). */
  open?: boolean;
  /** Código de acceso para la app móvil. Por defecto `VOICE_BRIDGE_TOKEN` o uno generado. */
  token?: string;
  log?: (message: string) => void;
}

export interface BridgeUtterance {
  transcript: string;
  attachments: SavedAttachment[];
  receivedAt: number;
}

export interface VoiceBridge {
  /** Arranca la interfaz (una vez) y devuelve su URL. */
  ensureStarted(): Promise<string>;
  /** Envía texto a la interfaz para que lo lea en voz alta. Devuelve clientes alcanzados. */
  say(text: string): number;
  /** Pide a la interfaz que se ponga a escuchar. */
  requestListen(): void;
  /** Espera hasta que la interfaz esté conectada por SSE. */
  waitForClient(timeoutMs: number, signal?: AbortSignal): Promise<boolean>;
  /** Devuelve la siguiente frase del usuario (voz, texto o adjuntos). */
  nextUtterance(timeoutMs: number, signal?: AbortSignal): Promise<BridgeUtterance | undefined>;
  close(): Promise<void>;
}

const MAX_QUEUED = 20;
const MAX_ATTACHMENTS_LOG = 5;

/**
 * Puente de voz en vivo que usa el servidor MCP.
 *
 * Es una app web local: el navegador pide micrófono y altavoz al cargar, manda
 * las frases del usuario por `POST /bridge/utterance` y recibe el habla del
 * asistente por SSE (`GET /bridge/events`). El servidor MCP consume la cola de
 * frases y devuelve cada una a Buffy; Buffy trabaja en este entorno y responde
 * con `voice_say` / `voice_listen`.
 */
export function createVoiceBridge(options: VoiceBridgeOptions = {}): VoiceBridge {
  const host = options.host ?? process.env.VOICE_BRIDGE_HOST ?? '127.0.0.1';
  const port = options.port ?? Number(process.env.VOICE_BRIDGE_PORT ?? 3012);
  const attachmentsDir =
    options.attachmentsDir ??
    process.env.ATTACHMENTS_DIR ??
    path.join(process.env.KILO_CWD || process.cwd(), '.voice-connector', 'attachments');
  const log = options.log ?? ((message: string) => console.error(message));
  const shouldOpen =
    options.open ?? !['0', 'false', 'no', 'off'].includes((process.env.VOICE_OPEN ?? '1').toLowerCase());
  const publicBind = !isLoopbackHost(host);
  // La app móvil se conecta por la red local: si el puente escucha fuera de
  // localhost, exige un código a los clientes que no sean este mismo equipo.
  const token =
    (options.token || process.env.VOICE_BRIDGE_TOKEN || '').trim() ||
    (publicBind ? randomBytes(4).toString('hex') : '');

  const clients = new Set<http.ServerResponse>();
  const clientWaiters = new Set<() => void>();
  const queue: BridgeUtterance[] = [];
  const utteranceWaiters = new Set<(utterance: BridgeUtterance) => void>();

  let server: RunningServer | undefined;
  let starting: Promise<string> | undefined;
  let pingTimer: NodeJS.Timeout | undefined;
  let turns = 0;

  const broadcast = (event: Record<string, unknown>): number => {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    let delivered = 0;
    for (const client of Array.from(clients)) {
      if (client.writableEnded || client.destroyed) {
        clients.delete(client);
        continue;
      }
      try {
        client.write(payload);
        delivered += 1;
      } catch {
        clients.delete(client);
      }
    }
    return delivered;
  };

  const deliver = (utterance: BridgeUtterance): void => {
    const waiter = utteranceWaiters.values().next().value;
    if (waiter) {
      utteranceWaiters.delete(waiter);
      waiter(utterance);
      return;
    }
    if (queue.length >= MAX_QUEUED) queue.shift();
    queue.push(utterance);
  };

  const openEvents = (req: http.IncomingMessage, res: http.ServerResponse): void => {
    req.socket.setTimeout(0);
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(': conectado\n\n');
    clients.add(res);

    for (const waiter of Array.from(clientWaiters)) {
      clientWaiters.delete(waiter);
      waiter();
    }

    const cleanup = () => {
      clients.delete(res);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    log('[voice-bridge] interfaz conectada');
  };

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    try {
      // CORS para la app móvil (WebView con origen propio) y para el navegador.
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
      res.setHeader('access-control-allow-headers', 'content-type, x-vc-token');
      res.setHeader('access-control-allow-private-network', 'true');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const url = new URL(req.url ?? '/', 'http://localhost');
      if (requiresToken(req, url, token)) throw new HttpError(401, 'código incorrecto');

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        sendHtml(res, renderDemoPage('bridge'));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          role: 'voice-bridge',
          clients: clients.size,
          queued: queue.length,
        });
        return;
      }

      if (req.method === 'GET' && serveAppAsset(url.pathname, res)) return;

      if (req.method === 'GET' && url.pathname === '/bridge/info') {
        sendJson(res, 200, { ok: true, role: 'voice-bridge', clients: clients.size });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/bridge/events') {
        openEvents(req, res);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/bridge/utterance') {
        const body = await readJson(req);
        const text = isRecord(body) && typeof body.text === 'string' ? body.text.trim() : '';
        let inputs;
        try {
          inputs = parseAttachments(isRecord(body) ? body.attachments : undefined);
        } catch (error) {
          if (error instanceof AttachmentError) throw new HttpError(400, error.message);
          throw error;
        }
        if (!text && inputs.length === 0) throw new HttpError(400, 'falta "text" o adjuntos');

        const id = ++turns;
        const saved =
          inputs.length > 0 ? await saveAttachments(attachmentsDir, `voice-${id}`, inputs) : [];
        if (saved.length > 0) {
          log(
            `[voice-bridge] adjuntos: ${saved
              .slice(0, MAX_ATTACHMENTS_LOG)
              .map((item) => item.name)
              .join(', ')}`,
          );
        }
        log(`[voice-bridge] usuario: ${text || '(solo adjuntos)'}`);
        deliver({ transcript: text, attachments: saved, receivedAt: Date.now() });
        sendJson(res, 200, { ok: true });
        return;
      }

      throw new HttpError(404, 'ruta no encontrada');
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const message = errorMessage(error);
      if (status >= 500) log(`[voice-bridge:error] ${message}`);
      if (res.headersSent) {
        if (!res.writableEnded && !res.destroyed) res.end();
        return;
      }
      sendJson(res, status, { ok: false, error: message });
    }
  };

  const start = async (): Promise<string> => {
    const httpServer = http.createServer((req, res) => {
      void handle(req, res);
    });
    try {
      await listen(httpServer, port, host);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        await listen(httpServer, 0, host);
      } else {
        throw error;
      }
    }

    const running = runningServer(httpServer, host, 0);
    server = running;

    pingTimer = setInterval(() => {
      for (const client of Array.from(clients)) {
        try {
          client.write(': ping\n\n');
        } catch {
          clients.delete(client);
        }
      }
    }, 15_000);
    pingTimer.unref();

    log(`[voice-bridge] Interfaz de voz: ${running.url}/`);
    if (publicBind) logMobileAccess(running.port, token, log);
    if (shouldOpen) openBrowser(running.url, log);
    return running.url;
  };

  const ensureStarted = (): Promise<string> => {
    if (server) return Promise.resolve(server.url);
    if (!starting) {
      starting = start().catch((error: unknown) => {
        starting = undefined;
        throw error;
      });
    }
    return starting;
  };

  const waitForClient = (timeoutMs: number, signal?: AbortSignal): Promise<boolean> => {
    if (clients.size > 0) return Promise.resolve(true);
    return new Promise<boolean>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        clientWaiters.delete(waiter);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(abortError('cancelado'));
      };
      const waiter = () => {
        cleanup();
        resolve(true);
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      clientWaiters.add(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        cleanup();
        resolve(false);
      }, Math.max(0, timeoutMs));
    });
  };

  const nextUtterance = (timeoutMs: number, signal?: AbortSignal): Promise<BridgeUtterance | undefined> => {
    const queued = queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise<BridgeUtterance | undefined>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        utteranceWaiters.delete(waiter);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(abortError('cancelado'));
      };
      const waiter = (utterance: BridgeUtterance) => {
        cleanup();
        resolve(utterance);
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      utteranceWaiters.add(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        cleanup();
        resolve(undefined);
      }, Math.max(0, timeoutMs));
    });
  };

  return {
    ensureStarted,
    say(text: string): number {
      const delivered = broadcast({ type: 'say', text });
      log(`[voice-bridge] dice: ${text}`);
      return delivered;
    },
    requestListen(): void {
      broadcast({ type: 'listen' });
    },
    waitForClient,
    nextUtterance,
    async close(): Promise<void> {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = undefined;
      }
      for (const client of Array.from(clients)) {
        try {
          client.end();
        } catch {
          // La conexión ya estaba cerrada.
        }
      }
      clients.clear();
      const current = server;
      server = undefined;
      starting = undefined;
      if (current) await current.close();
    },
  };
}

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

/** true si la petición a `/bridge/*` viene de la red y no trae el código correcto. */
function requiresToken(req: http.IncomingMessage, url: URL, token: string): boolean {
  if (!token) return false;
  if (!url.pathname.startsWith('/bridge/')) return false;
  if (isLoopbackAddress(req.socket.remoteAddress)) return false;
  const header = req.headers['x-vc-token'];
  const provided = (typeof header === 'string' && header) || url.searchParams.get('token') || '';
  const left = Buffer.from(provided);
  const right = Buffer.from(token);
  return left.length !== right.length || !timingSafeEqual(left, right);
}

/** Muestra en el log la dirección y el código que necesita la app móvil. */
function logMobileAccess(port: number, token: string, log: (message: string) => void): void {
  const addresses: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4' || entry.address.startsWith('169.254.')) continue;
      addresses.push(entry.address);
    }
  }
  if (addresses.length === 0) {
    log('[voice-bridge] App móvil: no hay IP de red local; conecta el equipo a la red Wi-Fi.');
  }
  for (const address of addresses) {
    log(`[voice-bridge] App móvil: http://${address}:${port}`);
  }
  if (token) log(`[voice-bridge] Código de acceso para la app móvil: ${token}`);
}

/** Abre la interfaz en el navegador del sistema (app en modo ventana si se instala). */
function openBrowser(url: string, log: (message: string) => void): void {
  const override = process.env.VOICE_OPEN_COMMAND;
  const [command, args] = override
    ? ([override, [url]] as const)
    : process.platform === 'darwin'
      ? (['open', [url]] as const)
      : process.platform === 'win32'
        ? (['cmd', ['/c', 'start', '', url]] as const)
        : (['xdg-open', [url]] as const);

  try {
    const child = spawn(command, [...args], { stdio: 'ignore', detached: true });
    child.on('error', () => {
      log(`[voice-bridge] Abre esta URL en el navegador: ${url}/`);
    });
    child.unref();
  } catch {
    log(`[voice-bridge] Abre esta URL en el navegador: ${url}/`);
  }
}
