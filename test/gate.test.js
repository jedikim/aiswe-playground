import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGate } from '../src/gate.js';

const RIGHT = 'made-up horse';
const at = (now, address = 'a') => ({ address, now });
const wrong = (gate, times, when) => {
  for (let n = 0; n < times; n++) assert.throws(() => gate.enter('nope', when), { status: 401 });
};

test('the right password gives a new token each time, and only those are known', () => {
  const gate = createGate(RIGHT);
  const [one, two] = [gate.enter(RIGHT, at(0)), gate.enter(RIGHT, at(0))];
  assert.notEqual(one, two);
  for (const token of [one, two]) {
    assert.equal(gate.knows(token), true);
    assert.equal(token.includes(RIGHT), false);
  }
  for (const token of [undefined, '', 'made-up', RIGHT]) assert.equal(gate.knows(token), false);
  assert.equal(createGate(RIGHT).knows(one), false);
});

test('anything else is a wrong password, also when it is not text', () => {
  for (const tried of ['', 'made-up', `${RIGHT} `, RIGHT.toUpperCase(), undefined, null, 7, [RIGHT], { password: RIGHT }]) {
    assert.throws(() => createGate(RIGHT).enter(tried, at(0)), { status: 401, message: 'Wrong password.' });
  }
});

test('five wrong ones in a row close the gate for a minute, also for the right one', () => {
  const gate = createGate(RIGHT);
  wrong(gate, 5, at(1000));
  for (const now of [1000, 30_000, 60_999]) assert.throws(() => gate.enter(RIGHT, at(now)), { status: 429 });
  assert.equal(gate.knows(gate.enter(RIGHT, at(61_000))), true);
});

test('the minute starts at the fifth wrong one, and after it there are five tries again', () => {
  const gate = createGate(RIGHT);
  wrong(gate, 4, at(0));
  wrong(gate, 1, at(50_000));
  assert.throws(() => gate.enter('nope', at(109_999)), { status: 429 });
  wrong(gate, 5, at(110_000));
  assert.throws(() => gate.enter(RIGHT, at(110_000)), { status: 429 });
});

test('the right one before the fifth starts the count again', () => {
  const gate = createGate(RIGHT);
  for (let n = 0; n < 3; n++) {
    wrong(gate, 4, at(0));
    gate.enter(RIGHT, at(0));
  }
});

test('each address is counted by itself', () => {
  const gate = createGate(RIGHT);
  wrong(gate, 4, at(0, 'a'));
  wrong(gate, 4, at(0, 'b'));
  wrong(gate, 1, at(0, 'a'));
  assert.throws(() => gate.enter(RIGHT, at(0, 'a')), { status: 429 });
  assert.equal(gate.knows(gate.enter(RIGHT, at(0, 'b'))), true);
});

test('asking whether an address has to wait does not count as a try', () => {
  const gate = createGate(RIGHT);
  wrong(gate, 4, at(0));
  for (let n = 0; n < 5; n++) gate.check(at(0));
  wrong(gate, 1, at(0));
  assert.throws(() => gate.check(at(59_999)), { status: 429 });
  gate.check(at(59_999, 'b'));
  gate.check(at(60_000));
});

const ADMIN = 'made-up saddle';

test('with two passwords each lets in, and only who entered the one of the admin is the admin', () => {
  const gate = createGate(RIGHT, ADMIN);
  const [person, admin] = [gate.enter(RIGHT, at(0)), gate.enter(ADMIN, at(0))];
  assert.deepEqual([gate.knows(person), gate.isAdmin(person)], [true, false]);
  assert.deepEqual([gate.knows(admin), gate.isAdmin(admin)], [true, true]);
  for (const token of [undefined, '', 'made-up', ADMIN]) assert.deepEqual([gate.knows(token), gate.isAdmin(token)], [false, false]);
  assert.throws(() => gate.enter('nope', at(0)), { status: 401, message: 'Wrong password.' });
});

test('when both passwords are the same, who enters it is the admin', () => {
  const gate = createGate(RIGHT, RIGHT);
  assert.equal(gate.isAdmin(gate.enter(RIGHT, at(0))), true);
});

test('a password that is not set, or empty, cannot be entered', () => {
  for (const none of [undefined, '']) {
    for (const tried of ['', undefined, null, 'undefined']) {
      assert.throws(() => createGate(none, ADMIN).enter(tried, at(0)), { status: 401 });
      assert.throws(() => createGate(RIGHT, none).enter(tried, at(0)), { status: 401 });
    }
    const [admin, person] = [createGate(none, ADMIN), createGate(RIGHT, none)];
    assert.equal(admin.isAdmin(admin.enter(ADMIN, at(0))), true);
    assert.equal(person.isAdmin(person.enter(RIGHT, at(0))), false);
  }
});

test('when there is an admin, only the password of the admin starts the count again', () => {
  const gate = createGate(RIGHT, ADMIN);
  for (let n = 0; n < 3; n++) {
    wrong(gate, 4, at(0));
    gate.enter(ADMIN, at(0));
  }
  wrong(gate, 4, at(0));
  gate.enter(RIGHT, at(0));
  wrong(gate, 1, at(0));
  for (const password of [RIGHT, ADMIN]) assert.throws(() => gate.enter(password, at(59_999)), { status: 429 });
  assert.equal(gate.isAdmin(gate.enter(ADMIN, at(60_000))), true);
});

test('who is in stays in while the address has to wait', () => {
  const gate = createGate(RIGHT);
  const token = gate.enter(RIGHT, at(0));
  wrong(gate, 5, at(0));
  assert.equal(gate.knows(token), true);
});
