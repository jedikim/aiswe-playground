import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { inspect } from 'node:util';
import { createApp } from '../src/app.js';

let folder, file, server, home;
const start = async () => {
  server = createApp({ file }).listen(0);
  await once(server, 'listening');
  home = `http://localhost:${server.address().port}`;
};
const call = async (method, path, body) => {
  const res = await fetch(home + path, { method, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() };
};

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'playground-'));
  file = join(folder, 'items.db');
  await start();
});
after(async () => {
  server.close();
  await rm(folder, { recursive: true });
});

test('the page opens', async () => {
  const res = await fetch(home);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(await res.text(), /<h1>To-do<\/h1>/);
});

test('the line with what is left comes before the list, and its module is served', async () => {
  assert.match(await (await fetch(home)).text(), /<p id="left" hidden><\/p>[^]*<ul id="items">/);
  const res = await fetch(`${home}/left.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/javascript/);
  assert.match(await res.text(), /export function left/);
});

test('the checkbox that sorts has a label, is off, and comes right before the list, in the quiet color', async () => {
  assert.match(await (await fetch(home)).text(), /<label><input id="sorted" type="checkbox" autocomplete="off" \/> Sort by due date<\/label>\s*<\/p>\s*<ul id="items">/);
  const css = await (await fetch(`${home}/style.css`)).text();
  assert.match(css, /#sort\b[^{}]*\{[^}]*(?<![\w-])color: var\(--quiet\)/);
});

test('the module that tells what is late is served', async () => {
  const res = await fetch(`${home}/due.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/javascript/);
  assert.match(await res.text(), /export function late/);
});

test('what is late has the color for what is wrong', async () => {
  const css = await (await fetch(`${home}/style.css`)).text();
  assert.match(css, /\.late\b[^{}]*\{[^}]*(?<![\w-])color: var\(--wrong\)/);
});

