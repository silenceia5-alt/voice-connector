import {
  JsVoiceAgent,
  type JsSpeechEvent,
  type JsSttVendor,
  type JsTtsVendor,
} from '@node-webrtc-rust/bindings';
import { LocalAudioTrack } from '@node-webrtc-rust/sdk';

export interface VadOptions {
  /** Se llama cuando el VAD nativo detecta inicio de habla. */
  onSpeechStart?: () => void;
  /** Se llama cuando hay silencio suficiente después del habla. */
  onSpeechEnd?: () => void;
  /** Se llama cuando el SDK detecta barge-in mientras el agente habla. */
  onBargeIn?: () => void;
  /** Recibe el PCM del enunciado (incluido el pre-roll) para STT. */
  onPcm?: (frame: Buffer) => void;
  onError?: (error: Error) => void;
  /** PCM de entrada: 48 kHz, estéreo, s16le. Por defecto, stdin. */
  input?: AsyncIterable<Buffer | Uint8Array | string>;
  ttsProvider?: string;
  ttsVoice?: string;
  ttsModel?: string;
  ttsApiKey?: string;
  /** Silencio (ms) que cierra el enunciado. */
  silenceMs?: number;
  /** RMS (0..1) por debajo del cual un frame cuenta como silencio. */
  silenceRms?: number;
}

export interface Vad {
  /** Agente nativo del SDK (VAD + barge-in + salida TTS). */
  readonly native: JsVoiceAgent;
  /** Lee PCM hasta que la entrada se cierra. */
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Encola texto en el TTS del SDK (no bloqueante). */
  speakText(text: string, replyId?: string): Promise<void>;
  /** Corta el audio TTS pendiente. */
  flushTts(): Promise<void>;
}

const FRAME_BYTES = 3840; // 20 ms de PCM 48 kHz estéreo s16le
const FRAME_MS = 20;
const PREROLL_FRAMES = 15; // 300 ms antes del inicio de habla

export async function createVad(options: VadOptions = {}): Promise<Vad> {
  const silenceMs = options.silenceMs ?? 700;
  const silenceRms = options.silenceRms ?? 0.01;
  const ttsProvider = options.ttsProvider ?? 'mock';

  const native = new JsVoiceAgent({
    vad: {
      enabled: true,
      provider: 'energy',
      bargeIn: {
        enabled: true,
        useVad: true,
        // Nuestro TTS (vocal-stack) hace el flush; el SDK solo avisa `barge_in`.
        flushTts: false,
        requireSttPartial: false,
      },
    },
    // El SDK necesita STT activo para emitir el ciclo de vida del habla y el
    // barge-in. La transcripción real la hace whisper-cpp-node.
    stt: { provider: 'mock' as JsSttVendor },
    tts: {
      provider: ttsProvider as JsTtsVendor,
      ...(options.ttsModel ? { model: options.ttsModel } : {}),
      ...(options.ttsVoice ? { voice: options.ttsVoice } : {}),
      ...(options.ttsApiKey ? { apiKey: options.ttsApiKey } : {}),
    },
  });

  const outbound = new LocalAudioTrack('voice-out', `session-${Date.now()}`);
  await native.attach(outbound.native);
  await native.start();

  let running = true;
  let speechActive = false;
  let silentFor = 0;
  const preroll: Buffer[] = [];

  const handleEvent = (event: JsSpeechEvent) => {
    switch (event.eventType) {
      case 'vad_triggered':
        if (!speechActive) {
          speechActive = true;
          silentFor = 0;
          options.onSpeechStart?.();
          for (const frame of preroll.splice(0)) options.onPcm?.(frame);
        }
        break;
      case 'barge_in':
        options.onBargeIn?.();
        break;
      case 'error':
        options.onError?.(new Error(event.error ?? 'error del agente de voz'));
        break;
      default:
        break;
    }
  };

  const pump = (async () => {
    while (running) {
      const event = await native.nextSpeechEvent();
      if (!event) break;
      handleEvent(event);
    }
  })().catch((error: unknown) => {
    if (running) options.onError?.(toError(error));
  });

  const processFrame = async (frame: Buffer) => {
    if (running) await native.processInboundPcm(frame, FRAME_MS);

    if (speechActive) {
      options.onPcm?.(frame);
      if (frameRms(frame) < silenceRms) silentFor += FRAME_MS;
      else silentFor = 0;

      if (silentFor >= silenceMs) {
        speechActive = false;
        silentFor = 0;
        options.onSpeechEnd?.();
      }
      return;
    }

    preroll.push(frame);
    if (preroll.length > PREROLL_FRAMES) preroll.shift();
  };

  let stopping: Promise<void> | undefined;

  return {
    native,

    async start() {
      const input = options.input ?? process.stdin;
      let pending: Buffer = Buffer.alloc(0);

      for await (const chunk of input) {
        if (!running) break;
        const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        pending = pending.length === 0 ? data : Buffer.concat([pending, data]);

        while (pending.length >= FRAME_BYTES) {
          const frame = Buffer.from(pending.subarray(0, FRAME_BYTES));
          pending = pending.subarray(FRAME_BYTES);
          await processFrame(frame);
        }
      }

      // Deja drenar los últimos eventos del VAD antes de salir.
      await new Promise((resolve) => setTimeout(resolve, 100));
    },

    stop() {
      if (stopping) return stopping;
      stopping = (async () => {
        running = false;
        try {
          await native.stop();
        } catch {
          // El agente ya estaba detenido.
        }
        await Promise.race([pump, new Promise((resolve) => setTimeout(resolve, 500))]);
      })();
      return stopping;
    },

    async speakText(text: string, replyId?: string) {
      if (!running) return;
      await native.sendTextToTts(text, true, true, replyId);
    },

    async flushTts() {
      if (!running) return;
      try {
        await native.flushTts();
      } catch {
        // No había TTS activo.
      }
    },
  };
}

function frameRms(frame: Buffer): number {
  const samples = Math.floor(frame.length / 2);
  if (samples === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const value = frame.readInt16LE(i * 2) / 32768;
    sum += value * value;
  }
  return Math.sqrt(sum / samples);
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
