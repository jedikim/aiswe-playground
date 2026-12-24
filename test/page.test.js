import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { setImmediate as settled } from 'node:timers/promises';

// Just enough of a browser to run public/page.js
const element = () => ({
  children: [],
  attributes: {},
  on: {},
  classList: {
    names: [],
    toggle(name, on) {
      this.names = this.names.filter((n) => n !== name);
      if (on) this.names.push(name);
    },
  },
  setAttribute(name, value) {
    this.attributes[name] = value;
  },
  focus() {},
  append(...children) {
    this.children.push(...children);
  },
  replaceChildren(...children) {
    this.children = children;
  },
  addEventListener(name, f) {
    this.on[name] = f;
  },
});

// page.js is loaded once, so the tests share one page. Only the search test loads its own
const byId = { items: element(), left: element(), empty: element(), problem: element(), search: Object.assign(element(), { value: '' }), sorted: Object.assign(element(), { checked: false }) };
const form = Object.assign(element(), { title: Object.assign(element(), { value: '' }) });
globalThis.document = { getElementById: (id) => byId[id], querySelector: () => form, createElement: element };
let ok = true;
let answer = [];
let asked = [];
mock.method(globalThis, 'fetch', async (path, { method, body }) => {
  asked.push({ method, path, body: body && JSON.parse(body) });
  return { ok, json: async () => answer };
});
await import('../public/page.js');

test('what is left follows adding, ticking, unticking and deleting', async () => {
  const shows = async (text, hidden) => {
    await settled();
    assert.equal(byId.left.textContent, text);
    assert.equal(byId.left.hidden, hidden);
  };
  const box = () => byId.items.children[0].children[0].children[0];
  const remove = () => byId.items.children[0].children[2];

  await shows('', true);

  answer = [{ id: 'a', title: 'Milk', done: false }];
  form.on.submit({ preventDefault() {} });
  await shows('1 item left', false);

  answer = [{ id: 'a', title: 'Milk', done: true }];
  box().on.change();
  await shows('All done', false);

  answer = [{ id: 'a', title: 'Milk', done: false }];
  box().on.change();
  await shows('1 item left', false);

  answer = [];
  remove().on.click();
  await shows('', true);
  assert.deepEqual(asked.map(({ method }) => method), ['GET', 'POST', 'PATCH', 'PATCH', 'DELETE']);
});

test('the due date of an item is shown, set, cleared and refused', async () => {
  const due = (at = 0) => byId.items.children[at].children[1];
  const pick = async (value) => {
    asked = [];
    due().value = value;
    due().on.change();
    await settled();
  };

  answer = [
    { id: 'a', title: 'Milk', done: false },
    { id: 'b', title: 'Bread', done: false, due: '2026-11-30' },
  ];
  form.on.submit({ preventDefault() {} });
  await settled();
  assert.deepEqual([due(0).type, due(0).value, due(0).attributes['aria-label']], ['date', '', 'Due date for Milk']);
  assert.deepEqual([due(1).type, due(1).value, due(1).attributes['aria-label']], ['date', '2026-11-30', 'Due date for Bread']);

  answer = [{ id: 'a', title: 'Milk', done: false, due: '2026-12-31' }];
  await pick('2026-12-31');
  assert.deepEqual(asked, [{ method: 'PATCH', path: '/api/items/a', body: { due: '2026-12-31' } }]);
  assert.equal(byId.items.children.length, 1);
  assert.equal(due().value, '2026-12-31');

  answer = [{ id: 'a', title: 'Milk', done: false }];
  await pick('');
  assert.deepEqual(asked, [{ method: 'PATCH', path: '/api/items/a', body: { due: null } }]);
  assert.equal(due().value, '');

  ok = false;
  answer = { error: 'Pick a real date.' };
  await pick('2026-12-31');
  assert.equal(byId.problem.textContent, 'Pick a real date.');
});

test('an item past its due date is marked and says so, unless it is done', async () => {
  ok = true;
  answer = [
    { id: 'a', title: 'Past', done: false, due: '2000-01-01' },
    { id: 'b', title: 'Past and done', done: true, due: '2000-01-01' },
    { id: 'c', title: 'Future', done: false, due: '9999-12-31' },
    { id: 'd', title: 'No date', done: false },
  ];
  form.on.submit({ preventDefault() {} });
  await settled();
  const shown = byId.items.children.map((li) => ({
    classes: li.classList.names,
    texts: li.children[0].children.slice(1).map((e) => e.textContent),
  }));
  assert.deepEqual(shown, [
    { classes: ['late'], texts: ['Past', 'Overdue'] },
    { classes: ['done'], texts: ['Past and done'] },
    { classes: [], texts: ['Future'] },
    { classes: [], texts: ['No date'] },
  ]);
});

