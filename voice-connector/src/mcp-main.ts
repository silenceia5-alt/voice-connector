#!/usr/bin/env node
import 'dotenv/config';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createAgentFromEnv, type LocalAgent } from './agents/index.js';
import { createVoiceBridge } from './bridge/voice-bridge.js';
import { createVoiceMcpServer } from './mcp-server.js';
import type { Agent } from './orchestrator.js';

/**
 * Servidor MCP (stdio) de voice-connector.
 *
 * Expone `voice_listen` y `voice_say` para el modo voz en vivo conectado al
 * entorno del agente, y `voice_ask` para delegar en el agente de código
 * configurado. La interfaz de voz es una app web local que se abre sola en la
 * primera llamada a voice_listen.
 */
async function main(): Promise<void> {
  // stdout es el canal del protocolo MCP: los logs van solo a stderr.
  const log = (message: string) => console.error(message);
  const agentName = (process.env.AGENT ?? 'kilo').toLowerCase();

  // El agente local se crea solo si se usa `voice_ask`; el modo voz en vivo no
  // depende de que Kilo/OpenCode/Freebuff estén disponibles.
  let agentPromise: Promise<LocalAgent> | undefined;
  const loadAgent = (): Promise<LocalAgent> =>
    (agentPromise ??= createAgentFromEnv(agentName, log));
  const agent: Agent = {
    send: async (text, hooks) => (await loadAgent()).send(text, hooks),
    close: async () => {
      if (!agentPromise) return;
      const loaded = await agentPromise.catch(() => undefined);
      await loaded?.close?.();
    },
  };

  const bridge = createVoiceBridge({ log });
  const server = createVoiceMcpServer({ agent, agentName, bridge, log });

  await server.connect(new StdioServerTransport());
  log(`voice-connector MCP listo por stdio (agente de voice_ask: ${agentName})`);

  let stopping = false;
  const shutdown = async (reason: string) => {
    if (stopping) return;
    stopping = true;
    log(`Cerrando (${reason})...`);
    await server.close().catch(() => {});
    await bridge.close().catch(() => {});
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
