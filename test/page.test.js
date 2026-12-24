import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import { setImmediate as settled } from 'node:timers/promises';
import { add, change, listed, remove } from '../src/list.js';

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
  focus() {
    document.activeElement = this;
  },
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

const page = (byId, root = { style: {}, dataset: {} }) => ({
  ...element(),
  documentElement: root,
  activeElement: Object.assign(element(), { tagName: 'BODY' }),
  getElementById: (id) => byId[id],
  createElement: (tag) => Object.assign(tag === 'select' ? select() : element(), { tagName: tag.toUpperCase() }),
});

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
  const box = () => byId.items.children[0].children[0].children[0];
  const remove = () => byId.items.children[0].children[3];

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
  byId.items.children[1].children[3].on.click();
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
  byId.items.children[0].children[3].on.click();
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
  assert.deepEqual(await press(byId.items.children[0].children[3], json(200, [BREAD])), ['DELETE /api/items/a']);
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

  const calls = await press(byId.items.children[1].children[3], json(200, [MILK]), json(200, [inTrash({ ...MILK, id: 'c', title: 'Oat milk' })]));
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
  const [label, due] = byId.items.children[1].children;
  assert.deepEqual([label.children[0].checked, due.value], [true, '9999-01-01']);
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
  const tags = byId.items.children[1].children[4].children.slice(0, -1);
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
    await press(byId.items.children[0].children[3], json(200, []), json(200, [inTrash(MILK)]));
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
  const li = (title) => byId.items.children.find((li) => li.children[0].children[1].textContent === title);
  const parts = (title) => li(title).children[4].children;
  return {
    byId,
    asked,
    li,
    titles: () => byId.items.children.map((li) => li.children[0].children[1].textContent),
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
  page.byId.items.children[1].children[3].on.click();
  await settled();
  page.byId.items.children[1].children[3].on.click();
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
  page.li('Milk').children[3].on.click();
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

test('every item has a field that shows how it repeats, and picking sets it or turns it off', async (t) => {
  const page = await withTags(t, item('Milk'), { ...item('Report', null, '9999-01-01'), repeat: 'weekly' });
  for (const [title, value] of [['Milk', ''], ['Report', 'weekly']]) {
    const field = repeat(page.li(title));
    assert.deepEqual([field.tagName, field.value, field.attributes['aria-label']], ['SELECT', value, `Repeat ${title}`]);
    assert.deepEqual(field.children.map((o) => [o.value, o.textContent]), [['', 'No repeat'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']]);
  }
  for (const value of ['daily', 'weekly', 'monthly', '']) {
    page.asked.length = 0;
    await pick(repeat(page.li('Report')), value);
    assert.deepEqual(page.asked, [{ method: 'PATCH', path: '/api/items/Report', body: { repeat: value || null } }]);
    assert.equal(repeat(page.li('Report')).value, value);
  }
});

test('a refused repeat shows the reason of the server, and the field goes back to what is set', async (t) => {
  const page = await withTags(t, item('Milk'), { ...item('Report', null, '9999-01-01'), repeat: 'weekly' });
  await pick(repeat(page.li('Milk')), 'daily');
  assert.equal(page.byId.problem.textContent, 'Set a due date first.');
  assert.equal(repeat(page.li('Milk')).value, '');

  t.mock.method(globalThis, 'fetch', async () => json(500, { error: 'Something went wrong.' })());
  await pick(repeat(page.li('Report')), 'daily');
  assert.equal(repeat(page.li('Report')).value, 'weekly');
});

test('clearing the due date shows that the item no longer repeats', async (t) => {
  const page = await withTags(t, { ...item('Report', null, '9999-01-01'), repeat: 'weekly' });
  await pick(page.li('Report').children[1], '');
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
      const box = page.li(title).children[0].children[0];
      box.checked = true;
      box.on.change();
      await settled();
    }
    assert.deepEqual(page.asked.map(({ body }) => body), [{ done: true, today }, { done: true, today }]);
    assert.deepEqual(
      page.byId.items.children.map((li) => [li.children[0].children[1].textContent, li.children[0].children[0].checked, li.children[1].value, repeat(li).value]),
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
  const due = byId.items.children[0].children[1];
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
