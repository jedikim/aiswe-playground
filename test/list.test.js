import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add, change, ListError, LONGEST, remove, search } from '../src/list.js';

const made = (id) => ({ id, now: '2026-01-02T03:04:05.000Z' });
const two = add(add([], { title: 'Milk' }, made('a')), { title: 'Bread' }, made('b'));

test('a new item goes last, without the spaces around it', () => {
  const items = add(two, { title: '  Eggs ' }, made('c'));
  assert.deepEqual(items.at(-1), { id: 'c', title: 'Eggs', done: false, created: '2026-01-02T03:04:05.000Z' });
  assert.equal(two.length, 2);
});

test('an empty or too long title is refused', () => {
  for (const title of ['', '   ', undefined, 7, 'x'.repeat(LONGEST + 1)]) assert.throws(() => add([], { title }, made('a')), { status: 400 });
  assert.equal(add([], { title: 'x'.repeat(LONGEST) }, made('a')).length, 1);
});

test('one item can be ticked or renamed', () => {
  assert.deepEqual(change(two, 'b', { done: true }).map((i) => i.done), [false, true]);
  assert.deepEqual(change(two, 'a', { title: 'Oat milk' }).map((i) => i.title), ['Oat milk', 'Bread']);
  assert.throws(() => change(two, 'a', { title: ' ' }), { status: 400 });
});

test('one item can be given a due date, and the rest stays as it is', () => {
  const dated = change(two, 'b', { due: '2026-12-31' });
  assert.deepEqual(dated, [two[0], { ...two[1], due: '2026-12-31' }]);
  assert.equal(change(two, 'a', { due: '2028-02-29' })[0].due, '2028-02-29');
  assert.deepEqual(change(dated, 'b', { title: 'Rye', done: true })[1], { ...two[1], title: 'Rye', done: true, due: '2026-12-31' });
});

test('a due date can be taken away, also when there is none', () => {
  const dated = change(two, 'b', { due: '2026-12-31' });
  assert.deepEqual(change(dated, 'b', { due: null }), two);
  assert.deepEqual(change(two, 'b', { due: null }), two);
});

test('a due date that is not a real day is refused', () => {
  const dated = change(two, 'a', { due: '2026-12-31' });
  const before = structuredClone(dated);
  for (const due of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-01-00', '2026-1-5', '2026-12-31T00:00', '2026-12-31\n', '내일', '', 7, false, ['2026-12-31']]) {
    assert.throws(() => change(dated, 'a', { due }), { name: 'Error', constructor: ListError, status: 400 }, String(due));
  }
  assert.deepEqual(dated, before);
});

test('one item can be deleted, and only once', () => {
  const left = remove(two, 'a');
  assert.deepEqual(left.map((i) => i.id), ['b']);
  assert.throws(() => remove(left, 'a'), { status: 404 });
});

test('a search keeps the items with these letters in the title, in their order', () => {
  const items = ['Oat milk', 'Bread', 'Milk (50%)', '우유 사기'].reduce((all, title, n) => add(all, { title }, made(String(n))), []);
  const found = (q) => search(items, q).map((i) => i.title);
  assert.deepEqual(found('milk'), ['Oat milk', 'Milk (50%)']);
  assert.deepEqual(found('  BREAD '), ['Bread']);
  assert.deepEqual(found('유 사'), ['우유 사기']);
  assert.deepEqual(found('(50%)'), ['Milk (50%)']);
  assert.deepEqual(found('.*'), []);
});

test('a search for nothing gives the whole list', () => {
  for (const q of ['', '   ', undefined, null, 7]) assert.deepEqual(search(two, q), two);
});
