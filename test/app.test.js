import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

test('a title looks like text, goes on to the next line instead of being cut, and is struck through when done', async () => {
  const css = await (await fetch(`${home}/style.css`)).text();
  const [, title] = css.match(/\n\.title \{([^}]*)\}/);
  for (const rule of ['background: transparent', 'text-align: left', 'overflow-wrap: anywhere']) assert.ok(title.includes(`${rule};`), rule);
  assert.doesNotMatch(css, /text-overflow|line-clamp|white-space|overflow(-[xy])?: *(hidden|clip)/);
  assert.match(css, /\n\.done \.title \{[^}]*text-decoration: line-through;/);
  assert.match(css, /\n\.late \.title,/);
});

test('the search field has a label and comes after the form and before the list, and its module is served', async () => {
  assert.match(await (await fetch(home)).text(), /<\/form>[^]*<label for="search">Search<\/label>[^]*<input id="search" type="search"[^]*<ul id="items">/);
  const res = await fetch(`${home}/search.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/javascript/);
  assert.match(await res.text(), /export function search/);
});

test('the buttons of the tags have a name, are hidden at first, and come before the list in what the password hides, and their module is served', async () => {
  assert.match(await (await fetch(home)).text(), /<div id="list">[^]*<div id="tags" role="group" aria-label="Filter by tag" hidden><\/div>[^]*<ul id="items">/);
  // A display of its own would show them in spite of hidden
  const css = await (await fetch(`${home}/style.css`)).text();
  assert.doesNotMatch(css, /#tags(?=[\s,{])[^{}]*\{[^}]*(?<![\w-])display:/);
  const res = await fetch(`${home}/tags.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/javascript/);
  assert.match(await res.text(), /export function tagged/);
});