test('the search field has a label and comes after the form and before the list, and its module is served', async () => {
  assert.match(await (await fetch(home)).text(), /<\/form>[^]*<label for="search">Search<\/label>[^]*<input id="search" type="search"[^]*<ul id="items">/);
  const res = await fetch(`${home}/search.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/javascript/);
  assert.match(await res.text(), /export function search/);
});

test('the password form has a label and is hidden at first, and what it takes the place of is together', async () => {
  const html = await (await fetch(home)).text();
  assert.match(html, /<\/header>\s*<form id="login" hidden>\s*<label for="password">Password<\/label>\s*<div class="row">\s*<input id="password" type="password" autocomplete="current-password" \/>\s*<button type="submit">Enter<\/button>\s*<\/div>\s*<\/form>/);
  assert.match(html, /<form id="add">[^]*<\/form>\s*<p id="problem" role="alert"><\/p>\s*<div id="list">[^]*id="search"[^]*id="left"[^]*id="items"[^]*id="empty"[^]*<\/div>\s*<\/main>/);
});

test('the share link has a label and a button that ends it, comes after the list and the button that makes it, and is hidden at first', async () => {
  assert.match(await (await fetch(home)).text(), /<ul id="items">[^]*<div id="share" hidden>\s*<button id="make" type="button">Share link<\/button>\s*<div id="made" hidden>\s*<label for="link">[^<]+<\/label>\s*<div class="row">\s*<input id="link" readonly autocomplete="off" \/>\s*<button id="stop" type="button">Stop sharing<\/button>\s*<\/div>\s*<\/div>\s*<\/div>/);
});

test('the buttons that switch the text size and the theme are next to the heading, and the module of the theme is served', async () => {
  assert.match(await (await fetch(home)).text(), /<header>\s*<h1>To-do<\/h1>\s*<div class="switches">\s*<button id="text" type="button"><\/button>\s*<button id="theme" type="button"><\/button>\s*<\/div>\s*<\/header>/);
  const css = await (await fetch(`${home}/style.css`)).text();
  for (const name of ['header', '\\.switches']) assert.match(css, new RegExp(`\\n${name} \\{\\s*display: flex;\\s*flex-wrap: wrap;`));
  const res = await fetch(`${home}/theme.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/javascript/);
  assert.match(await res.text(), /export function current/);
});

test('large text makes the root larger, and the text of the page follows the root', async () => {
  const css = await (await fetch(`${home}/style.css`)).text();
  assert.match(css, /:root\[data-text='large'\] \{\s*font-size: 125%;/);
  assert.match(css, /\nbody \{[^}]*(?<![\w-])font: 1\.0625rem\/1\.5 /);
  assert.doesNotMatch(css, /(?<![\w-])font(-size)?:[^;]*\dpx/);
});

test('an item is added, ticked and deleted', async () => {
  assert.deepEqual(await call('GET', '/api/items'), { status: 200, body: [] });
  const [item] = (await call('POST', '/api/items', { title: 'Milk' })).body;
  assert.equal(item.title, 'Milk');
  assert.equal((await call('PATCH', `/api/items/${item.id}`, { done: true })).body[0].done, true);
  assert.deepEqual((await call('DELETE', `/api/items/${item.id}`)).body, []);
});

test('a due date is set, kept, refused when wrong, and taken away', async () => {
  const [item] = (await call('POST', '/api/items', { title: 'Milk' })).body;
  const path = `/api/items/${item.id}`;
  const dated = { status: 200, body: [{ ...item, due: '2026-12-31' }] };
  assert.deepEqual(await call('PATCH', path, { due: '2026-12-31' }), dated);
  assert.deepEqual(await call('GET', '/api/items'), dated);
  assert.deepEqual(await call('PATCH', path, { due: '2026-02-30' }), { status: 400, body: { error: 'Pick a real date.' } });
  assert.deepEqual(await call('GET', '/api/items'), dated);
  assert.deepEqual(await call('PATCH', path, { due: null }), { status: 200, body: [item] });
  assert.deepEqual(await call('GET', '/api/items'), { status: 200, body: [item] });
  await call('DELETE', path);
});

test('what cannot be done is answered with a reason', async () => {
  assert.deepEqual(await call('POST', '/api/items', { title: ' ' }), { status: 400, body: { error: 'Write something first.' } });
  assert.equal((await call('POST', '/api/items', 'not json')).status, 400);
  assert.equal((await call('POST', '/api/items', { title: 'x'.repeat(20_000) })).status, 413);
  assert.equal((await call('DELETE', '/api/items/none')).status, 404);
  assert.equal((await call('GET', '/api/other')).status, 404);
});

test('?q= finds items by title, and only when the list is asked for', async () => {
  const all = ['Oat milk', 'Bread', 'Milk', '우유 사기', 'Why? Because'];
  for (const title of all) await call('POST', '/api/items', { title });
  const titles = ({ status, body }) => {
    assert.equal(status, 200);
    return body.map((i) => i.title);
  };
  const found = async (query) => titles(await call('GET', `/api/items${query}`));
  assert.deepEqual(await found('?q=milk'), ['Oat milk', 'Milk']);
  assert.deepEqual(await found(`?q=${encodeURIComponent('우유 사')}`), ['우유 사기']);
  assert.deepEqual(await found('?q=oat+milk'), ['Oat milk']);
  assert.deepEqual(await found('?q=why?'), ['Why? Because']);
  assert.deepEqual(await found('?q=eggs'), []);
  for (const query of ['', '?q', '?q=', '?q=%20%20', '?other=milk', '??q=milk']) assert.deepEqual(await found(query), all);

  const [first, ...others] = (await call('POST', '/api/items?q=milk', { title: 'Eggs' })).body;
  assert.deepEqual([first, ...others].map((i) => i.title), [...all, 'Eggs']);
  assert.deepEqual(titles(await call('PATCH', `/api/items/${first.id}?q=bread`, { done: true })), [...all, 'Eggs']);
  assert.deepEqual(titles(await call('DELETE', `/api/items/${first.id}?q=bread`)), [...all.slice(1), 'Eggs']);
  assert.deepEqual(await found(''), [...all.slice(1), 'Eggs']);
  for (const { id } of others) await call('DELETE', `/api/items/${id}`);
});

test('items added at the same moment are all kept, also after a restart', async () => {
  await Promise.all(Array.from({ length: 20 }, (_, n) => call('POST', '/api/items', { title: `Item ${n}` })));
  server.close();
  await start();
  const { body } = await call('GET', '/api/items');
  assert.equal(new Set(body.map((i) => i.title)).size, 20);
});

const RIGHT = 'made-up horse';

/** An app of its own that asks for a password */
async function locked(t, password = RIGHT) {
  const file = join(await mkdtemp(join(folder, 'locked-')), 'items.db');
  const server = createApp({ file, password }).listen(0);
  t.after(() => server.close());
  await once(server, 'listening');
  const ask = async (method, path, { body, ...headers } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    return { status: res.status, text: await res.text(), cookie: res.headers.get('set-cookie') };
  };
  const login = (password, headers) => ask('POST', '/api/login', { body: { password }, ...headers });
  /** The part of the cookie that a browser sends back */
  const enter = async () => (await login(RIGHT)).cookie.split(';')[0];
  return { file, server, ask, login, enter };
}

test('with a password the list is neither shown nor changed without the cookie', async (t) => {
  const { file, ask, login, enter } = await locked(t);
  const [item] = JSON.parse((await ask('POST', '/api/items', { cookie: await enter(), body: { title: 'Milk' } })).text);
  const kept = await readFile(file);
  const name = (await enter()).split('=')[0];
  for (const cookie of [undefined, `${name}=`, `${name}=made-up`, `${name}=${encodeURIComponent(RIGHT)}`, 'other=1']) {
    const headers = cookie === undefined ? {} : { cookie };
    for (const [method, path, body] of [
      ['GET', '/api/items'],
      ['GET', '/api/items?q=milk'],
      ['POST', '/api/items', { title: 'Bread' }],
      ['PATCH', `/api/items/${item.id}`, { done: true }],
      ['DELETE', `/api/items/${item.id}`],
      ['GET', '/api/login'],
    ]) {
      const { status, text } = await ask(method, path, { ...headers, body });
      assert.deepEqual({ status, body: JSON.parse(text) }, { status: 401, body: { error: 'Enter the password first.' } }, `${method} ${path} with ${cookie}`);
    }
  }
  assert.deepEqual(await readFile(file), kept);
  assert.equal((await login('nope')).cookie, null);
});

test('the cookie from the right password opens the list, also next to other cookies', async (t) => {
  const { ask, enter } = await locked(t);
  const cookie = `other=1; ${await enter()}; another=2`;
  const items = async (...request) => {
    const { status, text } = await ask(...request);
    assert.equal(status, 200);
    return JSON.parse(text);
  };
  const [item] = await items('POST', '/api/items', { cookie, body: { title: 'Milk' } });
  assert.deepEqual(await items('GET', '/api/items', { cookie }), [item]);
  assert.equal((await items('PATCH', `/api/items/${item.id}`, { cookie, body: { done: true } }))[0].done, true);
  assert.deepEqual(await items('DELETE', `/api/items/${item.id}`, { cookie }), []);
});

test('the cookie goes when the browser closes, is out of reach for scripts, and is new each time', async (t) => {
  const { login } = await locked(t);
  const [one, two] = [await login(RIGHT), await login(RIGHT)];
  assert.equal(one.status, 200);
  const [value, ...rest] = one.cookie.split('; ');
  assert.deepEqual(rest.sort(), ['HttpOnly', 'Path=/', 'SameSite=Strict']);
  assert.equal(decodeURIComponent(value).includes(RIGHT), false);
  assert.notEqual(value, two.cookie.split('; ')[0]);
});

test('five wrong passwords in a row close the login for a minute, not the list for who is in', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { ask, login, enter } = await locked(t);
  const cookie = await enter();
  for (let n = 0; n < 4; n++) assert.equal((await login('nope')).status, 401);
  assert.equal((await login(RIGHT)).status, 200);
  // Another X-Forwarded-For each time is still the same address
  for (let n = 0; n < 5; n++) assert.equal((await login('nope', { 'x-forwarded-for': `10.0.0.${n}` })).status, 401);
  assert.equal((await login(RIGHT, { 'x-forwarded-for': '10.0.0.9' })).status, 429);
  assert.equal((await ask('GET', '/api/items', { cookie })).status, 200);
  t.mock.timers.tick(59_999);
  assert.equal((await login(RIGHT)).status, 429);
  t.mock.timers.tick(1);
  assert.equal((await login(RIGHT)).status, 200);
});

test('who has to wait is told so whatever is sent', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { ask, login } = await locked(t);
  const send = async (body) => (await ask('POST', '/api/login', { body })).status;
  assert.equal(await send('not json'), 400);
  for (let n = 0; n < 5; n++) assert.equal((await login('nope')).status, 401);
  assert.equal(await send('not json'), 429);
  assert.equal(await send('x'.repeat(20_000)), 429);
  t.mock.timers.tick(60_000);
  assert.equal(await send('not json'), 400);
});

