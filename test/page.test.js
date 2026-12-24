import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import { setTimeout as later, setImmediate as settled } from 'node:timers/promises';
import { add, change, changeAll, listed, remove, trash, undoAll } from '../src/list.js';

/** How wide an element is. Only the tests about the width set it, for the others everything fits */
let widthOf = () => 0;
/** How high the bar with the number of selected items is */
let barHeight = 0;
/** What is between two elements in a line */
let gap = 0;
globalThis.getComputedStyle = () => ({ columnGap: `${gap}px` });

// Just enough of a browser to run public/page.js
const element = () => ({
  getBoundingClientRect() {
    return { width: widthOf(this) };
  },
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
  focus() {
    const before = document.activeElement;
    if (before === this) return;
    // While the focus moves, nothing has it
    document.activeElement = null;
    before?.on.blur?.();
    document.activeElement = this;
  },
  contains(other) {
    return inside(this).includes(other);
  },
  scrollIntoView() {},
  append(...children) {
    this.children.push(...children);
  },
  replaceChildren(...children) {
    // What is taken off the page loses the focus, and does not hear of it
    if (this.children.flatMap(inside).includes(document.activeElement)) document.activeElement = document.body;
    this.children = children;
  },
  addEventListener(name, f) {
    const first = this.on[name];
    this.on[name] = first ? (e) => [first(e), f(e)] : f;
  },
});

/** As in the browser, it has the value of one of its options, or '' */
const select = () => {
  let picked = '';
  const field = element();
  return Object.defineProperty(field, 'value', {
    get: () => picked,
    set: (value) => (picked = field.children.some((o) => o.value === value) ? value : ''),
  });
};

/** What is in the bar */
const inBar = () => ({
  count: element(),
  all: Object.assign(element(), { tagName: 'BUTTON', type: 'button' }),
  actions: Object.assign(element(), { tagName: 'FIELDSET', disabled: true }),
  finish: Object.assign(element(), { tagName: 'BUTTON', type: 'button' }),
  due: Object.assign(element(), { tagName: 'INPUT', type: 'date', value: '' }),
  'set-due': Object.assign(element(), { tagName: 'BUTTON', type: 'submit' }),
  'clear-due': Object.assign(element(), { tagName: 'BUTTON', type: 'button' }),
  'to-trash': Object.assign(element(), { tagName: 'BUTTON', type: 'button' }),
  tag: Object.assign(element(), { tagName: 'INPUT', type: 'text', value: '' }),
  'add-tag': Object.assign(element(), { tagName: 'BUTTON', type: 'submit' }),
});

/** The elements of public/index.html that page.js looks for */
const elements = (bar = inBar()) => ({
  login: Object.assign(element(), { hidden: true }),
  password: Object.assign(element(), { tagName: 'INPUT', type: 'password', value: '' }),
  add: Object.assign(element(), { title: Object.assign(element(), { tagName: 'INPUT', type: 'text', value: '' }) }),
  problem: element(),
  list: element(),
  search: Object.assign(element(), { tagName: 'INPUT', type: 'search', value: '' }),
  tags: element(),
  left: element(),
  sorted: Object.assign(element(), { tagName: 'INPUT', type: 'checkbox', checked: false }),
  select: Object.assign(element(), { tagName: 'BUTTON', type: 'button' }),
  result: Object.assign(element(), { textContent: '' }),
  undo: Object.assign(element(), { tagName: 'BUTTON', type: 'button', hidden: true }),
  items: element(),
  bar: Object.assign(element(), { hidden: true, children: Object.values(bar), getBoundingClientRect: () => ({ height: barHeight }) }),
  ...bar,
  empty: element(),
  trash: Object.assign(element(), { tagName: 'BUTTON', type: 'button' }),
  bin: Object.assign(element(), { hidden: true }),
  deleted: element(),
  none: Object.assign(element(), { hidden: true }),
  file: Object.assign(element(), { tagName: 'INPUT', type: 'file', value: '', files: [] }),
  imported: Object.assign(element(), { textContent: '' }),
  theme: Object.assign(element(), { tagName: 'BUTTON', type: 'button' }),
  text: element(),
  help: Object.assign(element(), {
    open: false,
    showModal() {
      if (this.open) throw new Error('already open');
      this.open = true;
      // The browser moves the focus into the dialog
      this.focus();
    },
    close() {
      this.open = false;
      this.on.close();
    },
  }),
});

const page = (byId, root = { style: {}, dataset: {} }, body = Object.assign(element(), { tagName: 'BODY' })) => ({
  ...element(),
  documentElement: root,
  body,
  activeElement: body,
  getElementById: (id) => byId[id],
  createElement: (tag) => Object.assign(tag === 'select' ? select() : element(), { tagName: tag.toUpperCase() }),
});

/** An element and everything in it */
const inside = (e) => [e, ...e.children.flatMap(inside)];

const box = (li) => li.children[0].children[0];
const title = (li) => li.children[0].children[1];
/** What the line under the title says, or undefined when there is no such line */
const summary = (li) => li.children[0].children[2]?.children.map((e) => e.textContent);
const isOpen = (li) => title(li).attributes['aria-expanded'] === 'true';
/** The row at this place of the list, after a press on its title when it was closed */
const openRow = (byId, at = 0) => {
  if (!isOpen(byId.items.children[at])) title(byId.items.children[at]).on.click();
  return byId.items.children[at];
};

// page.js is loaded once, so the tests share one page. Only the search, password, theme and text size tests load their own
const byId = elements();
const form = byId.add;
globalThis.document = page(byId);
// What the browser remembers and what the device prefers
const browser = (stored = {}, dark = false) => {
  const device = Object.assign(element(), { matches: dark });
  const localStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => (stored[key] = value) };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: localStorage });
  globalThis.matchMedia = () => device;
  globalThis.window = element();
  return device;
};
browser();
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
  const tick = () => box(byId.items.children[0]).on.change();

  await shows('', true);

  answer = [{ id: 'a', title: 'Milk', done: false }];
  form.on.submit({ preventDefault() {} });
  await shows('1 item left', false);

  answer = [{ id: 'a', title: 'Milk', done: true }];
  tick();
  await shows('All done', false);

  answer = [{ id: 'a', title: 'Milk', done: false }];
  tick();
  await shows('1 item left', false);

  answer = [];
  openRow(byId).children[3].on.click();
  await shows('', true);
  assert.deepEqual(asked.map(({ method }) => method), ['GET', 'POST', 'PATCH', 'PATCH', 'DELETE']);
});

test('the due date of an item is shown, set, cleared and refused', async () => {
  const due = (at = 0) => openRow(byId, at).children[1];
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
    { id: 'past', title: 'Past', done: false, due: '2000-01-01' },
    { id: 'b', title: 'Past and done', done: true, due: '2000-01-01' },
    { id: 'c', title: 'Future', done: false, due: '9999-12-31' },
    { id: 'd', title: 'No date', done: false },
  ];
  form.on.submit({ preventDefault() {} });
  await settled();
  const shown = byId.items.children.map((li) => ({
    classes: li.classList.names,
    texts: summary(li),
  }));
  assert.deepEqual(shown, [
    { classes: ['late'], texts: ['Overdue', 'Jan 1, 2000'] },
    { classes: ['done'], texts: ['Jan 1, 2000'] },
    { classes: [], texts: ['Dec 31, 9999'] },
    { classes: [], texts: undefined },
  ]);
  const past = openRow(byId);
  assert.deepEqual([past.classList.names, summary(past)], [['late'], ['Overdue']]);
});

test('the checkbox sorts by due date without asking the server, and the order stays after every change', async () => {
  const milk = { id: 'a', title: 'Milk', done: false };
  const bread = { id: 'b', title: 'Bread', done: false, due: '9999-02-01' };
  const tea = { id: 'c', title: 'Tea', done: false, due: '9999-01-01' };
  const eggs = { id: 'd', title: 'Eggs', done: false, due: '9999-01-15' };
  const shows = async (...titles) => {
    await settled();
    assert.deepEqual(byId.items.children.map((li) => title(li).textContent), titles);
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
  box(byId.items.children[0]).on.change();
  await shows('Tea', 'Eggs', 'Bread', 'Milk');

  answer = [{ ...milk, due: '9998-12-31' }, bread, tea, eggs];
  openRow(byId, 3).children[1].on.change();
  await shows('Milk', 'Tea', 'Eggs', 'Bread');

  answer = [milk, bread, eggs];
  openRow(byId, 1).children[3].on.click();
  await shows('Eggs', 'Bread', 'Milk');
  assert.deepEqual(asked.map(({ method, path }) => `${method} ${path}`), ['POST /api/items', 'PATCH /api/items/c', 'PATCH /api/items/a', 'DELETE /api/items/c']);

  sort(false);
  await shows('Milk', 'Bread', 'Eggs');
});

test('typing in the search field filters the list without asking the server', async (t) => {
  const byId = elements();
  const form = byId.add;
  const milk = { id: 'a', title: 'Milk', done: false };
  const bread = { id: 'b', title: 'Bread', done: false };
  const oat = { id: 'c', title: 'Oat milk', done: false };
  let answer = [milk, bread];
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    asked.push(`${method} ${url}`);
    return { ok: true, json: async () => answer };
  });
  globalThis.document = page(byId);
  t.after(() => delete globalThis.document);
  const shows = async (titles, text) => {
    await settled();
    assert.deepEqual(byId.items.children.map((li) => title(li).textContent), titles);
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
  box(byId.items.children[0]).on.change();
  await shows(['Milk', 'Oat milk'], '2 items left');

  answer = [bread, oat];
  openRow(byId).children[3].on.click();
  await shows(['Oat milk'], '2 items left');
  assert.deepEqual(asked, ['GET /api/items', 'POST /api/items', 'PATCH /api/items/a', 'DELETE /api/items/a']);

  type('');
  await shows(['Bread', 'Oat milk'], '2 items left');
});

const TYPED = 'made-up horse';
const MILK = { id: 'a', title: 'Milk', done: false };
const json = (status, body) => () => ({ ok: status < 400, status, json: async () => body });
const refused = json(401, { error: 'Enter the password first.' });

/** A page of its own, whose server gives these answers one after the other */
async function answered(t,name, ...answers) {
  const byId = elements();
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (path, { method, body }) => {
    asked.push({ method, path, body: body && JSON.parse(body) });
    return answers.shift()();
  });
  browser();
  globalThis.document = page(byId);
  t.after(() => delete globalThis.document);
  await import(`../public/page.js?${name}`);
  await settled();
  const enter = async (...next) => {
    answers.push(...next);
    byId.password.value = TYPED;
    byId.login.on.submit({ preventDefault() {} });
    await settled();
  };
  const locked = (on) => assert.deepEqual([byId.login.hidden, byId.add.hidden, byId.list.hidden], [!on, on, on]);
  return { byId, asked, answers, enter, locked };
}

test('the password is asked for when the server wants it, and opens the list', async (t) => {
  const { byId, asked, enter, locked } = await answered(t,'password', refused);
  locked(true);

  await enter(json(200, {}), json(200, [MILK]));
  assert.deepEqual(asked, [
    { method: 'GET', path: '/api/items', body: undefined },
    { method: 'POST', path: '/api/login', body: { password: TYPED } },
    { method: 'GET', path: '/api/items', body: undefined },
  ]);
  locked(false);
  assert.equal(byId.password.value, '');
  assert.equal(byId.problem.textContent, '');
  assert.equal(byId.items.children.length, 1);
  assert.equal(byId.left.textContent, '1 item left');
});

test('a refused password shows the reason of the server and keeps the list hidden', async (t) => {
  const { byId, asked, enter, locked } = await answered(t,'refused', refused);
  for (const [status, error] of [[401, 'Wrong password.'], [429, 'Too many tries. Wait a minute.']]) {
    await enter(json(status, { error }));
    assert.equal(byId.problem.textContent, error);
    locked(true);
  }
  assert.equal(asked.length, 3);
});

test('the password is asked for again when the server stops knowing the browser', async (t) => {
  const { byId, answers, enter, locked } = await answered(t,'again', json(200, [MILK]));
  assert.equal(byId.login.hidden, true);
  assert.equal(byId.items.children.length, 1);

  answers.push(refused);
  byId.add.title.value = 'Bread';
  byId.add.on.submit({ preventDefault() {} });
  await settled();
  locked(true);
  assert.equal(byId.add.title.value, 'Bread');

  await enter(json(200, {}), json(200, [MILK]));
  locked(false);
});

test('the password is not repeated on the page or in the console when the login goes wrong', async (t) => {
  const logs = ['log', 'info', 'warn', 'error', 'debug'].map((name) => t.mock.method(console, name, () => {}));
  const { byId, enter, locked } = await answered(t,'quiet', refused);
  const broken = [
    () => ({ ok: false, status: 502, json: async () => JSON.parse(TYPED) }),
    () => ({ ok: true, status: 200, json: async () => JSON.parse(TYPED) }),
    () => {
      throw new TypeError(`Failed to send ${TYPED}`);
    },
  ];
  // What JSON.parse says quotes the text, so showing it would show the password
  assert.throws(() => JSON.parse(TYPED), (e) => e.message.includes(TYPED));
  for (const answer of broken) {
    byId.problem.textContent = '';
    await enter(answer);
    assert.equal(byId.problem.textContent, 'Something went wrong.');
    locked(true);
  }
  for (const [id, { textContent = '' }] of Object.entries(byId)) assert.equal(textContent.includes(TYPED), false, id);
  assert.deepEqual(logs.flatMap((l) => l.mock.calls), []);
});

const BREAD = { id: 'b', title: 'Bread', done: true, due: '9999-01-01' };
const inTrash = (item, gone = '2027-01-23T12:00:00.000Z') => ({ ...item, deleted: '2026-12-24T12:00:00.000Z', gone });

/** A page of its own with these items, and what the tests of the trash do and look at */
async function withTrash(t, name, ...items) {
  const page = await answered(t, name, json(200, items));
  const { byId, asked, answers } = page;
  const press = async (button, ...next) => {
    answers.push(...next);
    asked.length = 0;
    button.on.click();
    await settled();
    assert.equal(answers.length, 0);
    return asked.map(({ method, path }) => `${method} ${path}`);
  };
  return {
    ...page,
    press,
    toggle: (...next) => press(byId.trash, ...next),
    listed: () => byId.items.children.map((li) => li.children[0].children[1].textContent),
    trashed: () => byId.deleted.children.map((li) => li.children[0].textContent),
    open: () => [!byId.bin.hidden, byId.trash.attributes['aria-expanded']],
  };
}

test('the trash is asked for when it is opened, not before and not when it is closed', async (t) => {
  const { byId, asked, press, toggle, open } = await withTrash(t, 'trash', MILK, BREAD);
  assert.deepEqual(asked.map(({ path }) => path), ['/api/items']);
  assert.equal(byId.bin.hidden, true);

  assert.deepEqual(await toggle(json(200, [])), ['GET /api/trash']);
  assert.deepEqual(open(), [true, 'true']);
  assert.equal(byId.none.hidden, false);

  assert.deepEqual(await toggle(), []);
  assert.deepEqual(open(), [false, 'false']);
  assert.deepEqual(await press(openRow(byId).children[3], json(200, [BREAD])), ['DELETE /api/items/a']);
});

