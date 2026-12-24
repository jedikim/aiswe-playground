import assert from 'node:assert/strict';
import { test } from 'node:test';
import { search } from '../public/search.js';
import { search as searchOnServer } from '../src/list.js';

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

test('letters in the note are found too, and the server finds the same items', () => {
  const noted = [...items, { title: 'Call', note: 'Ask for\nOAT flakes' }, { title: 'Rent', note: '우유 값' }, { title: 'Oat bread', note: 'rye' }];
  const titles = (q) => search(noted, q).map((i) => i.title);
  assert.deepEqual(titles(' oat '), ['Oat milk', 'Call', 'Oat bread']);
  assert.deepEqual(titles('FLAKES'), ['Call']);
  assert.deepEqual(titles('우유'), ['우유 사기', 'Rent']);
  // Not from the end of the title into the note, and no word for a note that is not there
  assert.deepEqual(titles('breadrye'), []);
  assert.deepEqual(titles('undefined'), []);
  for (const q of ['', '  ', ' oat ', 'FLAKES', 'for\noat', '우유', 'breadrye', 'undefined', '.*', '(50%)']) assert.deepEqual(search(noted, q), searchOnServer(noted, q), q);
});

test('nothing to look for finds everything', () => {
  assert.deepEqual(search(items, ''), items);
  assert.deepEqual(search(items, '  '), items);
});
