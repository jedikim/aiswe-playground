import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applied, counted, drop, marked, newId, newKey, refusal, reject, rejected, request, store, unmade, waiting } from '../public/waiting.js';
import { add, change, listed, remove } from '../src/list.js';

/** As localStorage, with this in it, and in no order that means anything */
function storage(stored = {}) {
  return {
    stored,
    get length() {
      return Object.keys(stored).length;
    },
    key: (n) => Object.keys(stored).reverse()[n] ?? null,
    getItem: (key) => stored[key] ?? null,
    setItem: (key, value) => (stored[key] = value),
    removeItem: (key) => delete stored[key],
  };
}
const NOW = '2026-12-24T12:00:00.000Z';
const TODAY = '2026-12-24';
const MILK = { id: 'milk', title: 'Milk', done: false };
const BREAD = { id: 'bread', title: 'Bread', done: true, due: '2026-12-31', tags: ['home'] };
const tick = (id, done = true) => ({ kind: 'done', id, title: 'Any', done, today: TODAY });

test('the id for a new item is one that the server takes, and another one every time', () => {
  const ids = Array.from({ length: 100 }, newId);
  assert.equal(new Set(ids).size, 100);
  for (const id of ids) assert.equal(add([], { id, title: 'Milk' }, { id: 'of the server', now: NOW })[0].id, id);
});

test('a title is refused with the reason that the server gives, and only when the server does', () => {
  for (const title of ['', '  ', 'x'.repeat(201), 'x'.repeat(200), ` ${'x'.repeat(200)} `, 'Milk']) {
    let reason = '';
    try {
      add([], { title }, { id: 'a', now: NOW });
    } catch (e) {
      reason = e.message;
    }
    assert.equal(refusal({ kind: 'add', id: 'a', title }), reason, title);
  }
  assert.notEqual(refusal({ kind: 'add', title: '' }), '');
  assert.equal(refusal({ kind: 'delete', id: 'a', title: '' }), '');
});

test('only what the person did is sent', () => {
  assert.deepEqual(request({ kind: 'add', id: 'a', title: 'Milk' }), ['POST', '/api/items', { id: 'a', title: 'Milk' }]);
  assert.deepEqual(request(tick('a')), ['PATCH', '/api/items/a', { done: true, today: TODAY }]);
  assert.deepEqual(request(tick('a', false)), ['PATCH', '/api/items/a', { done: false, today: TODAY }]);
  assert.deepEqual(request({ kind: 'delete', id: 'a', title: 'Milk' }), ['DELETE', '/api/items/a', undefined]);
});

test('the list with the changes made in their order is the one that the server makes of them', () => {
  const eggs = { kind: 'add', id: 'eggs', title: 'Eggs' };
  const gone = (id) => ({ kind: 'delete', id, title: 'Any' });
  for (const changes of [
    [],
    [eggs],
    [eggs, tick('eggs')],
    [eggs, tick('eggs'), tick('eggs', false)],
    [eggs, gone('eggs')],
    // The answer to the first one got lost
    [eggs, eggs, tick('milk')],
    [tick('milk'), tick('bread', false), gone('milk')],
  ]) {
    const before = [MILK, BREAD];
    const server = changes.reduce((items, one) => {
      if (one.kind === 'add') return add(items, one, { now: NOW });
      return one.kind === 'done' ? change(items, one.id, { done: one.done, today: one.today }, {}) : remove(items, one.id, { now: NOW });
    }, before);
    assert.deepEqual(applied(before, changes), listed(server).map(({ created, ...item }) => item));
    assert.deepEqual(before, [MILK, BREAD]);
  }
});

test('a change for an item that is not there is skipped, and the others are made', () => {
  assert.deepEqual(applied([MILK], [tick('other'), { kind: 'delete', id: 'other', title: 'Other' }, tick('milk')]), [{ ...MILK, done: true }]);
  // Somebody else has deleted it
  assert.deepEqual(applied([], [tick('milk')]), []);
});

test('the items with a waiting change are marked, each once', () => {
  assert.deepEqual([...marked([tick('a'), tick('b'), tick('a', false)])], ['a', 'b']);
  assert.equal(marked([]).size, 0);
});

test('the changes are counted, not the items, and none says nothing', () => {
  assert.equal(counted([]), '');
  assert.equal(counted([tick('a')]), '1 change waiting');
  assert.equal(counted([tick('a'), tick('a', false)]), '2 changes waiting');
});