test('the trash shows what the server gave in that order, with the day where the person is and a button to restore', async (t) => {
  const zone = process.env.TZ;
  process.env.TZ = 'Asia/Seoul';
  t.after(() => (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));
  const { byId, toggle } = await withTrash(t, 'rows');
  // Half past midnight in Seoul, when the date in UTC is still the 22nd
  await toggle(json(200, [inTrash({ ...MILK, title: '<b>x</b>' }, '2027-01-22T15:30:00.000Z'), inTrash(BREAD, '2027-01-20T12:00:00.000Z')]));
  const rows = byId.deleted.children.map((li) => [...li.children.map((e) => e.textContent), li.children[2].attributes['aria-label']]);
  assert.deepEqual(rows, [
    ['<b>x</b>', 'Gone on 2027-01-23', 'Restore', 'Restore <b>x</b>'],
    ['Bread', 'Gone on 2027-01-20', 'Restore', 'Restore Bread'],
  ]);
  assert.equal(byId.none.hidden, true);
  assert.doesNotMatch(await readFile(new URL('../public/page.js', import.meta.url), 'utf8'), /innerHTML/);
});

test('an item deleted while the trash is open goes from the list and the search to the trash', async (t) => {
  const { byId, press, toggle, listed, trashed } = await withTrash(t, 'delete', MILK, { ...MILK, id: 'c', title: 'Oat milk' });
  await toggle(json(200, []));
  byId.search.value = 'milk';
  byId.search.on.input();
  assert.deepEqual(listed(), ['Milk', 'Oat milk']);

  const calls = await press(openRow(byId, 1).children[3], json(200, [MILK]), json(200, [inTrash({ ...MILK, id: 'c', title: 'Oat milk' })]));
  assert.deepEqual(calls, ['DELETE /api/items/c', 'GET /api/trash']);
  assert.deepEqual(listed(), ['Milk']);
  assert.equal(byId.left.textContent, '1 item left');
  assert.deepEqual(trashed(), ['Oat milk']);
  assert.equal(byId.none.hidden, true);
});

test('a restored item is last in the list as it was, and no longer in the trash', async (t) => {
  const { byId, asked, press, toggle, listed, trashed } = await withTrash(t, 'restore', MILK);
  await toggle(json(200, [inTrash(BREAD)]));
  await press(byId.deleted.children[0].children[2], json(200, [MILK, BREAD]), json(200, []));
  assert.deepEqual(asked, [
    { method: 'POST', path: '/api/trash/b/restore', body: undefined },
    { method: 'GET', path: '/api/trash', body: undefined },
  ]);
  assert.deepEqual(listed(), ['Milk', 'Bread']);
  const li = openRow(byId, 1);
  assert.deepEqual([box(li).checked, li.children[1].value], [true, '9999-01-01']);
  assert.equal(byId.left.textContent, '1 item left');
  assert.deepEqual(trashed(), []);
  assert.equal(byId.none.hidden, false);
});

test('the password is asked for when the server wants it for the trash or to restore, and the trash is closed after it', async (t) => {
  const { byId, press, toggle, enter, locked, trashed, open } = await withTrash(t, 'trash-locked', MILK);
  await toggle(refused);
  locked(true);
  assert.deepEqual(open(), [false, 'false']);

  await enter(json(200, {}), json(200, [MILK]));
  locked(false);
  await toggle(json(200, [inTrash(BREAD)]));
  await press(byId.deleted.children[0].children[2], refused);
  locked(true);
  assert.deepEqual(open(), [false, 'false']);
  assert.deepEqual(trashed(), []);
});

test('what else goes wrong with the trash is shown, and the page goes on working', async (t) => {
  const { byId, press, toggle, locked, trashed, listed, open } = await withTrash(t, 'wrong', MILK);
  byId.login.hidden = true;
  byId.add.hidden = byId.list.hidden = false;
  await toggle(json(500, { error: 'Something went wrong.' }));
  assert.equal(byId.problem.textContent, 'Something went wrong.');
  assert.deepEqual(open(), [false, 'false']);

  await toggle(json(200, [inTrash(BREAD)]));
  assert.equal(byId.problem.textContent, '');
  await press(byId.deleted.children[0].children[2], json(404, { error: 'That item is gone.' }));
  assert.equal(byId.problem.textContent, 'That item is gone.');
  locked(false);
  assert.deepEqual(listed(), ['Milk']);
  assert.deepEqual(trashed(), ['Bread']);

  await press(byId.deleted.children[0].children[2], json(200, [MILK, BREAD]), json(200, []));
  assert.equal(byId.problem.textContent, '');
  assert.deepEqual(listed(), ['Milk', 'Bread']);
});

test('a trash that is closed before the server answers stays closed and empty', async (t) => {
  const { byId, answers, trashed, open } = await withTrash(t, 'closed', MILK);
  answers.push(json(200, [inTrash(BREAD)]));
  byId.trash.on.click();
  byId.trash.on.click();
  await settled();
  assert.deepEqual(open(), [false, 'false']);
  assert.deepEqual(trashed(), []);
});

test('restoring into an empty list shows the item and what is left', async (t) => {
  const { byId, press, toggle, listed } = await withTrash(t, 'first');
  assert.deepEqual([byId.left.hidden, byId.empty.hidden], [true, false]);
  await toggle(json(200, [inTrash(MILK)]));
  await press(byId.deleted.children[0].children[2], json(200, [MILK]), json(200, []));
  assert.deepEqual(listed(), ['Milk']);
  assert.equal(byId.left.textContent, '1 item left');
  assert.deepEqual([byId.left.hidden, byId.empty.hidden], [false, true]);
});

test('two items restored right after each other are both in the list, also when the first answer is slow', async (t) => {
  const { byId, toggle, listed, trashed } = await withTrash(t, 'both');
  const tea = { id: 'c', title: 'Tea', done: false };
  await toggle(json(200, [inTrash(MILK), inTrash(tea)]));

  // A server that restores at once, and whose first answer takes long to arrive
  const slow = Promise.withResolvers();
  const list = [];
  let trash = [MILK, tea];
  t.mock.method(globalThis, 'fetch', async (path, { method }) => {
    if (method === 'GET') return json(200, trash.map((i) => inTrash(i)))();
    const item = trash.find((i) => path === `/api/trash/${i.id}/restore`);
    trash = trash.filter((i) => i !== item);
    list.push(item);
    const answer = json(200, [...list])();
    if (item === MILK) await slow.promise;
    return answer;
  });
  const [first, second] = byId.deleted.children;
  first.children[2].on.click();
  second.children[2].on.click();
  await settled();
  slow.resolve();
  await settled();
  assert.deepEqual(listed(), ['Milk', 'Tea']);
  assert.equal(byId.left.textContent, '2 items left');
  assert.deepEqual(trashed(), []);
  assert.equal(byId.none.hidden, false);
});

test('an item restored while the list is narrowed to a tag is shown with its tags when it has that tag, and only then', async (t) => {
  const milk = { ...MILK, tags: ['work'] };
  const tea = { id: 'c', title: 'Tea', done: false, tags: ['Home', 'Work'] };
  const { byId, press, toggle, listed, trashed } = await withTrash(t, 'tagged', milk, BREAD);
  const buttons = () => byId.tags.children.map((b) => [b.textContent, b.attributes['aria-pressed']]);
  byId.tags.children[0].on.click();
  assert.deepEqual(listed(), ['Milk']);

  const eggs = { id: 'd', title: 'Eggs', done: false, tags: ['Home'] };
  await toggle(json(200, [inTrash(tea), inTrash(eggs)]));
  // The trash has the title, the day and the button, and its tags are not among those to pick
  assert.deepEqual(byId.deleted.children.map((li) => li.children.length), [3, 3]);
  assert.deepEqual(buttons(), [['work', 'true']]);

  const restore = () => byId.deleted.children[0].children[2];
  assert.deepEqual(await press(restore(), json(200, [milk, BREAD, tea]), json(200, [inTrash(eggs)])), ['POST /api/trash/c/restore', 'GET /api/trash']);
  assert.deepEqual(listed(), ['Milk', 'Tea']);
  const tags = openRow(byId, 1).children[4].children.slice(0, -1);
  assert.deepEqual(tags.map((one) => one.children[0].textContent), ['Home', 'Work']);
  assert.deepEqual(buttons(), [['work', 'true'], ['Home', 'false']]);

  await press(restore(), json(200, [milk, BREAD, tea, eggs]), json(200, []));
  assert.deepEqual(listed(), ['Milk', 'Tea']);
  assert.equal(byId.left.textContent, '3 items left');
  assert.deepEqual(trashed(), []);
});

// What the server answers to a request that is overtaken by a later one
const overtaken = { list: json(200, []), error: json(500, { error: 'Something went wrong.' }), password: refused };

for (const [kind, old] of Object.entries(overtaken)) {
  test(`an older answer about the trash does not replace a newer one: ${kind}`, async (t) => {
    const { byId, answers, press, trashed, open } = await withTrash(t, `trash-${kind}`, MILK);
    const slow = Promise.withResolvers();
    answers.push(() => slow.promise);
    byId.trash.on.click();
    await press(openRow(byId).children[3], json(200, []), json(200, [inTrash(MILK)]));
    assert.deepEqual(trashed(), ['Milk']);

    slow.resolve(old());
    await settled();
    assert.deepEqual(trashed(), ['Milk']);
    assert.equal(byId.none.hidden, true);
    assert.deepEqual(open(), [true, 'true']);
    assert.equal(byId.problem.textContent, '');
  });

  test(`the first answer with the list does not undo a restore that came before it: ${kind}`, async (t) => {
    const slow = Promise.withResolvers();
    const { byId, answers } = await answered(t, `list-${kind}`, () => slow.promise);
    answers.push(json(200, [inTrash(MILK)]), json(200, [MILK]), json(200, []));
    byId.trash.on.click();
    await settled();
    byId.deleted.children[0].children[2].on.click();
    await settled();

    slow.resolve(old());
    await settled();
    assert.equal(answers.length, 0);
    assert.equal(byId.items.children.length, 1);
    assert.equal(byId.left.textContent, '1 item left');
    assert.deepEqual([byId.left.hidden, byId.empty.hidden, byId.bin.hidden], [false, true, false]);
    assert.equal(byId.problem.textContent, '');
  });
}

/** A page of its own with these items, and what the tests of the import do and look at */
async function withFiles(t, name, ...items) {
  const page = await answered(t, name, json(200, items));
  const { byId } = page;
  const asked = [];
  let answers = [];
  t.mock.method(globalThis, 'fetch', async (path, { method, headers, body }) => {
    asked.push({ method, path, type: headers?.['content-type'], body });
    return answers.shift()();
  });
  const pick = (file) => {
    // As in the browser: with the same file still in the field nothing changes
    if (byId.file.value === file.name) return;
    byId.file.files = [file];
    byId.file.value = file.name;
    byId.file.on.change();
  };
  return {
    ...page,
    asked,
    pick,
    async bring(file, ...next) {
      answers = next;
      asked.length = 0;
      pick(file);
      await settled();
      assert.equal(answers.length, 0);
    },
    will: (...next) => (answers = next),
    listed: () => byId.items.children.map((li) => li.children[0].children[1].textContent),
    says: () => [byId.imported.textContent, byId.problem.textContent],
  };
}
const TEA = { id: 'c', title: 'Tea', done: false, tags: ['work'] };
const wrongItem = json(400, { error: 'Item 2: <b>Write something first.</b>' });

test('a picked file is sent once as it is, as CSV when its name says so and else as JSON', async (t) => {
  const { asked, bring } = await withFiles(t, 'send');
  for (const [name, type] of [['todo.csv', 'text/csv'], ['TODO.CSV', 'text/csv'], ['todo.json', 'application/json'], ['csv.json', 'application/json']]) {
    const file = new File(['title\nMilk'], name);
    await bring(file, json(200, { items: [], added: 0, skipped: 0 }));
    assert.equal(asked.length, 1);
    const [{ body, ...rest }] = asked;
    assert.deepEqual(rest, { method: 'POST', path: '/api/import', type });
    assert.equal(body === file, true);
  }
});

test('nothing is sent when the choice of a file is taken back', async (t) => {
  const { byId, asked, says } = await withFiles(t, 'back', MILK);
  byId.file.on.change();
  await settled();
  assert.deepEqual(asked, []);
  assert.deepEqual(says(), ['', '']);
});

test('after an import the page shows the new list, narrowed as before, and how many were added and skipped', async (t) => {
  const { byId, bring, listed, says } = await withFiles(t, 'import', { ...MILK, tags: ['work'] });
  byId.tags.children[0].on.click();
  byId.search.value = 't';
  byId.search.on.input();
  assert.deepEqual(listed(), []);

  const items = [{ ...MILK, tags: ['work'] }, TEA, { ...TEA, id: 'd', title: 'Toast', tags: [] }, { ...TEA, id: 'e', title: 'Eggs' }];
  await bring(new File(['[]'], 'todo.json'), json(200, { items, added: 3, skipped: 2 }));
  assert.deepEqual(says(), ['Added 3, skipped 2.', '']);
  assert.deepEqual(listed(), ['Tea']);
  assert.equal(byId.tags.children[0].attributes['aria-pressed'], 'true');
  assert.equal(byId.left.textContent, '4 items left');
});

test('a refused file shows the reason of the server as text, leaves the list, and the counts from before are gone', async (t) => {
  const { byId, bring, listed, says } = await withFiles(t, 'refuse', MILK);
  await bring(new File(['[]'], 'todo.json'), json(200, { items: [MILK, TEA], added: 1, skipped: 0 }));
  assert.deepEqual(says(), ['Added 1, skipped 0.', '']);
  await bring(new File(['[]'], 'wrong.json'), wrongItem);
  assert.deepEqual(says(), ['', 'Item 2: <b>Write something first.</b>']);
  assert.deepEqual(listed(), ['Milk', 'Tea']);
  assert.equal(byId.left.textContent, '2 items left');
});

test('a file of more than 5 MB is refused without asking the server, and one of 5 MB is sent', async (t) => {
  const { byId, asked, bring, says } = await withFiles(t, 'large', MILK);
  const most = 5 * 1024 * 1024;
  await bring(new File([new Uint8Array(most)], 'most.csv'), json(200, { items: [MILK], added: 0, skipped: 1 }));
  assert.equal(asked.length, 1);
  await bring(new File([new Uint8Array(most + 1)], 'more.csv'));
  assert.deepEqual(asked, []);
  assert.deepEqual(says(), ['', 'Keep the file to 5 MB.']);
  assert.equal(byId.file.value, '');
});

test('the password is asked for when the server wants it for an import', async (t) => {
  const { byId, bring, locked } = await withFiles(t, 'import-locked', MILK);
  await bring(new File(['[]'], 'todo.json'), refused);
  locked(true);
  assert.equal(byId.file.value, '');
});

test('the same file can be picked again after it was added and after it was refused', async (t) => {
  const { byId, asked, bring } = await withFiles(t, 'same', MILK);
  const file = new File(['[]'], 'todo.json');
  for (const answer of [wrongItem, json(200, { items: [MILK], added: 0, skipped: 1 }), wrongItem]) {
    await bring(file, answer);
    assert.equal(asked.length, 1);
    assert.equal(byId.file.value, '');
  }
});

