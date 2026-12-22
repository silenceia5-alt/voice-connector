import 'dotenv/config';
import { startVoiceServer } from './server/voice-server.js';

/** Endpoint 1: voice bot por HTTP (y página de demo). */
async function main() {
  const voice = await startVoiceServer();
  const workerUrl = process.env.WORKER_URL ?? 'http://127.0.0.1:3001/worker';

  console.log(`Endpoint 1 · voice bot en ${voice.url}`);
  console.log(`Demo web: ${voice.url}/`);
  console.log(`Delega las instrucciones de código en ${workerUrl}`);

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`\nCerrando (${signal})...`);
    await voice.close();
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT').then(() => process.exit(0));
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM').then(() => process.exit(0));
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
