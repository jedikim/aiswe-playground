import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../src/main.js', import.meta.url));

async function freePort() {
  const server = createServer().listen(0);
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

/** Starts src/main.js with this PASSWORD and ADMIN_PASSWORD (undefined: without one). Answers with its address and what it printed */
async function started(t, password, adminPassword) {
  const folder = await mkdtemp(join(tmpdir(), 'playground-'));
  const { PASSWORD, ADMIN_PASSWORD, ...env } = process.env;
  const port = await freePort();
  const child = spawn(process.execPath, [MAIN], {
    env: {
      ...env,
      PORT: String(port),
      DATA_FILE: join(folder, 'items.db'),
      ...(password === undefined ? {} : { PASSWORD: password }),
      ...(adminPassword === undefined ? {} : { ADMIN_PASSWORD: adminPassword }),
    },
  });
  t.after(async () => {
    if (child.exitCode === null && child.kill()) await once(child, 'exit');
    await rm(folder, { recursive: true });
  });
  // Apart: some versions of Node.js warn on stderr that SQLite is experimental
  const printed = { out: '', err: '' };
  child.stderr.on('data', (part) => (printed.err += part));
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (part) => {
      printed.out += part;
      if (printed.out.includes('\n')) resolve();
    });
    child.on('exit', () => reject(new Error(`It did not start: ${printed.err}`)));
  });
  return { home: `http://localhost:${port}`, printed };
}

test('without PASSWORD, or with an empty one, anybody can use the list', async (t) => {
  for (const password of [undefined, '']) {
    const { home } = await started(t, password);
    assert.equal((await fetch(`${home}/api/items`)).status, 200);
  }
});

test('PASSWORD is what has to be entered, and it is not printed', async (t) => {
  const { home, printed } = await started(t, 'made-up horse');
  assert.equal((await fetch(`${home}/api/items`)).status, 401);
  const login = (password) => fetch(`${home}/api/login`, { method: 'POST', body: JSON.stringify({ password }) });
  assert.equal((await login('nope')).status, 401);
  assert.equal((await login('made-up horse')).status, 200);
  assert.equal(printed.out, `${home}\n`);
  assert.equal(printed.err.includes('made-up horse'), false);
});

test('ADMIN_PASSWORD is what has to be entered to delete, and it is not printed', async (t) => {
  const { home, printed } = await started(t, undefined, 'made-up saddle');
  const [{ id }] = await (await fetch(`${home}/api/items`, { method: 'POST', body: '{"title":"Milk"}' })).json();
  const remove = (headers) => fetch(`${home}/api/items/${id}`, { method: 'DELETE', headers });
  assert.equal((await remove({})).status, 403);
  const res = await fetch(`${home}/api/login`, { method: 'POST', body: '{"password":"made-up saddle"}' });
  assert.equal(res.status, 200);
  assert.equal((await remove({ cookie: res.headers.get('set-cookie').split(';')[0] })).status, 200);
  assert.equal(printed.out, `${home}\n`);
  assert.equal(printed.err.includes('made-up saddle'), false);
});

test('with an empty ADMIN_PASSWORD anybody can delete', async (t) => {
  const { home } = await started(t, undefined, '');
  const [{ id }] = await (await fetch(`${home}/api/items`, { method: 'POST', body: '{"title":"Milk"}' })).json();
  assert.equal((await fetch(`${home}/api/items/${id}`, { method: 'DELETE' })).status, 200);
});