test('a change right after an import waits for its answer, and the last list stays', async (t) => {
  const { byId, asked, pick, will, listed, says } = await withFiles(t, 'import-order', MILK);
  const slow = Promise.withResolvers();
  will(() => slow.promise, json(200, [MILK, TEA, BREAD]));
  pick(new File(['[]'], 'todo.json'));
  byId.add.title.value = 'Bread';
  byId.add.on.submit({ preventDefault() {} });
  await settled();
  assert.deepEqual(asked.map(({ path }) => path), ['/api/import']);

  slow.resolve(json(200, { items: [MILK, TEA], added: 1, skipped: 0 })());
  await settled();
  assert.deepEqual(asked.map(({ path }) => path), ['/api/import', '/api/items']);
  assert.deepEqual(listed(), ['Milk', 'Tea', 'Bread']);
  assert.deepEqual(says(), ['Added 1, skipped 0.', '']);
});

test('the first answer with the list does not undo an import that came before it', async (t) => {
  const slow = Promise.withResolvers();
  const { byId } = await answered(t, 'import-first', () => slow.promise);
  t.mock.method(globalThis, 'fetch', async () => json(200, { items: [MILK], added: 1, skipped: 0 })());
  byId.file.files = [new File(['[]'], 'todo.json')];
  byId.file.on.change();
  await settled();
  slow.resolve(json(200, [])());
  await settled();
  assert.equal(byId.items.children.length, 1);
});

test('an import that is answered after a later refusal leaves the reason of that on the page, and the open item open', async (t) => {
  const { byId, pick, will, listed, says } = await withFiles(t, 'import-reason', MILK);
  openRow(byId);
  const slow = Promise.withResolvers();
  will(() => slow.promise, json(500, { error: 'Something went wrong.' }));
  pick(new File(['[]'], 'todo.json'));
  await settled();
  byId.trash.on.click();
  await settled();
  assert.deepEqual(says(), ['', 'Something went wrong.']);

  slow.resolve(json(200, { items: [MILK, TEA], added: 1, skipped: 0 })());
  await settled();
  assert.deepEqual(says(), ['Added 1, skipped 0.', 'Something went wrong.']);
  assert.deepEqual(listed(), ['Milk', 'Tea']);
  assert.deepEqual(byId.items.children.map(isOpen), [true, false]);
});

test('of two files picked right after each other, the counts of the first are gone when the second is refused', async (t) => {
  const { pick, will, listed, says } = await withFiles(t, 'import-two', MILK);
  will(json(200, { items: [MILK, TEA], added: 1, skipped: 0 }), wrongItem);
  pick(new File(['[]'], 'todo.json'));
  pick(new File(['[]'], 'wrong.json'));
  await settled();
  assert.deepEqual(says(), ['', 'Item 2: <b>Write something first.</b>']);
  assert.deepEqual(listed(), ['Milk', 'Tea']);
});

test('a file that is too large is refused after the import before it is answered, and changes go on after it', async (t) => {
  for (const [name, first, titles] of [
    ['added', json(200, { items: [MILK, TEA], added: 1, skipped: 0 }), ['Milk', 'Tea']],
    ['refused', wrongItem, ['Milk']],
  ]) {
    const { byId, asked, pick, will, listed, says } = await withFiles(t, `import-large-${name}`, MILK);
    const slow = Promise.withResolvers();
    will(() => slow.promise, json(200, [MILK, BREAD]));
    pick(new File(['[]'], 'todo.json'));
    pick(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'more.csv'));
    await settled();
    slow.resolve(first());
    await settled();
    assert.equal(asked.length, 1);
    assert.deepEqual(listed(), titles);
    assert.deepEqual(says(), ['', 'Keep the file to 5 MB.']);
    assert.equal(byId.file.value, '');

    byId.add.on.submit({ preventDefault() {} });
    await settled();
    assert.deepEqual(listed(), ['Milk', 'Bread']);
  }
});

let opened = 0;
/** Opens the page as a fresh copy of the module */
async function open(t, stored, dark) {
  const byId = elements();
  const root = { style: {}, dataset: {} };
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    asked.push(`${method} ${url}`);
    return { ok: true, json: async () => [] };
  });
  const device = browser(stored, dark);
  globalThis.document = page(byId, root);
  t.after(() => delete globalThis.document);
  await import(`../public/page.js?theme${++opened}`);
  await settled();
  return { asked, device, press: () => byId.theme.on.click(), shows: () => [root.style.colorScheme, byId.theme.textContent], pressText: () => byId.text.on.click(), showsText: () => [root.dataset.text, byId.text.textContent] };
}

test('the button switches between light and dark without asking the server, and the choice is there after opening again', async (t) => {
  const stored = {};
  let page = await open(t, stored, false);
  page.press();
  assert.deepEqual(page.shows(), ['dark', 'Light mode']);
  assert.deepEqual(stored, { theme: 'dark' });
  await settled();
  assert.deepEqual(page.asked, ['GET /api/items']);

  page = await open(t, stored, false);
  assert.deepEqual(page.shows(), ['dark', 'Light mode']);
  page.press();
  assert.deepEqual(page.shows(), ['light', 'Dark mode']);
  assert.deepEqual(stored, { theme: 'light' });
  await settled();
  assert.deepEqual(page.asked, ['GET /api/items']);
  assert.deepEqual((await open(t, stored, true)).shows(), ['light', 'Dark mode']);
});

test('without a choice the page follows the device, also when it changes, and the first press goes the other way', async (t) => {
  const stored = {};
  const page = await open(t, stored, false);
  assert.deepEqual(page.shows(), ['', 'Dark mode']);
  page.device.matches = true;
  page.device.on.change();
  assert.deepEqual(page.shows(), ['', 'Light mode']);
  assert.deepEqual(stored, {});
  page.press();
  assert.deepEqual(page.shows(), ['light', 'Dark mode']);
});

test('a browser that blocks storage still shows the list and switches', async (t) => {
  const blocked = new Proxy({}, { get: () => { throw new Error('blocked'); }, set: () => { throw new Error('blocked'); } });
  const page = await open(t, blocked, false);
  assert.deepEqual(page.asked, ['GET /api/items']);
  page.press();
  assert.deepEqual(page.shows(), ['dark', 'Light mode']);
});

test('the button switches large text on and off without asking the server, and the choice is there after opening again', async (t) => {
  const stored = {};
  let page = await open(t, stored, false);
  assert.deepEqual(page.showsText(), ['normal', 'Large text']);
  assert.deepEqual(stored, {});
  page.pressText();
  assert.deepEqual(page.showsText(), ['large', 'Normal text']);
  assert.deepEqual(page.shows(), ['', 'Dark mode']);
  assert.deepEqual(stored, { text: 'large' });
  await settled();
  assert.deepEqual(page.asked, ['GET /api/items']);

  page = await open(t, stored, false);
  assert.deepEqual(page.showsText(), ['large', 'Normal text']);
  page.pressText();
  assert.deepEqual(page.showsText(), ['normal', 'Large text']);
  await settled();
  assert.deepEqual(page.asked, ['GET /api/items']);
  assert.deepEqual((await open(t, stored, false)).showsText(), ['normal', 'Large text']);
});

test('a browser that blocks storage still shows the list and switches the text size', async (t) => {
  const blocked = new Proxy({}, { get: () => { throw new Error('blocked'); }, set: () => { throw new Error('blocked'); } });
  const page = await open(t, blocked, false);
  assert.deepEqual(page.asked, ['GET /api/items']);
  assert.deepEqual(page.showsText(), ['normal', 'Large text']);
  page.pressText();
  assert.deepEqual(page.showsText(), ['large', 'Normal text']);
  page.pressText();
  assert.deepEqual(page.showsText(), ['normal', 'Large text']);
});

let tagPages = 0;
/** A page of its own with these items, whose server keeps the rules of src/list.js */
async function withTags(t, ...items) {
  const byId = elements();
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (path, { method, body }) => {
    const sent = body && JSON.parse(body);
    const id = path.split('/')[3];
    if (method !== 'GET') asked.push({ method, path, body: sent });
    try {
      if (method === 'POST') items = add(items, sent, { id: sent.title, now: '' });
      if (method === 'PATCH') items = change(items, id, sent, { id: `after ${id}`, now: '' });
      if (method === 'DELETE') items = remove(items, id, { now: '2026-12-24T12:00:00.000Z' });
      return json(200, listed(items))();
    } catch (e) {
      return json(e.status, { error: e.message })();
    }
  });
  browser();
  globalThis.document = page(byId);
  t.after(() => delete globalThis.document);
  await import(`../public/page.js?tags${++tagPages}`);
  await settled();
  const place = (name) => byId.items.children.findIndex((li) => title(li).textContent === name);
  const open = (title) => openRow(byId, place(title));
  const parts = (title) => open(title).children[4].children;
  return {
    byId,
    asked,
    li: (title) => byId.items.children[place(title)],
    open,
    titles: () => byId.items.children.map((li) => title(li).textContent),
    tags: (title) => parts(title).slice(0, -1).map((one) => one.children[0].textContent),
    off: (title, tag) => parts(title).find((one) => one.children[0].textContent === tag).children[1],
    form: (title) => parts(title).at(-1),
    async put(title, tag) {
      const form = parts(title).at(-1);
      form.children[0].value = tag;
      form.on.submit({ preventDefault() {} });
      await settled();
    },
    buttons: () => byId.tags.children.map((b) => [b.textContent, b.attributes['aria-pressed']]),
    press: (tag) => byId.tags.children.find((b) => b.textContent === tag).on.click(),
    type(value) {
      byId.search.value = value;
      byId.search.on.input();
    },
    sort(on) {
      byId.sorted.checked = on;
      byId.sorted.on.change();
    },
  };
}
const item = (title, tags, due) => ({ id: title, title, done: false, ...(tags && { tags }), ...(due && { due }) });

test('the tags of an item are shown in their order, put on and taken off one at a time', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work', 'Alpha']));
  assert.deepEqual(page.tags('Milk'), []);
  assert.deepEqual(page.tags('Report'), ['work', 'Alpha']);
  const [field, button] = page.form('Milk').children;
  assert.deepEqual([field.maxLength, field.attributes['aria-label']], [30, 'New tag for Milk']);
  assert.deepEqual([button.type, button.textContent, button.attributes['aria-label']], ['submit', 'Add tag', 'Add tag to Milk']);
  assert.equal(page.off('Report', 'work').attributes['aria-label'], 'Take tag work off Report');

  await page.put('Milk', 'shop');
  assert.deepEqual(page.asked, [{ method: 'PATCH', path: '/api/items/Milk', body: { tag: 'shop' } }]);
  assert.deepEqual(page.tags('Milk'), ['shop']);

  page.asked.length = 0;
  page.off('Report', 'work').on.click();
  await settled();
  assert.deepEqual(page.asked, [{ method: 'PATCH', path: '/api/items/Report', body: { untag: 'work' } }]);
  assert.deepEqual(page.tags('Report'), ['Alpha']);
  assert.deepEqual(page.tags('Milk'), ['shop']);
});

test('a refused tag shows the reason of the server and leaves the list, until something works', async (t) => {
  const ten = Array.from({ length: 10 }, (_, n) => `t${n}`);
  const page = await withTags(t, item('Full', ten), item('Milk'));
  for (const [title, tag, reason] of [
    ['Milk', ' ', 'Write something first.'],
    ['Milk', 'x'.repeat(31), 'Keep it to 30 characters.'],
    ['Full', 'one more', 'Keep it to 10 tags.'],
  ]) {
    await page.put(title, tag);
    assert.equal(page.byId.problem.textContent, reason);
    assert.deepEqual(page.tags('Full'), ten);
    assert.deepEqual(page.tags('Milk'), []);
  }
  await page.put('Milk', 'shop');
  assert.equal(page.byId.problem.textContent, '');
});

test('every tag in use has one button above the list, and without tags there are none', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['Work']), item('Desk', ['home', 'work']));
  assert.deepEqual(page.buttons(), [['Work', 'false'], ['home', 'false']]);
  assert.equal(page.byId.tags.hidden, false);
  openRow(page.byId, 1).children[3].on.click();
  await settled();
  openRow(page.byId, 1).children[3].on.click();
  await settled();
  assert.deepEqual(page.buttons(), []);
  assert.equal(page.byId.tags.hidden, true);
});

test('picking tags narrows the list to the items that have them all, and letting go widens it', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['Work']), item('Desk', ['home', 'work']));
  page.press('Work');
  assert.deepEqual(page.buttons(), [['Work', 'true'], ['home', 'false']]);
  assert.deepEqual(page.titles(), ['Report', 'Desk']);
  page.press('home');
  assert.deepEqual(page.titles(), ['Desk']);
  page.press('Work');
  assert.deepEqual(page.buttons(), [['Work', 'false'], ['home', 'true']]);
  assert.deepEqual(page.titles(), ['Desk']);
  page.press('home');
  assert.deepEqual(page.titles(), ['Milk', 'Report', 'Desk']);
  assert.deepEqual(page.asked, []);
});

test('tags, search and sorting work together, whichever comes first', async (t) => {
  const page = await withTags(
    t,
    item('Tea now', ['shop'], '9999-03-01'),
    item('Tea later', ['shop']),
    item('Tea first', ['Shop'], '9999-01-01'),
    item('Tea at work', ['work'], '9999-02-01'),
    item('Bread', ['shop'], '9999-01-15'),
  );
  const steps = {
    tag: [() => page.press('shop'), () => page.press('shop')],
    search: [() => page.type('tea'), () => page.type('')],
    sort: [() => page.sort(true), () => page.sort(false)],
  };
  const all = page.titles();
  for (const order of [['tag', 'search', 'sort'], ['tag', 'sort', 'search'], ['search', 'tag', 'sort'], ['search', 'sort', 'tag'], ['sort', 'tag', 'search'], ['sort', 'search', 'tag']]) {
    for (const name of order) steps[name][0]();
    assert.deepEqual(page.titles(), ['Tea first', 'Tea now', 'Tea later'], order.join());
    for (const name of order) steps[name][1]();
    assert.deepEqual(page.titles(), all, order.join());
  }
});

test('a picked tag stays picked while the list changes, until no item has it', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['Work']), item('Desk', ['work']));
  page.press('Work');
  page.byId.add.title.value = 'Bread';
  page.byId.add.on.submit({ preventDefault() {} });
  await settled();
  assert.deepEqual(page.titles(), ['Report', 'Desk']);

  // The button is now written as the next item has it, and is still picked
  page.off('Report', 'Work').on.click();
  await settled();
  assert.deepEqual(page.buttons(), [['work', 'true']]);
  assert.deepEqual(page.titles(), ['Desk']);

  page.off('Desk', 'work').on.click();
  await settled();
  assert.deepEqual(page.buttons(), []);
  assert.deepEqual(page.titles(), ['Milk', 'Report', 'Desk', 'Bread']);

  await page.put('Milk', 'work');
  assert.deepEqual(page.buttons(), [['work', 'false']]);
  page.press('work');
  page.open('Milk').children[3].on.click();
  await settled();
  assert.deepEqual(page.titles(), ['Report', 'Desk', 'Bread']);
});

