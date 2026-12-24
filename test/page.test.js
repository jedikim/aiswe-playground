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

/** The elements of public/index.html that page.js looks for */
const elements = () => ({
  login: Object.assign(element(), { hidden: true }),
  password: Object.assign(element(), { value: '' }),
  add: Object.assign(element(), { title: Object.assign(element(), { value: '' }) }),
  problem: element(),
  list: element(),
  search: Object.assign(element(), { value: '' }),
  left: element(),
  sorted: Object.assign(element(), { checked: false }),
  items: element(),
  empty: element(),
  share: Object.assign(element(), { hidden: true }),
  make: element(),
  made: Object.assign(element(), { hidden: true }),
  link: Object.assign(element(), { value: '' }),
  stop: element(),
  theme: element(),
  text: element(),
});

const json = (status, body) => () => ({ ok: status < 400, status, json: async () => body });
/** What /api/share answers when the app has no password. Only the share link tests answer something else */
const unshared = json(404, { error: 'Nothing here.' });
const HOME = { origin: 'http://localhost:3000', pathname: '/', search: '' };
globalThis.location = HOME;

// page.js is loaded once, so the tests share one page. Only the search, password, share link, theme and text size tests load their own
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
  if (path === '/api/share') return unshared();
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
    if (url === '/api/share') return unshared();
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
const refused = json(401, { error: 'Enter the password first.' });

/** A page of its own, whose server gives these answers one after the other */
async function answered(t,name, ...answers) {
  const byId = elements();
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (path, { method, body }) => {
    if (path === '/api/share') return unshared();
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

/** A page of its own at this address, whose server gives the answer that `server` has for the path. The answers can be changed later */
async function visited(t, name, { search = '', items = json(200, [MILK]), share = json(200, { share: null }) } = {}) {
  const byId = elements();
  const asked = [];
  const server = { '/api/items': items, '/api/share': share, '/api/login': json(200, {}) };
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    asked.push(`${method} ${url}`);
    return server[url.split('?')[0]]();
  });
  browser();
  globalThis.document = { documentElement: { style: {}, dataset: {} }, getElementById: (id) => byId[id], createElement: element };
  globalThis.location = { ...HOME, pathname: '/list', search };
  t.after(() => {
    delete globalThis.document;
    globalThis.location = HOME;
  });
  await import(`../public/page.js?${name}`);
  await settled();
  /** Whether the button that makes a link is seen, and the link if that is seen, which the button that ends it is next to */
  const sees = () => [!byId.share.hidden, !byId.share.hidden && !byId.made.hidden ? byId.link.value : null];
  return { byId, asked, server, sees };
}

test('the button makes a share link of the address of the page, and a new one takes its place', async (t) => {
  const { byId, asked, server, sees } = await visited(t, 'share-make');
  assert.deepEqual(sees(), [true, null]);
  assert.deepEqual(asked, ['GET /api/items', 'GET /api/share']);

  for (const [token, link] of [['one', 'http://localhost:3000/list?share=one'], ['t&w o', 'http://localhost:3000/list?share=t%26w%20o']]) {
    server['/api/share'] = json(200, { share: token });
    byId.make.on.click();
    await settled();
    assert.deepEqual(sees(), [true, link]);
  }
  assert.deepEqual(asked.slice(2), ['POST /api/share', 'POST /api/share']);
});

test('the other button ends the share link, and a new one can be made after it', async (t) => {
  const { byId, asked, server, sees } = await visited(t, 'share-stop', { share: json(200, { share: 'one' }) });
  assert.deepEqual(sees(), [true, 'http://localhost:3000/list?share=one']);
  const focused = t.mock.method(byId.make, 'focus');
  document.activeElement = byId.stop;

  server['/api/share'] = json(200, { share: null });
  byId.stop.on.click();
  await settled();
  assert.deepEqual(asked.slice(2), ['DELETE /api/share']);
  assert.deepEqual(sees(), [true, null]);
  assert.equal(byId.link.value, '');
  // The button that had the focus is gone
  assert.equal(focused.mock.callCount(), 1);

  server['/api/share'] = json(200, { share: 'two' });
  byId.make.on.click();
  await settled();
  assert.deepEqual(asked.slice(3), ['POST /api/share']);
  assert.deepEqual(sees(), [true, 'http://localhost:3000/list?share=two']);
});

