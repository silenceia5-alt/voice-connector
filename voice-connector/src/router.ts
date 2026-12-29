import type { Agent, AgentHooks } from './orchestrator.js';

export type Route = 'chat' | 'worker';

const CODE_KEYWORDS = new RegExp(
  '\\b(' +
    [
      'codigo',
      'programa',
      'programar',
      'programacion',
      'script',
      'archivo',
      'archivos',
      'fichero',
      'ficheros',
      'carpeta',
      'carpetas',
      'directorio',
      'funcion',
      'funciones',
      'metodo',
      'metodos',
      'clase',
      'clases',
      'componente',
      'componentes',
      'modulo',
      'modulos',
      'bug',
      'bugs',
      'error',
      'errores',
      'arregla',
      'arreglar',
      'corrige',
      'corregir',
      'implementa',
      'implementar',
      'refactoriza',
      'refactorizar',
      'compila',
      'compilar',
      'ejecuta',
      'ejecutar',
      'test',
      'tests',
      'prueba',
      'pruebas',
      'commit',
      'git',
      'repo',
      'repositorio',
      'proyecto',
      'npm',
      'node',
      'typescript',
      'javascript',
      'python',
      'react',
      'html',
      'css',
      'api',
      'endpoint',
      'dependencia',
      'instala',
      'instalar',
      'borra',
      'borrar',
      'elimina',
      'eliminar',
      'renombra',
      'renombrar',
      'modifica',
      'modificar',
      'edita',
      'editar',
      'crea',
      'crear',
      'escribe',
      'escribir',
      'lee',
      'abre',
      'revisa',
      'analiza',
      'deploy',
      'build',
      'fix',
      'code',
      'file',
      'create',
      'write',
      'run',
    ].join('|') +
    ')\\b',
);

const GREETING = /^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|que tal)\b/;
const THANKS = /\b(gracias|te agradezco)\b/;
const GOODBYE = /\b(adios|chau|chao|hasta luego|hasta pronto|nos vemos)\b/;
const IDENTITY = /\b(quien eres|como te llamas|que eres)\b/;
const CAPABILITIES = /\b(que puedes hacer|que sabes hacer|para que sirves|en que me puedes ayudar|ayuda)\b/;

/**
 * Decide si la instrucción se responde en el voice bot (charla) o se delega
 * en el endpoint 2 (agente de código).
 *
 * Palabras de programación -> worker. Charla corta -> chat. Por defecto se
 * delega, para no bloquear instrucciones de código dichas con otras palabras.
 */
export function routeInstruction(text: string): Route {
  const normalized = normalize(text);
  if (!normalized) return 'chat';
  if (CODE_KEYWORDS.test(normalized)) return 'worker';
  if (IDENTITY.test(normalized) || CAPABILITIES.test(normalized)) return 'chat';
  if (GOODBYE.test(normalized) || THANKS.test(normalized)) return 'chat';
  if (GREETING.test(normalized)) return 'chat';
  return 'worker';
}

/** Respuesta corta para charla que no requiere al agente de código. */
export function chatReply(text: string): string {
  const normalized = normalize(text);
  if (CAPABILITIES.test(normalized) || IDENTITY.test(normalized)) {
    return 'Soy un voice bot conectado a un agente de código. Converso contigo y, cuando me pides algo de programación, le paso la instrucción al agente.';
  }
  if (GOODBYE.test(normalized)) return 'Hasta luego.';
  if (THANKS.test(normalized)) return 'De nada. ¿Necesitas algo más?';
  if (GREETING.test(normalized)) return 'Hola. Te escucho. ¿Qué quieres programar?';
  return 'Entendido. ¿Quieres que se lo pida al agente de código?';
}

/** Agente para el modo voz: charla local y delegación en el worker. */
export function createRoutingAgent(
  worker: Agent,
  onRoute?: (route: Route, text: string) => void,
): Agent {
  return {
    async send(text: string, hooks?: AgentHooks): Promise<string> {
      const route = routeInstruction(text);
      onRoute?.(route, text);
      if (route === 'chat') return chatReply(text);
      return worker.send(text, hooks);
    },
  };
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!.,;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