test('changes are read in the order they were made in, each from a key of its own, and taken away one at a time', () => {
  const device = storage({ theme: 'dark', list: '[]' });
  assert.deepEqual(waiting(device), []);
  const changes = Array.from({ length: 12 }, (_, n) => tick(`item${n}`));
  for (const one of changes) store(device, newKey(waiting(device)), one);
  assert.equal(device.length, 14);
  const read = () => waiting(device).map(({ key, ...one }) => one);
  assert.deepEqual(read(), changes);
  drop(device, waiting(device)[1].key);
  assert.deepEqual(read(), changes.toSpliced(1, 1));
  for (const { key } of waiting(device)) drop(device, key);
  assert.deepEqual(device.stored, { theme: 'dark', list: '[]' });
});

test('a change that is stored later than one made after it still comes first', () => {
  const device = storage();
  const [first, second] = [newKey([]), newKey([])];
  store(device, second, tick('b'));
  store(device, first, tick('a'));
  assert.deepEqual(waiting(device).map(({ id }) => id), ['a', 'b']);
});

test('a change comes after the ones that wait, also when the clock was set back, and two tabs never have the same key', (t) => {
  // Of a page that ran before, when the clock was far ahead
  const old = `waiting ${String(Date.now() + 1e12).padStart(16, '0')} x`;
  const device = storage({ [old]: JSON.stringify(tick('old')) });
  // Another tab has read the same at the same time
  const keys = [newKey(waiting(device)), newKey(waiting(device))];
  store(device, keys[0], tick('new'));
  assert.deepEqual(waiting(device).map(({ id }) => id), ['old', 'new']);
  assert.notEqual(keys[0].split(' ')[2], keys[1].split(' ')[2]);
});

test('a full storage throws, and has nothing of the change', () => {
  const device = storage();
  device.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  assert.throws(() => store(device, newKey([]), tick('a')));
  assert.deepEqual(waiting(device), []);
});

test('a refused change is named by what was not made and the title of its item', () => {
  for (const [change, name] of [
    [{ kind: 'add', id: 'a', title: 'Buy milk' }, 'Add "Buy milk" was not made'],
    [{ ...tick('a'), title: 'Buy milk' }, 'Complete "Buy milk" was not made'],
    [{ ...tick('a', false), title: 'Buy milk' }, 'Reopen "Buy milk" was not made'],
    [{ kind: 'delete', id: 'a', title: 'Buy milk' }, 'Delete "Buy milk" was not made'],
  ]) {
    // Also when it was read from the device again
    const device = storage();
    store(device, newKey([]), change);
    reject(device, waiting(device)[0], 'No.');
    for (const one of [change, rejected(device)[0]]) assert.equal(unmade(one), name);
  }
});

test('refused changes are kept with their reason, apart from those that wait, until each is taken away', () => {
  const device = storage({ theme: 'dark' });
  for (const id of ['a', 'b', 'c']) store(device, newKey(waiting(device)), { ...tick(id), title: id });
  const [a, b] = waiting(device);
  // The later one first, and one of them by two tabs
  for (const one of [b, a, a]) reject(device, one, `No ${one.id}.`);
  assert.equal(waiting(device).length, 3);
  for (const { key } of [a, b]) drop(device, key);
  assert.deepEqual(waiting(device).map(({ id }) => id), ['c']);
  assert.deepEqual(rejected(device).map(({ title, error }) => [title, error]), [['a', 'No a.'], ['b', 'No b.']]);
  drop(device, rejected(device)[0].key);
  assert.deepEqual([rejected(device).map(({ title }) => title), waiting(device).length], [['b'], 1]);
});

test('on a full device a refused change makes room for what is kept of it, and for nothing else', () => {
  for (const change of [
    { kind: 'add', id: newId(), title: 'x'.repeat(200) },
    { ...tick(newId()), title: 'Milk' },
    { kind: 'delete', id: newId(), title: 'Milk' },
  ]) {
    const device = storage({ list: '[]' });
    for (const one of [change, tick('next')]) store(device, newKey(waiting(device)), one);
    const size = () => Object.entries(device.stored).reduce((sum, [key, value]) => sum + key.length + value.length, 0);
    const limit = size();
    const { setItem } = device;
    device.setItem = (key, value) => {
      if (size() + key.length + value.length > limit) throw new Error('QuotaExceededError');
      setItem(key, value);
    };
    reject(device, waiting(device)[0], 'Something went wrong.');
    assert.deepEqual([rejected(device).map(({ title }) => title), waiting(device).map(({ id }) => id), device.stored.list], [[change.title], ['next'], '[]'], change.kind);
  }
});
