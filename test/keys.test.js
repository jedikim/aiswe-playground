import assert from 'node:assert/strict';
import { test } from 'node:test';
import { action } from '../public/keys.js';

const SLASH = { key: '/', code: 'Slash' };
const N = { key: 'n', code: 'KeyN' };
const QUESTION = { key: '?', code: 'Slash', shiftKey: true };
const ESCAPE = { key: 'Escape', code: 'Escape' };
const KOREAN = [{ key: 'ㅜ', code: 'KeyN' }, { key: 'Process', code: 'KeyN' }];
const ALL = [SLASH, N, QUESTION, ESCAPE, ...KOREAN];

/** No key means anything in this state, whether the help is open or not and the focus is in the open item or not */
const nothing = (state) => {
  for (const press of ALL) {
    for (const helpOpen of [false, true]) {
      for (const inItem of [false, true]) assert.equal(action({ ...press, helpOpen, inItem, ...state }), null, `${press.key} ${JSON.stringify({ inItem, ...state })}`);
    }
  }
};

test('each key has its action, with and without shift', () => {
  for (const shiftKey of [false, true]) {
    assert.equal(action({ ...SLASH, shiftKey }), 'search');
    assert.equal(action({ ...N, shiftKey }), 'add');
    assert.equal(action({ ...QUESTION, shiftKey }), 'help');
  }
  assert.equal(action({ key: 'N', code: 'KeyN', shiftKey: true }), 'add');
  assert.equal(action({ key: 'a', code: 'KeyA' }), null);
  assert.equal(action({ key: 'Enter', code: 'Enter' }), null);
});

test('n is recognised with Korean input', () => {
  for (const press of KOREAN) assert.equal(action(press), 'add', press.key);
  assert.equal(action({ key: 'ㅁ', code: 'KeyA' }), null);
  assert.equal(action({ key: 'Process', code: 'KeyA' }), null);
});

test('on another keyboard layout the letter counts, not the place of the key', () => {
  assert.equal(action({ key: 'n', code: 'KeyL' }), 'add');
  for (const key of ['b', 'B', 'é']) assert.equal(action({ key, code: 'KeyN' }), null, key);
});

test('with Ctrl, Alt or Cmd no key means anything', () => {
  for (const flag of ['ctrlKey', 'altKey', 'metaKey']) nothing({ [flag]: true });
});

test('while an input method is composing no key means anything', () => {
  nothing({ isComposing: true });
});

test('while somebody is typing no key means anything', () => {
  const fields = [undefined, '', 'text', 'search', 'password', 'date'].map((type) => ({ tag: 'INPUT', type }));
  for (const field of [...fields, { tag: 'TEXTAREA', type: 'textarea' }, { tag: 'SELECT', type: 'select-one' }]) {
    for (const press of [SLASH, N, QUESTION, ...KOREAN]) assert.equal(action({ ...press, ...field }), null, `${press.key} ${JSON.stringify(field)}`);
  }
});

test('a checkbox, a button or the body with the focus is not typing', () => {
  for (const focus of [{ tag: 'INPUT', type: 'checkbox' }, { tag: 'BUTTON', type: 'button' }, { tag: 'BODY' }]) {
    assert.deepEqual([SLASH, N, QUESTION].map((press) => action({ ...press, ...focus })), ['search', 'add', 'help'], focus.tag);
  }
});

test('Escape closes the help only while it is open, and then no other key means anything', () => {
  assert.equal(action({ ...ESCAPE, helpOpen: true }), 'close');
  assert.equal(action({ ...ESCAPE, helpOpen: false }), null);
  for (const press of [SLASH, N, QUESTION, ...KOREAN]) assert.equal(action({ ...press, helpOpen: true }), null, press.key);
});

test('Escape closes the open item from anywhere in it, also from its fields, but the help goes first', () => {
  for (const focus of [{ tag: 'BUTTON', type: 'button' }, { tag: 'INPUT', type: 'checkbox' }, { tag: 'INPUT', type: 'date' }, { tag: 'INPUT', type: 'text' }, { tag: 'SELECT', type: 'select-one' }]) {
    assert.equal(action({ ...ESCAPE, ...focus, inItem: true }), 'fold', focus.type);
    assert.equal(action({ ...ESCAPE, ...focus, inItem: false }), null, focus.type);
    assert.equal(action({ ...ESCAPE, ...focus, inItem: true, helpOpen: true }), 'close', focus.type);
  }
});

test('Escape stops selecting from anywhere, also from the item that was open, but not while composing, and the help goes first', () => {
  for (const focus of [{ tag: 'BODY' }, { tag: 'BUTTON', type: 'button' }, { tag: 'INPUT', type: 'checkbox' }, { tag: 'INPUT', type: 'search' }]) {
    for (const inItem of [false, true]) {
      const press = { ...ESCAPE, ...focus, inItem, selecting: true };
      assert.equal(action(press), 'unselect', focus.type);
      assert.equal(action({ ...press, helpOpen: true }), 'close', focus.type);
    }
  }
  for (const flag of ['isComposing', 'ctrlKey', 'altKey', 'metaKey']) nothing({ selecting: true, [flag]: true });
  assert.deepEqual([SLASH, N, QUESTION].map((press) => action({ ...press, selecting: true })), ['search', 'add', 'help']);
});

test('in the open item the other keys mean what they mean elsewhere', () => {
  for (const focus of [{ tag: 'BUTTON', type: 'button' }, { tag: 'INPUT', type: 'checkbox' }]) {
    assert.deepEqual([SLASH, N, QUESTION].map((press) => action({ ...press, ...focus, inItem: true })), ['search', 'add', 'help'], focus.type);
  }
  for (const focus of [{ tag: 'INPUT', type: 'date' }, { tag: 'INPUT', type: 'text' }, { tag: 'SELECT', type: 'select-one' }]) {
    for (const press of [SLASH, N, QUESTION, ...KOREAN]) assert.equal(action({ ...press, ...focus, inItem: true }), null, `${press.key} ${focus.type}`);
  }
});
