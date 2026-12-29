import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { isAbortError } from './abort.js';
import type { SavedAttachment } from './attachments.js';
import type { VoiceBridge } from './bridge/voice-bridge.js';
import type { Agent } from './orchestrator.js';
import { createRoutingAgent, type Route } from './router.js';

export interface VoiceMcpServerOptions {
  agent: Agent;
  agentName: string;
  bridge: VoiceBridge;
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

const SavedAttachmentSchema = z.object({
  name: z.string(),
  path: z.string(),
  mime: z.string(),
  bytes: z.number(),
});

const ListenInputSchema = z
  .object({
    say: z
      .string()
      .trim()
      .max(4000, 'El texto para hablar es demasiado largo (máximo 4000 caracteres)')
      .optional()
      .describe(
        'Texto que la interfaz dice en voz alta antes de escuchar. Pasa aquí tu respuesta al usuario.',
      ),
    waitSeconds: z
      .number()
      .int()
      .min(5)
      .max(600)
      .optional()
      .describe('Tiempo máximo de espera de una frase del usuario. Por defecto 120 segundos.'),
  })
  .strict();

const ListenOutputSchema = z.object({
  transcript: z.string(),
  attachments: z.array(SavedAttachmentSchema),
  timeout: z.boolean(),
});

const SayInputSchema = z
  .object({
    text: z
      .string()
      .trim()
      .min(1, 'El texto no puede estar vacío')
      .max(4000, 'El texto es demasiado largo (máximo 4000 caracteres)')
      .describe('Texto que la interfaz de voz debe leer en voz alta.'),
  })
  .strict();

const SayOutputSchema = z.object({
  delivered: z.number(),
  url: z.string(),
});

/**
 * Servidor MCP de voice-connector.
 *
 * - `voice_listen` / `voice_say`: puente de voz en vivo conectado a este entorno.
 *   La interfaz se abre sola en el navegador (app instalable) y pide micrófono y
 *   altavoz al cargar. Las frases del usuario vuelven como resultado de la
 *   herramienta para que el agente (Buffy) trabaje en su entorno y responda.
 * - `voice_ask`: alternativa que delega la instrucción en el agente de código
 *   configurado (Kilo, OpenCode, Freebuff o demo).
 *
 * El progreso de `voice_ask` se envía con `notifications/progress` y la
 * cancelación del cliente MCP (barge-in) aborta el trabajo en curso.
 */
export function createVoiceMcpServer(options: VoiceMcpServerOptions): McpServer {
  const log = options.log ?? (() => {});
  const server = new McpServer({ name: 'voice-connector', version: '0.1.0' });

  server.registerTool(
    'voice_listen',
    {
      title: 'Modo voz en vivo: hablar y escuchar',
      description: `Modo voz en vivo. Abre la interfaz de voz como app en el navegador si aún no está abierta (pide permisos de micrófono y altavoz al cargar), dice \`say\` en voz alta si se indica y espera a que el usuario hable, escriba o adjunte archivos.
Devuelve la transcripción del usuario y sus adjuntos (contenido de texto e imágenes) para que trabajes en este entorno.
Para continuar la conversación por voz, responde y llama otra vez a voice_listen pasando tu respuesta en \`say\`.`,
      inputSchema: ListenInputSchema,
      outputSchema: ListenOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ say, waitSeconds }, extra) => {
      try {
        const url = await options.bridge.ensureStarted();
        const cleanSay = say?.trim() ?? '';
        if (cleanSay) {
          const connected = await options.bridge.waitForClient(12_000, extra.signal);
          if (!connected) log('[mcp] la interfaz de voz aún no está conectada');
          options.bridge.say(cleanSay);
          log(`[mcp] voice_listen dice: ${cleanSay.slice(0, 120)}`);
        }
        options.bridge.requestListen();

        const timeoutMs = waitSeconds
          ? waitSeconds * 1000
          : Number(process.env.VOICE_LISTEN_TIMEOUT_MS ?? 120_000);
        log(`[mcp] voice_listen escuchando (${Math.round(timeoutMs / 1000)} s) en ${url}/`);

        const utterance = await options.bridge.nextUtterance(timeoutMs, extra.signal);
        if (!utterance) {
          log('[mcp] voice_listen: sin respuesta del usuario');
          return {
            content: [
              {
                type: 'text',
                text: 'Sin respuesta del usuario en el tiempo de espera. La interfaz de voz sigue abierta; llama otra vez a voice_listen para seguir escuchando.',
              },
            ],
            structuredContent: { transcript: '', attachments: [], timeout: true },
          };
        }

        const attachments = utterance.attachments.map(({ name, path, mime, bytes }) => ({
          name,
          path,
          mime,
          bytes,
        }));
        const described = await describeAttachments(utterance.attachments);
        const transcript = utterance.transcript || '(sin texto; solo adjuntos)';
        const content: Array<
          { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
        > = [{ type: 'text', text: `${transcript}${described.text}` }];
        content.push(...described.images);

        log(
          `[mcp] voice_listen -> ${utterance.transcript.length} caracteres, ${attachments.length} adjuntos`,
        );
        return {
          content,
          structuredContent: { transcript: utterance.transcript, attachments, timeout: false },
        };
      } catch (error) {
        if (extra.signal.aborted || isAbortError(error)) {
          log('[mcp] voice_listen cancelado');
          return {
            content: [{ type: 'text', text: 'Escucha cancelada.' }],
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

  server.registerTool(
    'voice_say',
    {
      title: 'Modo voz en vivo: hablar',
      description: `Envía texto a la interfaz de voz para que lo lea en voz alta, sin esperar respuesta. Úsala para avisos o progreso breve mientras trabajas. Después llama a voice_listen para oír al usuario.`,
      inputSchema: SayInputSchema,
      outputSchema: SayOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ text }, extra) => {
      try {
        const url = await options.bridge.ensureStarted();
        const connected = await options.bridge.waitForClient(10_000, extra.signal);
        const delivered = connected ? options.bridge.say(text) : 0;
        log(`[mcp] voice_say (${delivered} clientes): ${text.slice(0, 120)}`);
        return {
          content: [
            {
              type: 'text',
              text:
                delivered > 0
                  ? 'Texto enviado a la interfaz de voz.'
                  : `La interfaz de voz no está conectada. Abre ${url}/ en el navegador.`,
            },
          ],
          structuredContent: { delivered, url },
        };
      } catch (error) {
        if (extra.signal.aborted || isAbortError(error)) {
          return { content: [{ type: 'text', text: 'Envío cancelado.' }], isError: true };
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

/** Añade al resultado el contenido legible de los adjuntos (texto e imágenes). */
async function describeAttachments(attachments: SavedAttachment[]): Promise<{
  text: string;
  images: Array<{ type: 'image'; data: string; mimeType: string }>;
}> {
  if (attachments.length === 0) return { text: '', images: [] };

  const lines: string[] = ['', '', 'Archivos adjuntos del usuario:'];
  const images: Array<{ type: 'image'; data: string; mimeType: string }> = [];
  let textBudget = 60_000;

  for (const item of attachments) {
    lines.push(`- ${item.name} (${item.mime}, ${item.bytes} bytes): ${item.path}`);
    if (item.mime.startsWith('image/')) {
      try {
        const data = await readFile(item.path);
        images.push({ type: 'image', data: data.toString('base64'), mimeType: item.mime });
      } catch {
        // Si el archivo ya no está, queda la ruta y el tamaño.
      }
      continue;
    }
    if (textBudget > 0 && isTextMime(item.mime)) {
      try {
        const content = await readFile(item.path, 'utf8');
        const cut = content.slice(0, Math.min(textBudget, 20_000));
        textBudget -= cut.length;
        lines.push(
          `Contenido de ${item.name}:`,
          '```',
          cut.length < content.length ? `${cut}\n…(recortado)` : cut,
          '```',
        );
      } catch {
        // Si el archivo ya no está, queda la ruta y el tamaño.
      }
    }
  }

  return { text: `\n${lines.join('\n')}`, images };
}

function isTextMime(mime: string): boolean {
  return (
    mime.startsWith('text/') ||
    ['application/json', 'application/xml', 'application/javascript', 'application/typescript'].includes(
      mime,
    )
  );
}
