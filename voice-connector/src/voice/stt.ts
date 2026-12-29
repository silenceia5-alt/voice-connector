import { createRequire } from 'node:module';
import type {
  TranscribeOptions,
  TranscribeResult,
  WhisperContext,
  WhisperContextOptions,
} from 'whisper-cpp-node';

export interface SttOptions {
  /** Ruta al modelo GGML de Whisper (por ejemplo ./models/ggml-base.bin). */
  modelPath: string;
  language?: string;
  useGpu?: boolean;
  /** Enunciados más cortos se descartan. */
  minUtteranceMs?: number;
  /** Texto parcial mientras Whisper procesa (on_new_segment). */
  onPartial?: (text: string) => void;
  /** Transcripción final de un enunciado. */
  onUtterance: (text: string) => void;
  onError?: (error: Error) => void;
}

export interface Stt {
  /** Recibe cada frame de 20 ms (48 kHz estéreo s16le). */
  pushPcm(frame: Buffer): void;
  beginUtterance(): void;
  endUtterance(): void;
  close(): void;
}

interface WhisperModule {
  createWhisperContext(options: WhisperContextOptions): WhisperContext;
  transcribe(
    context: WhisperContext,
    options: TranscribeOptions,
    callback: (error: Error | null, result?: TranscribeResult) => void,
  ): void;
}

// El paquete declara `exports.import` -> dist/index.mjs, que no existe en el
// tarball. `createRequire` usa la condición CJS y resuelve dist/index.js.
const require = createRequire(import.meta.url);

const MIN_SAMPLES = 512;

/**
 * Whisper sobre PCM segmentado por VAD. La entrada es 48 kHz estéreo s16le
 * (la misma que consume el agente nativo) y se convierte a 16 kHz mono f32.
 *
 * whisper-cpp-node carga su binario nativo de forma diferida: los errores de
 * plataforma o de modelo se informan por `onError` en el primer enunciado.
 */
export function createStt(options: SttOptions): Stt {
  const language = options.language ?? 'es';
  const useGpu = options.useGpu ?? true;
  const minSamples = Math.floor(((options.minUtteranceMs ?? 200) * 16_000) / 1000);

  let capturing = false;
  let pieces: Float32Array[] = [];
  let samples = 0;

  let whisper: WhisperModule | undefined;
  let context: WhisperContext | undefined;
  let queue: Promise<void> = Promise.resolve();

  // La carga nativa es diferida: en plataformas sin binario (Linux) el error
  // se informa por `onError` en el primer enunciado.
  const ensureContext = async (): Promise<{ mod: WhisperModule; ctx: WhisperContext }> => {
    if (!whisper) {
      whisper = require('whisper-cpp-node') as WhisperModule;
    }
    if (!context) {
      context = whisper.createWhisperContext({
        model: options.modelPath,
        use_gpu: useGpu,
        no_prints: true,
      });
    }
    return { mod: whisper, ctx: context };
  };

  const enqueue = (pcm: Float32Array) => {
    queue = queue.then(async () => {
      try {
        const { mod, ctx } = await ensureContext();
        const text = await new Promise<string>((resolve, reject) => {
          mod.transcribe(
            ctx,
            {
              pcmf32: pcm,
              language,
              on_new_segment: (segment) => {
                const partial = segment.text.trim();
                if (partial) options.onPartial?.(partial);
              },
            },
            (err, result) => {
              if (err) {
                reject(err);
                return;
              }
              const segments = result?.segments ?? [];
              resolve(
                segments
                  .map((segment) => segment.text.trim())
                  .filter(Boolean)
                  .join(' '),
              );
            },
          );
        });

        const clean = text.trim();
        if (clean) options.onUtterance(clean);
      } catch (error) {
        options.onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    });
  };

  return {
    pushPcm(frame) {
      if (!capturing) return;
      const mono = frameTo16kMono(frame);
      if (mono.length === 0) return;
      pieces.push(mono);
      samples += mono.length;
    },

    beginUtterance() {
      capturing = true;
      pieces = [];
      samples = 0;
    },

    endUtterance() {
      if (!capturing) return;
      capturing = false;

      if (samples < Math.max(minSamples, MIN_SAMPLES)) {
        pieces = [];
        samples = 0;
        return;
      }

      const pcm = new Float32Array(samples);
      let offset = 0;
      for (const piece of pieces) {
        pcm.set(piece, offset);
        offset += piece.length;
      }
      pieces = [];
      samples = 0;

      enqueue(pcm);
    },

    close() {
      if (context) {
        try {
          context.free();
        } catch {
          // El contexto ya estaba liberado.
        }
        context = undefined;
      }
    },
  };
}

/** 48 kHz estéreo s16le -> 16 kHz mono f32 (-1..1). */
function frameTo16kMono(frame: Buffer): Float32Array {
  const stereoFrames = Math.floor(frame.length / 4);
  const out = new Float32Array(Math.floor(stereoFrames / 3));

  let sum = 0;
  let count = 0;
  let index = 0;

  for (let i = 0; i < stereoFrames; i++) {
    const left = frame.readInt16LE(i * 4) / 32768;
    const right = frame.readInt16LE(i * 4 + 2) / 32768;
    sum += (left + right) / 2;
    count++;
    if (count === 3) {
      out[index++] = sum / 3;
      sum = 0;
      count = 0;
    }
  }

  return out.subarray(0, index);
}
