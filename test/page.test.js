import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import { setTimeout as later, setImmediate as settled } from 'node:timers/promises';
import { add, change, listed, remove, trash } from '../src/list.js';

/** How wide an element is. Only the tests about the width set it, for the others everything fits */
let widthOf = () => 0;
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
  append(...children) {
    for (const child of children) child.parentElement = this;
    this.children.push(...children);
  },
  insertBefore(child, next) {
    child.parentElement = this;
    this.children.splice(this.children.indexOf(next), 0, child);
  },
  replaceChildren(...children) {
    // What is taken off the page loses the focus, and does not hear of it
    if (this.children.flatMap(inside).includes(document.activeElement)) document.activeElement = document.body;
    this.children = [];
    this.append(...children);
  },
  removeChild(child) {
    if (inside(child).includes(document.activeElement)) document.activeElement = document.body;
    this.children = this.children.filter((one) => one !== child);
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

/** The elements of public/index.html that page.js looks for */
const elements = () => ({
  login: Object.assign(element(), { hidden: true }),
  password: Object.assign(element(), { tagName: 'INPUT', type: 'password', value: '' }),
  add: Object.assign(element(), { title: Object.assign(element(), { tagName: 'INPUT', type: 'text', value: '' }) }),
  problem: Object.assign(element(), { textContent: '' }),
  offline: Object.assign(element(), { textContent: '' }),
  waiting: Object.assign(element(), { textContent: '' }),
  needs: Object.assign(element(), { textContent: '' }),
  rejected: element(),
  list: element(),
  search: Object.assign(element(), { tagName: 'INPUT', type: 'search', value: '' }),
  tags: element(),
  left: element(),
  sorted: Object.assign(element(), { tagName: 'INPUT', type: 'checkbox', checked: false }),
  items: element(),
  empty: element(),
  trash: Object.assign(element(), { tagName: 'BUTTON', type: 'button' }),
  bin: Object.assign(element(), { hidden: true }),
  deleted: element(),
  none: Object.assign(element(), { hidden: true }),
  export: Object.assign(element(), { children: [element(), element()] }),
  file:Object.assign(element(), { tagName: 'INPUT', type: 'file', value: '', files: [] }),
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
/** As navigator.locks: of those who ask for the same name, the next one has its turn when the one before it is done */
function lockManager() {
  const last = {};
  return {
    request(name, job) {
      const done = Promise.resolve(last[name]).then(() => job({ name }));
      last[name] = done.catch(() => {});
      return done;
    },
  };
}
// What the browser remembers and what the device prefers
const browser = (stored = {}, dark = false) => {
  // Newer versions of Node.js have locks of their own
  Object.defineProperty(navigator, 'locks', { configurable: true, value: lockManager() });
  const device = Object.assign(element(), { matches: dark });
  const localStorage = {
    get length() {
      return Object.keys(stored).length;
    },
    key: (n) => Object.keys(stored)[n] ?? null,
    getItem: (key) => stored[key] ?? null,
    setItem: (key, value) => (stored[key] = value),
    removeItem: (key) => delete stored[key],
  };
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
  // Offline the page would ask again after the end of the test
  t.mock.timers.enable({ apis: ['setTimeout'] });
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

test('the list loads without an error where there is no service worker, and where the browser refuses it', async (t) => {
  const logs = ['log', 'info', 'warn', 'error', 'debug'].map((name) => t.mock.method(console, name, () => {}));
  const loads = async (name) => {
    const { byId } = await answered(t, name, json(200, [MILK]));
    assert.equal(byId.items.children.length, 1);
    assert.equal(byId.problem.textContent, '');
    assert.deepEqual(logs.flatMap((l) => l.mock.calls), []);
  };
  assert.equal('serviceWorker' in navigator, false);
  await loads('no-worker');

  const registered = [];
  const register = async (path) => {
    registered.push(path);
    throw new Error('The operation is insecure.');
  };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register } });
  t.after(() => delete navigator.serviceWorker);
  await loads('refused-worker');
  assert.deepEqual(registered, ['/sw.js']);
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
  // The tests that open the page like this compare all that is stored, and are not about the list
  const { setItem } = localStorage;
  localStorage.setItem = (key, value) => key !== 'list' && setItem(key, value);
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

/** A server that has these items and keeps the rules of src/list.js. `asked` is every change that it got */
function serverOf(...items) {
  const server = {
    items,
    asked: [],
    async answer(path, { method, body }) {
      const sent = body && JSON.parse(body);
      const id = path.split('/')[3];
      if (method !== 'GET') server.asked.push({ method, path, body: sent });
      try {
        if (path === '/api/trash') return json(200, trash(server.items))();
        if (method === 'POST') server.items = add(server.items, sent, { now: '' });
        if (method === 'PATCH') server.items = change(server.items, id, sent, { id: `after ${id}`, now: '' });
        if (method === 'DELETE') server.items = remove(server.items, id, { now: '2026-12-24T12:00:00.000Z' });
        return json(200, listed(server.items))();
      } catch (e) {
        return json(e.status, { error: e.message })();
      }
    },
  };
  return server;
}

let tagPages = 0;
/** A page of its own with these items */
async function withTags(t, ...items) {
  const byId = elements();
  const { asked, answer } = serverOf(...items);
  t.mock.method(globalThis, 'fetch', answer);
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
    // The one for the date stays, since the next date can be half typed in it. The other is not the element from before, which is no longer on the page
    assert.equal(field(page.li('Report')) === old, field === due);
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

test('the help panel is a dialog with a name that says what the four keys do', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const [, name, panel] = html.match(/<dialog id="help" aria-labelledby="([^"]+)">(.*?)<\/dialog>/s);
  assert.match(panel, new RegExp(`<h2 id="${name}">[^<]+</h2>`));
  const keys = [...panel.matchAll(/<dt><kbd>([^<]+)<\/kbd><\/dt>\s*<dd>[^<]+<\/dd>/g)].map(([, key]) => key);
  assert.deepEqual(keys, ['/', 'n', '?', 'Esc']);
  assert.match(panel, /<form method="dialog">\s*<button type="submit">Close<\/button>/);
});

/** What comes instead of an answer of the server when it cannot be reached */
const gone = async () => {
  throw new TypeError('Failed to fetch');
};
/** Without an answer only the time limit ends the request */
const silent = (path, { signal }) => new Promise((done, fail) => signal?.addEventListener('abort', () => fail(signal.reason)));
const UNREACHED = {
  gone,
  silent,
  'a page of a proxy': async () => ({ ok: true, status: 200, json: async () => JSON.parse('<p>Log in</p>') }),
  'JSON of a proxy': json(200, { message: 'Sign in' }),
  'an error of a proxy': json(502, { error: 'Bad gateway' }),
  'an error without a reason': json(404, { message: 'no route' }),
};
const NOTICE = 'You are offline: the server cannot be reached. This is the list as last seen.';
const NOT_STORED_LIST = 'You are offline: the server cannot be reached. The list is not stored on this device.';
const NOT_MADE = 'The server cannot be reached, so the change was not made.';

/** Stops the clock, also for the time limits of requests, and gives what lets time go by */
function stopped(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(new Error('signal timed out')), ms);
    return limit.signal;
  });
  return async (ms) => {
    for (let passed = 0; passed < ms; passed += 100) {
      t.mock.timers.tick(100);
      await settled();
    }
  };
}

/** Lets something else answer the page than its server, until it is given nothing */
function network(t) {
  const server = globalThis.fetch;
  const asked = [];
  let other;
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    asked.push(`${options.method} ${path}`);
    return (other ?? server)(path, options);
  });
  return { asked, is: (answer) => (other = answer) };
}

let starts = 0;
/** Opens the page on a device that has this stored, with this answer to every request */
async function startWith(t, stored, answer) {
  const byId = elements();
  t.mock.method(globalThis, 'fetch', answer);
  browser(stored);
  globalThis.document = page(byId);
  t.after(() => delete globalThis.document);
  await import(`../public/page.js?start${++starts}`);
  await settled();
  return byId;
}
const kept = () => JSON.parse(localStorage.getItem('list'));
const names = (byId) => byId.items.children.map((li) => title(li).textContent);

test('after every answer with the list the whole list is on the device, whatever is searched for', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work']));
  const holds = (...titles) => assert.deepEqual(kept().map((i) => i.title), titles);
  holds('Milk', 'Report');
  page.type('milk');
  page.byId.add.title.value = 'Bread';
  page.byId.add.on.submit({ preventDefault() {} });
  await settled();
  holds('Milk', 'Report', 'Bread');
  await pick(due(page.open('Milk')), '9999-01-01');
  assert.equal(kept()[0].due, '9999-01-01');
  await click(removal(page.open('Milk')));
  holds('Report', 'Bread');

  const net = network(t);
  net.is(json(200, { items: [MILK, TEA], added: 1, skipped: 0 }));
  page.byId.file.files = [new File(['[]'], 'todo.json')];
  page.byId.file.on.change();
  await settled();
  assert.deepEqual(kept(), [MILK, TEA]);

  net.is(json(200, []));
  page.type('');
  await click(removal(page.open('Milk')));
  assert.deepEqual(kept(), []);
});

test('when the server cannot be reached the page starts with the list as last seen, and search, tags and sorting work on it', async (t) => {
  stopped(t);
  const list = [item('Milk'), item('Report', ['work'], '9999-02-01'), { ...item('Tea', ['work'], '9999-01-01'), done: true }];
  const byId = await startWith(t, { list: JSON.stringify(list) }, gone);
  assert.deepEqual(names(byId), ['Milk', 'Report', 'Tea']);
  assert.deepEqual([byId.left.textContent, byId.left.hidden, byId.empty.hidden], ['2 items left', false, true]);
  assert.deepEqual([byId.offline.textContent, byId.problem.textContent], [NOTICE, '']);

  byId.tags.children[0].on.click();
  assert.deepEqual(names(byId), ['Report', 'Tea']);
  byId.sorted.checked = true;
  byId.sorted.on.change();
  assert.deepEqual(names(byId), ['Tea', 'Report']);
  byId.search.value = 'rep';
  byId.search.on.input();
  assert.deepEqual(names(byId), ['Report']);
});

test('without a stored list the page starts offline without claiming that there is nothing to do', async (t) => {
  stopped(t);
  const blocked = new Proxy({}, { get: () => { throw new Error('blocked'); }, set: () => { throw new Error('blocked'); } });
  for (const stored of [{}, { list: '[{' }, blocked]) {
    const byId = await startWith(t, stored, gone);
    assert.deepEqual(names(byId), []);
    assert.deepEqual([byId.left.hidden, byId.empty.hidden, byId.problem.textContent], [true, true, '']);
    assert.equal(byId.offline.textContent, NOT_STORED_LIST);
  }
});

test('a browser that blocks storage shows the list and its changes without an error', async (t) => {
  const blocked = new Proxy({}, { get: () => { throw new Error('blocked'); }, set: () => { throw new Error('blocked'); } });
  let list = [MILK];
  const byId = await startWith(t, blocked, async () => json(200, list)());
  assert.deepEqual([names(byId), byId.problem.textContent, byId.offline.textContent], [['Milk'], '', '']);
  list = [MILK, TEA];
  byId.add.on.submit({ preventDefault() {} });
  await settled();
  assert.deepEqual([names(byId), byId.problem.textContent, byId.offline.textContent], [['Milk', 'Tea'], '', '']);
});

for (const [kind, answer] of Object.entries(UNREACHED)) {
  test(`the page goes offline when it is not the app that answers, and is back within 10 seconds after the server is: ${kind}`, async (t) => {
    const pass = stopped(t);
    const page = await withTags(t, item('Milk'));
    const net = network(t);
    net.is(answer);
    await pick(due(page.open('Milk')), '9999-01-01');
    await pass(5000);
    assert.equal(page.byId.offline.textContent, NOTICE);
    assert.equal(page.byId.problem.textContent, NOT_MADE);
    assert.equal(due(page.li('Milk')).value, '');
    assert.deepEqual(page.titles(), ['Milk']);

    // It stays offline, and asks again and again
    net.asked.length = 0;
    await pass(30_000);
    assert.equal(page.byId.offline.textContent, NOTICE);
    assert.ok(net.asked.length >= 3 && net.asked.every((one) => one === 'GET /api/items'), net.asked.join());
    assert.equal(page.byId.problem.textContent, NOT_MADE);
    assert.deepEqual([page.titles(), kept().map((i) => i.title)], [['Milk'], ['Milk']]);

    // The longest wait: the server is back right after the page has asked
    const before = net.asked.length;
    for (let n = 0; n < 100 && net.asked.length === before; n++) await pass(100);
    assert.equal(net.asked.length, before + 1);
    net.is(json(200, [MILK, TEA]));
    await pass(9900);
    assert.equal(page.byId.offline.textContent, '');
    assert.deepEqual(page.titles(), ['Milk', 'Tea']);
    assert.deepEqual(kept(), [MILK, TEA]);
    // Nobody has to have read it in this short time
    assert.equal(page.byId.problem.textContent, NOT_MADE);

    net.asked.length = 0;
    await pass(30_000);
    assert.deepEqual(net.asked, []);
  });
}

test('an error of the app is a refusal, and the page does not go offline', async (t) => {
  const page = await withTags(t, item('Milk'));
  const net = network(t);
  for (const status of [400, 404, 413, 500]) {
    net.is(json(status, { error: `Reason ${status}.` }));
    page.byId.add.on.submit({ preventDefault() {} });
    await settled();
    assert.deepEqual([page.byId.problem.textContent, page.byId.offline.textContent], [`Reason ${status}.`, ''], String(status));
    assert.equal(due(page.open('Milk')).disabled, false);
  }
});