test('the checkbox sorts by due date without asking the server, and the order stays after every change', async () => {
  const milk = { id: 'a', title: 'Milk', done: false };
  const bread = { id: 'b', title: 'Bread', done: false, due: '9999-02-01' };
  const tea = { id: 'c', title: 'Tea', done: false, due: '9999-01-01' };
  const eggs = { id: 'd', title: 'Eggs', done: false, due: '9999-01-15' };
  const shows = async (...titles) => {
    await settled();
    assert.deepEqual(byId.items.children.map((li) => li.children[0].children[1].textContent), titles);
  };
  const sort = (on) => {
    byId.sorted.checked = on;
    byId.sorted.on.change();
  };
  const add = () => form.on.submit({ preventDefault() {} });

  answer = [milk, bread, tea];
  add();
  await shows('Milk', 'Bread', 'Tea');

  asked = [];
  sort(true);
  await shows('Tea', 'Bread', 'Milk');
  sort(false);
  await shows('Milk', 'Bread', 'Tea');
  sort(true);
  byId.search.value = 'e';
  byId.search.on.input();
  await shows('Tea', 'Bread');
  byId.search.value = '';
  byId.search.on.input();
  assert.deepEqual(asked, []);

  answer = [milk, bread, tea, eggs];
  add();
  await shows('Tea', 'Eggs', 'Bread', 'Milk');

  answer = [milk, bread, { ...tea, done: true }, eggs];
  byId.items.children[0].children[0].children[0].on.change();
  await shows('Tea', 'Eggs', 'Bread', 'Milk');

  answer = [{ ...milk, due: '9998-12-31' }, bread, tea, eggs];
  byId.items.children[3].children[1].on.change();
  await shows('Milk', 'Tea', 'Eggs', 'Bread');

  answer = [milk, bread, eggs];
  byId.items.children[1].children[2].on.click();
  await shows('Eggs', 'Bread', 'Milk');
  assert.deepEqual(asked.map(({ method, path }) => `${method} ${path}`), ['POST /api/items', 'PATCH /api/items/c', 'PATCH /api/items/a', 'DELETE /api/items/c']);

  sort(false);
  await shows('Milk', 'Bread', 'Eggs');
});

test('typing in the search field filters the list without asking the server', async (t) => {
  const byId = { items: element(), left: element(), empty: element(), problem: element(), search: Object.assign(element(), { value: '' }), sorted: Object.assign(element(), { checked: false }) };
  const form = Object.assign(element(), { title: Object.assign(element(), { value: '' }) });
  const milk = { id: 'a', title: 'Milk', done: false };
  const bread = { id: 'b', title: 'Bread', done: false };
  const oat = { id: 'c', title: 'Oat milk', done: false };
  let answer = [milk, bread];
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    asked.push(`${method} ${url}`);
    return { ok: true, json: async () => answer };
  });
  globalThis.document = { getElementById: (id) => byId[id], querySelector: () => form, createElement: element };
  t.after(() => delete globalThis.document);
  const shows = async (titles, text) => {
    await settled();
    assert.deepEqual(byId.items.children.map((li) => li.children[0].children[1].textContent), titles);
    assert.equal(byId.left.textContent, text);
    assert.equal(byId.left.hidden, false);
    assert.equal(byId.empty.hidden, true);
  };
  const type = (value) => {
    byId.search.value = value;
    byId.search.on.input();
  };

  // The query makes it a fresh copy of the module: the tests above have run the other one
  await import('../public/page.js?search');
  await shows(['Milk', 'Bread'], '2 items left');

  type('b');
  await shows(['Bread'], '2 items left');
  type('eggs');
  await shows([], '2 items left');
  type('');
  await shows(['Milk', 'Bread'], '2 items left');
  type(' MILK ');
  await shows(['Milk'], '2 items left');
  assert.deepEqual(asked, ['GET /api/items']);

  answer = [milk, bread, oat];
  form.on.submit({ preventDefault() {} });
  await shows(['Milk', 'Oat milk'], '3 items left');

  answer = [{ ...milk, done: true }, bread, oat];
  byId.items.children[0].children[0].children[0].on.change();
  await shows(['Milk', 'Oat milk'], '2 items left');

  answer = [bread, oat];
  byId.items.children[0].children[2].on.click();
  await shows(['Oat milk'], '2 items left');
  assert.deepEqual(asked, ['GET /api/items', 'POST /api/items', 'PATCH /api/items/a', 'DELETE /api/items/a']);

  type('');
  await shows(['Bread', 'Oat milk'], '2 items left');
});
