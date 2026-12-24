import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import { setTimeout as later, setImmediate as settled } from 'node:timers/promises';
import { add, change, listed, remove } from '../src/list.js';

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

/** As in the browser, every line break in a value that is set becomes a \n, and the cursor goes to its end */
const textarea = () => {
  let text = '';
  const field = Object.assign(element(), {
    selectionStart: 0,
    selectionEnd: 0,
    setSelectionRange(start, end) {
      this.selectionStart = Math.min(start, text.length);
      this.selectionEnd = Math.min(end, text.length);
    },
  });
  return Object.defineProperty(field, 'value', {
    get: () => text,
    set(value) {
      text = value.replace(/\r\n?/g, '\n');
      this.setSelectionRange(text.length, text.length);
    },
  });
};

/** The elements that are more than what they have in common */
const special = { select, textarea };

/** The elements of public/index.html that page.js looks for */
const elements = () => ({
  login: Object.assign(element(), { hidden: true }),
  password: Object.assign(element(), { tagName: 'INPUT', type: 'password', value: '' }),
  add: Object.assign(element(), { title: Object.assign(element(), { tagName: 'INPUT', type: 'text', value: '' }) }),
  problem: element(),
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
  createElement: (tag) => Object.assign((special[tag] ?? element)(), { tagName: tag.toUpperCase() }),
});

/** An element and everything in it */
const inside = (e) => [e, ...e.children.flatMap(inside)];

const box = (li) => li.children[0].children[0];
const title = (li) => li.children[0].children[1];
/** What the line under the title says, or undefined when there is no such line */
const summary = (li) => li.children[0].children[2]?.children.map((e) => e.textContent);
// What only an open item has. The tags come last
const due = (li) => li.children.find((e) => e.type === 'date');
const repeat = (li) => li.children.find((e) => e.tagName === 'SELECT');
const removal = (li) => li.children.find((e) => e.textContent === 'Delete');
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
  removal(openRow(byId)).on.click();
  await shows('', true);
  assert.deepEqual(asked.map(({ method }) => method), ['GET', 'POST', 'PATCH', 'PATCH', 'DELETE']);
});

test('the due date of an item is shown, set, cleared and refused', async () => {
  const field = (at = 0) => due(openRow(byId, at));
  const pick = async (value) => {
    asked = [];
    field().value = value;
    field().on.change();
    await settled();
  };

  answer = [
    { id: 'a', title: 'Milk', done: false },
    { id: 'b', title: 'Bread', done: false, due: '2026-11-30' },
  ];
  form.on.submit({ preventDefault() {} });
  await settled();
  assert.deepEqual([field(0).value, field(0).attributes['aria-label']], ['', 'Due date for Milk']);
  assert.deepEqual([field(1).value, field(1).attributes['aria-label']], ['2026-11-30', 'Due date for Bread']);

  answer = [{ id: 'a', title: 'Milk', done: false, due: '2026-12-31' }];
  await pick('2026-12-31');
  assert.deepEqual(asked, [{ method: 'PATCH', path: '/api/items/a', body: { due: '2026-12-31' } }]);
  assert.equal(byId.items.children.length, 1);
  assert.equal(field().value, '2026-12-31');

  answer = [{ id: 'a', title: 'Milk', done: false }];
  await pick('');
  assert.deepEqual(asked, [{ method: 'PATCH', path: '/api/items/a', body: { due: null } }]);
  assert.equal(field().value, '');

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
  due(openRow(byId, 3)).on.change();
  await shows('Milk', 'Tea', 'Eggs', 'Bread');

  answer = [milk, bread, eggs];
  removal(openRow(byId, 1)).on.click();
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
  removal(openRow(byId)).on.click();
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
  assert.deepEqual(await press(removal(openRow(byId)), json(200, [BREAD])), ['DELETE /api/items/a']);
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

  const calls = await press(removal(openRow(byId, 1)), json(200, [MILK]), json(200, [inTrash({ ...MILK, id: 'c', title: 'Oat milk' })]));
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
  assert.deepEqual([box(li).checked, due(li).value], [true, '9999-01-01']);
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
  const tags = openRow(byId, 1).children.at(-1).children.slice(0, -1);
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
    await press(removal(openRow(byId)), json(200, []), json(200, [inTrash(MILK)]));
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
  const parts = (title) => open(title).children.at(-1).children;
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
  removal(openRow(page.byId, 1)).on.click();
  await settled();
  removal(openRow(page.byId, 1)).on.click();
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
  removal(page.open('Milk')).on.click();
  await settled();
  assert.deepEqual(page.titles(), ['Report', 'Desk', 'Bread']);
});