test('a tag is shown as the text it is, never as HTML', async (t) => {
  const page = await withTags(t, item('Milk', ['<b>x</b>']));
  assert.deepEqual(page.tags('Milk'), ['<b>x</b>']);
  assert.deepEqual(page.buttons(), [['<b>x</b>', 'false']]);
  assert.doesNotMatch(await readFile(new URL('../public/page.js', import.meta.url), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML/);
});

const repeat = (li) => li.children[2];
const pick = async (field, value) => {
  field.value = value;
  field.on.change();
  await settled();
};

const FULL = { ...item('Report', ['work', 'Alpha', '<b>x</b>'], '9999-12-31'), repeat: 'monthly' };

test('a closed item has only its checkbox, its title and what is set, in one line of text', async (t) => {
  const page = await withTags(t, item('Milk'), FULL, item('Call', ['home']), { ...item('Rent', null, '2000-01-01'), repeat: 'daily' }, { ...item('Bins', null, '9999-01-05'), repeat: 'weekly' });
  const tags = (title) => inside(page.li(title)).map((e) => e.tagName);
  assert.deepEqual(tags('Milk'), ['LI', 'DIV', 'INPUT', 'BUTTON']);
  assert.deepEqual(tags('Report'), ['LI', 'DIV', 'INPUT', 'BUTTON', 'DIV', 'SPAN', 'SPAN', 'SPAN', 'SPAN', 'SPAN']);
  assert.deepEqual(['Milk', 'Report', 'Call', 'Rent', 'Bins'].map((title) => summary(page.li(title))), [
    undefined,
    ['Dec 31, 9999', 'Monthly', 'work', 'Alpha', '<b>x</b>'],
    ['home'],
    ['Overdue', 'Jan 1, 2000', 'Daily'],
    ['Jan 5, 9999', 'Weekly'],
  ]);
  const { type, attributes } = box(page.li('Milk'));
  assert.deepEqual([type, attributes['aria-label']], ['checkbox', 'Done Milk']);
});

/** Gives the lines under the titles this width. A letter is 10 wide, 20 in large text, and there is 10 between two texts. What is not on the page, or hidden, has no width */
function lay(t, line) {
  gap = 10;
  widthOf = (e) => {
    const list = document.getElementById('list');
    if (list.hidden || !inside(document.getElementById('items')).includes(e)) return 0;
    if (e.className === 'summary') return line;
    return e.textContent.length * (document.documentElement.dataset.text === 'large' ? 20 : 10);
  };
  t.after(() => {
    gap = 0;
    widthOf = () => 0;
  });
  return (width) => {
    line = width;
    window.on.resize();
  };
}
const TEN = Array.from({ length: 10 }, (_, n) => `tag${n}`);
const SET = ['Dec 31, 9999', 'Monthly'];
const LONG = { ...item('Report', TEN, '9999-12-31'), repeat: 'monthly' };

test('a closed item shows the first tags that fit and counts the others, again when the window changes', async (t) => {
  const resize = lay(t, 390);
  const page = await withTags(t, LONG, item('Milk'), item('Desk', ['home', 'work']), { ...item('Rent', TEN, '2000-01-01'), repeat: 'daily' });
  const shows = (...texts) => assert.deepEqual(summary(page.li('Report')), [...SET, ...texts]);
  // The date and the repeat take 210 with what is between, a tag 50 and the count 30
  shows('tag0', 'tag1', 'tag2', '+7');
  assert.deepEqual(summary(page.li('Desk')), ['home', 'work']);
  assert.equal(summary(page.li('Milk')), undefined);

  resize(389);
  shows('tag0', 'tag1', '+8');
  resize(699);
  shows(...TEN.slice(0, 9), '+1');
  resize(700);
  shows(...TEN);
  // Only tags make place, also when there is not enough for the rest
  resize(100);
  shows('+10');
  assert.deepEqual(summary(page.li('Rent')), ['Overdue', 'Jan 1, 2000', 'Daily', '+10']);
  assert.deepEqual(summary(page.li('Desk')), ['home', 'work']);
  resize(390);
  shows('tag0', 'tag1', 'tag2', '+7');
  assert.deepEqual(page.asked, []);
});

test('only the line of an item without room for the count, or for what always stays, goes on below', async (t) => {
  const resize = lay(t, 240);
  const page = await withTags(t, LONG, { ...item('Rent', null, '2000-01-01'), repeat: 'daily' }, item('Desk', ['home', 'work']));
  const wraps = () => page.titles().filter((name) => page.li(name).children[0].children[2].classList.names.includes('wraps'));
  // Report needs 210 and 30 for the count, Rent 70 + 10 + 110 + 10 + 50
  resize(250);
  assert.deepEqual(wraps(), []);
  resize(249);
  assert.deepEqual(wraps(), ['Rent']);
  resize(240);
  assert.deepEqual(wraps(), ['Rent']);
  resize(239);
  assert.deepEqual(wraps(), ['Report', 'Rent']);
  assert.deepEqual(summary(page.li('Report')), [...SET, '+10']);
  assert.deepEqual(summary(page.li('Rent')), ['Overdue', 'Jan 1, 2000', 'Daily']);
  resize(400);
  assert.deepEqual(wraps(), []);
  page.byId.text.on.click();
  assert.deepEqual(wraps(), ['Report', 'Rent']);
  page.byId.text.on.click();
  assert.deepEqual(wraps(), []);
});

test('an open item shows all its tags without a count, and closed again it counts them', async (t) => {
  const resize = lay(t, 390);
  const page = await withTags(t, LONG);
  assert.deepEqual(page.tags('Report'), TEN);
  resize(300);
  assert.deepEqual(page.tags('Report'), TEN);
  assert.equal(inside(page.li('Report')).some((e) => /^\+\d/.test(e.textContent)), false);
  title(page.li('Report')).on.click();
  assert.deepEqual(summary(page.li('Report')), [...SET, 'tag0', '+9']);
});

test('large text shows fewer tags, and normal text as many as before', async (t) => {
  lay(t, 600);
  const page = await withTags(t, LONG);
  const shows = (count, more) => assert.deepEqual(summary(page.li('Report')), [...SET, ...TEN.slice(0, count), more]);
  // 600 - 210 = 390 for 50 each and 30
  shows(7, '+3');
  page.byId.text.on.click();
  // 600 - 400 = 200 for 90 each and 60
  shows(1, '+9');
  page.byId.text.on.click();
  shows(7, '+3');
});

test('the tags are counted again when the list comes back after the password', async (t) => {
  const resize = lay(t, 390);
  const { byId, answers, enter } = await answered(t, 'fit', json(200, [LONG]));
  answers.push(refused);
  byId.add.on.submit({ preventDefault() {} });
  await settled();
  resize(390);
  // The list itself cannot be read again
  await enter(json(200, {}), json(500, { error: 'Something went wrong.' }));
  assert.equal(byId.list.hidden, false);
  assert.deepEqual(summary(byId.items.children[0]), [...SET, 'tag0', 'tag1', 'tag2', '+7']);
});

test('a press on the title opens and closes the item, one at a time, and keeps the focus on the title without asking the server', async (t) => {
  const page = await withTags(t, item('Milk'), FULL, item('Desk'));
  const press = (name) => {
    title(page.li(name)).on.click();
    assert.equal(document.activeElement === title(page.li(name)), true, name);
  };
  const shows = (...open) => {
    for (const name of page.titles()) {
      const li = page.li(name);
      assert.deepEqual([title(li).tagName, title(li).type, title(li).attributes['aria-expanded']], ['BUTTON', 'button', String(open.includes(name))]);
      assert.equal(li.children.length, open.includes(name) ? 5 : 1, name);
      assert.equal(box(li).checked, false);
    }
  };
  shows();
  press('Report');
  shows('Report');
  // The fields show the same, so the line under the title is gone
  assert.equal(summary(page.li('Report')), undefined);
  const [, due, repeats, remove] = page.li('Report').children;
  assert.deepEqual([due.value, repeats.value], ['9999-12-31', 'monthly']);
  assert.deepEqual([remove.type, remove.textContent, remove.attributes['aria-label']], ['button', 'Delete', 'Delete Report']);
  assert.deepEqual(page.tags('Report'), FULL.tags);
  press('Desk');
  shows('Desk');
  press('Desk');
  shows();
  await settled();
  assert.deepEqual(page.asked, []);
});

test('an open item stays open while it or another one changes', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work']));
  title(page.li('Report')).on.click();
  const tagsOf = () => page.li('Report').children[4].children;
  const steps = {
    due: () => pick(page.li('Report').children[1], '9999-01-01'),
    repeat: () => pick(repeat(page.li('Report')), 'daily'),
    tag() {
      tagsOf().at(-1).children[0].value = 'home';
      tagsOf().at(-1).on.submit({ preventDefault() {} });
    },
    untag: () => tagsOf()[0].children[1].on.click(),
    other() {
      box(page.li('Milk')).checked = true;
      box(page.li('Milk')).on.change();
    },
  };
  for (const [name, step] of Object.entries(steps)) {
    page.asked.length = 0;
    await step();
    await settled();
    assert.equal(page.asked.length, 1, name);
    assert.deepEqual(page.byId.items.children.map(isOpen), [false, true], name);
  }
  assert.equal(box(page.li('Milk')).checked, true);
});

test('every item has a field that shows how it repeats, and picking sets it or turns it off', async (t) => {
  const page = await withTags(t, item('Milk'), { ...item('Report', null, '9999-01-01'), repeat: 'weekly' });
  for (const [title, value] of [['Milk', ''], ['Report', 'weekly']]) {
    const field = repeat(page.open(title));
    assert.deepEqual([field.tagName, field.value, field.attributes['aria-label']], ['SELECT', value, `Repeat ${title}`]);
    assert.deepEqual(field.children.map((o) => [o.value, o.textContent]), [['', 'No repeat'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']]);
  }
  for (const value of ['daily', 'weekly', 'monthly', '']) {
    page.asked.length = 0;
    await pick(repeat(page.open('Report')), value);
    assert.deepEqual(page.asked, [{ method: 'PATCH', path: '/api/items/Report', body: { repeat: value || null } }]);
    assert.equal(repeat(page.li('Report')).value, value);
  }
});

test('a refused repeat shows the reason of the server, and the field goes back to what is set', async (t) => {
  const page = await withTags(t, item('Milk'), { ...item('Report', null, '9999-01-01'), repeat: 'weekly' });
  await pick(repeat(page.open('Milk')), 'daily');
  assert.equal(page.byId.problem.textContent, 'Set a due date first.');
  assert.equal(repeat(page.li('Milk')).value, '');

  t.mock.method(globalThis, 'fetch', async () => json(500, { error: 'Something went wrong.' })());
  await pick(repeat(page.open('Report')), 'daily');
  assert.equal(repeat(page.li('Report')).value, 'weekly');
});

test('clearing the due date shows that the item no longer repeats', async (t) => {
  const page = await withTags(t, { ...item('Report', null, '9999-01-01'), repeat: 'weekly' });
  await pick(page.open('Report').children[1], '');
  assert.equal(repeat(page.li('Report')).value, '');
});

test('finishing sends the date where the person is, and shows the next item with the same repeat', async (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  t.mock.timers.enable({ apis: ['Date'] });
  // Each time it is another date in UTC
  for (const [TZ, now, today, next] of [
    ['Asia/Seoul', '2026-12-30T20:00:00Z', '2026-12-31', '2027-01-01'],
    ['America/Los_Angeles', '2026-12-31T04:00:00Z', '2026-12-30', '2026-12-31'],
  ]) {
    process.env.TZ = TZ;
    t.mock.timers.setTime(Date.parse(now));
    const page = await withTags(t, item('Milk'), { ...item('Report', null, '2026-12-30'), repeat: 'daily' });
    for (const title of ['Milk', 'Report']) {
      const field = box(page.li(title));
      field.checked = true;
      field.on.change();
      await settled();
    }
    assert.deepEqual(page.asked.map(({ body }) => body), [{ done: true, today }, { done: true, today }]);
    assert.deepEqual(
      page.titles().map((name, at) => {
        const li = openRow(page.byId, at);
        return [name, box(li).checked, li.children[1].value, repeat(li).value];
      }),
      [['Milk', true, '', ''], ['Report', true, '2026-12-30', 'daily'], ['Report', false, next, 'daily']],
    );
  }
});

/** Presses a key and answers how often the page cancelled it */
const press = (key, more = {}) => {
  let cancelled = 0;
  document.on.keydown({ key, code: '', ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, isComposing: false, ...more, preventDefault: () => cancelled++ });
  return cancelled;
};

test('/ moves to the search box and n to the box for a new item, and neither is typed', async (t) => {
  const { byId } = await answered(t, 'move', json(200, [MILK]));
  const body = document.activeElement;
  const presses = [
    ['/', {}, byId.search],
    ['n', { code: 'KeyN' }, byId.add.title],
    ['ㅜ', { code: 'KeyN' }, byId.add.title],
  ];
  for (const from of [body, byId.theme, byId.sorted]) {
    for (const [key, more, to] of presses) {
      from.focus();
      assert.equal(press(key, more), 1, key);
      assert.equal(document.activeElement === to, true, key);
    }
  }
});

test('? opens the help panel once, and Esc or its button closes it and gives the focus back', async (t) => {
  const { byId } = await answered(t, 'help', json(200, [MILK]));
  byId.theme.focus();
  assert.equal(press('Escape'), 0);
  assert.equal(document.activeElement === byId.theme, true);

  for (const shiftKey of [false, true]) {
    assert.equal(press('?', { shiftKey }), 1);
    assert.equal(byId.help.open, true);
    for (const key of ['?', '/', 'n']) assert.equal(press(key), 0, key);
    assert.equal(byId.help.open, true);
    assert.equal(document.activeElement === byId.help, true);

    assert.equal(press('Escape'), 1);
    assert.equal(byId.help.open, false);
    assert.equal(document.activeElement === byId.theme, true);
  }

  press('?');
  // What the browser does for the Close button
  byId.help.close();
  assert.equal(document.activeElement === byId.theme, true);
});

test('keys that are typed in a field, pressed with Ctrl, Alt or Cmd, or composed do nothing', async (t) => {
  const { byId } = await answered(t, 'typing', json(200, [MILK]));
  const nothing = (from, more) => {
    from.focus();
    for (const key of ['/', 'n', '?']) {
      assert.equal(press(key, more), 0, key);
      assert.equal(document.activeElement === from, true, key);
      assert.equal(byId.help.open, false, key);
    }
  };
  const due = openRow(byId).children[1];
  assert.equal(due.type, 'date');
  for (const field of [byId.add.title, byId.search, byId.password, due, repeat(byId.items.children[0])]) nothing(field);
  for (const more of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }]) nothing(byId.theme, more);
});

test('/, n and ? are typed in the field for a new tag', async (t) => {
  const { byId, form } = await withTags(t, item('Milk', ['shop']));
  const field = form('Milk').children[0];
  for (const key of ['/', 'n', '?']) {
    field.focus();
    assert.equal(press(key), 0, key);
    assert.equal(document.activeElement === field, true, key);
    assert.equal(byId.help.open, false, key);
  }
});

const focused = (element, message) => assert.equal(document.activeElement === element, true, message);
const due = (li) => li.children[1];
const removal = (li) => li.children[3];
/** What a browser does when a person presses a button: Safari leaves the focus where it was, the others move it to the button */
const click = async (button, safari = false) => {
  if (!safari) button.focus();
  button.on.click();
  await settled();
};

test('the focus stays on the field of the open item that was changed', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work']), item('Desk'));
  for (const [field, value] of [[due, '9999-01-01'], [repeat, 'daily'], [repeat, ''], [due, '']]) {
    const old = field(page.open('Report'));
    old.focus();
    await pick(old, value);
    assert.equal(field(page.li('Report')).value, value);
    // Not the element from before, which is no longer on the page
    assert.equal(field(page.li('Report')) === old, false);
    focused(field(page.li('Report')), value);
  }
});

