import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { PAGES } from '../src/app.js';

const HOME = 'https://todo.example';
const code = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');

/** Just enough of a browser to run public/sw.js, as a script that has nothing else: no localStorage, no import */
function worker() {
  const on = {};
  const calls = [];
  const stored = new Map();
  const cache = {
    addAll: async (paths) => {
      for (const path of paths) stored.set(path, new Response(`installed ${path}`));
      calls.push('stored');
    },
    put: async (path, res) => stored.set(path, new Response(await res.text())),
    match: async (path) => stored.get(path)?.clone(),
  };
  const it = { stored, calls, cache, server: async () => new Response('new') };
  const self = {
    location: new URL(`${HOME}/sw.js`),
    addEventListener: (name, f) => (on[name] = f),
    skipWaiting: async () => calls.push('skipWaiting'),
    clients: { claim: async () => calls.push('claim') },
  };
  runInNewContext(code, { self, caches: { open: async () => cache }, fetch: (request) => it.server(request), Response, URL });
  /** Gives the event to the script, and resolves to its answer when all is done, or to undefined when it leaves the request to the browser */
  it.send = async (name, request) => {
    const waits = [];
    let answer;
    on[name]({ request, waitUntil: (p) => waits.push(p), respondWith: (p) => (answer = p) });
    const res = await answer;
    await Promise.all(waits);
    return res;
  };
  it.get = (path, method = 'GET') => it.send('fetch', { method, url: new URL(path, HOME).href });
  return it;
}

const fails = async () => {
  throw new TypeError('Failed to fetch');
};

test('installing stores every file that the server has for the page, and then takes over without waiting', async () => {
  const { send, stored, calls } = worker();
  await send('install');
  assert.deepEqual([...stored.keys()].sort(), Object.keys(PAGES).sort());
  assert.deepEqual(calls, ['stored', 'skipWaiting']);
  await send('activate');
  assert.deepEqual(calls, ['stored', 'skipWaiting', 'claim']);
});

test('while the server answers, a file comes from it and takes the place of the stored one', async () => {
  const it = worker();
  await it.send('install');
  for (const path of Object.keys(PAGES)) {
    it.server = async ({ url }) => new Response(`new ${url}`);
    assert.equal(await (await it.get(path)).text(), `new ${HOME}${path}`);
    it.server = fails;
    assert.equal(await (await it.get(path)).text(), `new ${HOME}${path}`);
  }
});

test('when the server cannot be reached, a file is the stored one, also with something after a "?"', async () => {
  const it = worker();
  await it.send('install');
  const gone = [fails, ...[502, 503, 504].map((status) => async () => new Response('Bad gateway', { status }))];
  for (const server of gone) {
    it.server = server;
    for (const path of Object.keys(PAGES)) assert.equal(await (await it.get(path)).text(), `installed ${path}`);
    assert.equal(await (await it.get('/?from=mail')).text(), 'installed /');
  }
});

test('without a stored file the request fails as it does without a service worker', async () => {
  const it = worker();
  it.server = fails;
  assert.equal((await it.get('/')).type, 'error');
  it.server = async () => new Response('Bad gateway', { status: 502 });
  assert.equal((await it.get('/')).status, 502);
});

test('another answer that is not good comes from the server, and is not stored', async () => {
  const it = worker();
  await it.send('install');
  for (const status of [404, 500]) {
    it.server = async () => new Response('Something went wrong.', { status });
    assert.equal((await it.get('/')).status, status);
  }
  it.server = fails;
  assert.equal(await (await it.get('/')).text(), 'installed /');
});

test('a device without room for the file still shows what the server has', async () => {
  const it = worker();
  it.cache.put = async () => {
    throw new Error('QuotaExceededError');
  };
  assert.equal(await (await it.get('/')).text(), 'new');
});

test('the list, what is not GET and what is not a file of the page are left to the browser, and nothing of it is stored', async () => {
  const it = worker();
  it.server = async () => assert.fail('asked the server');
  const requests = [
    ['/api/items'],
    ['/api/items?q=milk'],
    ['/api/trash'],
    ['/api/export?format=json'],
    ['/api/items', 'POST'],
    ['/api/items/a', 'PATCH'],
    ['/api/items/a', 'DELETE'],
    ['/', 'POST'],
    ['/page.js', 'HEAD'],
    ['/other.js'],
    ['https://other.example/page.js'],
  ];
  for (const [path, method] of requests) assert.equal(await it.get(path, method), undefined, `${method} ${path}`);
  assert.equal(it.stored.size, 0);
});
