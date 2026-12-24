import assert from 'node:assert/strict';
import { test } from 'node:test';
import { left } from '../public/left.js';

const items = (...done) => done.map((d) => ({ done: d }));

test('an empty list says nothing', () => assert.equal(left([]), ''));

test('one item left is singular, also next to done ones', () => {
  assert.equal(left(items(false)), '1 item left');
  assert.equal(left(items(true, false, true)), '1 item left');
});

test('several items left are counted without the done ones', () => {
  assert.equal(left(items(false, true, false, false)), '3 items left');
});

test('a list with everything done says so', () => {
  assert.equal(left(items(true)), 'All done');
  assert.equal(left(items(true, true)), 'All done');
});