test('the focus stays on the due date when that moves the item to another place', async (t) => {
  const page = await withTags(t, item('Milk', null, '9999-01-02'), item('Report', null, '9999-01-01'));
  page.sort(true);
  assert.deepEqual(page.titles(), ['Report', 'Milk']);
  const field = due(page.open('Report'));
  field.focus();
  await pick(field, '9999-01-03');
  assert.deepEqual(page.titles(), ['Milk', 'Report']);
  assert.deepEqual(page.byId.items.children.map(isOpen), [false, true]);
  focused(due(page.li('Report')));
});

/** What a browser does for a key in a date field: it reports a change as soon as the key makes another date, or none */
const typeDate = async (field, key, value) => {
  field.on.keydown({ key, altKey: false });
  field.value = value;
  field.on.change();
  field.on.keyup({ key });
  await settled();
};
const DATED = { ...item('Report', null, '2026-12-01'), repeat: 'monthly' };

test('a date that is typed is sent once, on Enter, and until then the field is left alone', async (t) => {
  const page = await withTags(t, item('Milk'), DATED);
  for (const [keys, date] of [
    [[['0', ''], ['3', '2026-03-01'], ['1', '2026-03-01'], ['5', '2026-03-15']], '2026-03-15'],
    [[['2', '0002-03-15'], ['0', '0020-03-15'], ['2', '0202-03-15'], ['8', '2028-03-15']], '2028-03-15'],
    [[['ArrowUp', '2028-03-16'], ['ArrowUp', '2028-03-17']], '2028-03-17'],
  ]) {
    const field = due(page.open('Report'));
    field.focus();
    page.asked.length = 0;
    for (const [key, value] of keys) await typeDate(field, key, value);
    assert.deepEqual(page.asked, []);
    // Only the same element still knows whether the month, the day or the year is next
    assert.equal(due(page.li('Report')) === field, true, date);
    focused(field, date);

    field.on.keydown({ key: 'Enter', altKey: false });
    await settled();
    assert.deepEqual(page.asked.map(({ body }) => body), [{ due: date }]);
    assert.equal(due(page.li('Report')).value, date);
    assert.equal(repeat(page.li('Report')).value, 'monthly');
    focused(due(page.li('Report')), date);
  }
});

test('a date that is typed is sent when the focus leaves the field, and stays where the person went', async (t) => {
  const page = await withTags(t, item('Milk'), DATED);
  const field = due(page.open('Report'));
  field.focus();
  await typeDate(field, '5', '2026-12-05');
  repeat(page.li('Report')).focus();
  await settled();
  assert.deepEqual(page.asked.map(({ body }) => body), [{ due: '2026-12-05' }]);
  focused(repeat(page.li('Report')));

  // Nothing was typed this time
  due(page.li('Report')).focus();
  page.byId.search.focus();
  await settled();
  assert.equal(page.asked.length, 1);
  focused(page.byId.search);
});

test('a typed date is not sent when the person goes to another window, or closes the item with Esc', async (t) => {
  const page = await withTags(t, item('Milk'), DATED);
  const field = due(page.open('Report'));
  field.focus();
  await typeDate(field, '5', '2026-12-05');
  // The window loses the focus, and the field is still the active element
  field.on.blur();
  await settled();
  assert.equal(due(page.li('Report')) === field, true);

  assert.equal(press('Escape'), 1);
  await settled();
  focused(title(page.li('Report')));
  assert.deepEqual(page.asked, []);
  assert.equal(due(page.open('Report')).value, '2026-12-01');
});

test('a date that is picked in the calendar is sent at once, also after typing and when a key opened the calendar', async (t) => {
  const page = await withTags(t, item('Milk'), DATED);
  for (const [day, key, altKey] of [['11'], ['12', ' ', false], ['13', 'F4', false], ['14', 'ArrowDown', true]]) {
    page.asked.length = 0;
    const field = due(page.open('Report'));
    field.focus();
    await typeDate(field, '5', '2026-12-05');
    if (key) field.on.keydown({ key, altKey });
    await pick(field, `2026-12-${day}`);
    focused(due(page.li('Report')), day);
    page.byId.search.focus();
    await settled();
    assert.deepEqual(page.asked.map(({ body }) => body), [{ due: `2026-12-${day}` }]);
  }
});

test('a click that takes the focus from a typed date still reaches its button, and a select keeps its options open', async (t) => {
  const page = await withTags(t, item('Milk'), DATED);
  const down = async (target) => {
    document.on.pointerdown({ target });
    target.focus();
    await settled();
  };
  const up = async (target) => {
    document.on.pointerup({ target });
    target.on.click?.();
    await later(5);
  };
  const typed = async (value) => {
    const field = due(page.open('Report'));
    field.focus();
    await typeDate(field, '5', value);
    page.asked.length = 0;
  };

  await typed('2026-12-05');
  const select = repeat(page.li('Report'));
  await down(select);
  assert.deepEqual(page.asked.map(({ body }) => body), [{ due: '2026-12-05' }]);
  assert.equal(repeat(page.li('Report')) === select, true);
  // The options are open, and the page does not hear of the end of the press
  await pick(select, 'weekly');
  assert.deepEqual([due(page.li('Report')).value, repeat(page.li('Report')).value], ['2026-12-05', 'weekly']);
  focused(repeat(page.li('Report')));

  // From the date to the select, and without picking on to the button
  await typed('2026-12-06');
  await down(repeat(page.li('Report')));
  const button = removal(page.li('Report'));
  await down(button);
  assert.equal(removal(page.li('Report')) === button, true);
  await up(button);
  assert.deepEqual(page.asked.map(({ method }) => method), ['PATCH', 'DELETE']);
  assert.deepEqual(page.titles(), ['Milk']);
  focused(title(page.li('Milk')));
});

/** Types a due date for the item, and presses something else without letting go */
async function typeAndPress(page, name, value, target) {
  const field = due(page.open(name));
  field.focus();
  await typeDate(field, '5', value);
  document.on.pointerdown({ target: target() });
  target().focus();
  await settled();
}
/** Holds back the answers to requests whose body has this key, and this value when that is given, until the function that it gives is called */
function hold(t, key, value) {
  const server = globalThis.fetch;
  let answer;
  const held = new Promise((done) => (answer = done));
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    const got = await server(path, options);
    const body = JSON.parse(options.body ?? '{}');
    if (key in body && (value === undefined || body[key] === value)) await held;
    return got;
  });
  return async () => {
    answer();
    await later(5);
  };
}

test('a refused tag right after a typed date keeps its reason and the focus on the button, whichever answer comes first', async (t) => {
  for (const slow of [false, true]) {
    const page = await withTags(t, item('Milk'), DATED);
    const button = () => page.form('Report').children[1];
    const answer = slow ? hold(t, 'due') : () => later(5);
    page.form('Report').children[0].value = ' ';
    await typeAndPress(page, 'Report', '2026-12-05', button);
    document.on.pointerup({ target: button() });
    page.form('Report').on.submit({ preventDefault() {} });
    await settled();
    await answer();
    assert.deepEqual(page.asked.map(({ body }) => body), [{ due: '2026-12-05' }, { tag: ' ' }]);
    assert.equal(due(page.li('Report')).value, '2026-12-05');
    assert.equal(page.byId.problem.textContent, 'Write something first.', `slow: ${slow}`);
    assert.equal(page.form('Report').children[0].value, ' ', `slow: ${slow}`);
    focused(button(), `slow: ${slow}`);

    // The next thing that works takes the reason away
    await page.put('Report', 'home');
    assert.equal(page.byId.problem.textContent, '');
    focused(page.form('Report').children[0]);
  }
});

test('an answer that comes late does not undo what was done after it', async (t) => {
  const page = await withTags(t, item('Milk'), DATED);
  const answer = hold(t, 'due');
  const button = () => removal(page.li('Report'));
  await typeAndPress(page, 'Report', '2026-12-05', button);
  document.on.pointerup({ target: button() });
  button().on.click();
  await later(5);
  await answer();
  assert.deepEqual(page.asked.map(({ method }) => method), ['PATCH', 'DELETE']);
  assert.deepEqual(page.titles(), ['Milk']);
  assert.equal(page.byId.left.textContent, '1 item left');
  focused(title(page.li('Milk')));
});

test('deleting an item with the trash open puts it there, and the focus stays on the title it went to', async (t) => {
  const { byId, answers, trashed } = await withTrash(t, 'trash-focus', MILK, BREAD);
  answers.push(json(200, []));
  await click(byId.trash);
  answers.push(json(200, [BREAD]), json(200, [inTrash(MILK)]));
  await click(removal(openRow(byId)));
  assert.deepEqual(trashed(), ['Milk']);
  focused(title(byId.items.children[0]));
  assert.equal(title(byId.items.children[0]).textContent, 'Bread');

  // It was open when it was deleted, and comes back closed
  answers.push(json(200, [BREAD, MILK]), json(200, []));
  await click(byId.deleted.children[0].children[2]);
  assert.deepEqual(byId.items.children.map(isOpen), [false, false]);
});

for (const [kind, start] of Object.entries({
  delete: (byId) => removal(openRow(byId, 1)),
  restore: (byId) => byId.deleted.children[0].children[2],
  'open by hand': (byId) => byId.trash,
})) {
  test(`the reason of a refused repeat stays when the trash answers after it: ${kind}`, async (t) => {
    const byHand = kind === 'open by hand';
    for (const [name, answer] of [['list', json(200, [inTrash(BREAD)])], ['error', json(500, { error: 'Something went wrong.' })]]) {
      const { byId, answers, trashed } = await withTrash(t, `${kind}-${name}`, MILK, BREAD);
      answers.push(json(200, [inTrash({ ...MILK, id: 'c', title: 'Tea' })]));
      if (!byHand) await click(byId.trash);
      const [moved, asked] = [Promise.withResolvers(), Promise.withResolvers()];
      t.mock.method(globalThis, 'fetch', async (path, { method }) => {
        if (method === 'GET') return asked.promise.then(answer);
        // Opening the trash waits for nothing, so then it is the repeat that is slow
        if (method !== 'PATCH' || byHand) await moved.promise;
        return method === 'PATCH' ? json(400, { error: 'Set a due date first.' })() : json(200, [MILK])();
      });
      const field = () => repeat(openRow(byId));
      const change = async () => {
        field().focus();
        await pick(field(), 'daily');
      };
      if (byHand) await change();
      await click(start(byId));
      if (!byHand) await change();
      else field().focus();
      assert.notEqual(byId.problem.textContent, 'Set a due date first.');
      moved.resolve();
      await settled();
      assert.equal(byId.problem.textContent, 'Set a due date first.');

      asked.resolve();
      await settled();
      // The trash closes when it cannot be read
      assert.deepEqual([byId.bin.hidden, trashed()], name === 'list' ? [false, ['Bread']] : [true, []]);
      if (byHand && name === 'error') assert.equal(byId.problem.textContent, 'Something went wrong.');
      else assert.equal(byId.problem.textContent, 'Set a due date first.', name);
      focused(field(), name);
      assert.equal(field().value, '');
    }
  });
}

test('what the trash answers does not take away the reason of a later refusal', async (t) => {
  for (const [name, late] of [['trash-late', json(200, [inTrash(MILK)])], ['trash-late-error', json(500, { error: 'Something went wrong.' })]]) {
    const { byId, answers } = await withTrash(t, name, BREAD);
    const slow = Promise.withResolvers();
    answers.push(() => slow.promise, json(400, { error: 'Pick a real date.' }));
    await click(byId.trash);
    await pick(due(openRow(byId)), '9999-02-01');
    assert.equal(byId.problem.textContent, 'Pick a real date.');
    slow.resolve(late());
    await settled();
    assert.equal(byId.problem.textContent, 'Pick a real date.', name);
  }
});

test('a refusal that comes late does not replace what a later request has told', async (t) => {
  const enter = async (page, value) => {
    const field = due(page.open('Report'));
    field.focus();
    await typeDate(field, '5', value);
    field.on.keydown({ key: 'Enter', altKey: false });
    await settled();
  };
  let page = await withTags(t, DATED);
  let answer = hold(t, 'due', '2026-02-30');
  await enter(page, '2026-02-30');
  await enter(page, '2026-12-05');
  await answer();
  assert.equal(page.byId.problem.textContent, '');
  assert.equal(due(page.li('Report')).value, '2026-12-05');

  page = await withTags(t, DATED);
  answer = hold(t, 'due', '2026-02-30');
  await enter(page, '2026-02-30');
  await page.put('Report', ' ');
  await answer();
  assert.equal(page.byId.problem.textContent, 'Write something first.');

  // In their own order the last one counts as well
  await enter(page, '2026-02-31');
  assert.equal(page.byId.problem.textContent, 'Pick a real date.');
});

test('the password is asked for also when the answer that wants it comes late', async (t) => {
  const page = await withTags(t, DATED);
  const server = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (path, options) => (options.body.includes('"due"') ? refused() : server(path, options)));
  const answer = hold(t, 'due');
  await pick(due(page.open('Report')), '2026-12-05');
  await page.put('Report', 'home');
  assert.equal(page.byId.list.hidden, undefined);
  await answer();
  assert.deepEqual([page.byId.login.hidden, page.byId.list.hidden], [false, true]);
  focused(page.byId.password);
});

test('a tag that is being typed stays in its field when the answer to something else comes', async (t) => {
  const page = await withTags(t, item('Milk'), DATED);
  const field = () => page.form('Report').children[0];
  const submit = async () => {
    page.form('Report').on.submit({ preventDefault() {} });
    await settled();
  };
  const answer = hold(t, 'due');
  await typeAndPress(page, 'Report', '2026-12-05', field);
  document.on.pointerup({ target: field() });
  const old = field();
  old.value = 'wo';
  await answer();
  assert.equal(field() === old, false);
  focused(field());
  field().value += 'rk';
  await submit();
  assert.deepEqual(page.asked.map(({ body }) => body), [{ due: '2026-12-05' }, { tag: 'work' }]);
  assert.deepEqual(page.tags('Report'), ['work']);
  assert.equal(field().value, '');

  // What was typed after the tag was sent is not the tag that was put on
  const answerTag = hold(t, 'tag');
  field().value = 'home';
  await submit();
  field().value = 'desk';
  await answerTag();
  assert.deepEqual(page.tags('Report'), ['work', 'home']);
  assert.equal(field().value, 'desk');

  // It belongs to this item, and is gone once that is closed
  title(page.li('Milk')).on.click();
  assert.notEqual(page.form('Milk').children[0].value, 'desk');
  assert.notEqual(field().value, 'desk');
});

test('after putting on a tag the focus stays where the person went before the answer', async (t) => {
  const page = await withTags(t, item('Milk'), DATED);
  const [field, button] = page.form('Report').children;
  field.value = 'home';
  button.focus();
  page.form('Report').on.submit({ preventDefault() {} });
  removal(page.li('Report')).focus();
  await settled();
  assert.deepEqual(page.tags('Report'), ['home']);
  focused(removal(page.li('Report')));
});