test('what the browser says about the network only makes the page ask the server', async (t) => {
  stopped(t);
  const page = await withTags(t, item('Milk'));
  const net = network(t);
  window.on.offline();
  await settled();
  assert.deepEqual([net.asked, page.byId.offline.textContent], [['GET /api/items'], '']);

  net.is(gone);
  window.on.offline();
  await settled();
  assert.equal(page.byId.offline.textContent, NOTICE);
  window.on.online();
  await settled();
  assert.equal(page.byId.offline.textContent, NOTICE);
  // At once, without the clock
  net.is();
  window.on.online();
  await settled();
  assert.equal(page.byId.offline.textContent, '');
});

test('a request for the list that ends after a later one was answered does not put the page offline again', async (t) => {
  const pass = stopped(t);
  const page = await withTags(t, item('Milk'));
  const net = network(t);
  net.is(gone);
  window.on.offline();
  await settled();
  net.is(silent);
  await pass(3000);
  net.is();
  window.on.online();
  await settled();
  assert.equal(page.byId.offline.textContent, '');
  for (let n = 0; n < 60; n++) {
    await pass(100);
    assert.equal(page.byId.offline.textContent, '');
  }
});

for (const [kind, lose] of Object.entries({
  'the list': () => window.on.offline(),
  'a change': (byId) => byId.add.on.submit({ preventDefault() {} }),
  'the trash': (byId) => byId.trash.on.click(),
})) {
  test(`an answer to an older request does not end the offline state that a later one began: ${kind}`, async (t) => {
    const pass = stopped(t);
    const page = await withTags(t, item('Milk'));
    const net = network(t);
    const slow = Promise.withResolvers();
    net.is(() => slow.promise);
    window.on.offline();
    net.is(gone);
    lose(page.byId);
    await settled();
    assert.equal(page.byId.offline.textContent, NOTICE);

    slow.resolve(json(200, [MILK, TEA])());
    await settled();
    assert.deepEqual([page.byId.offline.textContent, page.titles()], [NOTICE, ['Milk']]);
    net.asked.length = 0;
    await pass(10_000);
    assert.ok(net.asked.length >= 2, net.asked.join());
    assert.equal(page.byId.offline.textContent, NOTICE);
    net.is(json(200, [MILK, TEA]));
    await pass(10_000);
    assert.deepEqual([page.byId.offline.textContent, page.titles()], ['', ['Milk', 'Tea']]);
  });
}

for (const [kind, answer, after] of [
  ['the list', json(200, [MILK, TEA]), { hidden: false, notice: '', problem: '', stored: [MILK, TEA] }],
  ['that the password is needed', refused, { hidden: true, notice: '', problem: 'Enter the password first.', stored: [MILK] }],
]) {
  test(`a request that fails does not take away the answer to a later one: ${kind}`, async (t) => {
    const pass = stopped(t);
    const byId = await startWith(t, {}, async () => json(200, [MILK])());
    const net = network(t);
    net.is(gone);
    window.on.offline();
    await settled();
    // The page asks by itself, and then the browser hears of a network
    const [older, later] = [Promise.withResolvers(), Promise.withResolvers()];
    net.is(() => older.promise);
    await pass(3000);
    net.is(() => later.promise);
    window.on.online();
    await settled();
    assert.equal(net.asked.length, 3);

    older.reject(new TypeError('Failed to fetch'));
    await settled();
    assert.deepEqual([byId.offline.textContent, byId.list.hidden ?? false], [NOTICE, false]);
    later.resolve(answer());
    await settled();
    assert.deepEqual([byId.list.hidden ?? false, byId.offline.textContent, byId.problem.textContent, kept()], [after.hidden, after.notice, after.problem, after.stored]);
    assert.equal(byId.login.hidden, !after.hidden);
  });
}

test('an import that is answered after the page went offline shows its list, and the page goes on asking', async (t) => {
  const pass = stopped(t);
  const { byId, titles } = await withTags(t, item('Milk'));
  const net = network(t);
  // Answered while the page waits before it asks again, and while it is asking
  for (const wait of [1000, 4000]) {
    const slow = Promise.withResolvers();
    net.is(() => slow.promise);
    byId.file.files = [new File(['[]'], 'todo.json')];
    byId.file.on.change();
    await settled();
    net.is(gone);
    window.on.offline();
    await settled();
    net.is(silent);
    await pass(wait);
    slow.resolve(json(200, { items: [MILK, TEA], added: 1, skipped: 0 })());
    await settled();
    assert.deepEqual([byId.offline.textContent, byId.imported.textContent, titles()], [NOTICE, 'Added 1, skipped 0.', ['Milk', 'Tea']]);
    assert.equal(byId.file.disabled, true);

    net.is(json(200, [MILK]));
    await pass(9900);
    assert.deepEqual([byId.offline.textContent, titles()], ['', ['Milk']], String(wait));
  }
});

for (const [name, wrong, act] of [
  ['the trash', { message: 'Sign in' }, (byId) => byId.trash.on.click()],
  ['restoring', { message: 'Sign in' }, (byId) => byId.deleted.children[0].children[2].on.click()],
  ['an import', [], (byId) => {
    byId.file.files = [new File(['[]'], 'todo.json')];
    byId.file.on.change();
  }],
]) {
  test(`JSON that is not from the app is no answer, and leaves the list: ${name}`, async (t) => {
    stopped(t);
    const { byId, titles } = await withTags(t, item('Milk'));
    const net = network(t);
    if (name === 'restoring') {
      net.is(json(200, [inTrash(BREAD)]));
      await click(byId.trash);
    }
    net.is(json(200, wrong));
    act(byId);
    await settled();
    assert.deepEqual([byId.offline.textContent, byId.problem.textContent], [NOTICE, name === 'the trash' ? '' : NOT_MADE]);
    assert.deepEqual([titles(), kept().map((i) => i.title), byId.bin.hidden, byId.imported.textContent], [['Milk'], ['Milk'], true, '']);
  });
}

test('a list that was last seen empty is stored too, and the page starts with it when the server cannot be reached', async (t) => {
  stopped(t);
  const stored = {};
  await startWith(t, stored, async () => json(200, [])());
  assert.deepEqual(stored, { list: '[]' });
  const byId = await startWith(t, stored, gone);
  assert.deepEqual([byId.offline.textContent, byId.left.hidden, byId.empty.hidden], [NOTICE, true, false]);
});

test('offline, what needs the server is switched off and points to the text that says why, until the server is back', async (t) => {
  const pass = stopped(t);
  const page = await withTags(t, item('Milk'), item('Report', ['work', 'home'], '9999-01-01'));
  const { byId } = page;
  const net = network(t);
  net.is(json(200, [inTrash(BREAD)]));
  await click(byId.trash);
  assert.equal(byId.bin.hidden, false);
  page.open('Report');
  const off = () => {
    const li = page.li('Report');
    return [due(li), repeat(li), page.off('Report', 'work'), page.off('Report', 'home'), ...page.form('Report').children, byId.trash, byId.file];
  };
  /** Whether a click on a link is stopped */
  const stops = () => {
    let count = 0;
    byId.export.on.click({ preventDefault: () => count++ });
    return count === 1;
  };
  assert.deepEqual([off().some((e) => e.disabled), stops(), byId.needs.textContent], [false, false, '']);

  net.is(gone);
  window.on.offline();
  await settled();
  assert.equal(byId.needs.textContent, 'Due dates, repeats, tags, the trash, downloads and adding from a file need the server. Items can be added, completed and deleted, and that is sent when the server is back.');
  for (const e of off()) assert.deepEqual([e.disabled, e.attributes['aria-describedby']], [true, 'needs']);
  assert.equal(byId.export.children.length, 2);
  for (const { attributes } of byId.export.children) assert.deepEqual([attributes['aria-disabled'], attributes['aria-describedby']], ['true', 'needs']);
  assert.equal(stops(), true);
  assert.deepEqual([byId.bin.hidden, byId.trash.attributes['aria-expanded'], byId.deleted.children.length], [true, 'false', 0]);
  // The next one that is opened too
  assert.equal(due(page.open('Milk')).disabled, true);
  for (const e of [box(page.li('Milk')), title(page.li('Milk')), removal(page.li('Milk')), byId.search, byId.sorted]) assert.ok(!e.disabled);

  net.is();
  await pass(10_000);
  page.open('Report');
  assert.deepEqual([off().some((e) => e.disabled), stops(), byId.needs.textContent], [false, false, '']);
  for (const { attributes } of byId.export.children) assert.equal(attributes['aria-disabled'], 'false');
  await pick(due(page.li('Report')), '9999-01-02');
  assert.equal(due(page.li('Report')).value, '9999-01-02');
});

for (const [name, act] of Object.entries({
  'due date': (page) => pick(due(page.li('Report')), '9999-12-31'),
  repeat: (page) => pick(repeat(page.li('Report')), 'daily'),
  'new tag': (page) => page.put('Report', 'home'),
  'tag taken off': (page) => click(page.off('Report', 'work')),
})) {
  test(`a change that does not reach the server is not shown as made: ${name}`, async (t) => {
    stopped(t);
    const page = await withTags(t, { ...item('Report', ['work'], '9999-01-01'), repeat: 'weekly' });
    page.open('Report');
    const net = network(t);
    net.is(gone);
    await act(page);
    await settled();
    const li = page.li('Report');
    assert.deepEqual([page.byId.offline.textContent, page.byId.problem.textContent], [NOTICE, NOT_MADE]);
    assert.deepEqual([box(li).checked, due(li).value, repeat(li).value, page.tags('Report')], [false, '9999-01-01', 'weekly', ['work']]);
    assert.deepEqual([page.byId.waiting.textContent, summary(li)], ['', undefined]);
  });
}

test('the focus goes to the title when the field that has it is switched off', async (t) => {
  stopped(t);
  const page = await withTags(t, item('Milk'), item('Report', ['work']));
  const net = network(t);
  net.is(gone);
  due(page.open('Report')).focus();
  await pick(due(page.li('Report')), '9999-01-01');
  focused(title(page.li('Report')));
});

test('a date that is typed when the page goes offline is not shown as if it were set, and is not sent', async (t) => {
  stopped(t);
  const page = await withTags(t, item('Milk'), DATED);
  const net = network(t);
  const field = due(page.open('Report'));
  field.focus();
  await typeDate(field, '5', '2026-12-05');
  net.is(gone);
  window.on.offline();
  await settled();
  const now = due(page.li('Report'));
  assert.deepEqual([now.value, now.disabled, net.asked], ['2026-12-01', true, ['GET /api/items']]);
  focused(title(page.li('Report')));
});

test('going offline does not take away the button that is being pressed', async (t) => {
  const pass = stopped(t);
  const page = await withTags(t, item('Milk'), DATED);
  const net = network(t);
  net.is(gone);
  const button = removal(page.open('Report'));
  await typeAndPress(page, 'Report', '2026-12-05', () => button);
  assert.equal(removal(page.li('Report')) === button, true);
  document.on.pointerup({ target: button });
  button.on.click();
  await pass(100);
  assert.deepEqual(net.asked, ['PATCH /api/items/Report', 'DELETE /api/items/Report']);
  assert.equal(page.byId.offline.textContent, NOTICE);
  // The date was not set, and the press on the button counts
  assert.deepEqual([page.titles(), page.byId.waiting.textContent], [['Milk'], '1 change waiting']);
});

test('a refusal while offline shows that the server is back, keeps its reason and brings the list', async (t) => {
  stopped(t);
  const { byId, titles, open } = await withTags(t, item('Milk'));
  const net = network(t);
  // Sent before the page went offline, and answered after it
  const slow = Promise.withResolvers();
  net.is(() => slow.promise);
  await pick(due(open('Milk')), '9999-01-01');
  net.is(gone);
  window.on.offline();
  await settled();
  assert.equal(byId.offline.textContent, NOTICE);
  net.is(json(200, [MILK, TEA]));
  slow.resolve(json(400, { error: 'Pick a real date.' })());
  await settled();
  assert.deepEqual([byId.offline.textContent, byId.problem.textContent], ['', 'Pick a real date.']);
  assert.deepEqual(titles(), ['Milk', 'Tea']);
});

test('when the server is back and wants the password the list is hidden, and stays on the device', async (t) => {
  const pass = stopped(t);
  const stored = { list: JSON.stringify([MILK]) };
  let answer = gone;
  const byId = await startWith(t, stored, async (...request) => answer(...request));
  assert.deepEqual(names(byId), ['Milk']);
  answer = refused;
  await pass(10_000);
  assert.deepEqual([byId.login.hidden, byId.add.hidden, byId.list.hidden], [false, true, true]);
  assert.equal(byId.problem.textContent, 'Enter the password first.');
  assert.deepEqual(kept(), [MILK]);

  // The password is taken, but then the list does not come
  answer = async (path) => (path === '/api/login' ? json(200, {}) : gone)();
  byId.login.on.submit({ preventDefault() {} });
  await settled();
  assert.equal(byId.list.hidden, false);
  assert.deepEqual([names(byId), byId.offline.textContent, byId.problem.textContent], [['Milk'], NOTICE, '']);
});

const LOCKED_NOTICE = 'You are offline: the server cannot be reached.';

