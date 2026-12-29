import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createKiloAgent } from '../src/agents/kilo.js';

const FAKE_KILO = `#!/usr/bin/env node
import fs from 'node:fs';

const args = process.argv.slice(2);
const prompt = args[args.length - 1];
const sessionIndex = args.indexOf('--session');
const session = sessionIndex >= 0 ? args[sessionIndex + 1] : 'ses_prueba';

if (process.env.FAKE_KILO_LOG) {
  fs.appendFileSync(process.env.FAKE_KILO_LOG, JSON.stringify({ args, prompt }) + '\\n');
}

if (prompt.includes('espera')) {
  console.log(JSON.stringify({
    type: 'step_start',
    sessionID: session,
    part: { sessionID: session, messageID: 'm1', id: 'p0' },
  }));
  setInterval(() => {}, 1000);
  process.on('SIGTERM', () => process.exit(143));
} else {
  console.log(JSON.stringify({
    type: 'text',
    sessionID: session,
    part: { sessionID: session, messageID: 'm1', id: 'p1', type: 'text', text: 'Trabajando en ' + prompt },
  }));
  console.log(JSON.stringify({
    type: 'tool_use',
    sessionID: session,
    part: { sessionID: session, messageID: 'm1', id: 'p2', type: 'tool', tool: 'bash', state: { status: 'completed' } },
  }));
  console.log(JSON.stringify({
    type: 'text',
    sessionID: session,
    part: { sessionID: session, messageID: 'm2', id: 'p3', type: 'text', text: 'Hecho: ' + prompt },
  }));
}
`;

test('kilo: lee eventos JSON, emite progreso, reutiliza la sesión y aborta a tiempo', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'kilo-test-'));
  const fake = path.join(dir, 'fake-kilo.mjs');
  const logPath = path.join(dir, 'calls.log');
  await writeFile(fake, FAKE_KILO);
  await chmod(fake, 0o755);

  const previousLog = process.env.FAKE_KILO_LOG;
  process.env.FAKE_KILO_LOG = logPath;
  const agent = createKiloAgent({ command: fake, cwd: dir, autoApprove: true });

  try {
    const progress: string[] = [];
    const first = await agent.send('hola', {
      onProgress: (value) => progress.push(value),
    });

    assert.equal(first, 'Hecho: hola');
    assert.ok(progress.includes('Trabajando en hola'));
    assert.ok(progress.includes('Ejecutando un comando.'));
    assert.equal(agent.sessionId, 'ses_prueba');

    const second = await agent.send('sigue');
    assert.equal(second, 'Hecho: sigue');

    const calls = (await readFile(logPath, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { args: string[] });

    assert.equal(calls.length, 2);
    assert.ok(calls[0].args.includes('--format'));
    assert.ok(calls[0].args.includes('json'));
    assert.ok(calls[0].args.includes('--auto'));
    const dirIndex = calls[0].args.indexOf('--dir');
    assert.ok(dirIndex >= 0);
    assert.equal(calls[0].args[dirIndex + 1], dir);
    assert.ok(!calls[0].args.includes('--session'));
    const sessionIndex = calls[1].args.indexOf('--session');
    assert.ok(sessionIndex >= 0);
    assert.equal(calls[1].args[sessionIndex + 1], 'ses_prueba');

    const abort = new AbortController();
    const pending = agent.send('espera', { signal: abort.signal });
    setTimeout(() => abort.abort(), 150);
    await assert.rejects(pending, /barge-in/);
  } finally {
    await agent.close();
    if (previousLog === undefined) delete process.env.FAKE_KILO_LOG;
    else process.env.FAKE_KILO_LOG = previousLog;
    await rm(dir, { recursive: true, force: true });
  }
});
