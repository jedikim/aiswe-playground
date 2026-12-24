import assert from 'node:assert/strict';
import { test } from 'node:test';
import { search } from '../public/search.js';

const items = ['Oat milk', 'Bread', 'Milk', '우유 사기', 'Tea (50%)'].map((title) => ({ title }));
const found = (q) => search(items, q).map((i) => i.title);

test('items with the letters in the title are found in the same order', () => {
  assert.deepEqual(found('milk'), ['Oat milk', 'Milk']);
  assert.deepEqual(found('유 사'), ['우유 사기']);
  assert.deepEqual(found('(50%)'), ['Tea (50%)']);
  assert.deepEqual(found('.*'), []);
});

test('case and the spaces around the letters do not matter', () => {
  assert.deepEqual(found('  MILK '), ['Oat milk', 'Milk']);
});

test('nothing to look for finds everything', () => {
  assert.deepEqual(search(items, ''), items);
  assert.deepEqual(search(items, '  '), items);
});
