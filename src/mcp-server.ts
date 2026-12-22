import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { isAbortError } from './abort.js';
import type { Agent } from './orchestrator.js';
import { createRoutingAgent, type Route } from './router.js';

export interface VoiceMcpServerOptions {
  agent: Agent;
  agentName: string;
  log?: (message: string) => void;
}

const AskInputSchema = z
  .object({
    text: z
      .string()
      .trim()
      .min(1, 'La instrucción no puede estar vacía')
      .max(4000, 'La instrucción es demasiado larga (máximo 4000 caracteres)')
      .describe(
        'Instrucción en lenguaje natural. Ejemplo: "Crea un archivo saludo.ts que imprima hola".',
      ),
  })
  .strict();

const AskOutputSchema = z.object({
  route: z.enum(['chat', 'worker']),
  delegated: z.boolean(),
  reply: z.string(),
});

/**
 * Servidor MCP de voice-connector. Expone el voice bot como herramienta:
 * charla local o delegación en el agente de código configurado.
 *
 * El progreso del agente se envía con `notifications/progress` y la
 * cancelación del cliente MCP (barge-in) aborta el trabajo en curso.
 */
export function createVoiceMcpServer(options: VoiceMcpServerOptions): McpServer {
  const log = options.log ?? (() => {});
  const server = new McpServer({ name: 'voice-connector', version: '0.1.0' });

  server.registerTool(
    'voice_ask',
    {
      title: 'Hablar con el voice bot',
      description: `Envía una instrucción en lenguaje natural al voice bot y devuelve su respuesta.
Si la instrucción es charla, responde el voice bot; si pide programación, se delega en el agente de código configurado (${options.agentName}) y se devuelve su resultado.
Mientras el agente trabaja se envían notificaciones de progreso. Si el cliente cancela la petición, se aborta el trabajo en curso (barge-in).`,
      inputSchema: AskInputSchema,
      outputSchema: AskOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ text }, extra) => {
      log(`[mcp] voice_ask: ${text}`);

      let route: Route = 'worker';
      const routing = createRoutingAgent(options.agent, (value) => {
        route = value;
      });

      const progressToken = extra._meta?.progressToken;
      let progressCount = 0;
      const onProgress = (progress: string) => {
        const message = progress.trim();
        if (!message || progressToken === undefined) return;
        progressCount += 1;
        log(`[mcp:progress] ${message}`);
        void extra
          .sendNotification({
            method: 'notifications/progress',
            params: { progressToken, progress: progressCount, message },
          })
          .catch(() => {});
      };

      try {
        const reply = await routing.send(text, { signal: extra.signal, onProgress });
        const clean = reply.trim() || 'Listo.';
        const output = { route, delegated: route === 'worker', reply: clean };
        log(`[mcp] respuesta (${route}) en ${clean.length} caracteres`);
        return {
          content: [{ type: 'text', text: clean }],
          structuredContent: output,
        };
      } catch (error) {
        if (extra.signal.aborted || isAbortError(error)) {
          log('[mcp] solicitud cancelada (barge-in)');
          return {
            content: [{ type: 'text', text: 'Solicitud cancelada.' }],
            isError: true,
          };
        }
        const message = error instanceof Error ? error.message : String(error);
        log(`[mcp:error] ${message}`);
        return {
          content: [{ type: 'text', text: `Error: ${message}` }],
          isError: true,
        };
      }
    },
  );

  return server;
}
