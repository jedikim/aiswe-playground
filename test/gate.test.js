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

test('only the newest share token works, and before the first there is none', () => {
  const gate = createGate(RIGHT);
  assert.equal(gate.share(), null);
  for (const token of [undefined, null, '', 'null', RIGHT]) assert.equal(gate.isShare(token), false);
  const old = gate.newShare();
  assert.equal(gate.share(), old);
  assert.equal(gate.isShare(old), true);
  const made = gate.newShare();
  assert.notEqual(made, old);
  assert.equal(gate.share(), made);
  assert.equal(gate.isShare(made), true);
  for (const token of [old, undefined, null, '', made.slice(1), RIGHT]) assert.equal(gate.isShare(token), false);
  assert.equal(createGate(RIGHT).isShare(made), false);
});

test('after the end of sharing no share token works, and a new one does not bring the old one back', () => {
  const gate = createGate(RIGHT);
  const token = gate.enter(RIGHT, at(0));
  assert.equal(gate.endShare(), null);
  const old = gate.newShare();
  for (let n = 0; n < 2; n++) {
    assert.equal(gate.endShare(), null);
    assert.equal(gate.share(), null);
    for (const tried of [old, undefined, null, '', 'null']) assert.equal(gate.isShare(tried), false);
  }
  const made = gate.newShare();
  assert.notEqual(made, old);
  assert.deepEqual([gate.isShare(made), gate.isShare(old)], [true, false]);
  assert.equal(gate.knows(token), true);
});

test('a share token is as long as the one for who is in, and neither is taken for the other', () => {
  const gate = createGate(RIGHT);
  const [token, share] = [gate.enter(RIGHT, at(0)), gate.newShare()];
  assert.equal(Buffer.from(share, 'base64url').length, 32);
  assert.equal(share.length, token.length);
  assert.equal(gate.knows(share), false);
  assert.equal(gate.isShare(token), false);
  gate.newShare();
  assert.equal(gate.knows(token), true);
});

test('who is in stays in while the address has to wait', () => {
  const gate = createGate(RIGHT);
  const token = gate.enter(RIGHT, at(0));
  wrong(gate, 5, at(0));
  assert.equal(gate.knows(token), true);
});
