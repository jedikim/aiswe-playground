import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tagged, used } from '../public/tags.js';

const items = [
  { title: 'Report', tags: ['Work', 'urgent'] },
  { title: 'Milk' },
  { title: 'Desk', tags: ['home', 'work'] },
  { title: 'Bills', tags: ['Urgent', 'Home', 'WORK'] },
];
const found = (...tags) => tagged(items, tags).map((i) => i.title);

test('only items with every one of the tags are found, in the same order', () => {
  assert.deepEqual(found('work'), ['Report', 'Desk', 'Bills']);
  assert.deepEqual(found('work', 'urgent'), ['Report', 'Bills']);
  assert.deepEqual(found('work', 'urgent', 'home'), ['Bills']);
  assert.deepEqual(found('wor'), []);
});

test('case does not matter when looking for a tag', () => {
  assert.deepEqual(found('URGENT'), ['Report', 'Bills']);
});

test('no tags to look for finds everything', () => {
  assert.deepEqual(tagged(items, []), items);
});

test('every tag in use is there once, as the list has it first', () => {
  assert.deepEqual(used(items), ['Work', 'urgent', 'home']);
  assert.deepEqual(used([{ title: 'Milk' }]), []);
  assert.deepEqual(used([]), []);
});
