import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lines } from '../src/lines.js';

const items = [
  { title: 'Someday', done: false },
  { title: '우유 🥛', done: false, due: '2026-02-01' },
  { title: 'Bread', done: true, due: '2026-01-15' },
  { title: 'Eggs', done: false, due: '2026-01-02' },
  { title: 'Thrown away', done: false, due: '2026-01-01', deleted: '2026-01-01T00:00:00.000Z' },
  { title: 'Done and thrown away', done: true, deleted: '2026-01-01T00:00:00.000Z' },
];

test('what is left goes by due date, and a title without one starts in the same column', () => {
  assert.deepEqual(lines(items), ['2026-01-02  Eggs', '2026-02-01  우유 🥛', '            Someday']);
});

test('with all, what is done is there too and marked, but not what is in the trash', () => {
  assert.deepEqual(lines(items, { all: true }), ['[ ] 2026-01-02  Eggs', '[x] 2026-01-15  Bread', '[ ] 2026-02-01  우유 🥛', '[ ]             Someday']);
});

test('a title with line breaks stays on one line', () => {
  for (const end of ['\n', '\r\n', '\r', '\v', '\f', '\x85', '\u2028', '\u2029']) {
    assert.deepEqual(lines([{ title: `a${end}b`, done: false }]), ['            a b'], JSON.stringify(end));
  }
});

test('no control character of a title is printed', () => {
  const codes = [...Array(0x20).keys(), ...Array.from({ length: 0x21 }, (_, n) => 0x7f + n)];
  for (const code of codes) {
    const [line] = lines([{ title: `a${String.fromCharCode(code)}b`, done: false }]);
    assert.match(line, /^ {12}a[ \ufffd]b$/, `code ${code}`);
  }
  assert.deepEqual(lines([{ title: '\x1b[31mred\x1b[0m', done: false }]), ['            \ufffd[31mred\ufffd[0m']);
});
