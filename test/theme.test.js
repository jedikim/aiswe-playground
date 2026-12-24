import assert from 'node:assert/strict';
import { test } from 'node:test';
import { current, other } from '../public/theme.js';

test('without a choice the theme is the one of the device', () => {
  assert.equal(current(null, false), 'light');
  assert.equal(current(null, true), 'dark');
});

test('a choice wins over the device', () => {
  assert.equal(current('light', true), 'light');
  assert.equal(current('dark', false), 'dark');
});

test('a stored value that is no theme counts as no choice', () => {
  assert.equal(current('blue', false), 'light');
  assert.equal(current('blue', true), 'dark');
});

test('the other theme is the opposite one', () => {
  assert.equal(other('light'), 'dark');
  assert.equal(other('dark'), 'light');
});