test('a password that does not reach the server puts the page offline with the list hidden, and opens it when the server is back', async (t) => {
  const pass = stopped(t);
  let answer = refused;
  const asked = [];
  const byId = await startWith(t, { list: JSON.stringify([MILK]) }, async (path, options) => {
    asked.push(`${options.method} ${path}`);
    return answer(path, options);
  });
  const locked = (on) => assert.deepEqual([byId.login.hidden, byId.add.hidden, byId.list.hidden], [!on, on, on]);
  const enter = async () => {
    byId.password.value = TYPED;
    byId.login.on.submit({ preventDefault() {} });
    await settled();
  };
  locked(true);
  assert.equal(byId.offline.textContent, '');

  for (const lost of [
    async () => {
      throw new TypeError(`Failed to send ${TYPED}`);
    },
    json(200, { message: `Hello ${TYPED}` }),
    json(502, { error: `No route for ${TYPED}` }),
  ]) {
    answer = lost;
    await enter();
    locked(true);
    assert.deepEqual([byId.offline.textContent, byId.problem.textContent], [LOCKED_NOTICE, 'Something went wrong.']);
    for (const [id, { textContent = '' }] of Object.entries(byId)) assert.equal(textContent.includes(TYPED), false, id);
    asked.length = 0;
    await pass(10_000);
    assert.ok(asked.length >= 2 && asked.every((one) => one === 'GET /api/items'), asked.join());
    assert.equal(byId.offline.textContent, LOCKED_NOTICE);

    answer = refused;
    await pass(9900);
    locked(true);
    assert.deepEqual([byId.offline.textContent, byId.problem.textContent], ['', 'Enter the password first.']);
  }

  answer = async (path) => (path === '/api/login' ? json(200, {}) : json(200, [MILK, TEA]))();
  await enter();
  locked(false);
  assert.deepEqual([names(byId), byId.offline.textContent, byId.problem.textContent], [['Milk', 'Tea'], '', '']);
});

test('while offline a wrong password ends the notice and keeps its reason, and a right one says that the list is the last seen', async (t) => {
  const pass = stopped(t);
  let answer = refused;
  const byId = await startWith(t, { list: JSON.stringify([MILK]) }, async (...request) => answer(...request));
  const enter = async () => {
    byId.login.on.submit({ preventDefault() {} });
    await settled();
  };
  answer = gone;
  await enter();
  answer = json(401, { error: 'Wrong password.' });
  await enter();
  assert.deepEqual([byId.offline.textContent, byId.problem.textContent], ['', 'Wrong password.']);
  answer = refused;
  await pass(10_000);
  assert.equal(byId.problem.textContent, 'Wrong password.');

  answer = gone;
  await enter();
  assert.equal(byId.offline.textContent, LOCKED_NOTICE);
  answer = async (path) => (path === '/api/login' ? json(200, {}) : gone)();
  await enter();
  assert.deepEqual([byId.list.hidden, names(byId), byId.offline.textContent], [false, ['Milk'], NOTICE]);
});

test('after the password was accepted, an answer from before it neither asks for it again nor puts the page offline', async (t) => {
  const pass = stopped(t);
  let answer = refused;
  const byId = await startWith(t, {}, async (...request) => answer(...request));
  const enter = async () => {
    byId.login.on.submit({ preventDefault() {} });
    await settled();
  };
  const open = () => assert.deepEqual([byId.login.hidden, byId.add.hidden, byId.list.hidden, byId.offline.textContent, byId.problem.textContent], [true, false, false, '', '']);
  answer = gone;
  await enter();
  // The page asks by itself, and the answer takes long. So does that to a first try with the password
  const [old, list] = [Promise.withResolvers(), Promise.withResolvers()];
  answer = () => old.promise;
  await pass(3000);
  answer = silent;
  await enter();
  await pass(1000);
  answer = (path) => (path === '/api/login' ? json(200, {})() : list.promise);
  await enter();
  assert.deepEqual([byId.login.hidden, byId.list.hidden, byId.problem.textContent], [true, false, '']);

  old.resolve(refused());
  await settled();
  assert.deepEqual([byId.login.hidden, byId.list.hidden, byId.problem.textContent], [true, false, '']);
  list.resolve(json(200, [MILK])());
  await settled();
  open();
  assert.deepEqual(names(byId), ['Milk']);

  // Now the first try comes to its time limit
  byId.add.title.focus();
  await pass(5000);
  open();
  focused(byId.add.title);
});

test('the trash that cannot be reached closes, and the page is offline without a second message', async (t) => {
  const pass = stopped(t);
  const { byId } = await withTags(t, item('Milk'));
  network(t).is(silent);
  await click(byId.trash);
  assert.equal(byId.bin.hidden, false);
  await pass(5000);
  assert.deepEqual([byId.bin.hidden, byId.trash.disabled, byId.offline.textContent, byId.problem.textContent], [true, true, NOTICE, '']);
});

test('a file has no time limit, and one that is too large does not say anything about the server', async (t) => {
  const pass = stopped(t);
  const { byId } = await withTags(t, item('Milk'));
  const net = network(t);
  const bring = async (file) => {
    byId.file.files = [file];
    byId.file.on.change();
    await settled();
  };
  const slow = Promise.withResolvers();
  net.is((path, { signal }) => (signal ? silent(path, { signal }) : slow.promise));
  await bring(new File(['[]'], 'todo.json'));
  await pass(60_000);
  assert.equal(byId.offline.textContent, '');

  await bring(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'more.csv'));
  net.is(gone);
  slow.reject(new TypeError('Failed to fetch'));
  await settled();
  assert.deepEqual([byId.offline.textContent, byId.problem.textContent, byId.imported.textContent], [NOTICE, 'Keep the file to 5 MB.', '']);
  assert.deepEqual(net.asked, ['POST /api/import']);
});

/** A device and a server with these items, and the network between them. `net` is null, or what answers instead of the server. `sent` is every change that left the page, also when it did not arrive */
function onTheWay(t, ...items) {
  const server = serverOf(...items);
  const pass = stopped(t);
  const it = {
    server,
    pass,
    stored: {},
    sent: [],
    net: null,
    /** What the clock says, when that matters */
    now: null,
    /** Opens the page. One that was open before is closed, and nothing in it goes on */
    async open() {
      t.mock.timers.reset();
      t.mock.timers.enable(it.now ? { apis: ['setTimeout', 'Date'], now: it.now } : { apis: ['setTimeout'] });
      it.byId = await startWith(t, it.stored, async (path, options) => {
        if (options.method !== 'GET') it.sent.push({ method: options.method, path, body: options.body && JSON.parse(options.body) });
        return (it.net ?? server.answer)(path, options);
      });
    },
    /** Loses the network, and the page notices */
    async lose() {
      it.net = gone;
      window.on.offline();
      await settled();
      assert.notEqual(it.byId.offline.textContent, '');
    },
    /** The network is back, and the page asks by itself */
    async back(net = null) {
      it.net = net;
      await pass(3000);
    },
    kept: () => keptIn(it.stored),
  };
  return Object.assign(it, hands(it));
}
/** The changes that wait on a device, in their order */
const keptIn = (stored) => Object.keys(stored).filter((key) => key.startsWith('waiting')).sort().map((key) => JSON.parse(stored[key]));

/** What a person does and sees on a page. `on.byId` has its elements */
const hands = (on) => ({
  li: (name) => on.byId.items.children.find((li) => title(li).textContent === name),
  unfold: (name) => openRow(on.byId, names(on.byId).indexOf(name)),
  add(name) {
    on.byId.add.title.value = name;
    return on.byId.add.on.submit({ preventDefault() {} });
  },
  tick(name, done = true) {
    box(on.li(name)).checked = done;
    return box(on.li(name)).on.change();
  },
  remove: (name) => removal(on.unfold(name)).on.click(),
  /** The rows, each with whether it is done and what the line under its title says */
  rows: () => on.byId.items.children.map((li) => [title(li).textContent, box(li).checked, ...(summary(li) ?? [])]),
  says: () => [on.byId.left.textContent, on.byId.waiting.textContent, on.byId.problem.textContent],
  /** What the notices of refused changes say */
  told: () => on.byId.rejected.children.map((li) => li.children[0].textContent),
  /** The button that dismisses the notice at this place */
  dismissal: (at) => on.byId.rejected.children[at].children[1],
});
const MARK = 'Not sent yet';
const GONE = 'Complete "Milk" was not made: That item is gone.';

test('offline, adding, ticking, unticking and deleting change the list at once, with what is left, the marks and the count', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread', ['home'], '2000-01-01'));
  await it.open();
  assert.deepEqual([it.rows(), it.says()], [[['Milk', false], ['Bread', false, 'Overdue', 'Jan 1, 2000', 'home']], ['2 items left', '', '']]);
  await it.lose();
  // Something from before does not stay next to a change that works
  it.byId.problem.textContent = 'Pick a real date.';

  // None of these waits for anything before the list shows it
  it.add(' Eggs ');
  assert.deepEqual([it.rows().at(-1), it.says()], [['Eggs', false, MARK], ['3 items left', '1 change waiting', '']]);
  await settled();
  assert.equal(it.byId.add.title.value, '');
  it.tick('Milk');
  assert.deepEqual([it.rows()[0], it.says()], [['Milk', true, MARK], ['2 items left', '2 changes waiting', '']]);
  it.tick('Bread');
  assert.deepEqual([it.rows()[1], it.says()], [['Bread', true, MARK, 'Jan 1, 2000', 'home'], ['1 item left', '3 changes waiting', '']]);
  it.tick('Bread', false);
  assert.deepEqual([it.rows()[1], it.says()], [['Bread', false, 'Overdue', MARK, 'Jan 1, 2000', 'home'], ['2 items left', '4 changes waiting', '']]);
  // An open item has its mark too, and a deleted one is counted without a row
  assert.deepEqual(summary(it.unfold('Milk')), [MARK]);
  it.remove('Milk');
  assert.deepEqual([names(it.byId), it.says()], [['Bread', 'Eggs'], ['2 items left', '5 changes waiting', '']]);

  await settled();
  assert.deepEqual([it.sent, it.byId.offline.textContent], [[], NOTICE]);
  // Searching goes on with what is shown, and the list of the server stays as it was
  it.byId.search.value = 'eggs';
  it.byId.search.on.input();
  assert.deepEqual(names(it.byId), ['Eggs']);
  assert.deepEqual(kept(), it.server.items);
});

for (const [kind, answer] of Object.entries(UNREACHED)) {
  test(`an item that is added while the page thinks that it is online, and does not reach the server, waits: ${kind}`, async (t) => {
    const it = onTheWay(t, item('Milk'));
    await it.open();
    it.net = answer;
    it.add('Bread');
    // The next one is typed before the time is over
    it.byId.add.title.value = 'Tea';
    await settled();
    await it.pass(5000);
    assert.deepEqual([it.rows(), it.says(), it.byId.offline.textContent], [[['Milk', false], ['Bread', false, MARK]], ['2 items left', '1 change waiting', ''], NOTICE]);
    assert.equal(it.byId.add.title.value, 'Tea');

    await it.pass(10_000);
    assert.equal(it.sent.length, 1);
    await it.back();
    await it.pass(6000);
    assert.deepEqual([it.rows(), it.says(), it.byId.offline.textContent], [[['Milk', false], ['Bread', false]], ['2 items left', '', ''], '']);
    // The same id and the same body as the first time
    assert.equal(it.sent.length, 2);
    assert.deepEqual(it.sent[1], it.sent[0]);
  });
}

for (const [name, act, rows] of [
  ['tick', (it) => it.tick('Milk'), [['Milk', true, MARK], ['Tea', true]]],
  ['untick', (it) => it.tick('Tea', false), [['Milk', false], ['Tea', false, MARK]]],
  ['delete', (it) => it.remove('Milk'), [['Tea', true]]],
]) {
  test(`a change that does not reach the server waits, and is sent when the server is back: ${name}`, async (t) => {
    const it = onTheWay(t, item('Milk'), { ...item('Tea'), done: true });
    await it.open();
    it.net = gone;
    act(it);
    await settled();
    assert.deepEqual([it.rows(), it.says().slice(1), it.byId.offline.textContent], [rows, ['1 change waiting', ''], NOTICE]);

    await it.back();
    assert.deepEqual([it.rows(), it.says().slice(1), it.byId.offline.textContent], [rows.map((row) => row.filter((text) => text !== MARK)), ['', ''], '']);
    assert.deepEqual(it.rows(), listed(it.server.items).map((i) => [i.title, i.done]));
    assert.deepEqual(it.sent[1], it.sent[0]);
    assert.deepEqual(it.kept(), []);
  });
}

test('a change is on the device before the page shows it', async (t) => {
  const it = onTheWay(t, item('Milk'));
  await it.open();
  await it.lose();
  const { setItem } = localStorage;
  const shown = [];
  localStorage.setItem = (key, value) => {
    shown.push([names(it.byId), it.byId.waiting.textContent]);
    setItem(key, value);
  };
  await it.add('Bread');
  it.remove('Milk');
  assert.deepEqual(shown, [[['Milk'], ''], [['Milk', 'Bread'], '1 change waiting']]);
});

test('after a restart without the server the changes are still there, and at a start with the server they are sent without a press', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread'), item('Tea'));
  await it.open();
  await it.lose();
  await it.add('Eggs');
  it.tick('Eggs');
  it.tick('Milk');
  it.remove('Tea');
  const before = [it.rows(), it.says()];
  assert.deepEqual(before, [[['Milk', true, MARK], ['Bread', false], ['Eggs', true, MARK]], ['1 item left', '4 changes waiting', '']]);

  await it.open();
  assert.deepEqual([it.rows(), it.says(), it.byId.offline.textContent], [...before, NOTICE]);
  // One more, after those of the page before
  it.tick('Milk', false);
  assert.deepEqual(it.sent, []);

  it.net = null;
  await it.open();
  assert.deepEqual(it.sent.map(({ method, path, body }) => [method, path.split('/')[3] ?? body.title, body?.done]), [
    ['POST', 'Eggs', undefined],
    ['PATCH', it.sent[0].body.id, true],
    ['PATCH', 'Milk', true],
    ['DELETE', 'Tea', undefined],
    ['PATCH', 'Milk', false],
  ]);
  assert.deepEqual([it.rows(), it.says()], [[['Milk', false], ['Bread', false], ['Eggs', true]], ['2 items left', '', '']]);
  assert.deepEqual(it.kept(), []);
});

