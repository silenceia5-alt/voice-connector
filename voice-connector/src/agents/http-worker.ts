import { abortError, isAbortError } from '../abort.js';
import type { Agent, AgentHooks } from '../orchestrator.js';

export interface RemoteWorkerOptions {
  url?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface WorkerResult {
  result: string;
  agent?: string;
}

export interface RemoteWorker extends Agent {
  readonly url: string;
  /** Envía la instrucción al endpoint 2 y devuelve el resultado y el agente. */
  ask(text: string, hooks?: AgentHooks): Promise<WorkerResult>;
}

/**
 * Cliente HTTP del endpoint 2 (agente de código). Es el `Agent` que usa el
 * endpoint 1 (voice bot) para delegar instrucciones de programación.
 *
 * El endpoint 2 responde NDJSON: eventos `progress` mientras el agente trabaja
 * y un `result` al terminar. Si `hooks.signal` se aborta, se cierra la petición
 * y el endpoint 2 cancela el trabajo.
 */
export function createRemoteWorker(options: RemoteWorkerOptions = {}): RemoteWorker {
  const url = options.url ?? process.env.WORKER_URL ?? 'http://127.0.0.1:3001/worker';
  const timeoutMs = options.timeoutMs ?? Number(process.env.WORKER_TIMEOUT_MS ?? 600_000);
  const doFetch = options.fetchImpl ?? fetch;

  const ask = async (text: string, hooks?: AgentHooks): Promise<WorkerResult> => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = hooks?.signal ? AbortSignal.any([timeout, hooks.signal]) : timeout;

    const failure = (error: unknown, action: string): Error => {
      if (hooks?.signal?.aborted) return abortError('solicitud cancelada');
      if (timeout.aborted) return new Error(`El endpoint worker tardó más de ${timeoutMs} ms (${url})`);
      if (isAbortError(error)) return error as Error;
      const message = error instanceof Error ? error.message : String(error);
      return new Error(`${action} (${url}): ${message}`);
    };

    let res: Response;
    try {
      res = await doFetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/x-ndjson',
        },
        body: JSON.stringify({ instruction: text }),
        signal,
      });
    } catch (error) {
      throw failure(error, 'No se pudo contactar el endpoint worker');
    }

    if (!res.ok) {
      const data = (await res.json().catch(() => undefined)) as { error?: string } | undefined;
      throw new Error(data?.error ?? `El endpoint worker respondió HTTP ${res.status}`);
    }
    if (!res.body) throw new Error('El endpoint worker no devolvió cuerpo');

    let result: WorkerResult | undefined;
    let streamError: Error | undefined;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const handleEvent = (line: string) => {
      if (!line) return;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }

      if (event.type === 'progress' && typeof event.text === 'string') {
        hooks?.onProgress?.(event.text);
        return;
      }

      if (event.type === 'result') {
        if (event.ok === true && typeof event.result === 'string') {
          result = {
            result: event.result,
            agent: typeof event.agent === 'string' ? event.agent : undefined,
          };
        } else {
          streamError = new Error(
            typeof event.error === 'string' ? event.error : 'El endpoint worker devolvió un error',
          );
        }
      }
    };

    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });

        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          handleEvent(buffer.slice(0, newline).trim());
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
        }
      }
      if (buffer.trim()) handleEvent(buffer.trim());
    } catch (error) {
      throw failure(error, 'Se cortó la conexión con el endpoint worker');
    } finally {
      reader.releaseLock();
    }

    if (streamError) throw streamError;
    if (!result) throw new Error('El endpoint worker cerró el stream sin resultado');
    return result;
  };

  return {
    url,
    ask,
    async send(text: string, hooks?: AgentHooks): Promise<string> {
      return (await ask(text, hooks)).result;
    },
  };
}