test('the right password opens the list also when one of its letters arrives in two parts', async (t) => {
  const { server } = await locked(t, '가');
  const body = Buffer.from(JSON.stringify({ password: '가' }));
  const middle = body.indexOf('가') + 1;
  const req = http.request({ host: '127.0.0.1', port: server.address().port, method: 'POST', path: '/api/login' });
  req.write(body.subarray(0, middle));
  // The rest only after the server has the first part, or both would be read as one
  await once(server, 'request');
  req.end(body.subarray(middle));
  const [res] = await once(req, 'response');
  res.resume();
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['set-cookie'].length, 1);
});

test('no password is repeated in an answer or in the log', async (t) => {
  const logs = ['log', 'error'].map((name) => t.mock.method(console, name, () => {}));
  const { ask, login } = await locked(t);
  const SENT = 'sent-by-hand';
  const send = (body) => ask('POST', '/api/login', { body });
  const answers = [
    await send(`password=${SENT}&other=${RIGHT}`),
    await send(`{"password":"${SENT}"`),
    await send(JSON.stringify(SENT)),
    await login(SENT),
    await send({ other: SENT }),
    await login(48151623),
    await login([SENT]),
    await login({ [SENT]: RIGHT }),
    await login(SENT),
    await login(RIGHT),
  ];
  assert.deepEqual(answers.map((a) => a.status), [400, 400, 400, 401, 401, 401, 401, 401, 429, 429]);
  const seen = inspect([answers, logs.map((l) => l.mock.calls.map((c) => c.arguments))], { depth: null });
  for (const text of [SENT, RIGHT, '48151623']) assert.equal(seen.includes(text), false, seen);
});