test('a tag is shown as the text it is, never as HTML', async (t) => {
  const page = await withTags(t, item('Milk', ['<b>x</b>']));
  assert.deepEqual(page.tags('Milk'), ['<b>x</b>']);
  assert.deepEqual(page.buttons(), [['<b>x</b>', 'false']]);
  assert.doesNotMatch(await readFile(new URL('../public/page.js', import.meta.url), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML/);
});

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
      assert.equal(li.children.length, open.includes(name) ? 6 : 1, name);
      assert.equal(box(li).checked, false);
    }
  };
  shows();
  press('Report');
  shows('Report');
  // The fields show the same, so the line under the title is gone
  assert.equal(summary(page.li('Report')), undefined);
  assert.deepEqual([due(page.li('Report')).value, repeat(page.li('Report')).value], ['9999-12-31', 'monthly']);
  const remove = removal(page.li('Report'));
  assert.deepEqual([remove.type, remove.attributes['aria-label']], ['button', 'Delete Report']);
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
  const tagsOf = () => page.li('Report').children.at(-1).children;
  const steps = {
    due: () => pick(due(page.li('Report')), '9999-01-01'),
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
  await pick(due(page.open('Report')), '');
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
        return [name, box(li).checked, due(li).value, repeat(li).value];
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
  for (const field of [byId.add.title, byId.search, byId.password, due(openRow(byId)), repeat(byId.items.children[0])]) nothing(field);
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

const PAGE_A = 'http://localhost:3000/a';
const PAGE_B = 'https://localhost:3000/b_(c)';
const withNote = (title, note, ...more) => ({ ...item(title, ...more), note });
/** The place of the note in an open item, or undefined when there is none */
const noteIn = (li) => li.children.find((e) => e.className === 'note');
const linksIn = (li) => inside(li).filter((e) => e.tagName === 'A');

test('an open item shows its note as it was written, right under the title, and without a note there is no place for one', async (t) => {
  const note = '  Oat\n\n\n  rye,  "wheat" 😀\r\n\t끝\n';
  const page = await withTags(t, item('Milk'), withNote('Bread', note));
  const li = page.open('Bread');
  assert.equal(li.children[1] === noteIn(li), true);
  assert.equal(noteIn(li).children.map((e) => e.textContent).join(''), note);
  assert.equal(summary(li), undefined);
  assert.equal(noteIn(page.open('Milk')), undefined);
  assert.equal(page.li('Milk').children.length, 6);
});

test('the addresses in a note are links that open in a new tab, which cannot reach this one', async (t) => {
  const page = await withTags(t, withNote('Milk', `See ${PAGE_A}.\n(${PAGE_B}), ${PAGE_A}`));
  const li = page.open('Milk');
  assert.deepEqual(noteIn(li).children.map((e) => [e.tagName, e.textContent]), [
    ['SPAN', 'See '],
    ['A', PAGE_A],
    ['SPAN', '.\n('],
    ['A', PAGE_B],
    ['SPAN', '), '],
    ['A', PAGE_A],
  ]);
  for (const link of linksIn(li)) {
    assert.deepEqual([link.href, link.target], [link.textContent, '_blank']);
    assert.ok(link.rel.split(' ').includes('noopener'));
  }
});

test('other addresses and HTML in a note are the text they are, and no page code makes HTML of text', async (t) => {
  const notes = ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', '<b>x</b><img src=x onerror=alert(1)>'];
  const page = await withTags(t, ...notes.map((note, n) => withNote(`Item ${n}`, note)));
  notes.forEach((note, n) => {
    const li = page.open(`Item ${n}`);
    assert.deepEqual(noteIn(li).children.map((e) => [e.tagName, e.textContent]), [['SPAN', note]]);
    assert.deepEqual(linksIn(li), []);
  });
  const folder = new URL('../public/', import.meta.url);
  const files = (await readdir(folder)).filter((name) => name.endsWith('.js'));
  assert.ok(files.includes('page.js'));
  for (const name of files) assert.doesNotMatch(await readFile(new URL(name, folder), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML/, name);
});

test('a closed item says that it has a note, after the date and the repeat and before the tags, and does not show the note', async (t) => {
  const page = await withTags(t, { ...FULL, note: 'Secret' }, withNote('Milk', 'Secret'), item('Desk', ['home']));
  assert.deepEqual(summary(page.li('Report')), ['Dec 31, 9999', 'Monthly', 'Note', ...FULL.tags]);
  assert.deepEqual(summary(page.li('Milk')), ['Note']);
  assert.deepEqual(summary(page.li('Desk')), ['home']);
  for (const name of page.titles()) {
    for (const e of inside(page.li(name))) {
      assert.equal('aria-hidden' in e.attributes, false);
      assert.doesNotMatch([e.textContent, ...Object.values(e.attributes)].join(), /Secret/);
    }
  }
});

test('the mark of a note stays when there is no room for the tags', async (t) => {
  const resize = lay(t, 390);
  const page = await withTags(t, { ...LONG, note: 'Oat' });
  // The date, the repeat and the mark take 260 with what is between, a tag 50 and the count 30
  assert.deepEqual(summary(page.li('Report')), [...SET, 'Note', 'tag0', 'tag1', '+8']);
  resize(100);
  assert.deepEqual(summary(page.li('Report')), [...SET, 'Note', '+10']);
});

test('the trash does not show the note of an item', async (t) => {
  const { byId, answers } = await answered(t, 'trashednote', json(200, []));
  answers.push(json(200, [{ ...MILK, note: 'Secret', gone: '2027-01-23T12:00:00.000Z' }]));
  byId.trash.on.click();
  await settled();
  assert.equal(byId.deleted.children.length, 1);
  assert.doesNotMatch(inside(byId.deleted).map((e) => e.textContent).join(), /Secret|Note/);
});

test('typing in the search field also finds what is only in a note', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Bread', 'Ask for RYE'), item('Rye'));
  page.type('rye');
  assert.deepEqual(page.titles(), ['Bread', 'Rye']);
  page.type('ASK');
  assert.deepEqual(page.titles(), ['Bread']);
  assert.deepEqual(page.asked, []);
});

test('the focus stays on the same link of a note when the answer to something else comes, also when the note has changed', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', `${PAGE_A} ${PAGE_B} ${PAGE_A}`));
  const tick = async () => {
    box(page.li('Milk')).on.change();
    await settled();
  };
  page.open('Report');
  for (const at of [0, 1, 2]) {
    const old = linksIn(page.li('Report'))[at];
    old.focus();
    await tick();
    assert.equal(linksIn(page.li('Report'))[at] === old, false);
    focused(linksIn(page.li('Report'))[at], String(at));
  }
  linksIn(page.li('Report'))[1].focus();
  // Somebody else puts another address before it
  await fetch('/api/items/Report', { method: 'PATCH', body: JSON.stringify({ note: `${PAGE_A}2 ${PAGE_A} ${PAGE_B}` }) });
  await tick();
  focused(linksIn(page.li('Report'))[2]);
});

const noteButton = (li) => li.children.find((e) => /^(Add|Edit) note$/.test(e.textContent));
const noteField = (li) => li.children.find((e) => e.tagName === 'TEXTAREA');
/** Save and Cancel, when the note of the item is being written. When somebody else has changed it, Use saved is between them */
const noteEnds = (li) => li.children.find((e) => e.className === 'row')?.children ?? [];
/** Opens the field for the note of an item, puts this text in it when there is one, and gives the field */
async function writeNote(page, name, text) {
  await click(noteButton(page.open(name)));
  const field = noteField(page.li(name));
  if (text !== undefined) field.value = text;
  return field;
}
/** Presses Enter in a field, and answers how often the page cancelled it */
const enter = async (field, more = {}) => {
  let cancelled = 0;
  field.on.keydown({ key: 'Enter', ctrlKey: false, metaKey: false, isComposing: false, ...more, preventDefault: () => cancelled++ });
  await settled();
  return cancelled;
};
const patch = (name, body) => ({ method: 'PATCH', path: `/api/items/${name}`, body });
/** Somebody who answers what the page asks, with no as long as `yes` is not set, and remembers the questions */
function answering(t) {
  const person = { yes: false, asked: [] };
  globalThis.confirm = (question) => {
    person.asked.push(question);
    return person.yes;
  };
  t.after(() => delete globalThis.confirm);
  return person;
}
/** What a browser does when somebody leaves the page. Answers how often the page wants it to ask first */
const leave = () => {
  let cancelled = 0;
  window.on.beforeunload({ preventDefault: () => cancelled++ });
  return cancelled;
};
/** The ways on the page to lose what is written in the note of Report */
const waysOut = (page) => ({
  Cancel: () => click(noteEnds(page.li('Report')).at(-1)),
  Esc() {
    noteField(page.li('Report')).focus();
    assert.equal(press('Escape'), 1);
  },
  title: () => click(title(page.li('Report'))),
  another: () => click(title(page.li('Milk'))),
});
/** What is in the field for a note, and where the cursor is in it */
const textIn = (field) => [field.value, field.selectionStart, field.selectionEnd];

test('the button right under the title or the note opens a field with the note in it, and the focus is there', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', `One ${PAGE_A}\n\n two`));
  for (const [name, text, label, note] of [
    ['Milk', 'Add note', 'Add note to Milk', ''],
    ['Report', 'Edit note', 'Edit note for Report', `One ${PAGE_A}\n\n two`],
  ]) {
    for (const safari of [false, true]) {
      const button = noteButton(page.open(name));
      assert.deepEqual([button.type, button.textContent, button.attributes['aria-label']], ['button', text, label]);
      assert.equal(page.li(name).children.indexOf(button), note ? 2 : 1);
      assert.deepEqual([noteField(page.li(name)), noteEnds(page.li(name))], [undefined, []]);

      await click(button, safari);
      const li = page.li(name);
      const field = noteField(li);
      focused(field, name);
      assert.deepEqual([field.value, field.selectionStart, field.selectionEnd], [note, note.length, note.length]);
      assert.equal(field.attributes['aria-label'], `Note for ${name}`);
      // The browser would cut a long text that is pasted
      assert.equal('maxLength' in field || 'maxlength' in field.attributes, false);
      assert.deepEqual(noteEnds(li).map((e) => [e.type, e.textContent, e.attributes['aria-label']]), [
        ['button', 'Save', `Save note for ${name}`],
        ['button', 'Cancel', `Cancel note for ${name}`],
      ]);
      // It takes the place of the note and of the button
      assert.deepEqual([noteIn(li), noteButton(li)], [undefined, undefined]);
      assert.equal(li.children[1] === field, true);

      await click(noteEnds(li)[1], safari);
      focused(noteButton(page.li(name)), name);
      assert.equal(isOpen(page.li(name)), true);
    }
  }
  assert.deepEqual(page.asked, []);
});