test('the password form has a label and is hidden at first, and what it takes the place of is together', async () => {
  const html = await (await fetch(home)).text();
  assert.match(html, /<\/header>\s*<form id="login" hidden>\s*<label for="password">Password<\/label>\s*<div class="row">\s*<input id="password" type="password" autocomplete="current-password" \/>\s*<button type="submit">Enter<\/button>\s*<\/div>\s*<\/form>/);
  assert.match(html, /<form id="add">[^]*<\/form>\s*<p id="problem" role="alert"><\/p>\s*<div id="list">[^]*id="search"[^]*id="left"[^]*id="items"[^]*id="empty"[^]*<\/div>\s*<dialog id="help"[^]*<\/dialog>\s*<\/main>/);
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

test('the module of the keyboard shortcuts is served', async () => {
  const res = await fetch(`${home}/keys.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/javascript/);
  assert.match(await res.text(), /export function action/);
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

/** The list with only these titles in it, and what takes them out again */
async function listed(t, ...titles) {
  for (const { id } of (await call('GET', '/api/items')).body) await call('DELETE', `/api/items/${id}`);
  let items = [];
  for (const title of titles) items = (await call('POST', '/api/items', { title })).body;
  t.after(async () => {
    for (const { id } of items) await call('DELETE', `/api/items/${id}`);
  });
  return items;
}

test('tags are put on and taken off one at a time, and are kept after a restart', async (t) => {
  const [milk, bread] = await listed(t, 'Milk', 'Bread');
  const path = `/api/items/${milk.id}`;
  const dated = (await call('PATCH', path, { due: '2026-12-31', done: true })).body[0];
  const list = (...tags) => ({ status: 200, body: [{ ...dated, ...(tags.length ? { tags } : {}) }, bread] });
  assert.deepEqual(await call('PATCH', path, { tag: ' Work ' }), list('Work'));
  assert.deepEqual(await call('PATCH', path, { tag: '우리 집' }), list('Work', '우리 집'));
  assert.deepEqual(await call('PATCH', path, { tag: 'shop' }), list('Work', '우리 집', 'shop'));
  for (const tag of ['work', 'WORK ']) assert.deepEqual(await call('PATCH', path, { tag }), list('Work', '우리 집', 'shop'));
  assert.deepEqual(await call('PATCH', path, { untag: 'other' }), list('Work', '우리 집', 'shop'));
  assert.deepEqual(await call('PATCH', path, { untag: 'SHOP' }), list('Work', '우리 집'));
  server.close();
  await start();
  assert.deepEqual(await call('GET', '/api/items'), list('Work', '우리 집'));
  assert.deepEqual(await call('PATCH', path, { untag: 'work' }), list('우리 집'));
  assert.deepEqual(await call('PATCH', path, { untag: '우리 집' }), list());
  assert.deepEqual(await call('GET', '/api/items'), list());
});

test('a tag that cannot be put on is refused with a reason, and nothing changes', async (t) => {
  const [item] = await listed(t, 'Milk');
  const path = `/api/items/${item.id}`;
  const refused = async (tag, error) => {
    const kept = await call('GET', '/api/items');
    assert.deepEqual(await call('PATCH', path, { title: 'Bread', tag }), { status: 400, body: { error } });
    assert.deepEqual(await call('GET', '/api/items'), kept);
  };
  assert.equal((await call('PATCH', path, { tag: ` ${'x'.repeat(30)} ` })).status, 200);
  await refused('x'.repeat(31), 'Keep it to 30 characters.');
  for (const tag of ['', '  ', 7, ['work'], null]) await refused(tag, 'Write something first.');
  for (let n = 2; n <= 10; n++) assert.equal((await call('PATCH', path, { tag: `Tag ${n}` })).body[0].tags.length, n);
  await refused('one more', 'Keep it to 10 tags.');
  const again = await call('PATCH', path, { tag: 'tag 2' });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body[0].tags, ['x'.repeat(30), ...Array.from({ length: 9 }, (_, n) => `Tag ${n + 2}`)]);
});

test('?tag= finds items that have all of the tags, also with ?q=, and only when the list is asked for', async (t) => {
  const all = ['Oat milk', 'Bread', 'Milk', 'Eggs'];
  const items = await listed(t, ...all);
  for (const [n, tag] of [[2, 'home'], [2, 'Work'], [0, 'work'], [1, 'workshop'], [3, 'WORK']]) await call('PATCH', `/api/items/${items[n].id}`, { tag });
  const titles = ({ status, body }) => {
    assert.equal(status, 200);
    return body.map((i) => i.title);
  };
  const found = async (query) => titles(await call('GET', `/api/items${query}`));
  assert.deepEqual(await found('?tag=work'), ['Oat milk', 'Milk', 'Eggs']);
  assert.deepEqual(await found('?tag=+WORK%20'), ['Oat milk', 'Milk', 'Eggs']);
  assert.deepEqual(await found('?tag=work&tag=home'), ['Milk']);
  assert.deepEqual(await found('?tag=home&tag=workshop'), []);
  assert.deepEqual(await found('?tag=other'), []);
  assert.deepEqual(await found('?tag=work&q=milk'), ['Oat milk', 'Milk']);
  assert.deepEqual(await found('?q=bread&tag=work'), []);
  for (const query of ['', '?tag', '?tag=', '?tag=%20&tag=']) assert.deepEqual(await found(query), all);

  const added = (await call('POST', '/api/items?tag=home', { title: 'Rice' })).body;
  assert.deepEqual(added.map((i) => i.title), [...all, 'Rice']);
  const path = `/api/items/${added.at(-1).id}?tag=home`;
  assert.deepEqual(titles(await call('PATCH', path, { done: true })), [...all, 'Rice']);
  assert.deepEqual(titles(await call('DELETE', path)), all);
});

test('an item is made to repeat and no longer, and that is kept after a restart', async (t) => {
  const [milk, bread] = await listed(t, 'Milk', 'Bread');
  const path = `/api/items/${milk.id}`;
  const list = (more) => ({ status: 200, body: [{ ...milk, ...more }, bread] });
  assert.deepEqual(await call('PATCH', path, { repeat: 'daily' }), { status: 400, body: { error: 'Set a due date first.' } });
  assert.deepEqual(await call('GET', '/api/items'), list({}));
  const due = '2026-01-31';
  await call('PATCH', path, { due });
  for (const repeat of ['daily', 'weekly']) assert.deepEqual(await call('PATCH', path, { repeat }), list({ due, repeat }));
  const monthly = list({ due, repeat: 'monthly', repeatDay: 31 });
  assert.deepEqual(await call('PATCH', path, { repeat: 'monthly' }), monthly);
  for (const body of [{ repeat: 'yearly' }, { repeat: 7 }, { repeat: 'daily', due: null }]) assert.equal((await call('PATCH', path, { title: 'Eggs', ...body })).status, 400);
  server.close();
  await start();
  assert.deepEqual(await call('GET', '/api/items'), monthly);
  assert.deepEqual(await call('PATCH', path, { repeat: null }), list({ due }));
  await call('PATCH', path, { repeat: 'monthly' });
  assert.deepEqual(await call('PATCH', path, { due: null }), list({}));
  assert.deepEqual(await call('GET', '/api/items'), list({}));
});

/** The list with one item in it that repeats, and what takes everything out again */
async function repeats(t, due, repeat) {
  const [{ id }] = await listed(t, 'Rent');
  t.after(async () => {
    for (const i of (await call('GET', '/api/items')).body) await call('DELETE', `/api/items/${i.id}`);
  });
  await call('PATCH', `/api/items/${id}`, { tag: 'home' });
  const [item] = (await call('PATCH', `/api/items/${id}`, { due, repeat })).body;
  return { item, path: `/api/items/${id}` };
}

test('finishing an item that repeats adds one next one, also when it is finished again after a restart', async (t) => {
  const { item, path } = await repeats(t, '2026-01-31', 'monthly');
  const from = new Date().toISOString();
  const { status, body } = await call('PATCH', path, { done: true, today: '2026-01-31' });
  assert.equal(status, 200);
  const { id, created } = body[1];
  assert.deepEqual(body, [
    { ...item, done: true, repeated: true },
    { ...item, id, created, due: '2026-02-28' },
  ]);
  assert.match(id, /^[\w-]{36}$/);
  assert.notEqual(id, item.id);
  assert.ok(created >= from && created <= new Date().toISOString());

  assert.equal((await call('PATCH', path, { done: false })).body.length, 2);
  assert.deepEqual((await call('PATCH', path, { done: true, today: '2026-01-31' })).body, body);
  await call('PATCH', path, { done: false });
  server.close();
  await start();
  assert.deepEqual((await call('PATCH', path, { done: true, today: '2026-01-31' })).body, body);
  assert.deepEqual((await call('GET', '/api/items')).body, body);
});

test('an item finished many times at the same moment has one next one', async (t) => {
  const { path } = await repeats(t, '2026-01-31', 'daily');
  const answers = await Promise.all(Array.from({ length: 10 }, () => call('PATCH', path, { done: true, today: '2026-02-03' })));
  for (const { status, body } of answers) assert.deepEqual([status, body.map((i) => i.due)], [200, ['2026-01-31', '2026-02-04']]);
  assert.equal((await call('GET', '/api/items')).body.length, 2);
});

test('an item that repeats is not finished without today, and nothing changes', async (t) => {
  const { item, path } = await repeats(t, '2026-01-31', 'daily');
  for (const today of [undefined, null, '2026-02-30', 'today']) {
    assert.deepEqual(await call('PATCH', path, { title: 'Gas', done: true, today }), { status: 400, body: { error: 'Pick a real date.' } });
    assert.deepEqual((await call('GET', '/api/items')).body, [item]);
  }
});

test('deleting an item that repeats adds nothing', async (t) => {
  const { path } = await repeats(t, '2026-01-31', 'daily');
  assert.deepEqual(await call('DELETE', path), { status: 200, body: [] });
  assert.deepEqual(await call('GET', '/api/items'), { status: 200, body: [] });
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

test('the page itself opens without the cookie', async (t) => {
  const { ask } = await locked(t);
  for (const path of ['/', '/page.js', '/left.js', '/search.js', '/keys.js', '/style.css']) assert.equal((await ask('GET', path)).status, 200, path);
});

test('with a password no tag is put on or taken off without the cookie', async (t) => {
  const { ask, enter } = await locked(t);
  const cookie = await enter();
  const [item] = JSON.parse((await ask('POST', '/api/items', { cookie, body: { title: 'Milk' } })).text);
  const path = `/api/items/${item.id}`;
  assert.equal((await ask('PATCH', path, { cookie, body: { tag: 'work' } })).status, 200);
  for (const body of [{ tag: 'home' }, { untag: 'work' }]) assert.equal((await ask('PATCH', path, { body })).status, 401);
  assert.deepEqual(JSON.parse((await ask('GET', '/api/items', { cookie })).text), [{ ...item, tags: ['work'] }]);
});

test('with a password no item is made to repeat, or finished when it does, without the cookie', async (t) => {
  const { ask, enter } = await locked(t);
  const cookie = await enter();
  const [{ id }] = JSON.parse((await ask('POST', '/api/items', { cookie, body: { title: 'Milk' } })).text);
  const path = `/api/items/${id}`;
  const kept = await ask('PATCH', path, { cookie, body: { due: '2026-01-31', repeat: 'daily' } });
  assert.equal(kept.status, 200);
  for (const body of [{ repeat: 'weekly' }, { repeat: null }, { done: true, today: '2026-01-31' }]) assert.equal((await ask('PATCH', path, { body })).status, 401);
  assert.equal((await ask('GET', '/api/items', { cookie })).text, kept.text);
});
