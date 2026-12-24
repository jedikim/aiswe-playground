import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add, change, LONGEST, remove } from '../src/list.js';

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

test('one item can be deleted, and only once', () => {
  const left = remove(two, 'a');
  assert.deepEqual(left.map((i) => i.id), ['b']);
  assert.throws(() => remove(left, 'a'), { status: 404 });
});