test('a link that was ended does not come back when the server answered an earlier question about it late', async (t) => {
  const { byId, asked, server, sees } = await visited(t, 'share-late', { items: refused });
  let share = 'one';
  const waiting = [];
  // Reads or ends the link right away, and answers only when the test says so
  server['/api/share'] = () => {
    if (asked.at(-1) === 'DELETE /api/share') share = null;
    const answer = json(200, { share })();
    return new Promise((resolve) => waiting.push(() => resolve(answer)));
  };
  server['/api/items'] = json(200, [MILK]);
  // Enter pressed twice
  for (let n = 0; n < 2; n++) byId.login.on.submit({ preventDefault() {} });
  await settled();
  waiting.shift()();
  await settled();
  assert.deepEqual(sees(), [true, 'http://localhost:3000/list?share=one']);

  byId.stop.on.click();
  await settled();
  while (waiting.length) {
    // The newest first
    waiting.pop()();
    await settled();
  }
  assert.equal(asked.filter((a) => a === 'DELETE /api/share').length, 1);
  assert.deepEqual(sees(), [true, null]);
  assert.equal(byId.link.value, '');
});

test('when making or ending a link is refused the reason is shown and the link stays, and without the cookie the password is asked for', async (t) => {
  const { byId, server, sees } = await visited(t, 'share-stay', { share: json(200, { share: 'one' }) });
  const press = async (id) => {
    byId.problem.textContent = '';
    byId[id].on.click();
    await settled();
  };
  // The 404 is from a server that was started again without a password
  for (const [answer, reason] of [[json(500, { error: 'Something went wrong.' }), 'Something went wrong.'], [unshared, 'Nothing here.']]) {
    server['/api/share'] = answer;
    for (const id of ['make', 'stop']) {
      await press(id);
      assert.equal(byId.problem.textContent, reason, id);
      assert.deepEqual(sees(), [true, 'http://localhost:3000/list?share=one']);
    }
  }

  server['/api/share'] = refused;
  await press('stop');
  assert.deepEqual(sees(), [false, null]);
  assert.deepEqual([byId.login.hidden, byId.list.hidden, byId.problem.textContent], [false, true, 'Enter the password first.']);
});

test('while a share link is made or ended neither button asks for anything, and both work again after the answer', async (t) => {
  const { byId, asked, server, sees } = await visited(t, 'share-twice', { share: json(200, { share: 'one' }) });
  const waiting = [];
  server['/api/share'] = () => new Promise((resolve) => waiting.push(resolve));
  const press = async (id) => {
    byId[id].on.click();
    await settled();
  };
  const reply = async (status, body) => {
    waiting.shift()(json(status, body)());
    await settled();
  };
  asked.length = 0;

  for (const [id, method] of [['make', 'POST'], ['stop', 'DELETE']]) {
    // Also after an answer that says no
    for (const [status, body] of [[500, { error: 'Something went wrong.' }], [200, { share: id === 'make' ? 'two' : null }]]) {
      await press(id);
      await press('make');
      await press('stop');
      assert.deepEqual(asked.splice(0), [`${method} /api/share`]);
      await reply(status, body);
      assert.equal(byId.problem.textContent, body.error ?? '');
    }
    assert.deepEqual(sees(), [true, id === 'make' ? 'http://localhost:3000/list?share=two' : null]);
  }
  await press('make');
  assert.deepEqual(asked, ['POST /api/share']);
});

test('a share link that was made before is shown', async (t) => {
  const { sees } = await visited(t, 'share-made', { share: json(200, { share: 'one' }) });
  assert.deepEqual(sees(), [true, 'http://localhost:3000/list?share=one']);
});