test('the changes are sent one after another, each is taken off the device when it is answered, and one that is made meanwhile comes last', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread'));
  await it.open();
  await it.lose();
  it.tick('Milk');
  it.remove('Bread');
  /** Answers the oldest change that has no answer yet */
  const waits = [];
  const answer = async () => {
    waits.shift()();
    await settled();
  };
  await it.back(async (path, options) => {
    if (options.method !== 'GET') await new Promise((done) => waits.push(done));
    return it.server.answer(path, options);
  });
  assert.deepEqual([it.sent.map((s) => s.method), it.kept().length, it.byId.offline.textContent], [['PATCH'], 2, '']);
  assert.deepEqual([it.rows(), it.byId.waiting.textContent], [[['Milk', true, MARK]], '2 changes waiting']);

  await it.add('Eggs');
  assert.deepEqual([it.rows().at(-1), it.byId.waiting.textContent, it.sent.length], [['Eggs', false, MARK], '3 changes waiting', 1]);
  // This one cannot wait, but it has its place in the line
  await pick(due(it.unfold('Milk')), '9999-01-01');
  assert.equal(it.sent.length, 1);

  await answer();
  assert.deepEqual([it.sent.map((s) => s.method), it.kept().map((c) => c.kind)], [['PATCH', 'DELETE'], ['delete', 'add']]);
  assert.deepEqual([names(it.byId), it.byId.waiting.textContent], [['Milk', 'Eggs'], '2 changes waiting']);
  await answer();
  assert.deepEqual([it.sent.map((s) => s.method), it.kept().map((c) => c.kind)], [['PATCH', 'DELETE', 'POST'], ['add']]);
  await answer();
  assert.deepEqual([it.sent.map((s) => s.method), it.kept()], [['PATCH', 'DELETE', 'POST', 'PATCH'], []]);
  await answer();
  assert.deepEqual([it.rows(), it.says()], [[['Milk', true], ['Eggs', false]], ['1 item left', '', '']]);
  assert.equal(due(it.unfold('Milk')).value, '9999-01-01');
});

test('a new item is sent with an id that the page made, also online', async (t) => {
  const it = onTheWay(t);
  await it.open();
  await it.add('Milk');
  await it.add('Milk');
  const [first, second] = it.sent.map(({ body }) => body);
  assert.deepEqual([Object.keys(first), first.title], [['id', 'title'], 'Milk']);
  assert.match(first.id, /^[\w-]{1,200}$/);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(it.server.items.map((i) => i.id), [first.id, second.id]);
});

test('an item that is added offline and then completed or deleted ends up the same way on the server', async (t) => {
  const it = onTheWay(t, item('Milk'));
  await it.open();
  await it.lose();
  for (const name of ['Bread', 'Tea']) await it.add(name);
  it.tick('Bread');
  it.remove('Tea');
  await it.back();
  assert.deepEqual(listed(it.server.items).map((i) => [i.title, i.done]), [['Milk', false], ['Bread', true]]);
  assert.deepEqual(trash(it.server.items).map((i) => i.title), ['Tea']);
  assert.deepEqual([it.rows(), it.says()], [[['Milk', false], ['Bread', true]], ['1 item left', '', '']]);
});

test('when the answers get lost each change is sent again as it was, the ones after it wait, and nothing is made twice', async (t) => {
  const it = onTheWay(t, { ...item('Report', null, '2026-12-28'), repeat: 'daily' });
  it.now = new Date(2026, 11, 30, 12).getTime();
  await it.open();
  await it.lose();
  await it.add('Milk');
  it.tick('Report');
  it.tick('Milk');
  // The server makes all of them, but these answers do not come back: twice that to the add, then one for each of the others
  const lost = [1, 2, 4, 6];
  const net = async (path, options) => {
    const got = await it.server.answer(path, options);
    if (options.method !== 'GET' && lost.includes(it.sent.length)) throw new TypeError('Failed to fetch');
    return got;
  };
  for (const [count, waits] of [[1, '3 changes waiting'], [2, '3 changes waiting'], [4, '2 changes waiting'], [6, '1 change waiting']]) {
    await it.back(net);
    assert.deepEqual([it.sent.length, it.byId.waiting.textContent], [count, waits]);
    assert.deepEqual([it.byId.offline.textContent, it.byId.problem.textContent], [NOTICE, '']);
  }
  await it.back(net);
  const [first, , , report, , milk] = it.sent;
  assert.deepEqual(it.sent, [first, first, first, report, report, milk, milk]);
  assert.deepEqual([first.body.title, report.path, milk.path], ['Milk', '/api/items/Report', `/api/items/${first.body.id}`]);
  assert.deepEqual(it.rows(), [['Report', true, 'Dec 28, 2026', 'Daily'], ['Milk', true], ['Report', false, 'Dec 31, 2026', 'Daily']]);
  assert.deepEqual([it.says(), it.kept()], [['1 item left', '', ''], []]);
});

test('a repeating item is sent with the day on which it was ticked, also on a later day', async (t) => {
  const it = onTheWay(t, { ...item('Report', null, '2026-12-28'), repeat: 'daily' });
  it.now = new Date(2026, 11, 30, 23, 59).getTime();
  await it.open();
  await it.lose();
  it.tick('Report');
  // The next one comes from the server
  assert.deepEqual(it.rows(), [['Report', true, MARK, 'Dec 28, 2026', 'Daily']]);
  it.now = new Date(2027, 0, 5, 12).getTime();
  it.net = null;
  await it.open();
  assert.deepEqual(it.sent, [{ method: 'PATCH', path: '/api/items/Report', body: { done: true, today: '2026-12-30' } }]);
  assert.deepEqual(listed(it.server.items).map((i) => i.due), ['2026-12-28', '2026-12-31']);
});

test('only what the person did is sent, and what somebody else changed meanwhile is on the page', async (t) => {
  const it = onTheWay(t, item('Milk', ['home']), item('Bread'));
  await it.open();
  await it.lose();
  it.tick('Milk');
  it.server.items = change(it.server.items, 'Milk', { title: 'Oat milk', due: '9999-01-01', untag: 'home' });
  it.server.items = add(it.server.items, { id: 'tea', title: 'Tea' }, { now: '' });
  await it.back();
  const [{ body, ...rest }] = it.sent;
  assert.deepEqual([rest, Object.keys(body), body.done], [{ method: 'PATCH', path: '/api/items/Milk' }, ['done', 'today'], true]);
  assert.deepEqual(it.rows(), [['Oat milk', true, 'Jan 1, 9999'], ['Bread', false], ['Tea', false]]);
});

test('a waiting delete of an item that somebody else has deleted counts as made', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread'));
  await it.open();
  await it.lose();
  it.remove('Milk');
  it.tick('Bread');
  // Deleted after the page has read the list, and before the change arrives
  await it.back((path, options) => {
    if (options.method === 'DELETE') it.server.items = remove(it.server.items, 'Milk', { now: '' });
    return it.server.answer(path, options);
  });
  assert.deepEqual([it.rows(), it.says()], [[['Bread', true]], ['All done', '', '']]);
  assert.deepEqual([it.sent.map((s) => s.method), it.kept(), kept().map((i) => i.title)], [['DELETE', 'PATCH'], [], ['Bread']]);

  // Also as the last one, when no list comes after it
  await it.lose();
  it.remove('Bread');
  await it.back((path, options) => {
    if (options.method === 'DELETE') it.server.items = [];
    return it.server.answer(path, options);
  });
  assert.deepEqual([it.rows(), it.says(), it.kept(), kept()], [[], ['', '', ''], [], []]);
  assert.deepEqual(it.told(), []);
});

test('a waiting change that the server refuses is taken off the device with a notice, and the ones after it are sent', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread'), item('Tea'));
  await it.open();
  const told = [];
  for (const [status, error] of [[404, 'That item is gone.'], [400, 'Pick a real date.'], [500, 'Something went wrong.']]) {
    await it.lose();
    it.sent.length = 0;
    const done = !box(it.li('Tea')).checked;
    it.tick('Bread', done);
    it.tick('Milk');
    it.tick('Tea', done);
    await it.back((path, options) => (path.endsWith('/Milk') ? json(status, { error })() : it.server.answer(path, options)));
    assert.deepEqual(it.sent.map((s) => s.path), ['Bread', 'Milk', 'Tea'].map((id) => `/api/items/${id}`), error);
    // What was not made is not shown as made
    assert.deepEqual([it.rows(), it.kept()], [[['Milk', false], ['Bread', done], ['Tea', done]], []], error);
    // One notice more, and nothing where the next success would wipe it
    told.push(`Complete "Milk" was not made: ${error}`);
    assert.deepEqual([it.told(), it.says().slice(1), it.byId.offline.textContent], [told, ['', ''], ''], error);
  }
});

for (const [kind, act, name] of [
  ['add', (it) => it.add('Buy milk'), 'Add "Buy milk" was not made'],
  ['tick', (it) => it.tick('Milk'), 'Complete "Milk" was not made'],
  ['untick', (it) => it.tick('Tea', false), 'Reopen "Tea" was not made'],
  ['delete', (it) => it.remove('Milk'), 'Delete "Milk" was not made'],
]) {
  test(`the notice of a refused change names what was not made, the item and the reason, and its button says which one it dismisses: ${kind}`, async (t) => {
    const it = onTheWay(t, item('Milk'), { ...item('Tea'), done: true });
    await it.open();
    await it.lose();
    const before = it.rows();
    act(it);
    await it.back((path, options) => (options.method === 'GET' ? it.server.answer(path, options) : json(500, { error: '<b>No</b>.' })()));
    assert.deepEqual([it.told(), it.kept(), it.rows()], [[`${name}: <b>No</b>.`], [], before]);
    const button = it.dismissal(0);
    assert.deepEqual([button.type, button.textContent, button.attributes['aria-label']], ['button', 'Dismiss', `Dismiss: ${name}`]);
  });
}

/** Three ticks were made offline, and the server has refused these, each with this reason */
async function withRefused(t, refused) {
  const it = onTheWay(t, item('Milk'), item('Bread'), item('Tea'));
  await it.open();
  await it.lose();
  for (const name of ['Milk', 'Bread', 'Tea']) it.tick(name);
  await it.back((path, options) => {
    const error = options.method === 'PATCH' && refused[path.split('/')[3]];
    return error ? json(500, { error })() : it.server.answer(path, options);
  });
  it.net = null;
  return it;
}

test('of three waiting changes the second is refused: the others are made on the server, and one notice is shown', async (t) => {
  const it = await withRefused(t, { Bread: 'No.' });
  assert.deepEqual(it.sent.map((s) => s.path), ['Milk', 'Bread', 'Tea'].map((id) => `/api/items/${id}`));
  assert.deepEqual(it.server.items.map((i) => i.done), [true, false, true]);
  assert.deepEqual([it.told(), it.rows(), it.says()], [['Complete "Bread" was not made: No.'], [['Milk', true], ['Bread', false], ['Tea', true]], ['1 item left', '', '']]);
});

test('a notice stays through what works, what is refused and a reload, until its own button is pressed', async (t) => {
  const it = await withRefused(t, { Milk: 'No.', Bread: 'Not this.' });
  const told = ['Complete "Milk" was not made: No.', 'Complete "Bread" was not made: Not this.'];
  const lines = [...it.byId.rejected.children];
  const { append } = it.byId.rejected;
  const read = [];
  it.byId.rejected.append = function (...added) {
    read.push(...added.map((li) => li.children[0].textContent));
    append.apply(this, added);
  };
  const stay = (message) => {
    assert.deepEqual(it.told(), told, message);
    // What is put in again would be read again
    assert.deepEqual([it.byId.rejected.children.slice(0, 2).every((li, n) => li === lines[n]), read], [true, told.slice(2)], message);
  };
  stay('at first');
  await it.add('Eggs');
  await it.tick('Milk');
  stay('after changes that work');
  it.net = json(400, { error: 'Not now.' });
  await it.tick('Milk', false);
  assert.equal(it.byId.problem.textContent, 'Not now.');
  stay('after a refused change');
  await it.lose();
  it.tick('Tea', false);
  await it.back();
  stay('after a waiting change that works');
  await it.lose();
  it.remove('Tea');
  await it.back((path, options) => (options.method === 'DELETE' ? json(500, { error: 'No.' })() : it.server.answer(path, options)));
  told.push('Delete "Tea" was not made: No.');
  stay('after one more that is refused');

  // With the server, without it, and when it refuses the list
  for (const [name, net] of [['online', null], ['offline', gone], ['refused', json(500, { error: 'Something went wrong.' })]]) {
    it.net = net;
    await it.open();
    assert.deepEqual(it.told(), told, name);
  }

  it.net = null;
  await it.open();
  it.dismissal(1).on.click();
  told.splice(1, 1);
  assert.deepEqual(it.told(), told);
  await it.open();
  assert.deepEqual(it.told(), told);
  it.dismissal(0).on.click();
  it.dismissal(0).on.click();
  assert.deepEqual([it.told(), Object.keys(it.stored)], [[], ['list']]);
  await it.open();
  assert.deepEqual(it.told(), []);
});