test('Save, Ctrl+Enter and Cmd+Enter save the note once, and show it with its links and the focus on the button that edits it', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report', ['work']));
  const ways = {
    save: () => click(noteEnds(page.li('Report'))[0]),
    'save in Safari': () => click(noteEnds(page.li('Report'))[0], true),
    ctrl: async () => assert.equal(await enter(noteField(page.li('Report')), { ctrlKey: true }), 1),
    cmd: async () => assert.equal(await enter(noteField(page.li('Report')), { metaKey: true }), 1),
  };
  let noteWas = '';
  for (const [name, save] of Object.entries(ways)) {
    page.asked.length = 0;
    const note = ` ${name}\n\n"${PAGE_A}" 메모 😀\n`;
    await writeNote(page, 'Report', note);
    await save();
    assert.deepEqual(page.asked, [patch('Report', { note, noteWas })], name);
    noteWas = note;
    const li = page.li('Report');
    assert.equal(isOpen(li), true);
    assert.deepEqual([noteField(li), noteEnds(li)], [undefined, []]);
    assert.equal(noteIn(li).children.map((e) => e.textContent).join(''), note);
    assert.deepEqual(linksIn(li).map((e) => e.href), [PAGE_A]);
    assert.equal(noteButton(li).textContent, 'Edit note');
    focused(noteButton(li), name);
  }
});

test('Enter by itself makes a new line, and nothing is saved while composing', async (t) => {
  const page = await withTags(t, item('Milk'));
  const field = await writeNote(page, 'Milk', '메모');
  for (const more of [{}, { shiftKey: true }, { ctrlKey: true, isComposing: true }, { metaKey: true, isComposing: true }]) {
    assert.equal(await enter(field, more), 0);
  }
  assert.equal(await enter(field, { key: 's', ctrlKey: true }), 0);
  assert.deepEqual(page.asked, []);
  assert.equal(noteField(page.li('Milk')) === field, true);
  focused(field);
});

test('saving nothing but spaces takes the note off, and the focus is on the button that adds one', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  for (const note of ['', ' \n\t\n']) {
    await writeNote(page, 'Report', 'Rye');
    await enter(noteField(page.li('Report')), { ctrlKey: true });
    page.asked.length = 0;
    await writeNote(page, 'Report', note);
    await click(noteEnds(page.li('Report'))[0]);
    assert.deepEqual(page.asked, [patch('Report', { note, noteWas: 'Rye' })]);
    const li = page.li('Report');
    assert.deepEqual([noteIn(li), noteField(li), noteButton(li).textContent], [undefined, undefined, 'Add note']);
    focused(noteButton(li));
  }
});

test('a refused note shows the reason of the server, and stays in its field to the letter', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  const long = '가"\n'.repeat(1667);
  assert.equal(long.length, 5001);
  const server = globalThis.fetch;
  let answer = server;
  t.mock.method(globalThis, 'fetch', (...request) => answer(...request));
  for (const [from, reason, next] of [
    ['save', 'Keep the note to 5000 characters.', server],
    ['keys', 'Keep the note to 5000 characters.', server],
    ['save', 'That is too much.', async () => json(413, { error: 'That is too much.' })()],
  ]) {
    answer = next;
    const field = noteField(page.open('Report')) ?? (await writeNote(page, 'Report'));
    field.value = long;
    field.setSelectionRange(7, 9);
    page.byId.problem.textContent = '';
    if (from === 'keys') {
      field.focus();
      await enter(field, { ctrlKey: true });
    } else await click(noteEnds(page.li('Report'))[0]);
    assert.equal(page.byId.problem.textContent, reason);
    const li = page.li('Report');
    assert.equal(noteField(li).value === long, true);
    assert.deepEqual([noteField(li).selectionStart, noteField(li).selectionEnd], [7, 9]);
    focused(from === 'keys' ? noteField(li) : noteEnds(li)[0]);
  }

  // After a refusal it can be sent again
  answer = server;
  noteField(page.li('Report')).value = 'Rye';
  await click(noteEnds(page.li('Report'))[0]);
  assert.equal(page.byId.problem.textContent, '');
  assert.equal(noteIn(page.li('Report')).children[0].textContent, 'Rye');
});

test('a note that is being written stays with its cursor and the focus when the rows are made again', async (t) => {
  const page = await withTags(t, item('Milk', ['home'], '9999-01-01'), { ...withNote('Report', 'Oat'), tags: ['work'] });
  const person = answering(t);
  await writeNote(page, 'Report', 'Oat and rye');
  noteField(page.li('Report')).setSelectionRange(4, 7);
  const steps = {
    tick: () => box(page.li('Milk')).on.change(),
    tag() {
      const put = page.put('Report', 'home');
      // Back before the answer
      noteField(page.li('Report')).focus();
      return put;
    },
    search: () => page.type('report'),
    'search again': () => page.type(''),
    sort: () => page.sort(true),
    filter: () => page.press('work'),
    'filter again': () => page.press('work'),
  };
  for (const [name, step] of Object.entries(steps)) {
    const old = noteField(page.li('Report'));
    old.focus();
    await step();
    await settled();
    const field = noteField(page.li('Report'));
    assert.equal(field === old, false, name);
    assert.deepEqual([field.value, field.selectionStart, field.selectionEnd], ['Oat and rye', 4, 7], name);
    // A press on a tag above the list takes the focus there
    focused(name.startsWith('filter') ? page.byId.tags.children.find((b) => b.textContent === 'work') : field, name);
  }
  assert.deepEqual(page.asked.map(({ body }) => Object.keys(body)[0]), ['done', 'tag']);

  // With the focus somewhere else, and on the buttons
  for (const from of [() => page.byId.search, () => noteEnds(page.li('Report'))[0], () => noteEnds(page.li('Report'))[1]]) {
    from().focus();
    box(page.li('Milk')).on.change();
    await settled();
    focused(from());
    const field = noteField(page.li('Report'));
    assert.deepEqual([field.value, field.selectionStart, field.selectionEnd], ['Oat and rye', 4, 7]);
  }
  assert.deepEqual(person.asked, []);
});

test('the answer to a new item leaves the focus in the note that the person went back to, and else it is on the box for a new item', async (t) => {
  const page = await withTags(t, item('Report'));
  const { add } = page.byId;
  await writeNote(page, 'Report', 'Oat and rye');
  // With Enter in the box, and with the button, which does not get the focus in Safari
  for (const [title, from] of [['Milk', add.title], ['Bread', document.body]]) {
    from.focus();
    add.title.value = title;
    add.on.submit({ preventDefault() {} });
    await settled();
    assert.ok(page.titles().includes(title));
    focused(add.title, title);
    assert.equal(add.title.value, '');
  }

  const answer = hold(t, 'title');
  add.title.value = 'Tea';
  add.on.submit({ preventDefault() {} });
  noteField(page.li('Report')).focus();
  noteField(page.li('Report')).setSelectionRange(2, 4);
  await answer();
  assert.ok(page.titles().includes('Tea'));
  const field = noteField(page.li('Report'));
  assert.deepEqual([field.value, field.selectionStart, field.selectionEnd], ['Oat and rye', 2, 4]);
  focused(field);
});

test('after the password a note that was refused can be gone on with before the list is there, and else the focus is on the box for a new item', async (t) => {
  const report = withNote('Report', 'Oat');
  const { byId, answers, enter: login, locked } = await answered(t, 'note-login', json(200, [report]));
  const li = () => byId.items.children[0];
  await writeNote({ open: () => openRow(byId), li }, 'Report', 'Oat and rye');
  for (const back of [false, true]) {
    answers.push(refused);
    await enter(noteField(li()), { ctrlKey: true });
    locked(true);
    focused(byId.password);

    const list = Promise.withResolvers();
    await login(json(200, {}), () => list.promise);
    locked(false);
    if (back) {
      noteField(li()).focus();
      noteField(li()).value += ' bread';
      noteField(li()).setSelectionRange(2, 4);
    }
    const old = noteField(li());
    list.resolve(json(200, [report])());
    await settled();
    const field = noteField(li());
    assert.equal(field === old, false);
    assert.equal(field.value, back ? 'Oat and rye bread' : 'Oat and rye');
    if (back) assert.deepEqual([field.selectionStart, field.selectionEnd], [2, 4]);
    focused(back ? field : byId.add.title);
  }
});