/** A locked app with two items, somebody who is in, and a share link */
async function shared(t) {
  const app = await locked(t);
  const cookie = await app.enter();
  const ask = async (...request) => {
    const { status, text } = await app.ask(...request);
    return { status, body: JSON.parse(text) };
  };
  const share = async () => {
    const { status, body } = await ask('POST', '/api/share', { cookie });
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(body), ['share']);
    return body.share;
  };
  for (const title of ['Milk', 'Bread']) await ask('POST', '/api/items', { cookie, body: { title } });
  const items = (await ask('GET', '/api/items', { cookie })).body;
  return { ...app, cookie, ask, share, items };
}
const FIRST = { status: 401, body: { error: 'Enter the password first.' } };
const GONE = { status: 401, body: { error: 'This link no longer works.' } };

test('a share token shows the list without the cookie, also what is searched for', async (t) => {
  const { ask, share, items } = await shared(t);
  const token = await share();
  assert.deepEqual(items.map((i) => i.title), ['Milk', 'Bread']);
  assert.deepEqual(await ask('GET', `/api/items?share=${token}`), { status: 200, body: items });
  for (const query of [`share=${token}&q=milk`, `q=milk&share=${token}`]) assert.deepEqual(await ask('GET', `/api/items?${query}`), { status: 200, body: [items[0]] });
  // A cookie from before a restart does not get in the way
  assert.deepEqual(await ask('GET', `/api/items?share=${token}`, { cookie: 'playground=old' }), { status: 200, body: items });
});

test('a share token changes nothing, and neither makes nor tells nor ends a share token', async (t) => {
  const { file, ask, share, cookie, items } = await shared(t);
  const token = await share();
  const kept = await readFile(file);
  for (const [method, path, body] of [
    ['POST', '/api/items', { title: 'Eggs' }],
    ['PATCH', `/api/items/${items[0].id}`, { done: true }],
    ['DELETE', `/api/items/${items[0].id}`],
    ['POST', '/api/share'],
    ['GET', '/api/share'],
    ['DELETE', '/api/share'],
    ['GET', '/api/other'],
  ]) {
    assert.deepEqual(await ask(method, `${path}?share=${token}`, { body }), FIRST, `${method} ${path}`);
    assert.deepEqual(await ask(method, path, { body }), FIRST, `${method} ${path} without the token`);
  }
  assert.deepEqual(await readFile(file), kept);
  assert.deepEqual(await ask('GET', '/api/share', { cookie }), { status: 200, body: { share: token } });
  assert.deepEqual(await ask('GET', `/api/items?share=${token}`), { status: 200, body: items });
});

test('a share token is no cookie, and the token in the cookie is no share token', async (t) => {
  const { ask, share, cookie } = await shared(t);
  const token = await share();
  const [name, mine] = cookie.split('=');
  for (const [method, path] of [['GET', '/api/items'], ['POST', '/api/share']]) assert.deepEqual(await ask(method, path, { cookie: `${name}=${token}` }), FIRST);
  assert.deepEqual(await ask('GET', `/api/items?share=${mine}`), GONE);
});