test('the notices name items, so they are not on the page before the server has said that no password is wanted', async (t) => {
  const it = await withRefused(t, { Milk: 'No.' });
  const slow = Promise.withResolvers();
  it.net = () => slow.promise;
  await it.open();
  assert.deepEqual(it.told(), []);
  slow.resolve(refused());
  await settled();
  // With the list, which has them in it
  assert.deepEqual([it.byId.login.hidden, it.byId.list.hidden], [false, true]);
  it.net = async (path, options) => (path === '/api/login' ? json(200, {})() : it.server.answer(path, options));
  it.byId.login.on.submit({ preventDefault() {} });
  await settled();
  assert.deepEqual([it.byId.list.hidden, it.told()], [false, ['Complete "Milk" was not made: No.']]);
});

test('the focus goes from a dismissed notice to the next one, else to the one before, else to the box for a new item', async (t) => {
  const it = await withRefused(t, { Milk: 'No.', Bread: 'No.', Tea: 'No.' });
  const [milk, bread, tea] = [0, 1, 2].map(it.dismissal);
  // Safari does not move the focus to a button that is clicked
  await click(bread, true);
  focused(tea);
  await click(tea, true);
  focused(milk);
  await click(milk, true);
  focused(it.byId.add.title);
});

/** Leaves this much room on a device, next to what is on it now */
function leaveRoom(stored, room) {
  const size = () => Object.entries(stored).reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  const limit = size() + room;
  const { setItem } = localStorage;
  localStorage.setItem = (key, value) => {
    const old = key in stored ? key.length + stored[key].length : 0;
    if (size() - old + key.length + value.length > limit) throw new Error('QuotaExceededError');
    setItem(key, value);
  };
}

for (const [name, act, status, error] of [
  // The ids are short, so the reason needs more room than the change gives back
  ['delete', (it) => it.remove('Milk'), 500, 'Something went wrong.'],
  ['tick', (it) => it.tick('Milk'), 404, 'That item is gone.'],
]) {
  test(`on a full device the notice of a refused ${name} is stored, and so is the list as soon as it fits again`, async (t) => {
    const it = onTheWay(t, item('Milk'), item('Tea'));
    await it.open();
    await it.lose();
    act(it);
    it.tick('Tea');
    leaveRoom(it.stored, 0);
    await it.back((path, options) => (path.endsWith('/Milk') && options.method !== 'GET' ? json(status, { error })() : it.server.answer(path, options)));
    const told = [`${name === 'tick' ? 'Complete' : 'Delete'} "Milk" was not made: ${error}`];
    assert.deepEqual([it.told(), it.byId.problem.textContent, it.kept(), it.sent.length], [told, '', [], 2]);
    assert.deepEqual([it.rows(), kept()], [[['Milk', false], ['Tea', true]], it.server.items]);
    it.net = null;
    await it.tick('Tea', false);
    assert.deepEqual(it.told(), told);
    it.net = gone;
    await it.open();
    assert.deepEqual([it.told(), it.rows()], [told, [['Milk', false], ['Tea', false]]]);
  });
}

test('on a full device the copy of the list gives way to the notice of a refused change when nothing else is sent after it, and comes back when that is dismissed', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Tea'));
  await it.open();
  await it.lose();
  it.remove('Milk');
  leaveRoom(it.stored, 0);
  await it.back((path, options) => (options.method === 'DELETE' ? json(500, { error: 'Something went wrong.' })() : it.server.answer(path, options)));
  const told = ['Delete "Milk" was not made: Something went wrong.'];
  assert.deepEqual([it.told(), Object.keys(it.stored).map((key) => key.split(' ')[0]), it.rows()], [told, ['rejected'], [['Milk', false], ['Tea', false]]]);
  // As after a reload, on a device that is still as full
  const stored = { ...it.stored };
  it.dismissal(0).on.click();
  assert.deepEqual([it.told(), Object.keys(it.stored), kept()], [[], ['list'], it.server.items]);
  it.stored = stored;
  await it.open();
  assert.deepEqual([it.told(), it.rows()], [told, [['Milk', false], ['Tea', false]]]);
});

test('a notice that has no room on the device whatever is taken off stays on the page, and is stored when there is some', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread'));
  await it.open();
  await it.lose();
  it.tick('Milk');
  it.tick('Bread');
  const { setItem } = localStorage;
  localStorage.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  await it.back((path, options) => (path.endsWith('/Milk') ? json(404, { error: 'That item is gone.' })() : it.server.answer(path, options)));
  assert.deepEqual([it.told(), it.kept(), Object.keys(it.stored)], [[GONE], [], []]);
  it.net = null;
  await it.tick('Milk');
  await it.lose();
  // Also what cannot be kept now leaves it alone
  it.tick('Bread', false);
  assert.deepEqual([it.told(), it.byId.problem.textContent, it.rows()], [[GONE], NO_ROOM, [['Milk', true], ['Bread', true]]]);

  localStorage.setItem = setItem;
  it.tick('Bread', false);
  await it.back();
  assert.deepEqual([it.told(), it.kept(), kept()], [[GONE], [], it.server.items]);
  await it.open();
  assert.deepEqual(it.told(), [GONE]);

  // Dismissed while it has no room
  await it.lose();
  it.tick('Bread');
  localStorage.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  await it.back(json(500, { error: 'No.' }));
  await it.pass(6000);
  it.net = (path, options) => (options.method === 'GET' ? it.server.answer(path, options) : json(500, { error: 'No.' })());
  await it.pass(3000);
  assert.deepEqual(it.told(), [GONE, 'Complete "Bread" was not made: No.']);
  localStorage.setItem = setItem;
  it.dismissal(1).on.click();
  it.dismissal(0).on.click();
  assert.deepEqual([it.told(), Object.keys(it.stored)], [[], ['list']]);
});

test('a title that the server would refuse is refused offline with the same reason, and is not kept', async (t) => {
  const it = onTheWay(t, item('Milk'));
  await it.open();
  for (const [title, reason] of [['', 'Write something first.'], ['   ', 'Write something first.'], ['x'.repeat(201), 'Keep it to 200 characters.']]) {
    // Online
    await it.back();
    await it.add(title);
    assert.deepEqual([it.byId.problem.textContent, it.byId.add.title.value], [reason, title]);
    // Not known to be offline yet, and then known
    it.byId.problem.textContent = '';
    it.net = gone;
    await it.add(title);
    assert.equal(it.byId.problem.textContent, reason);
    await it.lose();
    it.byId.problem.textContent = '';
    it.sent.length = 0;
    it.add(title);
    assert.equal(it.byId.problem.textContent, reason);
    await settled();
    assert.deepEqual([it.sent, it.kept(), it.byId.waiting.textContent, names(it.byId), it.byId.add.title.value], [[], [], '', ['Milk'], title]);
  }
  await it.add('x'.repeat(200));
  assert.deepEqual([it.byId.problem.textContent, it.kept().length], ['', 1]);
});

test('a pasted text that is far too long for a title does not put the page offline when the server cuts the connection', async (t) => {
  const it = onTheWay(t, item('Milk'));
  await it.open();
  it.net = async (path, { body }) => (body.length > 10_000 ? gone() : assert.fail('something else was sent'));
  await it.add('x'.repeat(1_000_000));
  assert.deepEqual([it.byId.problem.textContent, it.byId.offline.textContent, it.byId.add.title.value.length], ['Keep it to 200 characters.', '', 1_000_000]);
});

/** An offline add is being sent, and the person first sets the item not to repeat, and then ticks it. Ends the add as told */
async function repeatOffThenTick(t, end) {
  const it = onTheWay(t, { ...item('Report', null, '2000-01-01'), repeat: 'daily' });
  await it.open();
  await it.lose();
  await it.add('Milk');
  const slow = Promise.withResolvers();
  await it.back(async (path, options) => {
    if (options.method === 'POST') await slow.promise;
    return it.server.answer(path, options);
  });
  await pick(repeat(it.unfold('Report')), '');
  it.tick('Report');
  assert.deepEqual([it.sent.length, it.byId.waiting.textContent], [1, '2 changes waiting']);
  end(slow);
  await settled();
  return { it, order: () => it.sent.map(({ method, body }) => `${method} ${body.title ?? Object.keys(body)[0]}`) };
}

test('a tick that is made while others are sent does not overtake a change that is in the line already', async (t) => {
  const { it, order } = await repeatOffThenTick(t, (slow) => slow.resolve());
  assert.deepEqual(order(), ['POST Milk', 'PATCH repeat', 'PATCH done']);
  // Ticked first, it would have got a next one
  assert.deepEqual(listed(it.server.items).map((i) => [i.title, i.done, i.repeat]), [['Report', true, undefined], ['Milk', false, undefined]]);
  assert.deepEqual([it.rows(), it.says(), it.kept()], [[['Report', true], ['Milk', false]], ['1 item left', '', ''], []]);
});

test('nothing in the line is sent after a waiting change that is not answered, and what cannot wait was not made', async (t) => {
  const { it, order } = await repeatOffThenTick(t, (slow) => slow.reject(new TypeError('Failed to fetch')));
  assert.deepEqual([order(), it.says().slice(1), repeat(it.li('Report')).value], [['POST Milk'], ['2 changes waiting', NOT_MADE], 'daily']);
  await it.back();
  assert.deepEqual([order(), it.byId.waiting.textContent], [['POST Milk', 'POST Milk', 'PATCH done'], '']);
});

for (const done of [true, false]) {
  test(`an item that somebody else has deleted is gone when its waiting ${done ? 'tick' : 'untick'} was the last change, and a notice says why`, async (t) => {
    const it = onTheWay(t, { ...item('Milk'), done: !done }, item('Bread'));
    await it.open();
    await it.lose();
    it.tick('Milk', done);
    // Deleted after the page has read the list, and before the change arrives
    await it.back((path, options) => {
      if (options.method === 'PATCH') it.server.items = remove(it.server.items, 'Milk', { now: '' });
      return it.server.answer(path, options);
    });
    assert.deepEqual([it.rows(), it.says()], [[['Bread', false]], ['1 item left', '', '']]);
    assert.deepEqual(it.told(), [`${done ? 'Complete' : 'Reopen'} "Milk" was not made: That item is gone.`]);
    assert.deepEqual([it.kept(), kept().map((i) => i.title)], [[], ['Bread']]);
  });
}

/** Counts what a request for the list is answered with, and refuses it this many times before the server gets it */
function refusing(it, times, status = 500, error = 'Something went wrong.') {
  const net = (path, options) => {
    if (options.method === 'GET' && ++net.asked <= times) return json(status, { error })();
    return it.server.answer(path, options);
  };
  net.asked = 0;
  return net;
}

for (const [when, times, begin] of [
  ['at the start', 3, (it, net) => {
    it.net = net;
    return it.open();
  }],
  ['when the server is back', 4, (it, net) => it.back(net)],
]) {
  test(`when the server refuses the list ${when}, the count of the waiting changes stays, and they are sent as soon as the list comes`, async (t) => {
    const it = onTheWay(t, item('Milk'));
    await it.open();
    await it.lose();
    it.tick('Milk');
    await it.add('Bread');
    const net = refusing(it, times);
    await begin(it, net);
    assert.deepEqual([it.says().slice(1), it.byId.offline.textContent, it.sent], [['2 changes waiting', 'Something went wrong.'], '', []]);

    // The page asks by itself, and says the same only once
    const told = [];
    let text = it.byId.problem.textContent;
    Object.defineProperty(it.byId.problem, 'textContent', { get: () => text, set: (value) => told.push((text = value)) });
    while (net.asked < times) {
      const before = net.asked;
      await it.pass(3000);
      assert.deepEqual([net.asked, it.sent, it.byId.waiting.textContent], [before + 1, [], '2 changes waiting']);
    }
    assert.deepEqual(told, []);
    await it.pass(3000);
    assert.deepEqual([it.sent.map((s) => s.method), it.kept(), it.byId.offline.textContent], [['PATCH', 'POST'], [], '']);
    // What was wrong with the list is over
    assert.deepEqual([it.rows(), it.says()], [[['Milk', true], ['Bread', false]], ['1 item left', '', '']]);
    await it.pass(30_000);
    assert.equal(net.asked, times + 1);
  });
}

test('why a change that cannot wait was not made stays when the server refuses the list after it, and when that comes', async (t) => {
  const it = onTheWay(t, item('Milk'));
  await it.open();
  it.net = gone;
  await pick(due(it.unfold('Milk')), '9999-01-01');
  it.tick('Milk');
  assert.deepEqual([it.byId.offline.textContent, it.kept().length], [NOTICE, 1]);
  // The tick is kept, so there is nothing to say about it. The next one cannot be
  await it.add('');
  const net = refusing(it, 2);
  await it.back(net);
  assert.deepEqual([net.asked, it.byId.problem.textContent, it.byId.offline.textContent], [2, 'Write something first.', '']);
  await it.pass(3000);
  assert.deepEqual([net.asked, it.byId.problem.textContent, it.kept()], [3, 'Write something first.', []]);
});

test('the list is asked for again and again only while changes wait, and not when the server wants the password', async (t) => {
  const it = onTheWay(t, item('Milk'));
  it.net = refusing(it, 99);
  await it.open();
  await it.pass(30_000);
  assert.deepEqual([it.net.asked, it.byId.problem.textContent, it.byId.waiting.textContent], [1, 'Something went wrong.', '']);

  it.net = null;
  await it.open();
  await it.lose();
  it.tick('Milk');
  it.net = refusing(it, 99, 401, 'Enter the password first.');
  await it.open();
  await it.pass(30_000);
  assert.deepEqual([it.net.asked, it.byId.login.hidden, it.byId.waiting.textContent, it.sent], [1, false, '1 change waiting', []]);
});

