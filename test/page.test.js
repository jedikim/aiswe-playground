import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as settled } from 'node:timers/promises';

// Just enough of a browser to run public/page.js
const element = () => ({
  children: [],
  on: {},
  classList: { toggle() {} },
  setAttribute() {},
  focus() {},
  append(...children) {
    this.children.push(...children);
  },
  replaceChildren(...children) {
    this.children = children;
  },
  addEventListener(name, f) {
    this.on[name] = f;
  },
});

test('what is left follows adding, ticking, unticking and deleting', async (t) => {
  const byId = { items: element(), left: element(), empty: element(), problem: element() };
  const form = Object.assign(element(), { title: Object.assign(element(), { value: '' }) });
  let answer = [];
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (_, { method }) => {
    asked.push(method);
    return { ok: true, json: async () => answer };
  });
  globalThis.document = { getElementById: (id) => byId[id], querySelector: () => form, createElement: element };
  t.after(() => delete globalThis.document);
  const shows = async (text, hidden) => {
    await settled();
    assert.equal(byId.left.textContent, text);
    assert.equal(byId.left.hidden, hidden);
  };
  const box = () => byId.items.children[0].children[0].children[0];
  const remove = () => byId.items.children[0].children[1];

  await import('../public/page.js');
  await shows('', true);

  answer = [{ id: 'a', title: 'Milk', done: false }];
  form.on.submit({ preventDefault() {} });
  await shows('1 item left', false);

  answer = [{ id: 'a', title: 'Milk', done: true }];
  box().on.change();
  await shows('All done', false);

  answer = [{ id: 'a', title: 'Milk', done: false }];
  box().on.change();
  await shows('1 item left', false);

  answer = [];
  remove().on.click();
  await shows('', true);
  assert.deepEqual(asked, ['GET', 'POST', 'PATCH', 'PATCH', 'DELETE']);
});
