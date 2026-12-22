#!/usr/bin/env node
import 'dotenv/config';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createAgentFromEnv } from './agents/index.js';
import { createVoiceMcpServer } from './mcp-server.js';

/** Servidor MCP (stdio) de voice-connector: expone el voice bot como herramienta. */
async function main(): Promise<void> {
  // stdout es el canal del protocolo MCP: los logs van solo a stderr.
  const log = (message: string) => console.error(message);
  const agentName = (process.env.AGENT ?? 'demo').toLowerCase();
  const agent = await createAgentFromEnv(agentName, log);
  const server = createVoiceMcpServer({ agent, agentName, log });

  await server.connect(new StdioServerTransport());
  log(`voice-connector MCP listo por stdio (agente: ${agentName})`);

  let stopping = false;
  const shutdown = async (reason: string) => {
    if (stopping) return;
    stopping = true;
    log(`Cerrando (${reason})...`);
    await server.close().catch(() => {});
    await agent.close?.();
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT').then(() => process.exit(0));
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM').then(() => process.exit(0));
  });
  process.stdin.once('end', () => {
    void shutdown('stdin cerrado').then(() => process.exit(0));
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
