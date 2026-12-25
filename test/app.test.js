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

test('a title looks like text, goes on to the next line instead of being cut, and is struck through when done', async () => {
  const css = await (await fetch(`${home}/style.css`)).text();
  const [, title] = css.match(/\n\.title \{([^}]*)\}/);
  for (const rule of ['background: transparent', 'text-align: left', 'overflow-wrap: anywhere']) assert.ok(title.includes(`${rule};`), rule);
  // Only the line under the title may be cut
  assert.doesNotMatch(css.replace(/\n\.summary \{[^}]*\}/, ''), /text-overflow|line-clamp|white-space|overflow(-[xy])?: *(hidden|clip)/);
  assert.match(css, /\n\.done \.title \{[^}]*text-decoration: line-through;/);
  assert.match(css, /\n\.late \.title,/);
});

test('the line under the title is one line that hides what does not fit, unless the page lets it wrap, and nothing in it gets narrower', async () => {
  const css = await (await fetch(`${home}/style.css`)).text();
  const [, line] = css.match(/\n\.summary \{([^}]*)\}/);
  for (const rule of ['flex-wrap: nowrap', 'white-space: nowrap', 'overflow: hidden', 'min-width: 0', 'font-size: 0.875rem']) assert.ok(line.includes(` ${rule};`), rule);
  assert.match(css, /\n\.summary\.wraps \{\s*flex-wrap: wrap;\s*\}/);
  assert.match(css, /\n\.summary > \* \{\s*flex: none;\s*\}/);
});

test('the tags of an open item and the form for a new one get as narrow as the page, and the form goes below the tags before it gets narrower', async () => {
  const css = await (await fetch(`${home}/style.css`)).text();
  // Both: without it on the outer one, that stays as wide as the form would like to be
  for (const name of ['\\.tags', '\\.tags \\.row']) assert.match(css, new RegExp(`\\n${name} \\{[^}]*(?<![\\w-])min-width: 0;`), name);
  assert.match(css, /\n\.tags \.row \{[^}]*(?<![\w-])flex: 1 1 min-content;/);
});