test('a note that is being written is still there when its item was gone from the list for a while', async (t) => {
  const page = await withTags(t, item('Milk', ['home']), item('Report'));
  await writeNote(page, 'Report', 'Oat');
  noteField(page.li('Report')).setSelectionRange(1, 2);
  for (const [hide, back] of [[() => page.type('milk'), () => page.type('')], [() => page.press('home'), () => page.press('home')]]) {
    hide();
    assert.deepEqual(page.titles(), ['Milk']);
    // Also after the list was made once more without it
    box(page.li('Milk')).on.change();
    await settled();
    back();
    const field = noteField(page.li('Report'));
    assert.deepEqual([field.value, field.selectionStart, field.selectionEnd], ['Oat', 1, 2]);
  }
});

test('while a note is being saved it is not sent again, also when the rows were made again', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report'));
  const answer = hold(t, 'note');
  await writeNote(page, 'Report', 'Oat');
  await click(noteEnds(page.li('Report'))[0]);
  await click(noteEnds(page.li('Report'))[0]);
  page.type('report');
  await click(noteEnds(page.li('Report'))[0]);
  await enter(noteField(page.li('Report')), { ctrlKey: true });
  await answer();
  assert.deepEqual(page.asked, [patch('Report', { note: 'Oat', noteWas: '' })]);
  assert.equal(noteIn(page.li('Report')).children[0].textContent, 'Oat');
  focused(noteButton(page.li('Report')));
});

test('what is written while the note is being saved stays in the field, and the focus stays where the person went', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report'));
  let answer = hold(t, 'note', 'Oat');
  await enter(await writeNote(page, 'Report', 'Oat'), { ctrlKey: true });
  noteField(page.li('Report')).value += ' and rye';
  await answer();
  focused(noteField(page.li('Report')));
  assert.equal(noteField(page.li('Report')).value, 'Oat and rye');

  answer = hold(t, 'note', 'Oat and rye');
  await enter(noteField(page.li('Report')), { ctrlKey: true });
  page.byId.search.focus();
  await answer();
  assert.deepEqual(page.asked.map(({ body }) => body), [{ note: 'Oat', noteWas: '' }, { note: 'Oat and rye', noteWas: 'Oat' }]);
  assert.equal(noteIn(page.li('Report')).children[0].textContent, 'Oat and rye');
  focused(page.byId.search);
});

test('a note that is saved while the search no longer finds its item is shown when the item comes back', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  page.type('oat');
  await enter(await writeNote(page, 'Report', 'Rye'), { ctrlKey: true });
  assert.deepEqual(page.titles(), []);
  page.type('');
  assert.equal(noteField(page.li('Report')), undefined);
  assert.equal(noteIn(page.li('Report')).children[0].textContent, 'Rye');
});

test('the field for a note is gone once its item is closed or deleted, or another one is opened', async (t) => {
  const page = await withTags(t, item('Milk'), item('Bread'), item('Report'));
  const person = answering(t);
  person.yes = true;
  const ways = {
    title: () => title(page.li('Report')).on.click(),
    Esc: () => assert.equal(press('Escape'), 1),
    another: () => title(page.li('Milk')).on.click(),
    delete: () => click(removal(page.li('Report'))),
  };
  for (const [name, close] of Object.entries(ways)) {
    person.asked.length = 0;
    await writeNote(page, 'Report', 'Oat');
    await close();
    // A deleted item can come back with what was saved, and is not asked about
    assert.equal(person.asked.length, name === 'delete' ? 0 : 1, name);
    for (const title of page.titles()) assert.equal(noteButton(page.open(title)).textContent, 'Add note', name);
  }
  assert.deepEqual(page.asked.map(({ method }) => method), ['DELETE']);
});

test('Cancel asks once before a changed note is lost: no leaves the field as it is with the focus in it, yes shows the saved note', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  const person = answering(t);
  for (const safari of [false, true]) {
    const field = await writeNote(page, 'Report', 'Oat and rye');
    field.setSelectionRange(4, 7);
    person.asked.length = 0;
    person.yes = false;
    await click(noteEnds(page.li('Report'))[1], safari);
    assert.deepEqual(person.asked, ['Discard the changes to this note?']);
    assert.equal(noteField(page.li('Report')) === field, true);
    assert.deepEqual(textIn(field), ['Oat and rye', 4, 7]);
    focused(field);

    person.yes = true;
    await click(noteEnds(page.li('Report'))[1], safari);
    assert.equal(person.asked.length, 2);
    const li = page.li('Report');
    assert.equal(noteField(li), undefined);
    assert.equal(noteIn(li).children[0].textContent, 'Oat');
    focused(noteButton(li));
  }
  assert.deepEqual(page.asked, []);
});

test('Esc asks before a changed note is lost, from anywhere in the item: no leaves everything as it is, yes closes the item', async (t) => {
  const page = await withTags(t, item('Milk'), { ...DATED, note: 'Oat', tags: ['work'] });
  const person = answering(t);
  const field = await writeNote(page, 'Report', 'Oat and rye');
  field.setSelectionRange(4, 7);
  const all = stops(page.li('Report'));
  assert.ok(all.includes(field));
  const stays = (from) => {
    person.asked.length = 0;
    assert.equal(press('Escape'), 1);
    assert.equal(person.asked.length, 1);
    assert.equal(isOpen(page.li('Report')), true);
    assert.equal(noteField(page.li('Report')) === field, true);
    assert.deepEqual(textIn(field), ['Oat and rye', 4, 7]);
    focused(from);
  };
  for (const from of all) {
    from.focus();
    stays(from);
  }
  // A date that is only half typed would be sent when the focus leaves it
  const date = due(page.li('Report'));
  date.focus();
  await typeDate(date, '5', '2026-12-05');
  stays(date);

  person.yes = true;
  assert.equal(press('Escape'), 1);
  await settled();
  assert.equal(person.asked.length, 2);
  assert.equal(isOpen(page.li('Report')), false);
  focused(title(page.li('Report')));
  assert.equal(noteIn(page.open('Report')).children[0].textContent, 'Oat');
  assert.deepEqual(page.asked, []);
});

test('a press on the title of the item or of another one asks before a changed note is lost: no opens and closes nothing, with the focus in the note', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  const person = answering(t);
  for (const name of ['Report', 'Milk']) {
    for (const safari of [false, true]) {
      const field = await writeNote(page, 'Report', 'Oat and rye');
      field.setSelectionRange(4, 7);
      person.asked.length = 0;
      person.yes = false;
      await click(title(page.li(name)), safari);
      assert.equal(person.asked.length, 1, name);
      assert.deepEqual(page.byId.items.children.map(isOpen), [false, true], name);
      assert.equal(noteField(page.li('Report')) === field, true, name);
      assert.deepEqual(textIn(field), ['Oat and rye', 4, 7], name);
      focused(field, name);

      person.yes = true;
      await click(title(page.li(name)), safari);
      assert.equal(person.asked.length, 2, name);
      assert.deepEqual(page.byId.items.children.map(isOpen), [name === 'Milk', false], name);
      focused(title(page.li(name)), name);
      assert.equal(noteIn(page.open('Report')).children[0].textContent, 'Oat', name);
    }
  }
  assert.deepEqual(page.asked, []);
});

test('a changed note is asked about also while the search hides its item', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  const person = answering(t);
  (await writeNote(page, 'Report', 'Oat and rye')).setSelectionRange(4, 7);
  page.type('milk');
  assert.equal(leave(), 1);
  await click(title(page.li('Milk')));
  assert.equal(person.asked.length, 1);
  assert.equal(isOpen(page.li('Milk')), false);
  focused(title(page.li('Milk')));
  page.type('');
  assert.deepEqual(textIn(noteField(page.li('Report'))), ['Oat and rye', 4, 7]);

  page.type('milk');
  person.yes = true;
  await click(title(page.li('Milk')));
  assert.equal(person.asked.length, 2);
  assert.equal(isOpen(page.li('Milk')), true);
  assert.equal(leave(), 0);
  page.type('');
  assert.equal(noteIn(page.open('Report')).children[0].textContent, 'Oat');
});