test('while the server refuses the list, a change that cannot wait is sent after those that do', async (t) => {
  const it = onTheWay(t, item('Milk'));
  await it.open();
  await it.lose();
  it.tick('Milk');
  await it.back(refusing(it, 99));
  assert.deepEqual(it.sent, []);
  await pick(due(it.unfold('Milk')), '9999-01-01');
  assert.deepEqual(it.sent.map(({ body }) => Object.keys(body)[0]), ['done', 'due']);
  assert.deepEqual([listed(it.server.items).map((i) => [i.done, i.due]), it.kept(), it.byId.waiting.textContent], [[[true, '9999-01-01']], [], '']);
});

test('while the page has not got the list, an item that a waiting change finds deleted goes from the one on the device, and nothing else does', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread'));
  await it.open();
  await it.lose();
  it.tick('Milk');
  it.net = (path, options) => (options.method === 'PATCH' ? json(404, { error: 'That item is gone.' }) : json(500, { error: 'Something went wrong.' }))();
  await it.open();
  await it.add('Tea');
  await settled();
  assert.deepEqual([it.sent.map((s) => s.method), it.kept(), kept().map((i) => i.title), it.byId.empty.hidden], [['PATCH', 'POST'], [], ['Bread'], true]);
  await it.lose();
  assert.deepEqual([it.rows(), it.byId.offline.textContent], [[['Bread', false]], NOTICE]);
});

/** Lets the server answer these requests for the list, one after the other, and every later one: at once, only when `next` is called ('later'), or with an error, at once ('no') or then ('no, later'). The list is the one from when it was asked for */
function listing(it, ...answers) {
  const held = [];
  const net = async (path, options) => {
    if (options.method !== 'GET') return it.server.answer(path, options);
    net.asked++;
    const how = answers.shift() ?? '';
    const got = how.startsWith('no') ? json(500, { error: 'Something went wrong.' })() : await it.server.answer(path, options);
    if (how.endsWith('later')) await new Promise((done) => held.push(done));
    return got;
  };
  net.asked = 0;
  net.next = async () => {
    held.shift()();
    await settled();
  };
  return net;
}

for (const [name, act, told] of [
  ['delete', (it) => it.remove('Milk'), []],
  ['tick', (it) => it.tick('Milk'), [GONE]],
]) {
  test(`an item that a waiting ${name} finds deleted does not come back with a list that was asked for before`, async (t) => {
    const it = onTheWay(t, item('Milk'), item('Bread'));
    await it.open();
    await it.lose();
    act(it);
    // The page asks by itself, and the browser hears of a network. Then somebody else deletes the item
    const net = listing(it, 'later', 'later');
    await it.back(net);
    window.on.online();
    await settled();
    assert.equal(net.asked, 2);
    it.server.items = remove(it.server.items, 'Milk', { now: '' });
    const shows = () => assert.deepEqual([it.rows(), it.says(), it.told(), it.kept(), kept().map((i) => i.title)], [[['Bread', false]], ['1 item left', '', ''], told, [], ['Bread']]);
    await net.next();
    assert.equal(it.sent.length, 1);
    shows();
    await net.next();
    shows();

    // Somebody puts it back, and the page asks after that
    it.server.items = [item('Milk'), item('Bread')];
    window.on.offline();
    await settled();
    assert.deepEqual(names(it.byId), ['Milk', 'Bread']);
  });
}

for (const [kind, answers, asked] of [
  ['is on its way', ['no', 'later'], 2],
  ['is on its way and is refused', ['no', 'no, later'], 3],
  ['was refused again', ['no', 'no'], 3],
  ['was refused again, and is once more after them', ['no', 'no', 'no'], 4],
]) {
  test(`the list of the server still comes when the last waiting changes find their item deleted while the request for it ${kind}`, async (t) => {
    const it = onTheWay(t, item('Milk'), item('Bread'));
    await it.open();
    await it.lose();
    it.tick('Milk');
    it.server.items = add(remove(it.server.items, 'Milk', { now: '' }), { id: 'tea', title: 'Tea' }, { now: '' });
    // The page has only what is on the device
    await it.open();
    const net = listing(it, ...answers);
    await it.back(net);
    assert.deepEqual([net.asked, it.sent, it.says().slice(1), it.byId.offline.textContent], [2, [], ['1 change waiting', 'Something went wrong.'], '']);
    // The person makes one more, and that is why they are sent
    it.tick('Milk', false);
    await settled();
    const told = [GONE, 'Reopen "Milk" was not made: That item is gone.'];
    assert.deepEqual([it.sent.length, it.rows(), it.says().slice(1), it.told()], [2, [['Bread', false]], ['', ''], told]);
    if (kind.includes('on its way')) await net.next();
    await it.pass(6000);
    assert.deepEqual([it.rows(), it.byId.offline.textContent, kept().map((i) => i.title)], [[['Bread', false], ['Tea', false]], '', ['Bread', 'Tea']]);
    assert.deepEqual([it.says(), it.told()], [['2 items left', '', ''], told]);
    await it.pass(30_000);
    assert.equal(net.asked, asked);
  });
}

for (const [kind, room, steps] of [
  ['a full device, as soon as that has made room', 0, ['no room', 'drop', 'list']],
  ['a device with room, before that is taken off', 1000, ['list', 'drop']],
]) {
  test(`the list with a change that was sent is stored on ${kind}`, async (t) => {
    const it = onTheWay(t, item('Milk'));
    await it.open();
    await it.lose();
    await it.add('Bread');
    const size = () => Object.entries(it.stored).reduce((sum, [key, value]) => sum + key.length + value.length, 0);
    const limit = size() + room;
    const { setItem, removeItem } = localStorage;
    const done = [];
    localStorage.setItem = (key, value) => {
      const old = key in it.stored ? key.length + it.stored[key].length : 0;
      const fits = size() - old + key.length + value.length <= limit;
      done.push(fits ? key : 'no room');
      if (!fits) throw new Error('QuotaExceededError');
      setItem(key, value);
    };
    localStorage.removeItem = (key) => {
      done.push('drop');
      removeItem(key);
    };
    await it.back();
    assert.deepEqual(done, steps);
    const shown = [[['Milk', false], ['Bread', false]], ['2 items left', '', '']];
    assert.deepEqual([it.rows(), it.says()], shown);

    it.net = gone;
    await it.open();
    assert.deepEqual([it.rows(), it.says(), it.byId.offline.textContent], [...shown, NOTICE]);
  });
}

const NO_ROOM = 'The change could not be stored on this device, so it was not made.';

for (const [kind, blocked] of [['full', false], ['blocked', true]]) {
  test(`a change that the device cannot store is not made, and the page says so at once: ${kind}`, async (t) => {
    const it = onTheWay(t, item('Milk'), item('Bread'));
    await it.open();
    const fails = () => {
      throw new Error('no room');
    };
    localStorage.setItem = fails;
    if (blocked) Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: fails });
    it.net = gone;
    // The first of them is sent, since the page does not know yet
    for (const time of [1, 2]) {
      await it.add('Eggs');
      assert.deepEqual([it.rows(), it.says()], [[['Milk', false], ['Bread', false]], ['2 items left', '', NO_ROOM]], String(time));
      assert.deepEqual([it.byId.add.title.value, it.byId.offline.textContent], ['Eggs', NOTICE]);
    }
    for (const act of [() => it.tick('Milk'), () => it.remove('Milk')]) {
      it.byId.problem.textContent = '';
      act();
      assert.deepEqual([it.rows(), it.says()], [[['Milk', false], ['Bread', false]], ['2 items left', '', NO_ROOM]]);
    }
    assert.deepEqual([it.sent.length, it.kept()], [1, []]);
  });
}

test('changes are sent in the order in which they were made, also when an earlier one fails after a later one was stored', async (t) => {
  const it = onTheWay(t, item('Milk'));
  await it.open();
  const slow = Promise.withResolvers();
  it.net = () => slow.promise;
  it.tick('Milk');
  await settled();
  await it.lose();
  it.tick('Milk', false);
  assert.deepEqual(it.kept().map((c) => c.done), [false]);
  slow.reject(new TypeError('Failed to fetch'));
  await settled();
  assert.deepEqual([it.kept().map((c) => c.done), it.rows()], [[true, false], [['Milk', false, MARK]]]);
  await it.back();
  assert.deepEqual(it.sent.map(({ body }) => body.done), [true, true, false]);
  assert.deepEqual([it.server.items[0].done, it.rows()], [false, [['Milk', false]]]);
});

test('a change does not overtake one from before it that did not reach the server', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread'));
  await it.open();
  const slow = Promise.withResolvers();
  it.net = () => slow.promise;
  it.tick('Milk');
  // Both are in the line behind it
  it.remove('Bread');
  due(it.unfold('Milk')).value = '9999-01-01';
  due(it.li('Milk')).on.change();
  await settled();
  it.net = null;
  slow.reject(new TypeError('Failed to fetch'));
  await settled();
  assert.deepEqual([it.sent.length, it.kept().map((c) => c.kind)], [1, ['done', 'delete']]);
  assert.deepEqual([due(it.li('Milk')).value, it.says()], ['', ['All done', '2 changes waiting', NOT_MADE]]);
  await it.back();
  assert.deepEqual([it.sent.map((s) => s.method), it.rows(), it.byId.waiting.textContent], [['PATCH', 'PATCH', 'DELETE'], [['Milk', true]], '']);
});

test('an answer that comes late while the page is offline does not take away what was done after it, and the page goes on to send that', async (t) => {
  const it = onTheWay(t, item('Milk'));
  await it.open();
  const slow = Promise.withResolvers();
  it.net = async (path, options) => {
    await slow.promise;
    return it.server.answer(path, options);
  };
  it.tick('Milk');
  await settled();
  await it.lose();
  await it.add('Bread');
  slow.resolve();
  await settled();
  assert.deepEqual([it.rows(), it.byId.waiting.textContent, it.byId.offline.textContent], [[['Milk', true], ['Bread', false, MARK]], '1 change waiting', NOTICE]);
  await it.back();
  assert.deepEqual([it.rows(), it.byId.waiting.textContent, it.byId.offline.textContent], [[['Milk', true], ['Bread', false]], '', '']);
});

test('no waiting change is lost when the server wants the password', async (t) => {
  const it = onTheWay(t, item('Milk'));
  await it.open();
  await it.lose();
  await it.add('Bread');
  it.tick('Milk');
  // The server answers with the list, and forgets the browser right after it
  await it.back(async (path, options) => (options.method === 'GET' ? it.server.answer(path, options) : refused()));
  assert.deepEqual([it.byId.login.hidden, it.byId.list.hidden, it.byId.problem.textContent], [false, true, 'Enter the password first.']);
  assert.deepEqual([it.sent.length, it.kept().map((c) => c.kind)], [1, ['add', 'done']]);

  it.net = (path, options) => (path === '/api/login' ? json(200, {})() : it.server.answer(path, options));
  it.byId.login.on.submit({ preventDefault() {} });
  await settled();
  assert.deepEqual([it.rows(), it.says(), it.kept()], [[['Milk', true], ['Bread', false]], ['1 item left', '', ''], []]);
});

for (const [kind, lost] of [['the network stayed', false], ['the network was gone in between', true]]) {
  for (const [how, listing] of [
    ['does not come', () => new Promise(() => {})],
    ['is refused', json(500, { error: 'Something went wrong.' })],
  ]) {
    test(`after the password was accepted the waiting changes are sent in order, also when the list ${how} and ${kind}`, async (t) => {
      const it = onTheWay(t, item('Milk'));
      await it.open();
      await it.lose();
      await it.add('Bread');
      it.tick('Milk');
      await it.back((path, options) => (options.method === 'GET' ? it.server.answer(path, options) : refused()));
      const enter = async () => {
        it.byId.login.on.submit({ preventDefault() {} });
        await settled();
      };
      if (lost) {
        it.net = gone;
        await enter();
        assert.equal(it.byId.offline.textContent, LOCKED_NOTICE);
      }
      assert.deepEqual([it.byId.login.hidden, it.kept().length], [false, 2]);

      it.sent.length = 0;
      it.net = (path, options) => {
        if (path === '/api/login') return json(200, {})();
        return (options.method === 'GET' ? listing : it.server.answer)(path, options);
      };
      await enter();
      await settled();
      assert.deepEqual(it.sent.filter(({ path }) => path !== '/api/login').map(({ method, body }) => [method, body.title ?? body.done]), [['POST', 'Bread'], ['PATCH', true]]);
      assert.deepEqual([it.rows(), it.byId.waiting.textContent, it.kept(), it.byId.offline.textContent], [[['Milk', true], ['Bread', false]], '', [], '']);
      assert.equal(due(it.unfold('Milk')).disabled, false);
    });
  }
}

test('when the password was accepted after the network was gone, the page asks for the list until it comes', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread'));
  await it.open();
  it.net = refused;
  window.on.offline();
  await settled();
  const enter = async () => {
    it.byId.login.on.submit({ preventDefault() {} });
    await settled();
  };
  it.net = gone;
  await enter();
  it.server.items = remove(it.server.items, 'Bread', { now: '' });
  const net = refusing(it, 3);
  it.net = (path, options) => (path === '/api/login' ? json(200, {}) : net)(path, options);
  await enter();
  assert.deepEqual([it.byId.offline.textContent, it.byId.list.hidden, names(it.byId)], ['', false, ['Milk', 'Bread']]);
  await it.pass(9000);
  assert.deepEqual([net.asked, names(it.byId), it.byId.problem.textContent], [4, ['Milk'], '']);
  await it.pass(30_000);
  assert.equal(net.asked, 4);
});

