import 'dotenv/config';
import { createAgentFromEnv } from './agents/index.js';
import { startWorkerServer } from './server/worker-server.js';

/** Endpoint 2: agente de código por HTTP. */
async function main() {
  const agentName = (process.env.AGENT ?? 'demo').toLowerCase();
  const agent = await createAgentFromEnv(agentName);
  const worker = await startWorkerServer({ agent, agentName });

  console.log(`Endpoint 2 · agente de código (${agentName}) en ${worker.url}`);
  console.log('POST /worker con {"instruction":"..."}');

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`\nCerrando (${signal})...`);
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