test('the browser asks before the page is left with a changed note, and only then', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  const person = answering(t);
  assert.equal(leave(), 0);
  const field = await writeNote(page, 'Report');
  for (const [text, times] of [['Oat', 0], ['Oat ', 1], ['', 1], ['Oat', 0], ['oat', 1]]) {
    field.value = text;
    assert.equal(leave(), times, text);
  }
  // Also when the rows were made again
  box(page.li('Milk')).on.change();
  await settled();
  assert.equal(leave(), 1);
  assert.equal(noteField(page.li('Report')).value, 'oat');
  assert.deepEqual(person.asked, []);
});

test('nothing is asked when the note is not changed, or changed back, or not being written', async (t) => {
  // The field does not give back the line breaks of another system as they were
  for (const note of ['', 'Oat', 'Oat\r\nRye\rTea\n']) {
    const page = await withTags(t, item('Milk'), withNote('Report', note));
    const person = answering(t);
    const states = {
      opened: () => writeNote(page, 'Report'),
      async 'changed back'() {
        const field = await writeNote(page, 'Report');
        const before = field.value;
        field.value += ' and more';
        box(page.li('Milk')).on.change();
        await settled();
        noteField(page.li('Report')).value = before;
      },
      async hidden() {
        await writeNote(page, 'Report');
        page.type('milk');
        assert.equal(leave(), 0);
        page.type('');
      },
    };
    for (const [state, begin] of Object.entries(states)) {
      for (const [way, go] of Object.entries(waysOut(page))) {
        const message = `${JSON.stringify(note)} ${state} ${way}`;
        await begin();
        assert.equal(leave(), 0, message);
        await go();
        assert.equal(noteField(page.li('Report')), undefined, message);
        assert.deepEqual(page.byId.items.children.map(isOpen), [way === 'another', way === 'Cancel'], message);
        focused({ Cancel: noteButton(page.li('Report')), another: title(page.li('Milk')) }[way] ?? title(page.li('Report')), message);
      }
    }
    // Without the field
    title(page.open('Report')).focus();
    assert.equal(leave(), 0);
    assert.equal(press('Escape'), 1);
    for (const [name, open] of [['Report', [false, true]], ['Milk', [true, false]], ['Milk', [false, false]]]) {
      await click(title(page.li(name)));
      assert.deepEqual(page.byId.items.children.map(isOpen), open);
    }
    assert.deepEqual(person.asked, []);
  }
});

test('a note is asked about until the server has accepted it, also after a refusal, and not after that', async (t) => {
  const page = await withTags(t, item('Milk'), item('Report'));
  const person = answering(t);
  const asks = async (text) => {
    assert.equal(leave(), 1);
    for (const [way, go] of Object.entries(waysOut(page))) {
      person.asked.length = 0;
      await go();
      assert.equal(person.asked.length, 1, way);
      assert.equal(noteField(page.li('Report')).value === text, true, way);
    }
    person.asked.length = 0;
  };
  const long = 'a'.repeat(5001);
  await enter(await writeNote(page, 'Report', long), { ctrlKey: true });
  assert.equal(page.byId.problem.textContent, 'Keep the note to 5000 characters.');
  await asks(long);

  const answer = hold(t, 'note', 'Oat');
  noteField(page.li('Report')).value = 'Oat';
  await enter(noteField(page.li('Report')), { ctrlKey: true });
  await asks('Oat');
  // What is written in the meantime is not saved, and what was sent is
  noteField(page.li('Report')).value = 'Oat and rye';
  await answer();
  await asks('Oat and rye');
  noteField(page.li('Report')).value = 'Oat';
  assert.equal(leave(), 0);
  await waysOut(page).Cancel();
  assert.equal(noteIn(page.li('Report')).children[0].textContent, 'Oat');

  for (const [way, go] of Object.entries(waysOut(page))) {
    // Saved, which closes the field, and opened again but for the ways that do not need it
    await enter(await writeNote(page, 'Report', `Oat ${way}`), { ctrlKey: true });
    assert.equal(leave(), 0, way);
    if (way === 'Cancel' || way === 'Esc') await writeNote(page, 'Report');
    await go();
    assert.equal(noteField(page.li('Report')), undefined, way);
    assert.equal(noteIn(page.open('Report')).children[0].textContent, `Oat ${way}`);
  }
  assert.deepEqual(person.asked, []);
});

test('nothing is asked about an empty field after nothing but spaces was saved, which leaves no note', async (t) => {
  for (const note of ['', 'Oat']) {
    const page = await withTags(t, item('Milk'), withNote('Report', note));
    const person = answering(t);
    for (const [way, go] of Object.entries(waysOut(page))) {
      const message = `${JSON.stringify(note)} ${way}`;
      const answer = hold(t, 'note', ' ');
      await enter(await writeNote(page, 'Report', ' '), { ctrlKey: true });
      // Before the answer, so the field stays open
      noteField(page.li('Report')).value = '';
      await answer();
      assert.equal(noteField(page.li('Report')).value, '', message);
      assert.equal(leave(), 0, message);
      await go();
      assert.deepEqual(person.asked, [], message);
      assert.equal(noteField(page.li('Report')), undefined, message);
      assert.equal(noteButton(page.open('Report')).textContent, 'Add note', message);
    }
  }
});

test('Esc in a changed note only ends the composing,or closes the help, when there is that to do', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  const person = answering(t);
  const field = await writeNote(page, 'Report', '메모');
  field.setSelectionRange(1, 1);
  const same = () => {
    assert.deepEqual(person.asked, []);
    assert.equal(isOpen(page.li('Report')), true);
    assert.equal(noteField(page.li('Report')) === field, true);
    assert.deepEqual(textIn(field), ['메모', 1, 1]);
  };
  assert.equal(press('Escape', { isComposing: true }), 0);
  same();
  focused(field);

  title(page.li('Report')).focus();
  press('?');
  assert.equal(page.byId.help.open, true);
  assert.equal(press('Escape'), 1);
  assert.equal(page.byId.help.open, false);
  same();
  focused(title(page.li('Report')));

  field.focus();
  press('Escape');
  assert.equal(person.asked.length, 1);
});

test('/, n and ? are typed in the field for a note', async (t) => {
  const page = await withTags(t, item('Milk'));
  const field = await writeNote(page, 'Milk');
  for (const key of ['/', 'n', '?']) {
    assert.equal(press(key), 0, key);
    focused(field, key);
    assert.equal(page.byId.help.open, false, key);
  }
});

const CHANGED = 'Somebody else changed this note.';
/** Somebody else changes an item, and the page does not hear of it */
const elsewhere = (name, body) => fetch(`/api/items/${name}`, { method: 'PATCH', body: JSON.stringify(body) });
/** The note that the server has for an item, or undefined when there is none */
const stored = async (name) => (await (await fetch('/api/items', { method: 'GET' })).json()).find((i) => i.id === name).note;
/** The place next to the field with the note of somebody else, or undefined when there is no such place */
const savedIn = (li) => li.children.find((e) => e.className === 'saved');
/** What that place says: its name, and the note when there is one */
const savedText = (li) => savedIn(li)?.children.map((one) => inside(one).map((e) => e.textContent ?? '').join(''));
const MINE = ' Mine\n\n"가" 😀\n';
/** A page where the person wrote MINE as the note of Report, somebody else made `theirs` of it in the meantime, and Save was refused. The cursor is around "ine" */
async function clashing(t, theirs = 'Rye', note = 'Oat') {
  const page = await withTags(t, item('Milk', ['home']), withNote('Report', note));
  const person = answering(t);
  (await writeNote(page, 'Report', MINE)).setSelectionRange(2, 5);
  await elsewhere('Report', { note: theirs });
  await click(noteEnds(page.li('Report'))[0]);
  assert.equal(page.byId.problem.textContent, CHANGED);
  page.asked.length = 0;
  return { page, person };
}