test('a change that is made while others are sent is not sent either when the server wants the password for those', async (t) => {
  const it = onTheWay(t, item('Milk'));
  await it.open();
  await it.lose();
  await it.add('Bread');
  const slow = Promise.withResolvers();
  await it.back(async (path, options) => {
    if (options.method === 'GET') return it.server.answer(path, options);
    await slow.promise;
    return refused();
  });
  it.tick('Milk');
  slow.resolve();
  await settled();
  assert.deepEqual([it.sent.length, it.kept().map((c) => c.kind), it.byId.login.hidden], [1, ['add', 'done'], false]);

  it.net = (path, options) => (path === '/api/login' ? json(200, {})() : it.server.answer(path, options));
  it.byId.login.on.submit({ preventDefault() {} });
  await settled();
  assert.deepEqual([it.rows(), it.says(), it.kept()], [[['Milk', true], ['Bread', false]], ['1 item left', '', ''], []]);
});

/** Tabs of one browser: loads of the page that are open at the same time, each with a document and a window of its own, with one storage, one server and the network between them. Whatever a tab does, also after an answer or when it gets a lock, finds its own document. `sent` is every change that left a tab, with the number of the tab */
async function tabs(t, count, ...items) {
  const server = serverOf(...items);
  const running = new AsyncLocalStorage();
  const it = { server, stored: {}, sent: [], asked: [], net: null, tabs: [], kept: () => keptIn(it.stored) };
  /** The number of the tab that is doing something */
  it.who = () => it.tabs.indexOf(running.getStore());
  browser(it.stored);
  // What one tab writes, the others hear of a little later
  const { setItem, removeItem } = localStorage;
  const tell = (key) => {
    for (const tab of it.opened()) if (tab !== running.getStore()) setImmediate(tab.hear, key);
  };
  localStorage.setItem = (key, value) => {
    setItem(key, value);
    tell(key);
  };
  localStorage.removeItem = (key) => {
    removeItem(key);
    tell(key);
  };
  for (const name of ['document', 'window']) {
    Object.defineProperty(globalThis, name, { configurable: true, get: () => running.getStore()[name] });
    t.after(() => delete globalThis[name]);
  }
  // Time only goes by when the test says so
  let now = new Date(2026, 11, 24, 12).getTime();
  /** How far the clock of the device was set forward, or back when it is less than 0. Nothing else that measures time hears of it */
  it.set = 0;
  t.mock.method(Date, 'now', () => now + it.set);
  // This one begins with each tab
  t.mock.method(performance, 'now', () => now - (running.getStore()?.born ?? 0));
  let made = 0;
  t.mock.method(globalThis, 'setTimeout', (f, ms) => {
    running.getStore().timers.set(++made, { f, at: now + ms });
    return made;
  });
  t.mock.method(globalThis, 'clearTimeout', (id) => running.getStore().timers.delete(id));
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(new Error('signal timed out')), ms);
    return limit.signal;
  });
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    const body = options.body && JSON.parse(options.body);
    if (options.method === 'GET') it.asked.push(it.who());
    else if (path !== '/api/login') it.sent.push([it.who(), options.method, path.split('/')[3] ?? body.title, body?.done]);
    const over = new Promise((done, fail) => options.signal.addEventListener('abort', () => fail(options.signal.reason)));
    const got = await Promise.race([(it.net ?? server.answer)(path, options), over]);
    // The answer takes a while too
    await settled();
    return got;
  });
  it.settle = async () => {
    for (let n = 0; n < 100; n++) await settled();
  };
  /** Lets this much time go by, or as much as a page waits before it asks again. A tab that is asleep does not notice, as one that the browser has stopped in the background */
  it.pass = async (ms = 3000) => {
    for (const end = now + ms; now < end; ) {
      now += 100;
      for (const tab of it.opened()) {
        for (const [id, { f, at }] of tab.asleep ? [] : tab.timers) {
          if (at > now) continue;
          tab.timers.delete(id);
          running.run(tab, f);
        }
      }
      await it.settle();
    }
  };
  /** The network is there or gone, and the browser tells every tab */
  it.network = async (net) => {
    it.net = net;
    for (const tab of it.opened()) running.run(tab, () => tab.window.on[net === gone ? 'offline' : 'online']());
    await it.settle();
  };
  it.open = async () => {
    const byId = elements();
    const tab = { byId, document: page(byId), window: element(), timers: new Map(), born: now, closed: false, asleep: false };
    now += 700;
    /** Does something in this tab */
    tab.do = (f, ...given) => running.run(tab, f, ...given);
    for (const [name, f] of Object.entries(hands(tab))) tab[name] = (...given) => tab.do(f, ...given);
    tab.hear = (key) => tab.do(() => tab.window.on.storage({ key }));
    /** Makes the page ask for the list, whether it is online or not */
    tab.ask = () => tab.do(() => tab.window.on.offline());
    tab.press = (button) => tab.do(() => button.on.click());
    tab.enter = () => tab.do(() => byId.login.on.submit({ preventDefault() {} }));
    it.tabs.push(tab);
    await running.run(tab, () => import(`../public/page.js?start${++starts}`));
    await it.settle();
    return tab;
  };
  /** The tabs that nobody has closed. A closed one hears of nothing and does nothing more */
  it.opened = () => it.tabs.filter((tab) => !tab.closed);
  /** What every open tab shows: the rows, what it says, its notices and whether it is offline */
  it.shows = () => it.opened().map((tab) => [tab.rows(), tab.says(), tab.told(), tab.byId.offline.textContent]);
  for (let n = 0; n < count; n++) await it.open();
  return it;
}

/** Offline, one tab ticks Milk, the other adds Tea, the first deletes Bread, and the other reopens Milk */
async function takingTurns(it) {
  const [one, two] = it.tabs;
  await it.network(gone);
  for (const act of [() => one.tick('Milk'), () => two.add('Tea'), () => one.remove('Bread'), () => two.tick('Milk', false)]) {
    act();
    await it.settle();
  }
  assert.equal(it.kept().length, 4);
}
const IN_TURNS = [
  ['PATCH', 'Milk', true],
  ['POST', 'Tea', undefined],
  ['DELETE', 'Bread', undefined],
  ['PATCH', 'Milk', false],
];
const twice = (one) => [one, one];

test('two tabs send each waiting change once and in order when the server is back, and none is left', async (t) => {
  const it = await tabs(t, 2, item('Milk'), item('Bread'));
  await takingTurns(it);
  await it.network(null);
  assert.deepEqual(it.sent.map(([, ...what]) => what), IN_TURNS);
  assert.deepEqual([it.kept(), listed(it.server.items).map((i) => [i.title, i.done])], [[], [['Milk', false], ['Tea', false]]]);
  assert.deepEqual(it.shows(), twice([[['Milk', false], ['Tea', false]], ['2 items left', '', ''], [], '']));
});

for (const count of [1, 2]) {
  test(`where the browser has no locks the waiting changes are still sent and none is lost, with ${count} of the tabs open`, async (t) => {
    const it = await tabs(t, 2, item('Milk'), item('Bread'));
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    await takingTurns(it);
    it.tabs[1].closed = count === 1;
    await it.network(null);
    await it.pass(1000);
    // Each once here too, since the tabs take turns
    assert.deepEqual(it.sent.map(([, ...what]) => what), IN_TURNS);
    assert.deepEqual([it.kept(), listed(it.server.items).map((i) => [i.title, i.done])], [[], [['Milk', false], ['Tea', false]]]);
    for (const shown of it.shows()) assert.deepEqual(shown, [[['Milk', false], ['Tea', false]], ['2 items left', '', ''], [], '']);
    // The note about the turn is gone
    assert.deepEqual(Object.keys(it.stored), ['list']);
  });
}

/** Two tabs without locks, in which these changes were made offline. Then the server is back, and the second tab asks it first and has its turn first */
async function secondFirst(t, net, ...acts) {
  const it = await tabs(t, 2, item('Milk'), item('Bread'));
  Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
  await it.network(gone);
  for (const act of acts) {
    act(it.tabs[0]);
    await it.settle();
  }
  it.net = (path, options) => net(it, path, options);
  for (const tab of it.tabs.toReversed()) tab.ask();
  await it.settle();
  return it;
}

for (const last of [0, 1]) {
  test(`where the browser has no locks, a request that arrives late does not undo a later change of the same item, when tab ${last + 1} is slow`, async (t) => {
    // Its first change is held on the way until the other tab has sent both, or as long as that lasts before the page gives up
    const slow = Promise.withResolvers();
    let first = true;
    const it = await secondFirst(t, async (it, path, options) => {
      if (options.method === 'PATCH' && it.who() === last && first) {
        first = false;
        await slow.promise;
      }
      return it.server.answer(path, options);
    }, (tab) => tab.tick('Milk'), (tab) => tab.tick('Milk', false));
    for (let n = 0; n < 40 && it.sent.filter(([who]) => who !== last).length < 2; n++) await it.pass(100);
    slow.resolve();
    await it.pass(6000);
    assert.deepEqual([it.server.items[0].done, it.kept()], [false, []]);
    assert.deepEqual(it.sent.map(([, , , done]) => done), [true, false]);
    assert.deepEqual(it.tabs.map((tab) => tab.rows()), twice([['Milk', false], ['Bread', false]]));
  });
}

for (const [clock, set] of [['is right', 0], ['is set back', -60_000], ['is set forward', 60_000]]) {
  test(`where the browser has no locks, a request that arrives late does not undo a later change of the same item, when the clock ${clock} in between`, async (t) => {
    const slow = Promise.withResolvers();
    let first = true;
    const it = await secondFirst(t, async (it, path, options) => {
      if (options.method === 'PATCH' && first) {
        first = false;
        await slow.promise;
      }
      return it.server.answer(path, options);
    }, (tab) => tab.tick('Milk'), (tab) => tab.tick('Milk', false));
    await it.pass(500);
    assert.deepEqual(it.sent, [[1, 'PATCH', 'Milk', true]]);
    it.set = set;
    await it.pass(700);
    assert.equal(it.sent.length, 1);
    slow.resolve();
    await it.pass(6000);
    assert.deepEqual([it.server.items[0].done, it.kept(), it.sent.map(([, , , done]) => done)], [false, [], [true, false]]);
    assert.deepEqual(it.tabs.map((tab) => tab.rows()), twice([['Milk', false], ['Bread', false]]));
  });

  test(`where the browser has no locks and the tab that sends is closed, the other one sends when its turn is over, and not before, when the clock ${clock} in between`, async (t) => {
    const it = await secondFirst(t, (it, path, options) => (options.method === 'PATCH' && it.who() === 1 ? new Promise(() => {}) : it.server.answer(path, options)), (tab) => tab.tick('Milk'), (tab) => tab.tick('Bread'));
    await it.pass(1000);
    assert.deepEqual(it.sent, [[1, 'PATCH', 'Milk', true]]);
    it.tabs[1].closed = true;
    it.set = set;
    await it.pass(8000);
    assert.equal(it.sent.length, 1);
    await it.pass(3000);
    assert.deepEqual([it.sent.slice(1), it.kept()], [[[0, 'PATCH', 'Milk', true], [0, 'PATCH', 'Bread', true]], []]);
    assert.deepEqual(it.shows(), [[[['Milk', true], ['Bread', true]], ['All done', '', ''], [], '']]);
  });
}

test('where the browser has no locks, a refusal that comes late does not bring back a notice that was dismissed', async (t) => {
  const slow = Promise.withResolvers();
  const it = await secondFirst(t, async (it, path, options) => {
    const got = await it.server.answer(path, options);
    if (options.method === 'PATCH' && it.who() === 1) await slow.promise;
    return got;
  }, (tab) => tab.tick('Milk'));
  // Somebody else deletes it before the change is sent
  it.server.items = remove(it.server.items, 'Milk', { now: '' });
  await it.pass(1000);
  // The browser stops the tab in the background, so not even the time limit of its request ends that
  it.tabs[1].asleep = true;
  await it.pass(12_000);
  assert.deepEqual([it.sent.map(([who]) => who), it.tabs.map((tab) => tab.told())], [[1, 0], twice([GONE])]);
  it.tabs[0].press(it.tabs[0].dismissal(0));
  await it.settle();
  assert.deepEqual(it.tabs.map((tab) => tab.told()), twice([]));
  slow.resolve();
  await it.settle();
  assert.deepEqual([it.tabs.map((tab) => tab.told()), Object.keys(it.stored)], [twice([]), ['list']]);
  assert.deepEqual((await it.open()).told(), []);
});

for (const [kind, room] of [['only without the copy of the list', 0], ['not even without that', -Infinity]]) {
  test(`where the browser has no locks and a full device has room for the note about the turn ${kind}, the changes are sent, and the list is stored again`, async (t) => {
    const it = await tabs(t, 1, item('Milk'), item('Bread'));
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    await it.network(gone);
    it.tabs[0].tick('Milk');
    it.tabs[0].tick('Bread');
    leaveRoom(it.stored, room);
    // The first try is not answered
    let lost = true;
    await it.network((path, options) => {
      if (options.method === 'GET' || !lost) return it.server.answer(path, options);
      lost = false;
      return gone();
    });
    await it.pass(1000);
    assert.deepEqual([it.sent.length, it.kept().length, it.tabs[0].byId.offline.textContent], [1, 2, NOTICE]);
    if (room === 0) assert.deepEqual([JSON.parse(it.stored.list).length, 'sending' in it.stored], [2, false]);
    await it.pass(4000);
    assert.deepEqual([it.sent.length, it.kept(), listed(it.server.items).map((i) => i.done)], [3, [], [true, true]]);
    if (room === 0) assert.deepEqual(JSON.parse(it.stored.list), it.server.items);
  });
}

