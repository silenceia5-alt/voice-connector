#!/usr/bin/env node
import 'dotenv/config';
import { createAgentFromEnv } from './agents/index.js';
import { startVoiceServer } from './server/voice-server.js';
import { startWorkerServer } from './server/worker-server.js';

/** Arranca los dos endpoints del demo en un solo proceso. */
async function main() {
  const agentName = (process.env.AGENT ?? 'demo').toLowerCase();
  const agent = await createAgentFromEnv(agentName);

  const worker = await startWorkerServer({ agent, agentName });
  const workerUrl = `${worker.url}/worker`;
  const voice = await startVoiceServer({ workerUrl });

  console.log(`Endpoint 2 · agente de código (${agentName}) en ${worker.url}  →  POST /worker`);
  console.log(`Endpoint 1 · voice bot en ${voice.url}  →  POST /voice`);
  console.log(`Demo web: ${voice.url}/`);
  console.log(`El endpoint 1 delega las instrucciones de código en ${workerUrl}`);

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`\nCerrando (${signal})...`);
    await voice.close();
    await worker.close();
    await agent.close?.();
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
