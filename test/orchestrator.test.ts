import test from 'node:test';
import assert from 'node:assert/strict';
import { chatReply, routeInstruction } from '../src/router.js';
import { createOrchestrator, type Agent, type Speaker } from '../src/orchestrator.js';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('router: charla local y delegación al agente de código', () => {
  assert.equal(routeInstruction('Hola, qué tal'), 'chat');
  assert.equal(routeInstruction('¿Qué puedes hacer?'), 'chat');
  assert.equal(routeInstruction('Gracias'), 'chat');
  assert.equal(routeInstruction('Crea un archivo saludo.ts que imprima hola'), 'worker');
  assert.equal(routeInstruction('implementa una API en Python'), 'worker');
  assert.equal(routeInstruction('revisa el repo y arregla el bug'), 'worker');
  // Por defecto se delega: no se pierden instrucciones de código dichas con otras palabras.
  assert.equal(routeInstruction('hazlo con tal configuración rara'), 'worker');
});

test('router: respuestas locales de charla', () => {
  assert.match(chatReply('Hola'), /Hola/);
  assert.match(chatReply('¿Qué puedes hacer?'), /agente de código/);
  assert.match(chatReply('Gracias'), /De nada/);
  assert.match(chatReply('Adios'), /Hasta luego/);
});

test('orchestrator: una nueva intervención aborta el turno en curso (barge-in)', async () => {
  const interrupts: string[] = [];
  const spoken: string[] = [];
  let firstSignal: AbortSignal | undefined;

  const agent: Agent = {
    async send(text, hooks) {
      if (text === 'primero') {
        firstSignal = hooks?.signal;
        await new Promise<void>((resolve, reject) => {
          hooks?.signal?.addEventListener(
            'abort',
            () => reject(new Error('turno abortado')),
            { once: true },
          );
          setTimeout(resolve, 5000);
        });
        return 'respuesta primero';
      }
      return 'respuesta segundo';
    },
  };

  const tts: Speaker = {
    async speak(text) {
      spoken.push(text);
    },
    interrupt(reason) {
      interrupts.push(reason);
    },
    get speaking() {
      return false;
    },
    close() {},
  };

  const orchestrator = createOrchestrator({ agent, tts });
  const first = orchestrator.onUserSpeech('primero');
  await wait(50);
  const second = orchestrator.onUserSpeech('segundo');

  await Promise.all([first, second]);

  assert.equal(firstSignal?.aborted, true, 'el primer turno debe abortarse');
  assert.equal(interrupts.filter((reason) => reason === 'barge-in').length >= 2, true);
  assert.equal(spoken.at(-1), 'respuesta segundo');
});