test('what one tab changes offline shows in the list, the marks and the count of the other at once, and so does a notice until one of them dismisses it', async (t) => {
  const it = await tabs(t, 2, item('Milk'), item('Bread'));
  const [one, two] = it.tabs;
  await it.network(gone);
  for (const [act, rows, says] of [
    [() => one.add('Tea'), [['Milk', false], ['Bread', false], ['Tea', false, MARK]], ['3 items left', '1 change waiting', '']],
    [() => two.tick('Milk'), [['Milk', true, MARK], ['Bread', false], ['Tea', false, MARK]], ['2 items left', '2 changes waiting', '']],
    [() => one.tick('Tea'), [['Milk', true, MARK], ['Bread', false], ['Tea', true, MARK]], ['1 item left', '3 changes waiting', '']],
    [() => one.remove('Bread'), [['Milk', true, MARK], ['Tea', true, MARK]], ['All done', '4 changes waiting', '']],
  ]) {
    act();
    await it.settle();
    assert.deepEqual(it.shows(), twice([rows, says, [], NOTICE]));
  }

  await it.network((path, options) => (options.method === 'PATCH' ? json(500, { error: 'No.' })() : it.server.answer(path, options)));
  const told = ['Complete "Milk" was not made: No.', 'Complete "Tea" was not made: No.'];
  assert.deepEqual(it.shows(), twice([[['Milk', false], ['Tea', false]], ['2 items left', '', ''], told, '']));
  one.press(one.dismissal(0));
  await it.settle();
  assert.deepEqual(it.tabs.map((tab) => tab.told()), twice([told[1]]));
  two.press(two.dismissal(0));
  await it.settle();
  assert.deepEqual(it.tabs.map((tab) => tab.told()), twice([]));
});

test('what one tab changes online shows in the other one, which asks the server only once after it', async (t) => {
  const it = await tabs(t, 2, item('Milk'));
  const [one, two] = it.tabs;
  for (const act of [() => one.add('Tea'), () => one.tick('Milk')]) {
    act();
    await it.settle();
    assert.deepEqual(two.rows(), one.rows());
  }
  assert.deepEqual(two.rows(), [['Milk', true], ['Tea', false]]);
  assert.deepEqual(it.asked, [0, 1]);
  await it.pass();
  await it.pass();
  assert.deepEqual(it.asked, [0, 1, 1]);
  // How one tab looks is not for the other, and whose turn it is to send changes nothing in the list
  one.press(one.byId.theme);
  one.press(one.byId.text);
  two.hear('sending');
  await it.settle();
  await it.pass();
  assert.deepEqual(it.asked, [0, 1, 1]);
});

test('a tab that is left alone sends what another one has left when it was closed', async (t) => {
  const it = await tabs(t, 2, item('Milk'));
  const [one, two] = it.tabs;
  // Only the first one notices that the network was gone
  it.net = gone;
  one.tick('Milk');
  await it.settle();
  assert.deepEqual([one.byId.offline.textContent, two.byId.offline.textContent, two.rows()], [NOTICE, '', [['Milk', true, MARK]]]);
  it.net = null;
  one.closed = true;
  await it.pass();
  assert.deepEqual([it.sent.map(([tab]) => tab), it.kept(), two.rows(), two.says()], [[0, 1], [], [['Milk', true]], ['All done', '', '']]);
});

test('a tab that is offline is back as soon as another one has got the list, and a list that was asked for before that is not shown', async (t) => {
  const it = await tabs(t, 2, item('Milk'));
  const [one, two] = it.tabs;
  await it.network(gone);
  one.tick('Milk');
  await it.settle();
  // The other tab gets the list from before the change, and only after it
  const slow = Promise.withResolvers();
  let first = true;
  await it.network(async (path, options) => {
    const got = await it.server.answer(path, options);
    if (it.who() === 1 && first) {
      first = false;
      await slow.promise;
    }
    return got;
  });
  const shown = twice([[['Milk', true]], ['All done', '', ''], [], '']);
  assert.deepEqual([it.shows(), it.sent.length], [shown, 1]);
  slow.resolve();
  await it.settle();
  assert.deepEqual([it.shows(), JSON.parse(it.stored.list)[0].done], [shown, true]);
});

test('a list that one tab has asked for before another one changes something is not shown when it comes after that', async (t) => {
  const it = await tabs(t, 2, item('Milk'));
  const [one, two] = it.tabs;
  const slow = Promise.withResolvers();
  it.net = async (path, options) => {
    const got = await it.server.answer(path, options);
    if (it.who() === 1) await slow.promise;
    return got;
  };
  two.ask();
  await it.settle();
  one.tick('Milk');
  await it.settle();
  slow.resolve();
  await it.settle();
  assert.deepEqual([it.asked, one.rows(), two.rows(), JSON.parse(it.stored.list)[0].done], [[0, 1, 1], [['Milk', true]], [['Milk', true]], true]);
});

test('a tab asks for the password when the server wants it, also when a list of another tab came before that answer', async (t) => {
  const it = await tabs(t, 1, item('Milk'));
  const [one] = it.tabs;
  // The server has made the change, but its answer is on the way while the server forgets the browser
  const [added, listing] = [Promise.withResolvers(), Promise.withResolvers()];
  it.net = async (path, options) => {
    if (options.method === 'GET') {
      await listing.promise;
      return refused();
    }
    const got = await it.server.answer(path, options);
    await added.promise;
    return got;
  };
  one.add('Tea');
  await it.settle();
  const two = await it.open();
  added.resolve();
  await it.settle();
  assert.deepEqual([two.rows(), two.byId.login.hidden], [[['Milk', false], ['Tea', false]], true]);
  listing.resolve();
  await it.settle();
  assert.deepEqual([two.byId.login.hidden, two.byId.list.hidden, two.byId.problem.textContent], [false, true, 'Enter the password first.']);
});

test('a date that is typed and not sent yet stays when another tab changes the list, also when this one asks for it later, and is sent once', async (t) => {
  const it = await tabs(t, 2, item('Bread'), item('Milk'), item('Report', null, '2026-12-01'));
  const [one, two] = it.tabs;
  one.byId.sorted.checked = true;
  one.do(() => one.byId.sorted.on.change());
  const field = due(one.unfold('Report'));
  const still = (value, ...titles) => {
    assert.deepEqual(names(one.byId), titles);
    const li = one.li('Report');
    assert.deepEqual([due(li) === field, field.value, one.document.activeElement === field, li.children.length], [true, value, true, 5]);
  };
  one.do(() => field.focus());
  still('2026-12-01', 'Report', 'Bread', 'Milk');
  // Nothing is typed yet, so it goes along with what the other tab does
  await two.do(() => pick(due(two.unfold('Report')), '2026-12-02'));
  await it.settle();
  still('2026-12-02', 'Report', 'Bread', 'Milk');

  await one.do(() => typeDate(field, '5', '2026-12-05'));
  // The person goes to the other tab, and the field is still the active element of this one
  one.do(() => field.on.blur());
  // One item comes before this one and one after it, and the item itself is ticked and gets another date
  await two.do(() => pick(due(two.unfold('Milk')), '2026-11-01'));
  two.add('Tea');
  two.tick('Report');
  await it.settle();
  await two.do(() => pick(due(two.unfold('Report')), '2026-12-03'));
  await it.settle();
  still('2026-12-05', 'Milk', 'Report', 'Bread', 'Tea');
  assert.deepEqual([one.li('Report').classList.names, box(one.li('Report')).checked], [['done'], true]);
  it.asked.length = 0;
  await it.pass();
  assert.equal(it.asked.includes(0), true);
  still('2026-12-05', 'Milk', 'Report', 'Bread', 'Tea');

  it.sent.length = 0;
  for (const key of ['Enter', 'Enter']) one.do(() => field.on.keydown({ key, altKey: false }));
  await it.settle();
  assert.deepEqual([it.sent, it.server.items.find((i) => i.id === 'Report').due], [[[0, 'PATCH', 'Report', undefined]], '2026-12-05']);
  still('2026-12-05', 'Milk', 'Report', 'Bread', 'Tea');
});

test('when an older list was the last to be stored, both tabs still end up with the one of the server', async (t) => {
  const it = await tabs(t, 2, item('Milk'));
  const old = it.stored.list;
  const [one, two] = it.tabs;
  one.tick('Milk');
  await it.settle();
  // As when the other tab stores it before it hears of the new one
  it.stored.list = old;
  for (const tab of it.tabs) tab.hear('list');
  assert.deepEqual([one.rows(), two.rows()], twice([['Milk', false]]));
  // Also when the server refuses it at first
  it.net = json(500, { error: 'Something went wrong.' });
  await it.pass();
  it.net = null;
  await it.pass();
  assert.deepEqual([it.shows(), JSON.parse(it.stored.list)[0].done], [twice([[['Milk', true]], ['All done', '', ''], [], '']), true]);
});

test('when the server wants the password while two tabs send, no change is lost, and all are sent once and in order after it is entered in one', async (t) => {
  const it = await tabs(t, 2, item('Milk'), item('Bread'));
  await takingTurns(it);
  let known = false;
  await it.network((path, options) => {
    if (path === '/api/login') known = true;
    if (path === '/api/login') return json(200, {})();
    return known || options.method === 'GET' ? it.server.answer(path, options) : refused();
  });
  const [one, two] = it.tabs;
  assert.deepEqual([it.kept().length, it.tabs.map((tab) => [tab.byId.login.hidden, tab.byId.list.hidden, tab.byId.waiting.textContent])], [4, twice([false, true, '4 changes waiting'])]);
  it.asked.length = 0;
  await it.pass();
  assert.deepEqual(it.asked, []);

  it.sent.length = 0;
  one.enter();
  await it.settle();
  assert.deepEqual(it.sent, IN_TURNS.map((what) => [0, ...what]));
  assert.deepEqual([it.kept(), one.rows(), one.says()], [[], [['Milk', false], ['Tea', false]], ['2 items left', '', '']]);
  // The other one goes on asking for the password, and has nothing to send
  await it.pass();
  assert.deepEqual([two.byId.list.hidden, two.byId.waiting.textContent, it.asked.includes(1)], [true, '', false]);
});

test('a browser that blocks storage and refuses the lock with it still makes a change', async (t) => {
  const blocked = new Proxy({}, { get: () => { throw new Error('blocked'); }, set: () => { throw new Error('blocked'); } });
  const server = serverOf(item('Milk'));
  const byId = await startWith(t, blocked, server.answer);
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async () => { throw new Error('denied'); } } });
  hands({ byId }).add('Bread');
  await settled();
  assert.deepEqual([names(byId), byId.problem.textContent], [['Milk', 'Bread'], '']);
});

test('an open trash has what was deleted offline when that is sent, and leaves the reason of a refusal', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread'));
  await it.open();
  await it.lose();
  it.tick('Bread');
  it.remove('Milk');
  const slow = Promise.withResolvers();
  await it.back(async (path, options) => {
    if (options.method === 'PATCH') await slow.promise;
    return options.method === 'PATCH' ? json(404, { error: 'That item is gone.' })() : it.server.answer(path, options);
  });
  await click(it.byId.trash);
  assert.deepEqual([it.byId.bin.hidden, it.byId.deleted.children.length], [false, 0]);
  await it.add('');
  slow.resolve();
  await settled();
  assert.deepEqual(it.byId.deleted.children.map((li) => li.children[0].textContent), ['Milk']);
  assert.deepEqual([it.byId.problem.textContent, it.told()], ['Write something first.', ['Complete "Bread" was not made: That item is gone.']]);
});

test('without a stored list an item can still be added offline, and the page does not say that nothing is stored', async (t) => {
  const it = onTheWay(t, item('Milk'));
  it.net = gone;
  await it.open();
  assert.deepEqual([it.rows(), it.byId.empty.hidden, it.byId.offline.textContent], [[], true, NOT_STORED_LIST]);
  await it.add('Bread');
  assert.deepEqual([it.rows(), it.says()], [[['Bread', false, MARK]], ['1 item left', '1 change waiting', '']]);
  await it.back();
  assert.deepEqual([it.rows(), it.says()], [[['Milk', false], ['Bread', false]], ['2 items left', '', '']]);
});

test('the mark stays in the line of a closed item when that gets narrow, and the line goes on below when there is no room', async (t) => {
  const resize = lay(t, 420);
  const it = onTheWay(t, LONG);
  await it.open();
  await it.lose();
  it.tick('Report');
  const line = () => [summary(it.li('Report')), it.li('Report').children[0].children[2].classList.names.includes('wraps')];
  // The mark takes 130 with what is between, the date and the repeat 210, a tag 50 and the count 30
  assert.deepEqual(line(), [[MARK, ...SET, 'tag0', '+9'], false]);
  resize(370);
  assert.deepEqual(line(), [[MARK, ...SET, '+10'], false]);
  resize(369);
  assert.deepEqual(line(), [[MARK, ...SET, '+10'], true]);
});

test('the focus stays in the list when the open item is deleted offline', async (t) => {
  const it = onTheWay(t, item('Milk'), item('Bread'));
  await it.open();
  await it.lose();
  box(it.li('Milk')).focus();
  it.tick('Milk');
  focused(box(it.li('Milk')));
  it.remove('Milk');
  focused(title(it.li('Bread')));
});
