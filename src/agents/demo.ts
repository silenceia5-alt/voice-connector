import { setTimeout as sleep } from 'node:timers/promises';
import type { Agent, AgentHooks } from '../orchestrator.js';

export interface DemoAgentOptions {
  /** Retardo total para simular el trabajo del agente. */
  delayMs?: number;
}

const PROGRESS_STEPS = ['Entendiendo la instrucción.', 'Trabajando en el cambio.'];

/** Agente de código simulado para el demo, sin OpenCode ni Freebuff. */
export function createDemoAgent(options: DemoAgentOptions = {}): Agent {
  const delayMs = options.delayMs ?? Number(process.env.DEMO_DELAY_MS ?? 700);

  return {
    async send(text: string, hooks?: AgentHooks): Promise<string> {
      const instruction = text.trim();
      const signal = hooks?.signal;
      const pause = (ms: number) => (signal ? sleep(ms, undefined, { signal }) : sleep(ms));

      const total = Math.max(0, delayMs);
      if (total > 0) {
        const stepDelay = total / (PROGRESS_STEPS.length + 1);
        for (const step of PROGRESS_STEPS) {
          await pause(stepDelay);
          hooks?.onProgress?.(step);
        }
        await pause(stepDelay);
      }
      return `Modo demo. Simulé la instrucción: ${instruction}`;
    },
  };
}