test('a new share token takes the place of the old one, and what is no share token opens nothing', async (t) => {
  const { ask, share, cookie, items } = await shared(t);
  const look = (token) => ask('GET', `/api/items?share=${token}`);
  const told = () => ask('GET', '/api/share', { cookie });
  assert.deepEqual(await told(), { status: 200, body: { share: null } });
  for (const token of ['', 'null', 'made-up']) assert.deepEqual(await look(token), GONE, `${token} before there is a link`);
  const old = await share();
  assert.deepEqual(await told(), { status: 200, body: { share: old } });
  const made = await share();
  assert.notEqual(made, old);
  assert.match(made, /^[\w-]{43}$/);
  assert.deepEqual(await told(), { status: 200, body: { share: made } });
  assert.deepEqual(await look(made), { status: 200, body: items });
  for (const token of [old, '', 'made-up', made.slice(1), `${made}x`]) assert.deepEqual(await look(token), GONE, token);
  assert.deepEqual(await ask('GET', '/api/items?share'), GONE);
});

test('who has the cookie can end the share link without a new one, and make one again later', async (t) => {
  const { ask, share, cookie, items } = await shared(t);
  const look = (token) => ask('GET', `/api/items?share=${token}`);
  const end = () => ask('DELETE', '/api/share', { cookie });
  const none = { status: 200, body: { share: null } };
  assert.deepEqual(await end(), none, 'before there is a link');
  const old = await share();
  assert.equal((await look(old)).status, 200);
  for (let n = 0; n < 2; n++) {
    assert.deepEqual(await end(), none);
    assert.deepEqual(await ask('GET', '/api/share', { cookie }), none);
    for (const token of [old, '', 'null']) assert.deepEqual(await look(token), GONE, token);
  }
  assert.deepEqual(await ask('GET', '/api/items', { cookie }), { status: 200, body: items });
  const made = await share();
  assert.notEqual(made, old);
  assert.deepEqual(await look(made), { status: 200, body: items });
  assert.deepEqual(await look(old), GONE);
});

test('who has the cookie sees and changes the list as before, whatever ?share= says', async (t) => {
  const { ask, share, cookie, items } = await shared(t);
  for (const query of ['', `?share=${await share()}`, '?share=made-up', '?share=']) {
    assert.deepEqual(await ask('GET', `/api/items${query}`, { cookie }), { status: 200, body: items });
    const { status, body } = await ask('POST', `/api/items${query}`, { cookie, body: { title: 'Eggs' } });
    assert.equal(status, 200);
    const path = `/api/items/${body[2].id}${query}`;
    assert.deepEqual(await ask('PATCH', path, { cookie, body: { done: true } }), { status: 200, body: [...items, { ...body[2], done: true }] });
    assert.deepEqual(await ask('DELETE', path, { cookie }), { status: 200, body: items });
    assert.equal((await ask('GET', `/api/share${query}`, { cookie })).status, 200);
  }
  assert.equal((await ask('PATCH', '/api/share', { cookie })).status, 404);
});

test('without a password there is no share link, and ?share= changes nothing', async () => {
  for (const method of ['GET', 'POST', 'DELETE']) assert.deepEqual(await call(method, '/api/share'), { status: 404, body: { error: 'Nothing here.' } });
  const all = await call('GET', '/api/items');
  assert.equal(all.status, 200);
  for (const query of ['?share=', '?share=made-up']) assert.deepEqual(await call('GET', `/api/items${query}`), all);
  const { status, body } = await call('POST', '/api/items?share=made-up', { title: 'Shared by all' });
  assert.equal(status, 200);
  assert.deepEqual(await call('DELETE', `/api/items/${body.at(-1).id}?share=made-up`), all);
});

test('no share token is written to the log, also when something goes wrong', async (t) => {
  const logs = ['log', 'info', 'warn', 'error', 'debug'].map((name) => t.mock.method(console, name, () => {}));
  const { file, ask, share, cookie } = await shared(t);
  const [old, made] = [await share(), await share()];
  const look = async (token) => (await ask('GET', `/api/items?share=${token}`)).status;
  assert.deepEqual([await look(old), await look(made)], [401, 200]);
  assert.equal((await ask('GET', '/api/share', { cookie })).status, 200);
  const db = new DatabaseSync(file);
  db.exec('DROP TABLE items');
  db.close();
  assert.equal(await look(made), 500);
  const seen = inspect(logs.map((l) => l.mock.calls.map((c) => c.arguments)), { depth: null });
  assert.match(seen, /no such table/);
  for (const token of [old, made]) assert.equal(seen.includes(token), false, seen);
});

test('the page itself opens without the cookie', async (t) => {
  const { ask } = await locked(t);
  for (const path of ['/', '/page.js', '/left.js', '/search.js', '/style.css']) assert.equal((await ask('GET', path)).status, 200, path);
});
