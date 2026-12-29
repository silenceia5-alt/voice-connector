import { createVoicePipeline, type VoiceTurn } from 'vocal-stack/turn';
import { countSpeechCharacters } from 'vocal-stack/text';

export interface TtsOptions {
  locale?: string;
  /** Reproduce (o encola) un segmento de texto ya segmentado por vocal-stack. */
  playSegment?: (text: string, replyId: string) => Promise<void> | void;
  /** Corta la reproducción en curso (flush del TTS nativo). */
  flushPlayback?: () => Promise<void> | void;
  onError?: (error: Error) => void;
}

export interface Tts {
  /** Segmenta y reproduce el texto. Resuelve al terminar o al interrumpir. */
  speak(text: string): Promise<void>;
  /** Barge-in: corta el turno activo y suprime los segmentos tardíos. */
  interrupt(reason?: string): void;
  readonly speaking: boolean;
  close(): void;
}

interface ActiveSpeech {
  turn: VoiceTurn;
  /** Aborta la reproducción local aunque la fuente ya haya terminado. */
  abort: AbortController;
}

export function createTts(options: TtsOptions = {}): Tts {
  const pipeline = createVoicePipeline({
    text: {
      locale: options.locale,
      mode: 'balanced',
    },
  });

  let current: ActiveSpeech | undefined;
  let counter = 0;
  let active = false;

  const speak = async (text: string): Promise<void> => {
    const clean = text.trim();
    if (!clean) return;

    // Un turno nuevo reemplaza al anterior.
    if (current) stopCurrent('superseded');

    const id = `tts-${++counter}`;
    const source = () =>
      (async function* () {
        yield clean;
      })();

    const turn = pipeline.startTurn({ id, source });
    const state: ActiveSpeech = { turn, abort: new AbortController() };
    const signal = AbortSignal.any([turn.signal, state.abort.signal]);
    current = state;
    active = true;

    try {
      for await (const event of turn.events) {
        if (signal.aborted) break;
        if (event.type !== 'speech.segment') continue;
        const segment = event.segment;

        try {
          await raceAbort(async () => {
            await options.playSegment?.(segment.text, id);
          }, signal);
        } catch (error) {
          if (signal.aborted) break;
          const err = error instanceof Error ? error : new Error(String(error));
          options.onError?.(err);
          turn.failPlayback(err);
          break;
        }

        if (signal.aborted) break;

        try {
          turn.acknowledgePlayback({
            segmentId: segment.id,
            charactersPlayed: countSpeechCharacters(segment.text),
          });
        } catch {
          // El turno ya se cerró por interrupción.
        }
      }

      await turn.result;
    } finally {
      if (current === state) {
        current = undefined;
        active = false;
      }
    }
  };

  const stopCurrent = (reason: string) => {
    const state = current;
    if (!state) return;

    // Corta el playSegment en curso y el stream local de inmediato.
    state.abort.abort(reason);
    try {
      state.turn.interrupt({ reason });
    } catch (error) {
      options.onError?.(error instanceof Error ? error : new Error(String(error)));
    }

    try {
      void Promise.resolve(options.flushPlayback?.()).catch((error: unknown) => {
        options.onError?.(error instanceof Error ? error : new Error(String(error)));
      });
    } catch (error) {
      options.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  };

  return {
    speak,
    interrupt: (reason = 'barge-in') => stopCurrent(reason),
    get speaking() {
      return active;
    },
    close() {
      stopCurrent('closed');
      current = undefined;
      active = false;
    },
  };
}

function raceAbort<T>(task: () => Promise<T> | T, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });

    Promise.resolve()
      .then(task)
      .then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
  });
}

function abortError(): Error {
  const error = new Error('reproducción interrumpida');
  error.name = 'AbortError';
  return error;
}
