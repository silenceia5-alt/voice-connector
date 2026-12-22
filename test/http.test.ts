import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoAgent } from '../src/agents/demo.js';
import { startVoiceServer } from '../src/server/voice-server.js';
import { startWorkerServer } from '../src/server/worker-server.js';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function setup(delayMs: number) {
  const agent = createDemoAgent({ delayMs });
  const worker = await startWorkerServer({ agent, agentName: 'demo', port: 0, host: '127.0.0.1' });
  const voice = await startVoiceServer({
    workerUrl: `${worker.url}/worker`,
    port: 0,
    host: '127.0.0.1',
  });
  return {
    agent,
    worker,
    voice,
    async close() {
      await voice.close();
      await worker.close();
      await agent.close?.();
    },
  };
}

test('voice: delega una instrucción de código y transmite progreso y resultado', async (t) => {
  const server = await setup(600);
  t.after(() => server.close());

  const response = await fetch(`${server.voice.url}/voice`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Crea un archivo saludo.ts que imprima hola' }),
  });
  assert.equal(response.status, 200);
  const text = await response.text();

  assert.match(text, /"type":"route"/);
  assert.match(text, /"type":"progress"/);
  assert.match(text, /"type":"result"/);
  assert.match(text, /Modo demo/);
});

test('voice: una nueva instrucción interrumpe el turno en curso (barge-in)', async (t) => {
  const server = await setup(5000);
  t.after(() => server.close());

  const first = fetch(`${server.voice.url}/voice`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Crea un archivo muy grande con mucho código' }),
  }).then((response) => response.text());

  await wait(600);

  const second = await fetch(`${server.voice.url}/voice`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Hola, sigue' }),
  });
  const secondText = await second.text();
  const firstText = await first;

  assert.match(secondText, /"route":"chat"/);
  assert.doesNotMatch(firstText, /"type":"result"/);
});

test('voice: la cancelación explícita aborta el turno', async (t) => {
  const server = await setup(5000);
  t.after(() => server.close());

  const response = await fetch(`${server.voice.url}/voice`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Crea un archivo grande' }),
  });
  assert.ok(response.body);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  const firstChunk = decoder.decode((await reader.read()).value, { stream: true });
  const turnId = JSON.parse(firstChunk.split('\n')[0]) as { turnId: string };

  const cancelled = await fetch(`${server.voice.url}/voice/cancel`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ turnId: turnId.turnId }),
  });
  assert.equal((await cancelled.json()).cancelled, 1);

  const rest: string[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    rest.push(decoder.decode(value, { stream: true }));
  }
  const all = firstChunk + rest.join('');

  assert.doesNotMatch(all, /"type":"result"/);
});