test('a note that somebody else changed is not written over: the page says so, keeps the text in its field to the letter, and shows the saved note under it', async (t) => {
  for (const [note, theirs] of [
    ['Oat', `  Rye\n\n<b>x</b> "${PAGE_A}"\r\n`],
    ['', 'Rye'],
    // The field shows both of these as the same
    ['Oat\r\nTea', 'Oat\nTea'],
    ['Oat', ''],
  ]) {
    for (const way of ['Save', 'keys']) {
      const message = `${JSON.stringify([note, theirs])} ${way}`;
      const page = await withTags(t, item('Milk'), withNote('Report', note));
      const field = await writeNote(page, 'Report', MINE);
      field.setSelectionRange(2, 5);
      await elsewhere('Report', { note: theirs });
      page.asked.length = 0;
      if (way === 'keys') await enter(field, { ctrlKey: true });
      else await click(noteEnds(page.li('Report'))[0]);

      assert.deepEqual(page.asked, [patch('Report', { note: MINE, noteWas: note })], message);
      assert.equal((await stored('Report')) ?? '', theirs, message);
      assert.equal(page.byId.problem.textContent, CHANGED, message);
      const li = page.li('Report');
      assert.deepEqual(textIn(noteField(li)), [MINE, 2, 5], message);
      const name = theirs ? 'Saved note' : 'No saved note';
      assert.deepEqual(savedText(li), theirs ? [name, theirs] : [name], message);
      assert.deepEqual([savedIn(li).attributes.role, savedIn(li).attributes['aria-label']], ['group', `${name} for Report`]);
      // The place that keeps line breaks and spaces, in the style sheet
      if (theirs) assert.equal(savedIn(li).children[1].className, 'note');
      assert.deepEqual(linksIn(li).map((e) => e.href), theirs.includes(PAGE_A) ? [PAGE_A] : []);
      assert.deepEqual(noteEnds(li).map((e) => [e.type, e.textContent, e.attributes['aria-label']]), [
        ['button', 'Save mine', 'Save mine as note for Report'],
        ['button', 'Use saved', 'Use saved note for Report'],
        ['button', 'Cancel', 'Cancel note for Report'],
      ]);
      assert.deepEqual(li.children.slice(1, 4).map((e) => e.className ?? e.tagName), ['TEXTAREA', 'saved', 'row']);
      // Not on the button that would write over the saved note. Without a tabIndex a browser would not put it there
      assert.equal(savedIn(li).tabIndex, -1);
      focused(way === 'keys' ? noteField(li) : savedIn(li), message);
    }
  }
});

test('the note that is sent along is the one that the person began with, also when the list has brought a newer one', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  await writeNote(page, 'Report', MINE);
  await elsewhere('Report', { note: 'Rye' });
  page.asked.length = 0;
  box(page.li('Milk')).on.change();
  await settled();
  // Nothing is said before the note is saved
  assert.deepEqual([page.byId.problem.textContent, savedIn(page.li('Report'))], ['', undefined]);
  await click(noteEnds(page.li('Report'))[0]);
  assert.deepEqual(page.asked.at(-1), patch('Report', { note: MINE, noteWas: 'Oat' }));
  assert.equal(page.byId.problem.textContent, CHANGED);
  assert.deepEqual(savedText(page.li('Report')), ['Saved note', 'Rye']);
});

test('Save mine saves what is in the field over the note that is shown, and the focus is on the button that edits it', async (t) => {
  for (const theirs of ['Rye\r\n', '']) {
    for (const [mine, button] of [[MINE, 'Edit note'], [`${MINE}${theirs}`, 'Edit note'], [' ', 'Add note']]) {
      for (const way of ['press', 'Safari', 'keys']) {
        const message = JSON.stringify([theirs, mine, way]);
        const { page, person } = await clashing(t, theirs);
        // The person can put the two together by hand first
        noteField(page.li('Report')).value = mine;
        const text = noteField(page.li('Report')).value;
        if (way === 'keys') {
          noteField(page.li('Report')).focus();
          await enter(noteField(page.li('Report')), { ctrlKey: true });
        } else await click(noteEnds(page.li('Report'))[0], way === 'Safari');
        assert.deepEqual(page.asked, [patch('Report', { note: text, noteWas: theirs })], message);
        assert.equal(await stored('Report'), text.trim() ? text : undefined, message);
        const li = page.li('Report');
        assert.deepEqual([noteField(li), savedIn(li), noteButton(li).textContent], [undefined, undefined, button], message);
        assert.equal(noteIn(li)?.children[0].textContent, text.trim() ? text : undefined, message);
        focused(noteButton(li), message);
        assert.deepEqual([page.byId.problem.textContent, person.asked, leave()], ['', [], 0], message);
      }
    }
  }
});

test('Use saved closes the field and shows the saved note without a request or a question, and the focus is on the button that edits it', async (t) => {
  for (const [theirs, button] of [['Rye', 'Edit note'], ['', 'Add note']]) {
    for (const safari of [false, true]) {
      const { page, person } = await clashing(t, theirs);
      const before = globalThis.fetch.mock.callCount();
      await click(noteEnds(page.li('Report'))[1], safari);
      assert.equal(globalThis.fetch.mock.callCount(), before);
      const li = page.li('Report');
      assert.equal(isOpen(li), true);
      assert.deepEqual([noteField(li), savedIn(li), noteButton(li).textContent], [undefined, undefined, button]);
      assert.equal(noteIn(li)?.children[0].textContent, theirs || undefined);
      focused(noteButton(li));
      // There is nothing left to choose
      assert.deepEqual([page.byId.problem.textContent, person.asked, leave()], ['', [], 0]);

      // The next time it is an ordinary note again
      const field = await writeNote(page, 'Report');
      assert.equal(field.value, theirs);
      assert.deepEqual(noteEnds(page.li('Report')).map((e) => e.textContent), ['Save', 'Cancel']);
      await enter(field, { ctrlKey: true });
      assert.deepEqual(page.asked, [patch('Report', { note: theirs, noteWas: theirs })]);
    }
  }
});

test('when the note changes once more before Save mine, the newer one is shown and the text is still in the field', async (t) => {
  const { page } = await clashing(t);
  let noteWas = 'Rye';
  for (const theirs of ['Rye and tea', '', 'Tea']) {
    await elsewhere('Report', { note: theirs });
    page.asked.length = 0;
    await click(noteEnds(page.li('Report'))[0]);
    assert.deepEqual(page.asked, [patch('Report', { note: MINE, noteWas })], theirs);
    assert.equal((await stored('Report')) ?? '', theirs);
    assert.equal(page.byId.problem.textContent, CHANGED, theirs);
    const li = page.li('Report');
    assert.deepEqual(savedText(li), theirs ? ['Saved note', theirs] : ['No saved note'], theirs);
    assert.deepEqual(textIn(noteField(li)), [MINE, 2, 5], theirs);
    focused(savedIn(li), theirs);
    noteWas = theirs;
  }
  await click(noteEnds(page.li('Report'))[0]);
  assert.equal(await stored('Report'), MINE);
  assert.equal(noteIn(page.li('Report')).children[0].textContent, MINE);
});

test('both notes, the cursor and the focus stay when the rows are made again', async (t) => {
  const { page, person } = await clashing(t, `Rye ${PAGE_A}`);
  const li = () => page.li('Report');
  const steps = {
    async tick() {
      box(page.li('Milk')).on.change();
      await settled();
    },
    // What is shown is what the person chooses about, so a newer note does not take its place without a word
    async 'a newer note'() {
      await elsewhere('Report', { note: 'Tea' });
      box(page.li('Milk')).on.change();
      await settled();
    },
    search: () => page.type('report'),
    'search again': () => page.type(''),
    sort: () => page.sort(true),
  };
  const places = {
    field: () => noteField(li()),
    'saved note': () => savedIn(li()),
    link: () => linksIn(li())[0],
    'Save mine': () => noteEnds(li())[0],
    'Use saved': () => noteEnds(li())[1],
    Cancel: () => noteEnds(li())[2],
    'search box': () => page.byId.search,
  };
  for (const [step, go] of Object.entries(steps)) {
    for (const [place, get] of Object.entries(places)) {
      const old = noteField(li());
      get().focus();
      await go();
      assert.equal(noteField(li()) === old, false, step);
      focused(get(), `${step}, ${place}`);
      assert.deepEqual(textIn(noteField(li())), [MINE, 2, 5], step);
      assert.deepEqual(savedText(li()), ['Saved note', `Rye ${PAGE_A}`], step);
    }
  }
  assert.deepEqual(person.asked, []);

  // The newer note is not written over either
  await click(noteEnds(li())[0]);
  assert.equal(await stored('Report'), 'Tea');
  assert.deepEqual(savedText(li()), ['Saved note', 'Tea']);
});

