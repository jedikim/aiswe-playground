import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fits } from '../public/fit.js';

test('all tags are shown when they fit, without room for the mark', () => {
  assert.equal(fits(110, [30, 30, 30], 10, 25), 3);
  assert.equal(fits(30, [30], 10, 25), 1);
});

test('when not all tags fit, as many are shown as fit together with the mark', () => {
  // 30 + 10 + 30 + 10 + 25
  assert.equal(fits(105, [30, 30, 30], 10, 25), 2);
  assert.equal(fits(104, [30, 30, 30], 10, 25), 1);
  assert.equal(fits(65, [30, 30, 30], 10, 25), 1);
});

test('a short tag after one that does not fit is not shown in its place', () => {
  assert.equal(fits(100, [30, 200, 5], 10, 25), 1);
});

test('no tag is shown when the first one does not fit together with the mark', () => {
  assert.equal(fits(64, [30, 30, 30], 10, 25), 0);
  assert.equal(fits(29, [30], 10, 25), 0);
  assert.equal(fits(-5, [30, 30], 10, 25), 0);
});

test('without tags there is nothing to show', () => {
  for (const room of [100, 0, -50]) assert.equal(fits(room, [], 10, 25), 0);
});