test('a click on a tag to filter by right after a typed date keeps the focus on that tag', async (t) => {
  for (const slow of [false, true]) {
    const page = await withTags(t, item('Milk', ['home']), { ...DATED, tags: ['work'] });
    const button = () => page.byId.tags.children[1];
    const answer = slow ? hold(t, 'due') : () => later(5);
    await typeAndPress(page, 'Report', '2026-12-05', button);
    document.on.pointerup({ target: button() });
    button().on.click();
    focused(button(), `slow: ${slow}, after the click`);
    await answer();
    assert.equal(due(page.li('Report')).value, '2026-12-05');
    assert.deepEqual(page.buttons(), [['home', 'false'], ['work', 'true']]);
    focused(button(), `slow: ${slow}, after the answer`);
  }
});

test('a typed date is shown also when the page never hears that a press is over', async (t) => {
  const sorted = async () => {
    const page = await withTags(t, item('Milk', null, '2026-12-03'), DATED);
    page.sort(true);
    assert.deepEqual(page.titles(), ['Report', 'Milk']);
    return page;
  };
  const moved = (page) => assert.deepEqual(page.titles(), ['Milk', 'Report']);

  // An earlier press opened the options of a select that is no longer there
  let page = await sorted();
  const select = repeat(page.open('Report'));
  document.on.pointerdown({ target: select });
  select.focus();
  await pick(select, 'weekly');
  press('Tab', { shiftKey: true });
  due(page.li('Report')).focus();
  await typeDate(due(page.li('Report')), '5', '2026-12-05');
  press('Tab');
  repeat(page.li('Report')).focus();
  await settled();
  moved(page);

  // The press opened a menu, and the person goes on with the keyboard
  page = await sorted();
  await typeAndPress(page, 'Report', '2026-12-05', () => removal(page.li('Report')));
  press('Tab');
  await later(5);
  moved(page);

  // The answer to something else takes away the select that is being pressed
  page = await sorted();
  const answerTag = hold(t, 'tag');
  const answerDue = hold(t, 'due');
  await page.put('Report', 'home');
  await typeAndPress(page, 'Report', '2026-12-05', () => repeat(page.li('Report')));
  await answerTag();
  await answerDue();
  moved(page);
});

test('after putting on a tag the focus is on the field for a new one, whether Enter or the button did it', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work']));
  const body = document.activeElement;
  const [field, button] = [0, 1].map((at) => () => page.form('Report').children[at]);
  // A click on the button in Safari leaves the focus nowhere
  for (const [tag, from] of [['enter', field], ['button', button], ['safari', () => body]]) {
    page.open('Report');
    from().focus();
    await page.put('Report', tag);
    assert.equal(page.tags('Report').at(-1), tag);
    focused(field(), tag);
  }
});

test('after taking off a tag the focus is on the button in its place, and after the last one on the field for a new tag', async (t) => {
  for (const safari of [false, true]) {
    const page = await withTags(t, item('Milk'), item('Report', ['a', 'b', 'c']));
    await click(page.off('Report', 'a'), safari);
    focused(page.off('Report', 'b'));
    await click(page.off('Report', 'c'), safari);
    focused(page.form('Report').children[0]);
    await click(page.off('Report', 'b'), safari);
    assert.deepEqual(page.tags('Report'), []);
    focused(page.form('Report').children[0]);
  }
});

test('the focus goes along when the person has moved it before the server answers', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['a', 'b', 'c']));
  // The button of the same tag, not the one in the same place
  page.off('Report', 'a').on.click();
  page.off('Report', 'b').focus();
  await settled();
  assert.deepEqual(page.tags('Report'), ['b', 'c']);
  focused(page.off('Report', 'b'));

  for (const to of [() => box(page.li('Milk')), () => page.byId.search]) {
    due(page.li('Report')).on.change();
    to().focus();
    await settled();
    focused(to());
  }
});

test('after deleting the open item the focus is on the title of the next one, else of the one before, else on the box for a new item', async (t) => {
  for (const safari of [false, true]) {
    const page = await withTags(t, item('Milk', null, '9999-01-03'), item('Report', null, '9999-01-01'), item('Desk', null, '9999-01-04'), item('Oat milk', null, '9999-01-02'));
    // The order that is on the page counts: Report, Oat milk, Milk, Desk
    page.sort(true);
    for (const [name, next] of [['Oat milk', 'Milk'], ['Desk', 'Milk'], ['Report', 'Milk']]) {
      await click(removal(page.open(name)), safari);
      assert.equal(page.titles().includes(name), false);
      focused(title(page.li(next)), name);
    }
    await click(removal(page.open('Milk')), safari);
    focused(page.byId.add.title);
  }
});

test('when the open item drops out of the list with its tag, the focus goes where it goes after deleting', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work']), item('Bread'), item('Desk', ['work']), item('Lamp', ['work']));
  page.press('work');
  await click(page.off('Report', 'work'));
  assert.deepEqual(page.titles(), ['Desk', 'Lamp']);
  focused(title(page.li('Desk')));
  await click(page.off('Lamp', 'work'));
  assert.deepEqual(page.titles(), ['Desk']);
  focused(title(page.li('Desk')));

  await page.put('Desk', 'home');
  page.press('work');
  await page.put('Milk', 'work');
  page.press('work');
  page.type('desk');
  await click(page.off('Desk', 'work'));
  assert.deepEqual(page.titles(), []);
  focused(page.byId.add.title);
});

test('after a refusal the item stays open and the focus stays on the field', async (t) => {
  const page = await withTags(t, item('Milk'), item('Desk'));
  const li = page.open('Milk');
  const [field, button] = page.form('Milk').children;
  for (const [from, act, reason] of [
    [due(li), () => pick(due(li), '2026-02-30'), 'Pick a real date.'],
    [repeat(li), () => pick(repeat(li), 'daily'), 'Set a due date first.'],
    [field, () => page.put('Milk', ' '), 'Write something first.'],
    [button, () => page.put('Milk', ' '), 'Write something first.'],
  ]) {
    page.byId.problem.textContent = '';
    from.focus();
    await act();
    assert.equal(page.byId.problem.textContent, reason);
    assert.equal(page.li('Milk') === li && isOpen(li), true, reason);
    focused(from, reason);
  }
});

/** Everything in the open item that can have the focus */
const stops = (li) => inside(li).filter((e) => ['INPUT', 'SELECT', 'BUTTON'].includes(e.tagName));

test('Esc closes the open item from anywhere in it, and the focus is on its title', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work']));
  const all = stops(page.open('Report')).length;
  // Checkbox, title, due date, repeat, Delete, the tag, the new tag and its button
  assert.equal(all, 8);
  for (let at = 0; at < all; at++) {
    const from = stops(page.open('Report'))[at];
    const name = `${from.tagName} ${at}`;
    from.focus();
    assert.equal(press('Escape'), 1, name);
    assert.deepEqual(page.byId.items.children.map(isOpen), [false, false], name);
    focused(title(page.li('Report')), name);
  }
  await settled();
  assert.deepEqual(page.asked, []);
});

test('Esc does not close the open item while composing, with Ctrl, Alt or Cmd, or from elsewhere', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work']));
  const nothing = (from, more) => {
    from.focus();
    assert.equal(press('Escape', more), 0);
    assert.equal(isOpen(page.li('Report')), true);
    focused(from);
  };
  const li = page.open('Report');
  for (const more of [{ isComposing: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
    for (const from of stops(li)) nothing(from, more);
  }
  for (const from of [page.byId.search, page.byId.add.title, page.byId.theme, ...stops(page.li('Milk'))]) nothing(from);

  title(li).on.click();
  title(page.li('Report')).focus();
  assert.equal(press('Escape'), 0);
  focused(title(page.li('Report')));
});

test('Esc closes only the help when that is open over an open item', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work']));
  const from = title(page.open('Report'));
  from.focus();
  press('?');
  assert.equal(press('Escape'), 1);
  assert.equal(page.byId.help.open, false);
  assert.equal(isOpen(page.li('Report')), true);
  focused(from);
});

test('/, n and ? work from the title and the checkbox of an open item', async (t) => {
  const page = await withTags(t, item('Milk'));
  const li = page.open('Milk');
  for (const from of [title(li), box(li)]) {
    for (const [key, to] of [['/', page.byId.search], ['n', page.byId.add.title], ['?', page.byId.help]]) {
      from.focus();
      assert.equal(press(key), 1, key);
      focused(to, key);
    }
    press('Escape');
    assert.equal(isOpen(page.li('Milk')), true);
  }
});

test('while the password is asked for, / and n move nowhere and no shortcut shows a problem', async (t) => {
  const { byId, locked } = await answered(t, 'locked', refused);
  locked(true);
  byId.problem.textContent = '';
  byId.theme.focus();
  for (const key of ['/', 'n']) {
    assert.equal(press(key), 0, key);
    assert.equal(document.activeElement === byId.theme, true, key);
  }
  assert.equal(press('?'), 1);
  assert.equal(press('Escape'), 1);
  assert.equal(document.activeElement === byId.theme, true);
  assert.equal(byId.problem.textContent, '');
});

/** What a browser does for a press on something in a row, or Space on its checkbox: a checkbox switches first, everything around it hears of the click too, and a checkbox that is still on the page then reports the change */
const tap = async (page, name, find = title) => {
  const li = page.li(name);
  const target = find(li);
  const isBox = target.type === 'checkbox';
  if (isBox) target.checked = !target.checked;
  // From the inside out
  const around = inside(li).filter((e) => inside(e).includes(target)).reverse();
  for (const e of around) e.on.click?.({ target });
  if (isBox && inside(page.byId.items).includes(target)) target.on.change?.();
  await settled();
};
const selection = (page) => page.titles().filter((name) => box(page.li(name)).checked);
const names = (page) => page.byId.items.children.map((li) => box(li).attributes['aria-label']);
/** The rows as they are on the page: what they are made of, say and have ticked */
const picture = (page) => page.byId.items.children.map((li) => inside(li).map((e) => [e.tagName, e.className, e.type, e.value, e.checked, e.textContent, { ...e.attributes }, [...e.classList.names]]));

test('the button shows a checkbox to select each item, and pressed again the list as it was, with the open item and nothing selected', async (t) => {
  const page = await withTags(t, item('Milk'), FULL, { ...item('Desk'), done: true });
  const { select, bar, count, items } = page.byId;
  page.open('Report');
  page.form('Report').children[0].value = 'half a t';
  const before = picture(page);
  assert.deepEqual(names(page), ['Done Milk', 'Done Report', 'Done Desk']);
  assert.equal(bar.hidden, true);

  await click(select, true);
  focused(select);
  assert.equal(select.attributes['aria-pressed'], 'true');
  assert.deepEqual(items.classList.names, ['selecting']);
  assert.deepEqual(names(page), ['Select Milk', 'Select Report', 'Select Desk']);
  assert.deepEqual(items.children.map((li) => li.children.length), [1, 1, 1]);
  // The item that is done is not selected for that
  assert.deepEqual(selection(page), []);
  assert.deepEqual([Boolean(bar.hidden), count.textContent], [false, '0 selected']);
  await tap(page, 'Milk');
  await tap(page, 'Report');
  assert.deepEqual(selection(page), ['Milk', 'Report']);

  await click(select, true);
  focused(select);
  assert.equal(select.attributes['aria-pressed'], 'false');
  assert.deepEqual(items.classList.names, []);
  assert.equal(bar.hidden, true);
  assert.deepEqual(picture(page), before);

  await click(select);
  assert.deepEqual([selection(page), count.textContent], [[], '0 selected']);
  assert.deepEqual(page.asked, []);
});

test('while selecting a press anywhere in the row selects the item or lets go of it, once, and opens and changes nothing', async (t) => {
  const page = await withTags(t, item('Milk'), FULL);
  await click(page.byId.select);
  const line = (li) => li.children[0].children[2];
  for (const [name, find] of Object.entries({ box, title, line, text: (li) => line(li).children[0], head: (li) => li.children[0], row: (li) => li })) {
    await tap(page, 'Report', find);
    assert.deepEqual([selection(page), page.byId.count.textContent], [['Report'], '1 selected'], name);
    focused(box(page.li('Report')), name);
    await tap(page, 'Report', find);
    assert.deepEqual([selection(page), page.byId.count.textContent], [[], '0 selected'], name);
    assert.deepEqual(page.byId.items.children.map((li) => li.children.length), [1, 1], name);
  }
  assert.deepEqual(page.asked, []);
});

test('Select all selects only what search and tags leave, and what they take away is no longer selected, also when it comes back', async (t) => {
  const page = await withTags(t, item('Milk'), item('Tea', ['shop']), item('Teapot', ['shop']), item('Team', ['work']));
  const { select, all, count } = page.byId;
  const shows = (...titles) => assert.deepEqual([selection(page), count.textContent], [titles, `${titles.length} selected`]);
  await click(select);
  page.type('tea');
  page.press('shop');
  await click(all);
  focused(all);
  shows('Tea', 'Teapot');
  page.type('');
  page.press('shop');
  shows('Tea', 'Teapot');

  await click(all);
  shows('Milk', 'Tea', 'Teapot', 'Team');
  page.type('tea');
  shows('Tea', 'Teapot', 'Team');
  page.type('');
  shows('Tea', 'Teapot', 'Team');
  page.press('work');
  shows('Team');
  page.press('work');
  shows('Team');
  assert.deepEqual(page.asked, []);
});

test('what is selected and the focus stay when the rows are made again, and a deleted item is no longer selected', async (t) => {
  const page = await withTags(t, item('Milk', null, '9999-01-02'), item('Report', null, '9999-01-01'), item('Desk'));
  await click(page.byId.select);
  await tap(page, 'Milk', box);
  await tap(page, 'Report', box);
  const old = box(page.li('Report'));
  page.sort(true);
  assert.deepEqual(page.titles(), ['Report', 'Milk', 'Desk']);
  assert.deepEqual(selection(page), ['Report', 'Milk']);
  assert.equal(box(page.li('Report')) === old, false);
  focused(box(page.li('Report')));

  page.byId.add.title.value = 'Bread';
  page.byId.add.on.submit({ preventDefault() {} });
  await settled();
  assert.deepEqual(page.titles(), ['Report', 'Milk', 'Desk', 'Bread']);
  assert.deepEqual([selection(page), page.byId.count.textContent], [['Report', 'Milk'], '2 selected']);

  // The answer to what was pressed before can come after the selecting began
  const late = async (send, name) => {
    await click(page.byId.select);
    send();
    page.byId.select.on.click();
    page.byId.all.on.click();
    const was = box(page.li(name));
    was.focus();
    await settled();
    assert.equal(inside(page.byId.items).includes(was), false);
  };
  await late(() => pick(due(page.open('Desk')), '9999-01-03'), 'Report');
  assert.deepEqual([selection(page), page.byId.count.textContent], [['Report', 'Milk', 'Desk', 'Bread'], '4 selected']);
  focused(box(page.li('Report')));
  await late(() => removal(page.open('Report')).on.click(), 'Report');
  assert.deepEqual([selection(page), page.byId.count.textContent], [['Milk', 'Desk', 'Bread'], '3 selected']);
  focused(box(page.li('Milk')));
});