test('a note is saved when somebody else changed only the title, the date or the tags of its item', async (t) => {
  for (const [change, now] of [[{ title: 'Report 2' }], [{ due: '9999-01-01' }], [{ tag: 'work' }, { tags: ['work'] }]]) {
    const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
    await writeNote(page, 'Report', MINE);
    await elsewhere('Report', change);
    await click(noteEnds(page.li('Report'))[0]);
    assert.equal(page.byId.problem.textContent, '');
    const found = (await (await fetch('/api/items', { method: 'GET' })).json())[1];
    assert.deepEqual(found, { ...withNote('Report', MINE), ...(now ?? change) });
    const li = page.byId.items.children[1];
    assert.deepEqual([title(li).textContent, noteIn(li).children[0].textContent], [found.title, MINE]);
    focused(noteButton(li));
  }
});

test('before the person has chosen, every way out asks: no leaves both notes as they are, yes leaves the saved one', async (t) => {
  for (const way of ['Cancel', 'Esc', 'title', 'another']) {
    const { page, person } = await clashing(t);
    assert.equal(leave(), 1, way);
    await waysOut(page)[way]();
    assert.equal(person.asked.length, 1, way);
    const li = page.li('Report');
    assert.deepEqual(page.byId.items.children.map(isOpen), [false, true], way);
    assert.deepEqual([textIn(noteField(li)), savedText(li)], [[MINE, 2, 5], ['Saved note', 'Rye']], way);
    focused(noteField(li), way);

    person.yes = true;
    await waysOut(page)[way]();
    assert.equal(person.asked.length, 2, way);
    assert.equal(savedIn(page.li('Report')), undefined, way);
    assert.equal(leave(), 0, way);
    assert.equal(noteIn(page.open('Report')).children[0].textContent, 'Rye', way);
    assert.deepEqual(page.asked, [], way);
  }
});

test('keys that are held down do not write over the note of somebody else', async (t) => {
  const { page } = await clashing(t);
  const field = noteField(page.li('Report'));
  field.focus();
  for (const more of [{ ctrlKey: true }, { metaKey: true }]) assert.equal(await enter(field, { ...more, repeat: true }), 1);
  assert.deepEqual(page.asked, []);
  assert.deepEqual(textIn(noteField(page.li('Report'))), [MINE, 2, 5]);
  assert.equal(await stored('Report'), 'Rye');
});

test('while Save mine is awaited nothing else is chosen, and what is written in the meantime stays in an ordinary field', async (t) => {
  const { page } = await clashing(t);
  const answer = hold(t, 'note');
  await click(noteEnds(page.li('Report'))[0]);
  await click(noteEnds(page.li('Report'))[0]);
  await click(noteEnds(page.li('Report'))[1]);
  assert.deepEqual(savedText(page.li('Report')), ['Saved note', 'Rye']);
  noteField(page.li('Report')).focus();
  noteField(page.li('Report')).value = `${MINE}more`;
  await answer();
  assert.deepEqual(page.asked, [patch('Report', { note: MINE, noteWas: 'Rye' })]);
  const li = page.li('Report');
  assert.equal(savedIn(li), undefined);
  assert.deepEqual(noteEnds(li).map((e) => e.textContent), ['Save', 'Cancel']);
  assert.equal(noteField(li).value, `${MINE}more`);
  focused(noteField(li));

  await enter(noteField(li), { ctrlKey: true });
  assert.deepEqual(page.asked.at(-1), patch('Report', { note: `${MINE}more`, noteWas: MINE }));
  assert.equal(await stored('Report'), `${MINE}more`);
});

test('what the person does while the page asks for the note of somebody else is not undone', async (t) => {
  /** `soon` is done before the note is refused. The answer that the page then waits for is the list */
  const begin = async (soon) => {
    const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
    const person = answering(t);
    await writeNote(page, 'Report', MINE);
    await elsewhere('Report', { note: 'Rye' });
    const answer = hold(t);
    const refuse = hold(t, 'note');
    await click(noteEnds(page.li('Report'))[0]);
    await soon?.(page);
    await refuse();
    assert.equal(savedIn(page.li('Report')), undefined);
    return { page, person, answer };
  };
  // A later refusal keeps its reason, whether it was asked for before or after the page asked for the list, and also when one of the notes is chosen
  const wrongTag = (page) => page.put('Report', ' ');
  let page, person, answer;
  for (const early of [true, false]) {
    ({ page, answer } = await (early ? begin(wrongTag) : begin()));
    if (!early) await wrongTag(page);
    await answer();
    assert.deepEqual(savedText(page.li('Report')), ['Saved note', 'Rye']);
    assert.equal(page.byId.problem.textContent, 'Write something first.', `early: ${early}`);
    await click(noteEnds(page.li('Report'))[1]);
    assert.equal(page.byId.problem.textContent, 'Write something first.', `early: ${early}`);
  }

  // A later change takes the reason away, and makes the list that was asked for out of date
  ({ page, answer } = await begin());
  assert.equal(page.byId.problem.textContent, CHANGED);
  page.byId.search.focus();
  box(page.li('Milk')).on.change();
  await settled();
  await answer();
  assert.equal(box(page.li('Milk')).checked, false);
  assert.deepEqual(savedText(page.li('Report')), ['Saved note', 'Rye']);
  assert.equal(page.byId.problem.textContent, CHANGED);
  focused(page.byId.search);

  // The field was closed and opened again: it has the note that was in the list then
  ({ page, person, answer } = await begin());
  person.yes = true;
  await waysOut(page).Cancel();
  await writeNote(page, 'Report', 'Tea');
  noteEnds(page.li('Report'))[0].focus();
  await answer();
  assert.deepEqual([noteField(page.li('Report')).value, savedIn(page.li('Report'))], ['Tea', undefined]);
  focused(noteEnds(page.li('Report'))[0]);
  await click(noteEnds(page.li('Report'))[0]);
  assert.equal(await stored('Report'), 'Rye');
  assert.deepEqual(savedText(page.li('Report')), ['Saved note', 'Rye']);
});

test('when the list cannot be asked for after the refusal, the text stays in its field and Save tries again', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  (await writeNote(page, 'Report', MINE)).setSelectionRange(2, 5);
  await elsewhere('Report', { note: 'Rye' });
  const server = globalThis.fetch;
  let down = true;
  t.mock.method(globalThis, 'fetch', (path, options) => (down && options.method === 'GET' ? json(500, { error: 'Something went wrong.' })() : server(path, options)));
  await click(noteEnds(page.li('Report'))[0]);
  assert.equal(page.byId.problem.textContent, 'Something went wrong.');
  assert.deepEqual([textIn(noteField(page.li('Report'))), savedIn(page.li('Report'))], [[MINE, 2, 5], undefined]);
  focused(noteEnds(page.li('Report'))[0]);

  down = false;
  await click(noteEnds(page.li('Report'))[0]);
  assert.equal(await stored('Report'), 'Rye');
  assert.equal(page.byId.problem.textContent, CHANGED);
  assert.deepEqual(savedText(page.li('Report')), ['Saved note', 'Rye']);
});

