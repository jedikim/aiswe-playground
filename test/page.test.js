import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import { setImmediate as settled } from 'node:timers/promises';
import { add, change, remove } from '../src/list.js';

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

/** The elements of public/index.html that page.js looks for */
const elements = () => ({
  login: Object.assign(element(), { hidden: true }),
  password: Object.assign(element(), { value: '' }),
  add: Object.assign(element(), { title: Object.assign(element(), { value: '' }) }),
  problem: element(),
  list: element(),
  search: Object.assign(element(), { value: '' }),
  tags: element(),
  left: element(),
  sorted: Object.assign(element(), { checked: false }),
  items: element(),
  empty: element(),
  theme: element(),
  text: element(),
});

// page.js is loaded once, so the tests share one page. Only the search, password, theme and text size tests load their own
const byId = elements();
const form = byId.add;
globalThis.document = { documentElement: { style: {}, dataset: {} }, getElementById: (id) => byId[id], createElement: element };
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
  globalThis.document = { documentElement: { style: {}, dataset: {} }, getElementById: (id) => byId[id], createElement: element };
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
  globalThis.document = { documentElement: { style: {}, dataset: {} }, getElementById: (id) => byId[id], createElement: element };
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
  globalThis.document = { documentElement: root, getElementById: (id) => byId[id], createElement: element };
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
      if (method === 'PATCH') items = change(items, id, sent);
      if (method === 'DELETE') items = remove(items, id);
      return json(200, items)();
    } catch (e) {
      return json(e.status, { error: e.message })();
    }
  });
  browser();
  globalThis.document = { documentElement: { style: {}, dataset: {} }, getElementById: (id) => byId[id], createElement: element };
  t.after(() => delete globalThis.document);
  await import(`../public/page.js?tags${++tagPages}`);
  await settled();
  const li = (title) => byId.items.children.find((li) => li.children[0].children[1].textContent === title);
  const parts = (title) => li(title).children[3].children;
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
  page.byId.items.children[1].children[2].on.click();
  await settled();
  page.byId.items.children[1].children[2].on.click();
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
  page.li('Milk').children[2].on.click();
  await settled();
  assert.deepEqual(page.titles(), ['Report', 'Desk', 'Bread']);
});

test('a tag is shown as the text it is, never as HTML', async (t) => {
  const page = await withTags(t, item('Milk', ['<b>x</b>']));
  assert.deepEqual(page.tags('Milk'), ['<b>x</b>']);
  assert.deepEqual(page.buttons(), [['<b>x</b>', 'false']]);
  assert.doesNotMatch(await readFile(new URL('../public/page.js', import.meta.url), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML/);
});