test('the answer to a new item leaves the focus where the person is selecting, and else moves it to the box for the next one', async (t) => {
  const page = await withTags(t, item('Milk'));
  const { add, select } = page.byId;
  const submit = (name) => {
    add.title.value = name;
    add.on.submit({ preventDefault() {} });
  };
  // The second one is refused
  for (const [name, left] of [['Bread', ''], [' ', ' ']]) {
    submit(name);
    select.on.click();
    box(page.li('Milk')).focus();
    await settled();
    assert.deepEqual(page.titles(), ['Milk', 'Bread']);
    assert.equal(add.title.value, left);
    focused(box(page.li('Milk')), name);
    await click(select);
  }
  submit('Tea');
  await settled();
  focused(add.title);
});

test('the list that comes after the password leaves the focus where the person is selecting', async (t) => {
  const { byId, answers, enter } = await answered(t, 'selecting', json(200, [MILK]));
  const first = () => box(byId.items.children[0]);
  const lose = async () => {
    answers.push(refused);
    byId.add.on.submit({ preventDefault() {} });
    await settled();
    focused(byId.password);
  };
  // The person gets there while the list is asked for
  const listed = (act) => () => {
    act();
    return json(200, [MILK])();
  };
  await click(byId.select);
  await lose();
  await enter(json(200, {}), json(200, [MILK]));
  focused(byId.add.title);
  await lose();
  await enter(json(200, {}), listed(() => first().focus()));
  focused(first());

  await click(byId.select);
  byId.add.title.focus();
  answers.push(refused);
  byId.add.on.submit({ preventDefault() {} });
  await settled();
  await enter(json(200, {}), listed(() => byId.select.on.click()));
  focused(byId.select);
});

test('a tag that is being typed is there after selecting, unless it was put on that same item in the meantime', async (t) => {
  for (const [typedIn, left] of [['Bread', 'shop'], ['Milk', '']]) {
    const page = await withTags(t, item('Milk'), item('Bread'));
    const sent = page.put('Milk', 'shop');
    page.open(typedIn);
    page.form(typedIn).children[0].value = 'shop';
    page.byId.select.on.click();
    await sent;
    await click(page.byId.select);
    assert.equal(page.form(typedIn).children[0].value, left, typedIn);
    assert.deepEqual(page.tags('Milk'), ['shop']);
  }
});

test('Esc ends the selecting from anywhere and moves the focus to its button, but not while composing or while the help is open', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work']));
  const { select, search, help } = page.byId;
  page.open('Report');
  for (const from of [() => box(page.li('Report')), () => box(page.li('Milk')), () => search, () => document.body]) {
    await click(select);
    await tap(page, 'Milk', box);
    from().focus();
    assert.equal(press('Escape', { isComposing: true }), 0);
    press('?');
    if (help.open) {
      assert.equal(press('Escape'), 1);
      assert.equal(help.open, false);
    }
    assert.deepEqual([select.attributes['aria-pressed'], selection(page)], ['true', ['Milk']]);
    focused(from());

    assert.equal(press('Escape'), 1);
    assert.equal(select.attributes['aria-pressed'], 'false');
    assert.deepEqual(names(page), ['Done Milk', 'Done Report']);
    assert.equal(isOpen(page.li('Report')), true);
    focused(select);
  }
  assert.deepEqual(page.asked, []);
});

test('the page has as much room under it as the bar is high, only while the bar is there, which it is not while the password is asked for', async (t) => {
  t.after(() => (barHeight = 0));
  barHeight = 61;
  const { byId, answers, enter } = await answered(t, 'bar', json(200, [MILK]));
  const { style } = document.documentElement;
  const room = (value) => assert.deepEqual([style.paddingBottom, style.scrollPaddingBottom], [value, value]);
  room('');
  await click(byId.select);
  room('61px');
  barHeight = 110;
  window.on.resize();
  room('110px');

  answers.push(refused);
  byId.add.on.submit({ preventDefault() {} });
  await settled();
  assert.equal(byId.bar.hidden, true);
  room('');
  // What Esc would end is not on the page
  assert.equal(press('Escape'), 0);
  await enter(json(200, {}), json(200, [MILK]));
  assert.equal(byId.bar.hidden, false);
  room('110px');
  await click(byId.select);
  assert.equal(byId.bar.hidden, true);
  room('');
});

let bulkPages = 0;
/** A page of its own with these items, whose server keeps the rules of src/list.js for many items at once, and what the tests of that do and look at */
async function withBulk(t, ...items) {
  const page = await answered(t, `bulk${++bulkPages}`, json(200, items));
  const { byId, asked } = page;
  const undos = new Map();
  /** Answers that come instead of those of the server, the next one first */
  const instead = [];
  let made = 0;
  let tokens = 0;
  asked.length = 0;
  t.mock.method(globalThis, 'fetch', async (path, { method, body }) => {
    const sent = body && JSON.parse(body);
    asked.push({ method, path, body: sent });
    if (instead.length) return instead.shift()();
    const now = '2026-12-24T12:00:00.000Z';
    try {
      if (path === '/api/trash') return json(200, trash(items))();
      if (path === '/api/bulk') {
        const { ids, ...input } = sent;
        const { skipped, record, ...after } = changeAll(items, ids, input, { newId: () => `next ${++made}`, now });
        items = after.items;
        const undo = record.changed.length ? `token ${++tokens}` : undefined;
        if (undo) undos.set(undo, record);
        return json(200, { items: listed(items), changed: ids.length - skipped, skipped, undo })();
      }
      if (path === '/api/bulk/undo') {
        if (!undos.has(sent.undo)) return json(404, { error: 'That can no longer be undone.' })();
        const { undone, kept, ...after } = undoAll(items, undos.get(sent.undo));
        items = after.items;
        undos.delete(sent.undo);
        return json(200, { items: listed(items), undone, kept })();
      }
      const id = path.split('/')[3];
      if (method === 'POST') items = add(items, sent, { id: sent.title, now });
      if (method === 'PATCH') items = change(items, id, sent, { id: `after ${id}`, now });
      if (method === 'DELETE') items = remove(items, id, { now });
      return json(200, listed(items))();
    } catch (e) {
      return json(e.status, { error: e.message })();
    }
  });
  const li = (name) => byId.items.children.find((li) => title(li).textContent === name);
  const all = {
    ...page,
    instead,
    li,
    titles: () => byId.items.children.map((li) => title(li).textContent),
    /** What somebody does on another page */
    elsewhere: (rule) => (items = rule(items)),
    /** Starts selecting and selects these */
    async select(...names) {
      await click(byId.select);
      for (const name of names) await tap(all, name, box);
    },
    /** What was asked since the last look */
    sent: () => asked.splice(0),
    says: () => [byId.result.textContent, byId.problem.textContent],
    selecting: () => byId.select.attributes['aria-pressed'] === 'true' && !byId.bar.hidden,
    trashed: () => byId.deleted.children.map((li) => li.children[0].textContent),
  };
  return all;
}

test('what changes the selected items can be used only while something is selected', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Bread'));
  const { actions, search } = page.byId;
  assert.equal(actions.disabled, true);
  await page.select();
  assert.equal(actions.disabled, true);
  await tap(page, 'Milk');
  assert.equal(actions.disabled, false);
  await tap(page, 'Bread');
  await tap(page, 'Milk');
  assert.equal(actions.disabled, false);
  // What is no longer shown is no longer selected
  search.value = 'milk';
  search.on.input();
  assert.equal(actions.disabled, true);
});

test('each button sends all selected items in one request, shows the list that comes back and says what was done to how many, with the button to undo it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 24, 12) });
  const done = (li) => li.classList.names.includes('done');
  for (const [button, body, says, field, value, look] of [
    ['finish', { action: 'done', today: '2026-12-24' }, 'Finished 2.', null, null, done],
    ['set-due', { action: 'due', due: '9999-12-31' }, 'Set the due date of 2.', 'due', '9999-12-31', (li) => summary(li)[0] === 'Dec 31, 9999'],
    ['clear-due', { action: 'due', due: null }, 'Cleared the due date of 2.', null, null, (li) => summary(li)[0] === 'home'],
    ['add-tag', { action: 'tag', tag: 'shop' }, 'Tagged 2.', 'tag', 'shop', (li) => summary(li).at(-1) === 'shop'],
    ['to-trash', { action: 'trash' }, 'Moved 2 to trash.', null, null, (li) => !li],
  ]) {
    for (const safari of [false, true]) {
      const page = await withBulk(t, item('Milk', ['home'], '9999-01-01'), item('Tea', ['home'], '9999-01-01'), item('Bread', ['home'], '9999-01-01'));
      const { byId } = page;
      await page.select('Milk', 'Bread');
      assert.deepEqual([byId.undo.hidden, byId.result.textContent], [true, '']);
      if (field) byId[field].value = value;
      await click(byId[button], safari);
      assert.deepEqual(page.sent(), [{ method: 'POST', path: '/api/bulk', body: { ids: ['Milk', 'Bread'], ...body } }], button);
      assert.deepEqual(['Milk', 'Tea', 'Bread'].map((name) => look(page.li(name))), [true, false, true], button);
      assert.deepEqual(page.says(), [says, '']);
      assert.equal(page.selecting(), false);
      assert.equal(names(page)[0].startsWith('Done '), true);
      assert.deepEqual([byId.due.value, byId.tag.value], ['', '']);
      assert.equal(byId.undo.hidden, false);
      focused(byId.undo, button);
      assert.equal(byId.left.textContent, { finish: '1 item left', 'to-trash': '1 item left' }[button] ?? '3 items left');
      // Nothing is selected from before
      await page.select();
      assert.equal(byId.count.textContent, '0 selected');
    }
  }
});

test('items that search or a tag leaves out are not sent', async (t) => {
  const page = await withBulk(t, item('Milk', ['shop']), item('Tea', ['shop']), item('Team', ['work']));
  const { byId } = page;
  const type = (value) => {
    byId.search.value = value;
    byId.search.on.input();
  };
  await page.select();
  await click(byId.all);
  type('tea');
  byId.tags.children[0].on.click();
  // Shown again, they are still not selected
  byId.tags.children[0].on.click();
  type('');
  assert.deepEqual(page.titles(), ['Milk', 'Tea', 'Team']);
  await click(byId.finish);
  assert.deepEqual(page.sent().map(({ body }) => body.ids), [['Tea']]);
});

test('5,000 selected items are sent in one request', async (t) => {
  const page = await withBulk(t, ...Array.from({ length: 5000 }, (_, n) => item(`Item ${n}`)));
  await page.select();
  await click(page.byId.all);
  await click(page.byId['to-trash']);
  const sent = page.sent();
  assert.equal(sent.length, 1);
  assert.equal(new Set(sent[0].body.ids).size, 5000);
  assert.deepEqual(page.titles(), []);
  assert.deepEqual(page.says(), ['Moved 5000 to trash.', '']);
  await click(page.byId.undo);
  assert.equal(page.titles().length, 5000);
  assert.deepEqual(page.says(), ['Undone 5000.', '']);
});

test('items that somebody deleted in the meantime are counted as skipped, and without anything to undo there is no button', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Tea'), item('Bread'));
  const { byId } = page;
  const gone = (id) => page.elsewhere((items) => remove(items, id, { now: '2026-12-24T12:00:00.000Z' }));
  await page.select('Milk', 'Tea', 'Bread');
  gone('Tea');
  await click(byId.finish);
  assert.deepEqual(page.says(), ['Finished 2, skipped 1.', '']);
  assert.deepEqual(page.titles(), ['Milk', 'Bread']);
  assert.equal(byId.undo.hidden, false);

  // The button of the change before goes too: only the last one can be undone
  await page.select('Milk');
  gone('Milk');
  await click(byId['to-trash']);
  assert.deepEqual(page.says(), ['Moved 0 to trash, skipped 1.', '']);
  assert.equal(byId.undo.hidden, true);
  focused(byId.select);
});

test('a refusal shows the reason of the server and leaves the list, what is selected and the button to undo as they were', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Report', TEN), item('Tea'));
  const { byId } = page;
  const scrolled = t.mock.method(byId.problem, 'scrollIntoView');
  const refuse = async () => {
    await page.select('Milk', 'Report');
    byId.tag.value = 'shop';
    const before = picture(page);
    byId.tag.focus();
    // Enter in the field: the browser presses the button
    byId['add-tag'].on.click();
    await settled();
    assert.equal(byId.problem.textContent, '"Report": Keep it to 10 tags.');
    assert.deepEqual(picture(page), before);
    assert.deepEqual(selection(page), ['Milk', 'Report']);
    assert.deepEqual([page.selecting(), byId.count.textContent, byId.actions.disabled, byId.tag.value], [true, '2 selected', false, 'shop']);
    focused(byId.tag);
  };
  await refuse();
  assert.equal(scrolled.mock.callCount(), 1);
  assert.deepEqual([byId.undo.hidden, byId.result.textContent], [true, '']);

  // It works without the one that was the reason
  await tap(page, 'Report');
  await click(byId['add-tag']);
  assert.deepEqual(page.says(), ['Tagged 1.', '']);
  await refuse();
  assert.deepEqual([byId.undo.hidden, byId.result.textContent], [false, 'Tagged 1.']);
  page.sent();
  await click(byId.undo);
  assert.deepEqual(page.sent().map(({ path }) => path), ['/api/bulk/undo']);
  assert.equal(summary(page.li('Milk')), undefined);
  // The undoing has nothing to do with what is selected now
  assert.deepEqual([selection(page), page.selecting()], [['Milk', 'Report'], true]);
});

test('without a date the due dates are not taken away', async (t) => {
  const page = await withBulk(t, item('Milk', null, '9999-01-01'));
  await page.select('Milk');
  await click(page.byId['set-due']);
  assert.deepEqual(page.says(), ['', '"Milk": Pick a real date.']);
  assert.deepEqual(summary(page.li('Milk')), ['Jan 1, 9999']);
});

test('the button undoes the last change once, and says how many were put back and how many stay', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Tea'), item('Bread'), item('Desk'));
  const { byId } = page;
  const before = picture(page);
  await page.select('Milk', 'Tea');
  await click(byId.finish);
  page.sent();
  await click(byId.undo, true);
  assert.deepEqual(page.sent(), [{ method: 'POST', path: '/api/bulk/undo', body: { undo: 'token 1' } }]);
  assert.deepEqual(picture(page), before);
  assert.deepEqual(page.says(), ['Undone 2.', '']);
  assert.equal(byId.left.textContent, '4 items left');
  assert.equal(byId.undo.hidden, true);
  focused(byId.select);

  for (const [changed, says] of [[['Milk'], 'Undone 3, left 1 as it was.'], [['Milk', 'Tea'], 'Undone 2, left 2 as they were.']]) {
    await page.select();
    await click(byId.all);
    await click(byId.finish);
    for (const id of changed) page.elsewhere((items) => change(items, id, { done: false }, { id: '', now: '' }));
    await click(byId.undo);
    assert.deepEqual(page.says(), [says, '']);
  }
});