test('without a password on the server there is no share link and nothing is wrong', async (t) => {
  const { byId, asked, sees } = await visited(t, 'share-none', { share: unshared });
  assert.deepEqual(asked, ['GET /api/items', 'GET /api/share']);
  assert.deepEqual(sees(), [false, null]);
  assert.equal(byId.problem.textContent, '');
  assert.equal(byId.add.hidden, false);
  assert.equal(byId.items.children.length, 1);
});

test('the share link is hidden while the password is asked for, and shown after it', async (t) => {
  const { byId, asked, server, sees } = await visited(t, 'share-lock', { items: refused, share: json(200, { share: 'one' }) });
  const enter = async () => {
    byId.login.on.submit({ preventDefault() {} });
    await settled();
  };
  assert.deepEqual(asked, ['GET /api/items']);
  assert.deepEqual(sees(), [false, null]);

  server['/api/items'] = json(200, [MILK]);
  await enter();
  assert.deepEqual(sees(), [true, 'http://localhost:3000/list?share=one']);

  // The server was started again, so it knows neither the browser nor the link
  server['/api/share'] = refused;
  byId.make.on.click();
  await settled();
  assert.deepEqual(sees(), [false, null]);
  assert.deepEqual([byId.login.hidden, byId.list.hidden, byId.problem.textContent], [false, true, 'Enter the password first.']);

  server['/api/share'] = json(200, { share: null });
  await enter();
  assert.deepEqual(sees(), [true, null]);
  assert.equal(byId.link.value, '');
});

test('a page opened with a share link shows the list and changes nothing', async (t) => {
  const items = [
    { id: 'a', title: '<b>Milk</b>', done: false },
    { id: 'b', title: 'Bread', done: false, due: '2000-01-01' },
    { id: 'c', title: 'Tea', done: true, due: '1999-01-01' },
  ];
  const { byId, asked, sees } = await visited(t, 'share-open', { search: '?share=t%26w%20o', items: json(200, items) });
  const titles = () => byId.items.children.map((li) => li.children[0].children[1].textContent);
  assert.deepEqual(titles(), ['<b>Milk</b>', 'Bread', 'Tea']);
  assert.equal(byId.left.textContent, '2 items left');
  assert.deepEqual([byId.login.hidden, byId.add.hidden, !!byId.list.hidden], [true, true, false]);
  assert.deepEqual(sees(), [false, null]);
  for (const li of byId.items.children) {
    // The label and the due date, and no button
    assert.equal(li.children.length, 2);
    for (const input of [li.children[0].children[0], li.children[1]]) assert.deepEqual([input.disabled, input.on], [true, {}]);
  }
  assert.deepEqual(byId.items.children.map((li) => li.classList.names), [[], ['late'], ['done']]);
  assert.equal(byId.items.children[1].children[0].children[2].textContent, 'Overdue');

  byId.sorted.checked = true;
  byId.sorted.on.change();
  assert.deepEqual(titles(), ['Tea', 'Bread', '<b>Milk</b>']);
  byId.search.value = 'milk';
  byId.search.on.input();
  assert.deepEqual(titles(), ['<b>Milk</b>']);
  assert.deepEqual(asked, ['GET /api/items?share=t%26w%20o']);
});

test('a share link that no longer works says so, and shows neither the list nor the password field', async (t) => {
  for (const [name, search] of [['share-old', '?share=old'], ['share-empty', '?share=']]) {
    const { byId, asked, sees } = await visited(t, name, { search, items: json(401, { error: 'This link no longer works.' }) });
    assert.deepEqual(asked, [`GET /api/items${search}`]);
    assert.equal(byId.problem.textContent, 'This link no longer works.');
    assert.deepEqual([byId.login.hidden, byId.add.hidden, byId.list.hidden], [true, true, true]);
    assert.deepEqual(sees(), [false, null]);
  }
});

let opened = 0;
/** Opens the page as a fresh copy of the module */
async function open(t, stored, dark) {
  const byId = elements();
  const root = { style: {}, dataset: {} };
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    if (url === '/api/share') return unshared();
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
