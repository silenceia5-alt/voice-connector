import 'dotenv/config';
import readline from 'node:readline';
import { createRemoteWorker } from './agents/http-worker.js';
import { createOrchestrator, type Agent } from './orchestrator.js';
import { createRoutingAgent } from './router.js';
import { createVad, type Vad } from './voice/vad.js';
import { createStt } from './voice/stt.js';
import { createTts, type Tts } from './voice/tts.js';

const TEXT_MODE = process.env.TEXT_MODE === '1';

function envBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return !['0', 'false', 'no', 'off'].includes(value.toLowerCase());
}

function envNumber(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

async function runTextMode(agent: Agent): Promise<void> {
  const tts = createTts({
    locale: process.env.TTS_LOCALE || 'es',
    playSegment: (text) => {
      console.log(`[speak] ${text}`);
    },
    onError: (error) => console.error(`[tts:error] ${error.message}`),
  });

  const orchestrator = createOrchestrator({ agent, tts });
  console.log('Voice connector en modo texto. Escribe una instrucción por línea.');

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      const text = line.trim();
      if (!text) continue;
      if (text === '/exit' || text === '/quit') break;
      await orchestrator.onUserSpeech(text);
    }
  } finally {
    rl.close();
    tts.close();
    await agent.close?.();
  }
}

async function runVoiceMode(agent: Agent): Promise<void> {
  let vad: Vad | undefined;
  let tts: Tts | undefined;
  let orchestrator: ReturnType<typeof createOrchestrator> | undefined;

  const stt = createStt({
    modelPath: process.env.WHISPER_MODEL || './models/ggml-base.bin',
    language: process.env.STT_LANGUAGE || 'es',
    useGpu: envBool(process.env.WHISPER_GPU, true),
    onPartial: (text) => console.log(`[stt:parcial] ${text}`),
    onUtterance: (text) => {
      void orchestrator?.onUserSpeech(text);
    },
    onError: (error) => console.error(`[stt:error] ${error.message}`),
  });

  tts = createTts({
    locale: process.env.TTS_LOCALE || 'es',
    playSegment: async (text, replyId) => {
      await vad?.speakText(text, replyId);
    },
    flushPlayback: async () => {
      await vad?.flushTts();
    },
    onError: (error) => console.error(`[tts:error] ${error.message}`),
  });

  orchestrator = createOrchestrator({ agent, tts });

  vad = await createVad({
    onPcm: (frame) => stt.pushPcm(frame),
    onSpeechStart: () => {
      // Barge-in: corta el TTS y abre un enunciado nuevo para STT.
      orchestrator?.onSpeechStart();
      stt.beginUtterance();
    },
    onSpeechEnd: () => stt.endUtterance(),
    onBargeIn: () => tts?.interrupt('barge-in'),
    onError: (error) => console.error(`[vad:error] ${error.message}`),
    ttsProvider: process.env.TTS_PROVIDER || 'mock',
    ttsVoice: process.env.TTS_VOICE || undefined,
    ttsModel: process.env.TTS_MODEL || undefined,
    ttsApiKey: process.env.TTS_API_KEY || undefined,
    silenceMs: envNumber(process.env.VAD_SILENCE_MS),
    silenceRms: envNumber(process.env.VAD_SILENCE_RMS),
  });

  let stopping = false;
  const shutdown = async (reason: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`\nCerrando (${reason})...`);
    await vad?.stop();
    tts?.close();
    stt.close();
    await agent.close?.();
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT').then(() => process.exit(0));
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM').then(() => process.exit(0));
  });

  console.log('Voice connector listo.');
  console.log('Escucha PCM 48 kHz estéreo s16le por stdin (20 ms por frame).');
  console.log('Ejemplo: ffmpeg -f avfoundation -i ":0" -f s16le -ar 48000 -ac 2 - | npm start');

  await vad.start();
  await shutdown('fin de la entrada');
}

async function main() {
  // Modo voz/texto en vivo (endpoint 1): charla local y delegación HTTP en el
  // endpoint 2 (agente de código). Arranca antes `npm run worker` o `npm run demo`.
  const worker = createRemoteWorker();
  const agent = createRoutingAgent(worker, (route) => {
    console.log(
      route === 'worker' ? `[router] delega en ${worker.url}` : '[router] responde en el voice bot',
    );
  });
  console.log(`Endpoint de agente: ${worker.url}`);

  if (TEXT_MODE) {
    await runTextMode(agent);
    return;
  }

  await runVoiceMode(agent);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
