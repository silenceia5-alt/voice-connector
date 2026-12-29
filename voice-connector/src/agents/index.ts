import type { Agent } from '../orchestrator.js';
import { createDemoAgent } from './demo.js';
import { createFreebuffAgent } from './freebuff.js';
import { createKiloAgent } from './kilo.js';
import { createOpenCodeAgent } from './opencode.js';

export type LocalAgent = Agent & { close?(): Promise<void> };

/** Crea el agente local que usa el endpoint 2 (worker) o el servidor MCP. */
export async function createAgentFromEnv(
  name?: string,
  log: (message: string) => void = (message) => console.log(message),
): Promise<LocalAgent> {
  const agentName = (name ?? process.env.AGENT ?? 'kilo').toLowerCase();
  if (agentName === 'kilo' || agentName === 'kilocode') {
    return createKiloAgent({ log });
  }
  if (agentName === 'demo') return createDemoAgent();
  if (agentName === 'opencode') return createOpenCodeAgent();
  if (agentName === 'freebuff') {
    return createFreebuffAgent({ log });
  }
  throw new Error(
    `AGENT desconocido: ${agentName} (usa 'kilo', 'demo', 'opencode' o 'freebuff')`,
  );
}