test('after two changes only the second one is undone, and a page that is opened again has nothing to undo', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Tea'));
  const { byId } = page;
  const stored = t.mock.method(localStorage, 'setItem');
  await page.select('Milk');
  await click(byId.finish);
  await page.select('Tea');
  await click(byId['to-trash']);
  page.sent();
  await click(byId.undo);
  assert.deepEqual(page.sent().map(({ body }) => body), [{ undo: 'token 2' }]);
  assert.deepEqual(page.titles(), ['Milk', 'Tea']);
  assert.deepEqual(page.li('Milk').classList.names, ['done']);
  assert.equal(byId.undo.hidden, true);

  await page.select('Tea');
  await click(byId.finish);
  assert.equal(stored.mock.callCount(), 0);
  const again = await withBulk(t, item('Milk'));
  assert.deepEqual([again.byId.undo.hidden, again.byId.result.textContent], [true, '']);
});

test('the button to undo stays, however long it takes and whatever is done to single items or selected', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const page = await withBulk(t, item('Milk'), item('Tea'), item('Bread'));
  const { byId } = page;
  const stays = () => assert.deepEqual([byId.undo.hidden, byId.result.textContent], [false, 'Finished 2.']);
  await page.select('Milk', 'Tea');
  await click(byId.finish);
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  stays();
  await pick(due(openRow(byId, 2)), '9999-01-01');
  stays();
  await click(removal(openRow(byId, 1)));
  stays();
  await page.select('Milk', 'Bread');
  stays();
  press('Escape');
  stays();
  await click(byId.undo);
  assert.deepEqual(page.says(), ['Undone 1, left 1 as it was.', '']);
  assert.deepEqual(page.titles(), ['Milk', 'Bread']);
});

test('what can no longer be undone says so and takes the button away, and after anything else that goes wrong it can be tried again', async (t) => {
  const page = await withBulk(t, item('Milk'));
  const { byId, instead } = page;
  const offline = () => {
    throw new TypeError('Failed to fetch');
  };
  // Each time the page brings the reason into the window: what it says then, and whether the button to select has the focus already
  const seen = [];
  byId.problem.scrollIntoView = () => seen.push([byId.problem.textContent, document.activeElement === byId.select]);
  await page.select('Milk');
  await click(byId.finish);
  for (const [answer, reason] of [[offline, 'Failed to fetch'], [json(500, { error: 'Something went wrong.' }), 'Something went wrong.']]) {
    instead.push(answer);
    await click(byId.undo);
    assert.deepEqual([byId.problem.textContent, byId.undo.hidden], [reason, false]);
    assert.deepEqual(page.li('Milk').classList.names, ['done']);
    focused(byId.undo);
    assert.deepEqual(seen.splice(0), [[reason, false]]);
  }
  await click(byId.undo);
  assert.deepEqual(page.says(), ['Undone 1.', '']);

  await page.select('Milk');
  await click(byId.finish);
  assert.deepEqual(seen, []);
  instead.push(json(404, { error: 'That can no longer be undone.' }));
  await click(byId.undo);
  assert.deepEqual([byId.problem.textContent, byId.undo.hidden], ['That can no longer be undone.', true]);
  // Before the focus moved, that could scroll the reason out of the window again
  assert.deepEqual(seen, [['That can no longer be undone.', true]]);
  assert.deepEqual(page.li('Milk').classList.names, ['done']);
  focused(byId.select);
});

test('an open trash follows when many items go there and come back, and is not asked for otherwise', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Tea'), item('Bread'));
  const { byId } = page;
  const paths = () => page.sent().map(({ path }) => path);
  const both = async (button) => {
    await page.select('Milk', 'Bread');
    await click(byId[button]);
    const there = page.trashed();
    await click(byId.undo);
    return there;
  };
  await both('to-trash');
  assert.deepEqual(paths(), ['/api/bulk', '/api/bulk/undo']);

  await click(byId.trash);
  assert.equal(byId.none.hidden, false);
  assert.deepEqual((await both('to-trash')).sort(), ['Bread', 'Milk']);
  assert.deepEqual(page.trashed(), []);
  assert.equal(byId.none.hidden, false);
  assert.deepEqual(page.titles(), ['Milk', 'Tea', 'Bread']);
  assert.deepEqual(paths(), ['/api/trash', '/api/bulk', '/api/trash', '/api/bulk/undo', '/api/trash']);

  await both('finish');
  assert.deepEqual(paths(), ['/api/bulk', '/api/bulk/undo']);
});

test('the keyboard is enough to select, change and undo', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Tea'));
  const { byId } = page;
  /** What a browser does for Enter or Space on the button with the focus */
  const enter = async (key) => {
    const button = document.activeElement;
    assert.deepEqual([button.tagName, Boolean(button.hidden)], ['BUTTON', false]);
    assert.equal(press(key), 0);
    button.on.click();
    await settled();
  };
  byId.select.focus();
  await enter('Enter');
  box(page.li('Tea')).focus();
  assert.equal(press(' '), 0);
  await tap(page, 'Tea', box);
  assert.deepEqual(selection(page), ['Tea']);
  byId.finish.focus();
  await enter(' ');
  assert.deepEqual(page.li('Tea').classList.names, ['done']);
  focused(byId.undo);
  await enter('Enter');
  assert.deepEqual(page.li('Tea').classList.names, []);
  assert.deepEqual(page.says(), ['Undone 1.', '']);
  focused(byId.select);
});

test('the password is asked for when the server wants it to change many items or to undo that, and the bar is hidden', async (t) => {
  const page = await withBulk(t, item('Milk'));
  const { byId, instead, locked, enter } = page;
  await page.select('Milk');
  instead.push(refused);
  await click(byId.finish);
  locked(true);
  assert.equal(byId.bar.hidden, true);
  focused(byId.password);

  instead.push(json(200, {}));
  await enter();
  locked(false);
  assert.deepEqual([page.selecting(), selection(page)], [true, ['Milk']]);
  await click(byId.finish);
  assert.deepEqual(page.says(), ['Finished 1.', '']);

  await page.select('Milk');
  instead.push(refused);
  await click(byId.undo);
  locked(true);
  assert.equal(byId.bar.hidden, true);
  focused(byId.password);
  instead.push(json(200, {}));
  await enter();
  await click(byId.undo);
  assert.deepEqual(page.says(), ['Undone 1.', '']);
});

test('a change of many items waits for the one before it, and its answer does not take away what came after it', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Tea'));
  const { byId, instead } = page;
  const [slow, slower] = [Promise.withResolvers(), Promise.withResolvers()];
  const paths = () => page.sent().map(({ path }) => path);
  await page.select('Milk');
  instead.push(() => slow.promise, () => slower.promise);
  byId.add.title.value = 'Bread';
  byId.add.on.submit({ preventDefault() {} });
  await click(byId.finish);
  assert.deepEqual(paths(), ['/api/items']);
  slow.resolve(json(200, [item('Milk'), item('Tea'), item('Bread')])());
  await settled();
  assert.deepEqual(paths(), ['/api/bulk']);

  // Refused by the server while the change is not answered yet
  instead.push(json(500, { error: 'Something went wrong.' }));
  await click(byId.trash);
  assert.equal(byId.problem.textContent, 'Something went wrong.');
  byId.add.title.value = 'Desk';
  byId.add.on.submit({ preventDefault() {} });
  await settled();
  assert.deepEqual(paths(), ['/api/trash']);
  instead.push(json(200, [{ ...item('Milk'), done: true }, item('Tea'), item('Bread'), item('Desk')]));
  slower.resolve(json(200, { items: [{ ...item('Milk'), done: true }, item('Tea'), item('Bread')], changed: 1, skipped: 0, undo: 'x' })());
  await settled();
  assert.deepEqual(page.titles(), ['Milk', 'Tea', 'Bread', 'Desk']);
  assert.equal(byId.result.textContent, 'Finished 1.');
});

test('a refusal of many items that comes late leaves the reason of what was refused after it', async (t) => {
  const page = await withBulk(t, item('Milk'));
  const { byId, instead } = page;
  const slow = Promise.withResolvers();
  await page.select('Milk');
  instead.push(() => slow.promise, json(500, { error: 'Something went wrong.' }));
  await click(byId.finish);
  await click(byId.trash);
  slow.resolve(json(400, { error: '"Milk": Pick a real date.' })());
  await settled();
  assert.equal(byId.problem.textContent, 'Something went wrong.');
});

test('a second press before the answer sends nothing more, so that what was done can still be undone', async (t) => {
  const page = await withBulk(t, item('Milk'));
  const { byId } = page;
  const twice = async (button) => {
    button.on.click();
    button.on.click();
    await settled();
    return page.sent().length;
  };
  await page.select('Milk');
  assert.equal(await twice(byId.finish), 1);
  assert.deepEqual([byId.undo.hidden, byId.result.textContent], [false, 'Finished 1.']);
  assert.equal(await twice(byId.undo), 1);
  assert.deepEqual(page.says(), ['Undone 1.', '']);

  // Also after a refusal the next press counts
  await page.select('Milk');
  await click(byId['add-tag']);
  assert.equal(byId.problem.textContent, '"Milk": Write something first.');
  await click(byId.finish);
  assert.deepEqual(page.says(), ['Finished 1.', '']);
});

/** Whether each button that changes many items, and the one that undoes it, is off because the one before is not answered yet */
const off = ({ byId }) => ['finish', 'set-due', 'clear-due', 'add-tag', 'to-trash', 'undo'].map((id) => byId[id].attributes['aria-disabled'] === 'true');
const [NONE_OFF, ALL_OFF] = [false, true].map((on) => Array(6).fill(on));

test('an answer that comes after the person began to select again leaves what is selected and typed now, and the focus', async (t) => {
  for (const again of [() => press('Escape'), (page) => page.byId.select.on.click()]) {
    const page = await withBulk(t, item('Milk'), item('Tea'));
    const { byId } = page;
    await page.select('Milk');
    const answer = hold(t, 'ids');
    await click(byId.finish);
    again(page);
    await page.select('Tea');
    byId.tag.value = 'work';
    byId.due.value = '9999-12-31';
    byId.tag.focus();
    await answer();
    assert.deepEqual([page.selecting(), selection(page), byId.count.textContent], [true, ['Tea'], '1 selected']);
    assert.deepEqual([byId.tag.value, byId.due.value], ['work', '9999-12-31']);
    focused(byId.tag);
    // The rest is as after any other answer
    assert.deepEqual(page.li('Milk').classList.names, ['done']);
    assert.deepEqual([page.says(), byId.undo.hidden], [['Finished 1.', ''], false]);

    page.sent();
    await click(byId['add-tag']);
    assert.deepEqual(page.sent().map(({ body }) => body), [{ ids: ['Tea'], action: 'tag', tag: 'work' }]);
    assert.deepEqual([page.selecting(), byId.tag.value, byId.due.value], [false, '', '']);
    focused(byId.undo);
    await click(byId.undo);
    assert.deepEqual(page.sent().map(({ body }) => body), [{ undo: 'token 2' }]);
  }

  // Without selecting again, what was typed for the change goes with it
  const page = await withBulk(t, item('Milk'));
  await page.select('Milk');
  page.byId.tag.value = 'shop';
  const answer = hold(t, 'ids');
  await click(page.byId['add-tag']);
  press('Escape');
  await answer();
  assert.equal(page.byId.tag.value, '');
});

test('while a change of many items is not answered yet the button to undo the one before is off, and then it undoes the last one', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Tea'));
  const { byId } = page;
  await page.select('Milk');
  await click(byId.finish);
  assert.deepEqual(off(page), NONE_OFF);
  await page.select('Tea');
  page.sent();
  const answer = hold(t, 'ids');
  await click(byId.finish);
  assert.deepEqual(off(page), ALL_OFF);
  // It is not disabled, or the browser would take the focus from it
  assert.equal(byId.finish.disabled, undefined);
  focused(byId.finish);
  await click(byId.undo);
  assert.deepEqual(page.sent().map(({ path }) => path), ['/api/bulk']);
  await answer();
  assert.deepEqual([off(page), byId.undo.hidden], [NONE_OFF, false]);
  focused(byId.undo);
  await click(byId.undo);
  assert.deepEqual(page.sent().map(({ body }) => body), [{ undo: 'token 2' }]);
  assert.deepEqual(['Milk', 'Tea'].map((name) => page.li(name).classList.names), [['done'], []]);
});

test('while an undoing is not answered yet the buttons that change many items are off, whatever is selected, and then they work again, also after a refusal', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Tea'));
  const { byId, instead } = page;
  for (const refusal of [json(500, { error: 'Something went wrong.' }), null]) {
    if (refusal) {
      await page.select('Milk');
      await click(byId.finish);
      instead.push(refusal);
    }
    page.sent();
    const answer = hold(t, 'undo');
    await click(byId.undo);
    assert.deepEqual(off(page), ALL_OFF);
    focused(byId.undo);
    await page.select('Tea');
    // Selecting makes them usable, but not now
    assert.deepEqual([byId.actions.disabled, off(page)], [false, ALL_OFF]);
    await click(byId.finish);
    assert.deepEqual(page.sent().map(({ path }) => path), ['/api/bulk/undo']);
    await answer();
    assert.deepEqual([off(page), byId.undo.hidden, byId.problem.textContent], [NONE_OFF, !refusal, refusal ? 'Something went wrong.' : '']);
    assert.deepEqual([page.selecting(), selection(page), byId.actions.disabled], [true, ['Tea'], false]);
    focused(byId.finish);
    if (refusal) await click(byId.select);
  }
  await click(byId.finish);
  assert.deepEqual(page.sent().map(({ body }) => body.ids), [['Tea']]);
  assert.deepEqual(['Milk', 'Tea'].map((name) => page.li(name).classList.names), [[], ['done']]);
  focused(byId.undo);
});

test('the answer moves the focus only from what goes away, not from where the person went in the meantime', async (t) => {
  const page = await withBulk(t, item('Milk'), item('Tea'));
  const { byId } = page;
  for (const [name, from, to] of [
    ['bar', () => byId.all, byId.undo],
    ['row', () => box(page.li('Tea')), byId.undo],
    ['nothing', () => document.body, byId.undo],
    ['search', () => byId.search, byId.search],
    ['new item', () => byId.add.title, byId.add.title],
  ]) {
    await page.select('Milk');
    byId.finish.focus();
    byId.finish.on.click();
    if (name === 'nothing') document.activeElement = document.body;
    else from().focus();
    await settled();
    assert.equal(page.selecting(), false);
    focused(to, name);
    byId.undo.on.click();
    byId.search.focus();
    await settled();
    assert.equal(byId.undo.hidden, true);
    focused(byId.search, name);
  }

  // The person has ended the selecting, and is somewhere in the list as it always is
  await page.select('Milk');
  byId.finish.on.click();
  press('Escape');
  title(page.li('Tea')).focus();
  await settled();
  assert.deepEqual([byId.undo.hidden, byId.result.textContent], [false, 'Finished 1.']);
  focused(title(page.li('Tea')));
});

test('the help panel is a dialog with a name that says what the four keys do',async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const [, name, panel] = html.match(/<dialog id="help" aria-labelledby="([^"]+)">(.*?)<\/dialog>/s);
  assert.match(panel, new RegExp(`<h2 id="${name}">[^<]+</h2>`));
  const keys = [...panel.matchAll(/<dt><kbd>([^<]+)<\/kbd><\/dt>\s*<dd>[^<]+<\/dd>/g)].map(([, key]) => key);
  assert.deepEqual(keys, ['/', 'n', '?', 'Esc']);
  assert.match(panel, /<form method="dialog">\s*<button type="submit">Close<\/button>/);
});