test('the list that was asked for after a refusal does nothing once the person has left the note, however it is answered', async (t) => {
  for (const [name, late] of [['list'], ['error', json(500, { error: 'Something went wrong.' })], ['password', refused]]) {
    for (const chosen of [true, false]) {
      const message = `${name}, chosen: ${chosen}`;
      const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
      const person = answering(t);
      person.yes = true;
      const server = globalThis.fetch;
      await writeNote(page, 'Report', 'Mine');
      await elsewhere('Report', { note: 'Rye' });
      if (late) t.mock.method(globalThis, 'fetch', (path, options) => (options.method === 'GET' ? late() : server(path, options)));
      const answer = hold(t);
      await click(noteEnds(page.li('Report'))[0]);
      await waysOut(page).Cancel();

      // From here on every answer comes at once, before the one that is still awaited
      t.mock.method(globalThis, 'fetch', server);
      await writeNote(page, 'Report', MINE);
      await elsewhere('Report', { note: 'Tea' });
      await click(noteEnds(page.li('Report'))[0]);
      assert.deepEqual(savedText(page.li('Report')), ['Saved note', 'Tea'], message);
      if (chosen) await click(noteEnds(page.li('Report'))[1]);
      await answer();
      const li = page.li('Report');
      assert.equal(page.byId.problem.textContent, chosen ? '' : CHANGED, message);
      assert.notEqual(page.byId.list.hidden, true, message);
      if (chosen) {
        assert.equal(noteIn(li).children[0].textContent, 'Tea', message);
        focused(noteButton(li), message);
      } else {
        assert.deepEqual([noteField(li).value, savedText(li)], [MINE, ['Saved note', 'Tea']], message);
        focused(savedIn(li), message);
      }
    }
  }
});

test('a list that was asked for before the one on the page does not take its place', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  const server = globalThis.fetch;
  await writeNote(page, 'Report', MINE);
  await elsewhere('Report', { note: 'Rye' });
  const answer = hold(t);
  await click(noteEnds(page.li('Report'))[0]);
  // The password is asked for and entered in the meantime, and that brings a newer list
  t.mock.method(globalThis, 'fetch', (path, options) => (path === '/api/login' ? json(200, {})() : server(path, options)));
  await elsewhere('Report', { note: 'Tea' });
  page.byId.login.on.submit({ preventDefault() {} });
  await settled();
  await answer();
  assert.deepEqual(savedText(page.li('Report')), ['Saved note', 'Tea']);
  assert.equal(page.byId.problem.textContent, CHANGED);
  page.asked.length = 0;
  await click(noteEnds(page.li('Report'))[1]);
  assert.equal(noteIn(page.li('Report')).children[0].textContent, 'Tea');
  assert.deepEqual(page.asked, []);
});

test('an item that the search or a tag finds no longer after the refusal stays in the list with both notes and the focus, until the person has chosen and looks for something else', async (t) => {
  const looks = {
    search: [(page) => page.type('oat'), { note: 'Rye' }],
    tag: [(page) => page.press('work'), { note: 'Rye', untag: 'work' }],
  };
  // The answer to something else can bring the new note before the list does
  const between = { nothing() {}, 'another answer': (page) => page.put('Report', 'home') };
  const ends = { 'Save mine': [0, MINE], 'Use saved': [1, 'Rye'], Cancel: [2, 'Rye'] };
  for (const [look, [narrow, theirs]] of Object.entries(looks)) {
    for (const [first, go] of Object.entries(between)) {
      for (const [end, [at, note]] of Object.entries(ends)) {
        const message = [look, first, end].join();
        const page = await withTags(t, item('Milk', ['home', 'work']), withNote('Report', 'Oat', ['work']));
        answering(t).yes = true;
        narrow(page);
        const before = page.titles();
        assert.ok(before.includes('Report'), message);
        const field = await writeNote(page, 'Report', MINE);
        field.setSelectionRange(2, 5);
        await elsewhere('Report', theirs);
        const answer = hold(t);
        await enter(field, { ctrlKey: true });
        await go(page);
        noteField(page.li('Report')).focus();
        await answer();

        const li = page.li('Report');
        assert.deepEqual(page.titles(), before, message);
        assert.equal(page.byId.problem.textContent, CHANGED, message);
        assert.deepEqual([textIn(noteField(li)), savedText(li)], [[MINE, 2, 5], ['Saved note', 'Rye']], message);
        focused(noteField(li), message);

        // The person has not chosen yet
        page.type('rice');
        assert.deepEqual(page.titles(), ['Report'], message);
        assert.deepEqual(savedText(page.li('Report')), ['Saved note', 'Rye'], message);

        await click(noteEnds(page.li('Report'))[at]);
        assert.equal(noteIn(page.li('Report')).children[0].textContent, note, message);
        focused(noteButton(page.li('Report')), message);

        page.type(look === 'search' ? 'oat' : '');
        assert.equal(page.titles().includes('Report'), false, message);
      }
    }
  }
});

test('once the person has chosen, the search and the tags hide the item as before, also while its note is being written again', async (t) => {
  const ends = {
    'Save mine': (page) => click(noteEnds(page.li('Report'))[0]),
    'Use saved': (page) => click(noteEnds(page.li('Report'))[1]),
    Cancel: (page) => click(noteEnds(page.li('Report'))[2]),
    // The field stays open then
    async 'Save mine, and more'(page) {
      const answer = hold(t, 'note');
      await click(noteEnds(page.li('Report'))[0]);
      noteField(page.li('Report')).value += 'more';
      await answer();
    },
  };
  const looks = { search: [(page) => page.type('milk'), (page) => page.type('')], tag: [(page) => page.press('home'), (page) => page.press('home')] };
  for (const [end, choose] of Object.entries(ends)) {
    for (const [look, [narrow, widen]] of Object.entries(looks)) {
      const message = `${end}, ${look}`;
      const { page, person } = await clashing(t);
      person.yes = true;
      await choose(page);
      if (!noteField(page.li('Report'))) await writeNote(page, 'Report');
      assert.equal(savedIn(page.li('Report')), undefined, message);
      noteField(page.li('Report')).value = 'Tea';
      narrow(page);
      assert.deepEqual(page.titles(), ['Milk'], message);
      widen(page);
      assert.equal(noteField(page.li('Report')).value, 'Tea', message);
      await click(noteEnds(page.li('Report'))[0]);
      assert.equal(await stored('Report'), 'Tea', message);
      narrow(page);
      assert.deepEqual(page.titles(), ['Milk'], message);
    }
  }
});

test('both notes are shown also when the person looks for something else before the page has the saved one', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'));
  await writeNote(page, 'Report', MINE);
  await elsewhere('Report', { note: 'Rye' });
  const answer = hold(t);
  await click(noteEnds(page.li('Report'))[0]);
  page.byId.search.focus();
  page.type('milk');
  await answer();
  assert.deepEqual(page.titles(), ['Milk', 'Report']);
  assert.deepEqual([noteField(page.li('Report')).value, savedText(page.li('Report'))], [MINE, ['Saved note', 'Rye']]);
  focused(page.byId.search);
});

test('an item that the search no longer finds goes from the list when it is closed after the choice', async (t) => {
  const page = await withTags(t, item('Milk'), withNote('Report', 'Oat'), withNote('Bread', 'Oat'));
  page.type('oat');
  const field = await writeNote(page, 'Report', MINE);
  await elsewhere('Report', { note: 'Rye' });
  await enter(field, { ctrlKey: true });
  await click(noteEnds(page.li('Report'))[1]);
  assert.deepEqual(page.titles(), ['Report', 'Bread']);
  assert.equal(press('Escape'), 1);
  assert.deepEqual(page.titles(), ['Bread']);
  focused(title(page.li('Bread')));
});

test('the focus stays on the due date when that moves the item to another place',async (t) => {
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
/** Holds back the answers to requests whose body has this key, and this value when that is given, or without a key those to requests for the list, until the function that it gives is called */
function hold(t, key, value) {
  const server = globalThis.fetch;
  let answer;
  const held = new Promise((done) => (answer = done));
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    const got = await server(path, options);
    const body = JSON.parse(options.body ?? '{}');
    if (key ? key in body && (value === undefined || body[key] === value) : options.method === 'GET') await held;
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
const stops = (li) => inside(li).filter((e) => ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(e.tagName));

test('Esc closes the open item from anywhere in it, and the focus is on its title', async (t) => {
  const page = await withTags(t, item('Milk'), { ...item('Report', ['work']), note: `${PAGE_A} and ${PAGE_B}` });
  const all = stops(page.open('Report')).length;
  // Checkbox, title, the two links in the note, Edit note, due date, repeat, Delete, the tag, the new tag and its button
  assert.equal(all, 11);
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