test('the module that tells how many tags fit is served', async () => {
  const res = await fetch(`${home}/fit.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/javascript/);
  assert.match(await res.text(), /export function fits/);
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

test('the trash is closed at first and comes after the list, in the part that the password form takes the place of', async () => {
  const html = await (await fetch(home)).text();
  assert.match(html, /<div id="list">[^]*<ul id="items"><\/ul>\s*<p id="empty" hidden>Nothing to do\. Enjoy your day\.<\/p>\s*<button id="trash" type="button" aria-expanded="false" aria-controls="bin">Trash<\/button>\s*<div id="bin" hidden>\s*<ul id="deleted"><\/ul>\s*<p id="none" hidden>Trash is empty\.<\/p>\s*<\/div>[^]*<\/div>\s*<dialog id="help"/);
});

test('the links that download the list and the field for a file, with its label, come after the list, in the part that the password form takes the place of', async () => {
  const html = await (await fetch(home)).text();
  const after = html.match(/<div id="list">[^]*<ul id="items"><\/ul>([^]*)<\/div>\s*<dialog id="help"/)[1];
  for (const format of ['json', 'csv']) assert.match(after, new RegExp(`<a href="/api/export\\?format=${format}" download>[^<]*${format}[^<]*</a>`, 'i'));
  assert.match(after, /<label for="file">[^<]+<\/label>\s*<div class="row">\s*<input id="file" type="file" accept="\.json,\.csv" \/>\s*<\/div>\s*<p id="imported" role="status"><\/p>\s*$/);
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

const MONTH = 30 * 24 * 60 * 60 * 1000;
const GONE = { status: 404, body: { error: 'That item is gone.' } };

/** An app of its own at a time that the test moves, with these items in the list */
async function dated(t, ...titles) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-02T10:00:00.000Z') });
  const file = join(await mkdtemp(join(folder, 'trash-')), 'items.db');
  let server;
  const start = async () => {
    server = createApp({ file }).listen(0);
    await once(server, 'listening');
  };
  await start();
  t.after(() => server.close());
  const ask = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, body: await res.json() };
  };
  const good = async (...request) => {
    const { status, body } = await ask(...request);
    assert.equal(status, 200, request.join(' '));
    return body;
  };
  for (const title of titles) await good('POST', '/api/items', { title });
  return {
    ask,
    good,
    items: await good('GET', '/api/items'),
    tick: (ms) => t.mock.timers.tick(ms),
    restart: async () => {
      server.close();
      await start();
    },
    /** The titles in the file itself, whatever the app says */
    titles: () => {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        return db.prepare('SELECT title FROM items ORDER BY title').all().map((i) => i.title);
      } finally {
        db.close();
      }
    },
  };
}

test('a deleted item is in the trash and in no answer with the list', async (t) => {
  const { good, items: [milk, bread] } = await dated(t, 'Milk', 'Bread');
  assert.deepEqual(await good('DELETE', `/api/items/${milk.id}`), [bread]);
  assert.deepEqual(await good('GET', '/api/items'), [bread]);
  assert.deepEqual(await good('GET', '/api/items?q=Milk'), []);
  const [, eggs] = await good('POST', '/api/items', { title: 'Eggs' });
  assert.deepEqual(await good('GET', '/api/items'), [bread, eggs]);
  assert.deepEqual(await good('PATCH', `/api/items/${eggs.id}`, { done: true }), [bread, { ...eggs, done: true }]);
  assert.deepEqual(await good('DELETE', `/api/items/${eggs.id}`), [bread]);
  assert.deepEqual((await good('GET', '/api/trash')).map((i) => i.id), [eggs.id, milk.id]);
});

test('the trash has the last deleted first, as they were, with the time of deletion and the end of the 30 days', async (t) => {
  const { good, tick, items: [milk, bread, eggs] } = await dated(t, 'Milk', 'Bread', 'Eggs');
  assert.deepEqual(await good('GET', '/api/trash'), []);
  await good('PATCH', `/api/items/${bread.id}`, { done: true, due: '2026-12-31' });
  for (const { id } of [bread, eggs, milk]) {
    tick(60_000);
    await good('DELETE', `/api/items/${id}`);
  }
  tick(60_000);
  assert.deepEqual(await good('GET', '/api/trash'), [
    { ...milk, deleted: '2026-03-02T10:03:00.000Z', gone: '2026-04-01T10:03:00.000Z' },
    { ...eggs, deleted: '2026-03-02T10:02:00.000Z', gone: '2026-04-01T10:02:00.000Z' },
    { ...bread, done: true, due: '2026-12-31', deleted: '2026-03-02T10:01:00.000Z', gone: '2026-04-01T10:01:00.000Z' },
  ]);
});

test('a restored item is last in the list, as it was, and can be changed again', async (t) => {
  const { good, tick, items: [milk, bread] } = await dated(t, 'Milk', 'Bread');
  const path = `/api/items/${milk.id}`;
  const [before] = await good('PATCH', path, { title: 'Oat milk', done: true, due: '2026-12-31' });
  await good('DELETE', path);
  tick(60_000);
  const [, eggs] = await good('POST', '/api/items', { title: 'Eggs' });
  assert.deepEqual(await good('POST', `/api/trash/${milk.id}/restore`), [bread, eggs, before]);
  assert.deepEqual(await good('GET', '/api/items'), [bread, eggs, before]);
  assert.deepEqual(await good('GET', '/api/trash'), []);
  assert.deepEqual(await good('PATCH', path, { done: false }), [bread, eggs, { ...before, done: false }]);
});

test('an item in the trash cannot be changed or deleted again, and only what is there can be restored', async (t) => {
  const { ask, good, tick, items: [milk, bread, eggs] } = await dated(t, 'Milk', 'Bread', 'Eggs');
  for (const { id } of [milk, eggs]) await good('DELETE', `/api/items/${id}`);
  await good('POST', `/api/trash/${eggs.id}/restore`);
  const kept = [await good('GET', '/api/items'), await good('GET', '/api/trash')];
  // Later, so that a second deletion would show in the time
  tick(60_000);
  assert.deepEqual(await ask('PATCH', `/api/items/${milk.id}`, { title: 'Oat milk' }), GONE);
  assert.deepEqual(await ask('DELETE', `/api/items/${milk.id}`), GONE);
  for (const id of [bread.id, eggs.id, 'none']) assert.deepEqual(await ask('POST', `/api/trash/${id}/restore`), GONE);
  assert.deepEqual([await good('GET', '/api/items'), await good('GET', '/api/trash')], kept);
});

test('a millisecond before the 30 days are over an item can still be restored', async (t) => {
  const { good, tick, items: [milk, bread] } = await dated(t, 'Milk', 'Bread');
  await good('DELETE', `/api/items/${milk.id}`);
  tick(MONTH - 1);
  assert.deepEqual((await good('GET', '/api/trash')).map((i) => i.id), [milk.id]);
  assert.deepEqual(await good('POST', `/api/trash/${milk.id}/restore`), [bread, milk]);
  tick(MONTH);
  assert.deepEqual(await good('GET', '/api/trash'), []);
  assert.deepEqual(await good('GET', '/api/items'), [bread, milk]);
});

test('from 30 days on an item cannot be restored and is not in the trash', async (t) => {
  const { ask, good, tick, items: [milk, bread] } = await dated(t, 'Milk', 'Bread');
  await good('DELETE', `/api/items/${milk.id}`);
  tick(MONTH);
  // First, while the row is still in the file
  assert.deepEqual(await ask('POST', `/api/trash/${milk.id}/restore`), GONE);
  assert.deepEqual(await good('GET', '/api/items'), [bread]);
  assert.deepEqual(await good('GET', '/api/trash'), []);
  assert.deepEqual(await ask('POST', `/api/trash/${milk.id}/restore`), GONE);
  assert.deepEqual(await good('GET', '/api/items'), [bread]);
});

test('after 30 days the row goes from the file when the trash is asked for or a change is accepted, and no other row', async (t) => {
  const requests = {
    'GET trash': () => ['GET', '/api/trash'],
    POST: () => ['POST', '/api/items', { title: 'New' }],
    PATCH: ({ bread }) => ['PATCH', `/api/items/${bread.id}`, { done: true }],
    DELETE: ({ bread }) => ['DELETE', `/api/items/${bread.id}`],
    restore: ({ eggs }) => ['POST', `/api/trash/${eggs.id}/restore`],
  };
  for (const [name, request] of Object.entries(requests)) {
    await t.test(name, async (t) => {
      const { good, tick, titles, items: [milk, bread, eggs] } = await dated(t, 'Milk', 'Bread', 'Eggs');
      await good('DELETE', `/api/items/${milk.id}`);
      tick(1);
      await good('DELETE', `/api/items/${eggs.id}`);
      tick(MONTH - 1);
      assert.deepEqual(titles(), ['Bread', 'Eggs', 'Milk']);
      await good(...request({ bread, eggs }));
      assert.deepEqual(titles(), ['Bread', 'Eggs', ...(name === 'POST' ? ['New'] : [])]);
    });
  }
});

test('the trash is the same after a restart, and an item can be restored from it', async (t) => {
  const { good, tick, restart, items: [milk, bread, eggs] } = await dated(t, 'Milk', 'Bread', 'Eggs');
  for (const { id } of [eggs, milk]) {
    await good('DELETE', `/api/items/${id}`);
    tick(60_000);
  }
  const kept = await good('GET', '/api/trash');
  assert.deepEqual(kept.map((i) => i.id), [milk.id, eggs.id]);
  await restart();
  assert.deepEqual(await good('GET', '/api/trash'), kept);
  assert.deepEqual(await good('POST', `/api/trash/${eggs.id}/restore`), [bread, eggs]);
});

test('a deleted item keeps its tags in the trash, after a restart and when it is restored, and can be tagged again', async (t) => {
  const { good, restart, items: [milk, bread] } = await dated(t, 'Milk', 'Bread');
  const path = `/api/items/${milk.id}`;
  await good('PATCH', path, { tag: 'work' });
  await good('PATCH', path, { tag: 'Home' });
  const tagged = (...tags) => ({ ...milk, tags });
  await good('DELETE', path);
  assert.deepEqual((await good('GET', '/api/trash')).map((i) => i.tags), [['work', 'Home']]);
  await restart();
  assert.deepEqual(await good('POST', `/api/trash/${milk.id}/restore`), [bread, tagged('work', 'Home')]);
  assert.deepEqual(await good('GET', '/api/items'), [bread, tagged('work', 'Home')]);
  assert.deepEqual(await good('PATCH', path, { tag: 'shop' }), [bread, tagged('work', 'Home', 'shop')]);
  assert.deepEqual(await good('PATCH', path, { untag: 'WORK' }), [bread, tagged('Home', 'shop')]);
});

test('an item in the trash is not found by its tag, and no tag is put on or taken off it', async (t) => {
  const { ask, good, items: [milk, oat] } = await dated(t, 'Milk', 'Oat milk');
  for (const { id } of [milk, oat]) await good('PATCH', `/api/items/${id}`, { tag: 'work' });
  await good('PATCH', `/api/items/${milk.id}`, { tag: 'home' });
  await good('DELETE', `/api/items/${milk.id}`);
  for (const query of ['?tag=work', '?tag=work&q=milk']) assert.deepEqual(await good('GET', `/api/items${query}`), [{ ...oat, tags: ['work'] }]);
  for (const query of ['?tag=home', '?tag=home&q=milk']) assert.deepEqual(await good('GET', `/api/items${query}`), []);

  for (const body of [{ tag: 'shop' }, { untag: 'work' }]) assert.deepEqual(await ask('PATCH', `/api/items/${milk.id}`, body), GONE);
  assert.deepEqual((await good('GET', '/api/trash')).map((i) => i.tags), [['work', 'home']]);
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

const CSV = { 'content-type': 'text/csv' };
const MB = 1024 * 1024;

/** An app of its own with an empty list, for files that go out and come in */
async function fresh(t) {
  const server = createApp({ file: join(await mkdtemp(join(folder, 'files-')), 'items.db') }).listen(0);
  t.after(() => server.close());
  await once(server, 'listening');
  const send = (method, path, body, headers = {}) =>
    fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers, ...(body === undefined ? {} : { body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) }) });
  const ask = async (...request) => {
    const res = await send(...request);
    return { status: res.status, body: await res.json() };
  };
  const good = async (...request) => {
    const { status, body } = await ask(...request);
    assert.equal(status, 200, JSON.stringify(body).slice(0, 200));
    return body;
  };
  return {
    server,
    ask,
    good,
    list: () => good('GET', '/api/items'),
    /** The exported file, as its bytes */
    file: async (format) => {
      const res = await send('GET', `/api/export?format=${format}`);
      assert.equal(res.status, 200);
      return { headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
    },
  };
}

/** The two kinds of files, each with what says so in the request that brings it */
const KINDS = [['json', {}], ['csv', CSV]];

/** Items with everything that an item can have, made one minute after the other */
async function mixed(t, { good }) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-31T10:00:00.000Z') });
  for (const title of ['Rent', 'Milk', 'Water the plants', 'Bread', 'Call home']) {
    await good('POST', '/api/items', { title });
    t.mock.timers.tick(60_000);
  }
  const [rent, milk, plants, bread] = await good('GET', '/api/items');
  await good('PATCH', `/api/items/${rent.id}`, { due: '2026-01-31', repeat: 'monthly', tag: 'home' });
  // Leaves one that is finished and repeated, and the next one: due on February 28, but on the 31st where there is one
  await good('PATCH', `/api/items/${rent.id}`, { done: true, today: '2026-01-31' });
  await good('PATCH', `/api/items/${milk.id}`, { done: true, tag: 'Shop' });
  await good('PATCH', `/api/items/${milk.id}`, { tag: '우리 집' });
  await good('PATCH', `/api/items/${plants.id}`, { due: '2026-02-01', repeat: 'weekly' });
  const items = await good('PATCH', `/api/items/${bread.id}`, { due: '2026-12-31' });
  assert.deepEqual(items.map((i) => [i.done, i.due, i.repeat, i.repeatDay, i.repeated]), [
    [true, '2026-01-31', 'monthly', 31, true],
    [true, undefined, undefined, undefined, undefined],
    [false, '2026-02-01', 'weekly', undefined, undefined],
    [false, '2026-12-31', undefined, undefined, undefined],
    [false, undefined, undefined, undefined, undefined],
    [false, '2026-02-28', 'monthly', 31, undefined],
  ]);
  return items;
}

test('the whole list is exported as a JSON file, in its order, without the trash, whatever is searched for', async (t) => {
  const app = await fresh(t);
  const items = await mixed(t, app);
  const [gone] = items.splice(3, 1);
  await app.good('DELETE', `/api/items/${gone.id}`);
  for (const more of ['', '&q=milk', '&tag=home', '&q=none&tag=none']) {
    const { headers, bytes } = await app.file(`json${more}`);
    assert.equal(headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(headers.get('content-disposition'), 'attachment; filename="todo.json"');
    assert.deepEqual(JSON.parse(bytes), items);
  }
});

test('the whole list is exported as a CSV file that Excel takes for UTF-8, without the trash, whatever is searched for', async (t) => {
  const app = await fresh(t);
  const [milk, bread, eggs] = await app.good('POST', '/api/import', [{ title: '우유' }, { title: 'Bread' }, { title: 'Eggs' }]).then((r) => r.items);
  await app.good('DELETE', `/api/items/${bread.id}`);
  for (const more of ['', '&q=bread', '&tag=none']) {
    const { headers, bytes } = await app.file(`csv${more}`);
    assert.equal(headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.equal(headers.get('content-disposition'), 'attachment; filename="todo.csv"');
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.deepEqual(bytes.subarray(3).toString().split('\r\n'), [
      'id,title,done,created,due,tags,repeat,repeatDay,repeated',
      `${milk.id},우유,false,${milk.created},,,,,`,
      `${eggs.id},Eggs,false,${eggs.created},,,,,`,
      '',
    ]);
  }
});

test('an export in no known format is refused', async (t) => {
  const { ask } = await fresh(t);
  for (const query of ['', '?format=', '?format=xml', '?format=constructor']) {
    assert.deepEqual(await ask('GET', `/api/export${query}`), { status: 400, body: { error: 'Export it as json or csv.' } }, query);
  }
});

test('an exported list is the same after it is imported into an empty one', async (t) => {
  const from = await fresh(t);
  const items = await mixed(t, from);
  for (const [format, headers] of KINDS) {
    const to = await fresh(t);
    const { bytes } = await from.file(format);
    assert.deepEqual(await to.good('POST', '/api/import', bytes, headers), { items, added: 6, skipped: 0 });
    assert.deepEqual(await to.list(), items);
  }
});

test('titles and tags with commas, quotes, line breaks, Korean and emoji come back from a CSV file as they were', async (t) => {
  const texts = ['a, b', '"quoted"', 'two\nlines', 'two\r\nlines', '우유, "빵"', '🥛👨‍👩‍👧', '=1+1', '["a"]'];
  const [from, to] = [await fresh(t), await fresh(t)];
  for (const title of texts) {
    const { id } = (await from.good('POST', '/api/items', { title })).at(-1);
    for (const tag of texts) await from.good('PATCH', `/api/items/${id}`, { tag });
  }
  await to.good('POST', '/api/import', (await from.file('csv')).bytes, { 'content-type': 'Text/CSV; charset=utf-8' });
  const items = await to.list();
  assert.deepEqual(items.map((i) => i.title), texts);
  for (const { tags } of items) assert.deepEqual(tags, texts);
});

test('a title with half of a surrogate pair, or that looks like the way a file has it, comes back from both files as it was', async (t) => {
  const titles = ['우유 \ud83d', '"우유 \\ud83d"', '"\\"우유 \\\\ud83d\\""', '\udc00', '"quoted"', '우유 🥛'];
  const from = await fresh(t);
  for (const title of titles) await from.good('POST', '/api/items', { title });
  const items = await from.list();
  assert.deepEqual(items.map((i) => i.title), titles);
  for (const [format, headers] of KINDS) {
    const to = await fresh(t);
    await to.good('POST', '/api/import', (await from.file(format)).bytes, headers);
    assert.deepEqual(await to.list(), items);
  }
});

test('a title in a CSV file of another app is kept letter by letter, also when it looks like the way an exported file has one', async (t) => {
  const { good, list } = await fresh(t);
  await good('POST', '/api/import', 'title\n"""우유 \\ud83d"""\n', CSV);
  assert.deepEqual((await list()).map((i) => i.title), ['"우유 \\ud83d"']);
});

test('a CSV file is known by its content-type, however that is written', async (t) => {
  for (const type of ['text/csv', 'Text/CSV', 'text/csv;charset=utf-8', 'text/csv ; charset=utf-8', 'text/csv\t; charset=utf-8', 'text/csv \t ;charset=utf-8']) {
    const { good } = await fresh(t);
    const { items } = await good('POST', '/api/import', 'title\nMilk\n', { 'content-type': type });
    assert.deepEqual(items.map((i) => i.title), ['Milk'], type);
  }
});

test('an item with the longest id can be changed and deleted, and a longer id is refused', async (t) => {
  const { ask, good, list } = await fresh(t);
  const id = 'x'.repeat(200);
  const { items: kept } = await good('POST', '/api/import', [{ id, title: 'Milk' }]);
  for (const length of [201, 20_000]) {
    const refused = { status: 400, body: { error: 'Item 2: Keep the id to 200 characters.' } };
    const long = 'x'.repeat(length);
    assert.deepEqual(await ask('POST', '/api/import', [{ title: 'Eggs' }, { id: long, title: 'Bread' }]), refused);
    assert.deepEqual(await ask('POST', '/api/import', `id,title\n,Eggs\n${long},Bread\n`, CSV), refused);
    assert.deepEqual(await list(), kept);
  }
  assert.equal((await good('PATCH', `/api/items/${id}`, { done: true }))[0].done, true);
  assert.deepEqual(await good('DELETE', `/api/items/${id}`), []);
});

test('imported items come after the list, which stays as it was, and a second time they are skipped', async (t) => {
  const from = await fresh(t);
  const items = await mixed(t, from);
  for (const [format, headers] of KINDS) {
    const to = await fresh(t);
    await to.good('POST', '/api/items', { title: 'Eggs' });
    const [eggs] = await to.good('PATCH', `/api/items/${(await to.list())[0].id}`, { done: true, tag: 'shop' });
    const { bytes } = await from.file(format);
    assert.deepEqual(await to.good('POST', '/api/import', bytes, headers), { items: [eggs, ...items], added: 6, skipped: 0 });
    // What was changed since then is not overwritten either
    const changed = await to.good('PATCH', `/api/items/${items[1].id}`, { title: 'Oat milk' });
    assert.deepEqual(await to.good('POST', '/api/import', bytes, headers), { items: changed, added: 0, skipped: 6 });
    assert.deepEqual(await to.list(), changed);
  }
});

test('a file with something wrong adds nothing, and the answer says which item it is and why', async (t) => {
  const { ask, good, list } = await fresh(t);
  const kept = await good('POST', '/api/items', { title: 'Milk' });
  for (const [body, headers, error] of [
    [[{ title: 'Bread' }, { title: 'Eggs', due: '2026-02-30' }, { title: 'Rice' }], {}, 'Item 2: Pick a real date.'],
    ['title,due\nBread,\nEggs,\nRice,2026-02-30\n', CSV, 'Item 3: Pick a real date.'],
    ['title\n"Bread\n', CSV, 'A quote in the CSV is never closed.'],
    ['name\nBread\n', CSV, 'The first line of the CSV needs a title column.'],
    ['[{"title":"Bread"}', {}, 'Send JSON.'],
    ['', {}, 'Send JSON.'],
    // CSV, but nothing says so
    ['title\nBread\n', {}, 'Send JSON.'],
    [{ title: 'Bread' }, {}, 'Send a list of items.'],
    // "빵" as Excel in Korean writes it when it is not told to use UTF-8
    [Buffer.from([...Buffer.from('title\n'), 0xbb, 0xa7]), CSV, 'Save the file as UTF-8.'],
  ]) {
    assert.deepEqual(await ask('POST', '/api/import', body, headers), { status: 400, body: { error } });
    assert.deepEqual(await list(), kept);
  }
});

test('5,000 items can be imported at once and not one more', async (t) => {
  const { ask, good, list } = await fresh(t);
  const items = Array.from({ length: 5001 }, (_, n) => ({ title: `Item ${n}` }));
  assert.deepEqual(await ask('POST', '/api/import', items), { status: 400, body: { error: 'Keep it to 5000 items at once.' } });
  assert.deepEqual(await list(), []);
  const { added, skipped } = await good('POST', '/api/import', items.slice(1));
  assert.deepEqual([added, skipped, (await list()).length], [5000, 0, 5000]);
});

test('a file of 5 MB can be imported and not one byte more, and a much larger one still gets the answer', async (t) => {
  const { ask, list } = await fresh(t);
  const milk = '[{"title":"Milk"}]';
  const refused = { status: 413, body: { error: 'Keep the file to 5 MB.' } };
  assert.deepEqual(await ask('POST', '/api/import', milk.padEnd(5 * MB + 1)), refused);
  // Too many bytes, though not too many letters
  assert.deepEqual(await ask('POST', '/api/import', JSON.stringify(['가'.repeat(2 * MB)])), refused);
  assert.deepEqual(await ask('POST', '/api/import', 'x'.repeat(50 * MB)), refused);
  assert.deepEqual(await list(), []);
  assert.equal((await ask('POST', '/api/import', milk.padEnd(5 * MB))).status, 200);
  assert.deepEqual((await list()).map((i) => i.title), ['Milk']);
});

test('who sends the whole file before reading the answer, as a browser does, is told that it is too large', { timeout: 20_000 }, async (t) => {
  const { server } = await fresh(t);
  const req = http.request({ host: '127.0.0.1', port: server.address().port, method: 'POST', path: '/api/import' });
  const answer = once(req, 'response');
  for (let n = 0; n < 50; n++) await new Promise((done, failed) => req.write(Buffer.alloc(MB, 'x'), (e) => (e ? failed(e) : done())));
  req.end();
  const [res] = await answer;
  res.resume();
  assert.equal(res.statusCode, 413);
});

test('a letter of an imported file that arrives in two parts stays whole', async (t) => {
  const { server, list } = await fresh(t);
  const body = Buffer.from('title\n우유\n');
  const middle = body.indexOf('우') + 1;
  const req = http.request({ host: '127.0.0.1', port: server.address().port, method: 'POST', path: '/api/import', headers: CSV });
  req.write(body.subarray(0, middle));
  await once(server, 'request');
  req.end(body.subarray(middle));
  const [res] = await once(req, 'response');
  res.resume();
  assert.equal(res.statusCode, 200);
  assert.deepEqual((await list()).map((i) => i.title), ['우유']);
});

test('a CSV file with only titles adds one open item for each line, in its order', async (t) => {
  const { good } = await fresh(t);
  const { items, added, skipped } = await good('POST', '/api/import', 'title\r\nMilk\r\n우유\r\n"Bread, eggs"\r\n', CSV);
  assert.deepEqual(items.map((i) => [i.title, i.done]), [['Milk', false], ['우유', false], ['Bread, eggs', false]]);
  assert.deepEqual([added, skipped], [3, 0]);
});

test('an imported item that is in the trash gets an id of its own, once, and both can be in the list', async (t) => {
  const { good, list, file } = await fresh(t);
  const [milk] = await good('POST', '/api/items', { title: 'Milk' });
  const { bytes } = await file('json');
  await good('DELETE', `/api/items/${milk.id}`);
  const trash = await good('GET', '/api/trash');

  const { items, added, skipped } = await good('POST', '/api/import', bytes);
  const [{ id }] = items;
  assert.notEqual(id, milk.id);
  assert.deepEqual([items, added, skipped], [[{ ...milk, id }], 1, 0]);
  assert.deepEqual(await good('GET', '/api/trash'), trash);
  assert.deepEqual(await good('POST', '/api/import', bytes), { items, added: 0, skipped: 1 });

  assert.deepEqual(await good('POST', `/api/trash/${milk.id}/restore`), [...items, milk]);
  // The new id is one that the other paths take
  assert.deepEqual(await good('DELETE', `/api/items/${id}`), [milk]);
  assert.deepEqual(await list(), [milk]);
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

test('with a password the trash is neither shown nor restored from without the cookie', async (t) => {
  const { file, ask, enter } = await locked(t);
  const cookie = await enter();
  const good = async (method, path, body) => {
    const { status, text } = await ask(method, path, { cookie, body });
    assert.equal(status, 200);
    return JSON.parse(text);
  };
  const [item] = await good('POST', '/api/items', { title: 'Milk' });
  await good('DELETE', `/api/items/${item.id}`);
  const kept = await readFile(file);
  const requests = [
    ['GET', '/api/trash'],
    ['POST', `/api/trash/${item.id}/restore`],
  ];
  for (const headers of [{}, { cookie: `${cookie.split('=')[0]}=made-up` }]) {
    for (const [method, path] of requests) {
      const { status, text } = await ask(method, path, headers);
      assert.deepEqual({ status, body: JSON.parse(text) }, { status: 401, body: { error: 'Enter the password first.' } }, `${method} ${path}`);
    }
  }
  assert.deepEqual(await readFile(file), kept);
  assert.deepEqual((await good(...requests[0])).map((i) => i.id), [item.id]);
  assert.deepEqual(await good(...requests[1]), [item]);
});

test('with a password nothing is exported or imported without the cookie', async (t) => {
  const { file, ask, enter } = await locked(t);
  const cookie = await enter();
  assert.equal((await ask('POST', '/api/items', { cookie, body: { title: 'Milk' } })).status, 200);
  const kept = await readFile(file);
  const requests = [
    ['GET', '/api/export?format=json'],
    ['GET', '/api/export?format=csv'],
    ['POST', '/api/import', [{ title: 'Bread' }]],
  ];
  for (const headers of [{}, { cookie: `${cookie.split('=')[0]}=made-up` }]) {
    for (const [method, path, body] of requests) {
      const { status, text } = await ask(method, path, { ...headers, body });
      assert.deepEqual({ status, body: JSON.parse(text) }, { status: 401, body: { error: 'Enter the password first.' } }, `${method} ${path}`);
    }
  }
  assert.deepEqual(await readFile(file), kept);
  for (const [method, path, body] of requests) {
    const { status, text } = await ask(method, path, { cookie, body });
    assert.equal(status, 200);
    assert.match(text, /Milk/);
  }
  assert.deepEqual(JSON.parse((await ask('GET', '/api/items', { cookie })).text).map((i) => i.title), ['Milk', 'Bread']);
});

test('only a file may be larger than 10,000 characters', async (t) => {
  const { ask, enter } = await locked(t);
  const cookie = await enter();
  const [{ id }] = JSON.parse((await ask('POST', '/api/items', { cookie, body: { title: 'Milk' } })).text);
  const large = (body) => JSON.stringify(body).padEnd(10_001);
  for (const [method, path, body] of [
    ['POST', '/api/items', { title: 'Bread' }],
    ['PATCH', `/api/items/${id}`, { title: 'Bread' }],
    ['POST', '/api/login', { password: RIGHT }],
  ]) {
    assert.equal((await ask(method, path, { cookie, body: large(body) })).status, 413, `${method} ${path}`);
    assert.equal((await ask(method, path, { cookie, body: large(body).slice(0, -1) })).status, 200, `${method} ${path}`);
  }
  assert.equal((await ask('POST', '/api/import', { cookie, body: large([{ title: 'Eggs' }]) })).status, 200);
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
const CUT = { status: 401, body: { error: 'This link no longer works.' } };

test('a share token shows the list without the cookie, also what is searched for', async (t) => {
  const { ask, share, items } = await shared(t);
  const token = await share();
  assert.deepEqual(items.map((i) => i.title), ['Milk', 'Bread']);
  assert.deepEqual(await ask('GET', `/api/items?share=${token}`), { status: 200, body: items });
  for (const query of [`share=${token}&q=milk`, `q=milk&share=${token}`]) assert.deepEqual(await ask('GET', `/api/items?${query}`), { status: 200, body: [items[0]] });
  // A cookie from before a restart does not get in the way
  assert.deepEqual(await ask('GET', `/api/items?share=${token}`, { cookie: 'playground=old' }), { status: 200, body: items });
});

/** The shared app after more was done to its items: Milk has a due date, a repeat and a tag, and Eggs is in the trash */
async function sharedMore(t) {
  const app = await shared(t);
  const good = async (method, path, body) => {
    const got = await app.ask(method, path, { cookie: app.cookie, body });
    assert.equal(got.status, 200, `${method} ${path}`);
    return got.body;
  };
  await good('PATCH', `/api/items/${app.items[0].id}`, { due: '2026-12-31', repeat: 'weekly', tag: 'work' });
  const eggs = (await good('POST', '/api/items', { title: 'Eggs' })).at(-1);
  await good('PATCH', `/api/items/${eggs.id}`, { tag: 'work' });
  const items = await good('DELETE', `/api/items/${eggs.id}`);
  assert.deepEqual(items.map((i) => i.title), ['Milk', 'Bread']);
  return { ...app, good, items, eggs };
}

test('a share token changes nothing, and neither makes nor tells nor ends a share token', async (t) => {
  const { file, ask, good, share, items, eggs } = await sharedMore(t);
  const old = await share();
  const token = await share();
  const trash = await good('GET', '/api/trash');
  assert.deepEqual(trash.map((i) => i.id), [eggs.id]);
  const kept = await readFile(file);
  for (const [method, path, body] of [
    ['POST', '/api/items', { title: 'Eggs' }],
    ['PATCH', `/api/items/${items[0].id}`, { done: true }],
    ['PATCH', `/api/items/${items[0].id}`, { done: true, today: '2026-12-31' }],
    ['PATCH', `/api/items/${items[0].id}`, { tag: 'home' }],
    ['PATCH', `/api/items/${items[0].id}`, { untag: 'work' }],
    ['PATCH', `/api/items/${items[0].id}`, { repeat: 'daily' }],
    ['PATCH', `/api/items/${items[0].id}`, { repeat: null }],
    ['DELETE', `/api/items/${items[0].id}`],
    ['GET', '/api/trash'],
    ['POST', `/api/trash/${eggs.id}/restore`],
    ['POST', '/api/import', [{ title: 'Tea' }]],
    ['GET', '/api/export?format=json'],
    ['GET', '/api/export?format=csv'],
    ['POST', '/api/share'],
    ['GET', '/api/share'],
    ['DELETE', '/api/share'],
    ['GET', '/api/other'],
  ]) {
    const name = `${method} ${path} ${JSON.stringify(body)}`;
    const and = path.includes('?') ? '&' : '?';
    // The whole answer, so nothing of an item is in it
    assert.deepEqual(await ask(method, `${path}${and}share=${token}`, { body }), FIRST, name);
    assert.deepEqual(await ask(method, path, { body }), FIRST, `${name} without the token`);
    for (const wrong of [old, 'made-up', '']) assert.deepEqual(await ask(method, `${path}${and}share=${wrong}`, { body }), CUT, `${name} with ${wrong}`);
  }
  assert.deepEqual(await readFile(file), kept);
  assert.deepEqual(await good('GET', '/api/share'), { share: token });
  assert.deepEqual(await ask('GET', `/api/items?share=${token}`), { status: 200, body: items });
  assert.deepEqual(await good('GET', '/api/items'), items);
  assert.deepEqual(await good('GET', '/api/trash'), trash);
});

test('a share token shows the same list as the cookie, without the trash, also by tag', async (t) => {
  const { ask, good, share } = await sharedMore(t);
  const token = await share();
  for (const [query, titles] of [
    ['', ['Milk', 'Bread']],
    ['&q=milk', ['Milk']],
    ['&q=eggs', []],
    ['&tag=work', ['Milk']],
    ['&tag=work&tag=home', []],
    ['&tag=work&q=milk', ['Milk']],
    ['&tag=work&q=bread', []],
  ]) {
    const { status, body } = await ask('GET', `/api/items?share=${token}${query}`);
    assert.equal(status, 200, query);
    assert.deepEqual(body.map((i) => i.title), titles, query);
    assert.deepEqual(body, await good('GET', `/api/items?${query.slice(1)}`), query);
  }
});

test('a share token is no cookie, and the token in the cookie is no share token', async (t) => {
  const { ask, share, cookie } = await shared(t);
  const token = await share();
  const [name, mine] = cookie.split('=');
  for (const [method, path] of [['GET', '/api/items'], ['POST', '/api/share']]) assert.deepEqual(await ask(method, path, { cookie: `${name}=${token}` }), FIRST);
  assert.deepEqual(await ask('GET', `/api/items?share=${mine}`), CUT);
});

test('a new share token takes the place of the old one, and what is no share token opens nothing', async (t) => {
  const { ask, share, cookie, items } = await shared(t);
  const look = (token) => ask('GET', `/api/items?share=${token}`);
  const told = () => ask('GET', '/api/share', { cookie });
  assert.deepEqual(await told(), { status: 200, body: { share: null } });
  for (const token of ['', 'null', 'made-up']) assert.deepEqual(await look(token), CUT, `${token} before there is a link`);
  const old = await share();
  assert.deepEqual(await told(), { status: 200, body: { share: old } });
  const made = await share();
  assert.notEqual(made, old);
  assert.match(made, /^[\w-]{43}$/);
  assert.deepEqual(await told(), { status: 200, body: { share: made } });
  assert.deepEqual(await look(made), { status: 200, body: items });
  for (const token of [old, '', 'made-up', made.slice(1), `${made}x`]) assert.deepEqual(await look(token), CUT, token);
  assert.deepEqual(await ask('GET', '/api/items?share'), CUT);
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
    for (const token of [old, '', 'null']) assert.deepEqual(await look(token), CUT, token);
  }
  assert.deepEqual(await ask('GET', '/api/items', { cookie }), { status: 200, body: items });
  const made = await share();
  assert.notEqual(made, old);
  assert.deepEqual(await look(made), { status: 200, body: items });
  assert.deepEqual(await look(old), CUT);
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

test('without a password ?share= changes nothing for the trash and the files either', async (t) => {
  const { ask, good } = await fresh(t);
  const [milk] = await good('POST', '/api/items', { title: 'Milk' });
  for (const share of ['share=', 'share=made-up']) {
    assert.deepEqual(await good('DELETE', `/api/items/${milk.id}?${share}`), []);
    assert.deepEqual((await good('GET', `/api/trash?${share}`)).map((i) => i.id), [milk.id]);
    assert.deepEqual(await good('POST', `/api/trash/${milk.id}/restore?${share}`), [milk]);
    assert.deepEqual(await good('GET', `/api/export?format=json&${share}`), [milk]);
    assert.deepEqual(await good('POST', `/api/import?${share}`, [milk]), { items: [milk], added: 0, skipped: 1 });
    assert.equal((await ask('GET', `/api/share?${share}`)).status, 404);
  }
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
  for (const path of ['/', '/page.js', '/left.js', '/search.js', '/keys.js', '/fit.js', '/style.css']) assert.equal((await ask('GET', path)).status, 200, path);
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
