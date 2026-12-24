import { byDue, late, today } from './due.js';
import { action } from './keys.js';
import { left } from './left.js';
import { search } from './search.js';
import { current, other } from './theme.js';

const at = (id) => document.getElementById(id);
const form = at('add');
/** The whole list, as the server last answered */
let items = [];
const device = matchMedia('(prefers-color-scheme: dark)');
/** 'light' or 'dark', or null as long as the person has not chosen */
let chosen = null;
/** Whether the person switched large text on */
let large = false;
try {
  chosen = localStorage.getItem('theme');
  large = localStorage.getItem('text') === 'large';
} catch {
  // A browser that blocks storage still shows the list
}

/** What the server answers. When it refuses, the error has its reason and its status */
async function call(method, path, body) {
  const res = await fetch(path, {
    method,
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const got = await res.json();
  if (!res.ok) throw Object.assign(new Error(got.error), { status: res.status });
  return got;
}

/** Shows the password field instead of everything else, or the other way round */
function lock(on) {
  at('login').hidden = !on;
  form.hidden = on;
  at('list').hidden = on;
}

function row(item) {
  const li = document.createElement('li');
  const label = document.createElement('label');
  const box = document.createElement('input');
  const title = document.createElement('span');
  const due = document.createElement('input');
  const remove = document.createElement('button');
  box.type = 'checkbox';
  box.checked = item.done;
  box.addEventListener('change', () => run('PATCH', `/${item.id}`, { done: box.checked }));
  title.textContent = item.title;
  due.type = 'date';
  due.value = item.due ?? '';
  due.setAttribute('aria-label', `Due date for ${item.title}`);
  due.addEventListener('change', () => run('PATCH', `/${item.id}`, { due: due.value || null }));
  remove.type = 'button';
  remove.textContent = 'Delete';
  remove.setAttribute('aria-label', `Delete ${item.title}`);
  remove.addEventListener('click', () => run('DELETE', `/${item.id}`));
  label.append(box, title);
  li.append(label, due, remove);
  li.classList.toggle('done', item.done);
  const overdue = late(item, today(new Date()));
  li.classList.toggle('late', overdue);
  if (overdue) {
    const mark = document.createElement('strong');
    mark.textContent = 'Overdue';
    label.append(mark);
  }
  return li;
}

/** Shows the items that match what is in the search field, in the order that the checkbox asks for */
function show() {
  const found = search(items, at('search').value);
  at('items').replaceChildren(...(at('sorted').checked ? byDue(found) : found).map(row));
}

/** Shows the list the server answered with, or what went wrong. Asks for the password when the server wants it */
async function run(method, path = '', body) {
  try {
    items = await call(method, `/api/items${path}`, body);
    show();
    at('left').textContent = left(items);
    at('left').hidden = items.length === 0;
    at('empty').hidden = items.length > 0;
    at('problem').textContent = '';
    return true;
  } catch (e) {
    at('problem').textContent = e.message;
    if (e.status === 401) {
      lock(true);
      at('password').focus();
    }
    return false;
  }
}

at('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await call('POST', '/api/login', { password: at('password').value });
  } catch (e) {
    // Without a status it is not the server's own reason, and could quote what was sent
    at('problem').textContent = e.status ? e.message : 'Something went wrong.';
    at('password').focus();
    return;
  }
  at('password').value = '';
  lock(false);
  if (await run('GET')) form.title.focus();
});

/** Puts the chosen theme on the page, or leaves it to the device, and the text size. Each button says what a press switches to */
function paint() {
  document.documentElement.style.colorScheme = chosen ?? '';
  at('theme').textContent = other(current(chosen, device.matches)) === 'dark' ? 'Dark mode' : 'Light mode';
  document.documentElement.dataset.text = large ? 'large' : 'normal';
  at('text').textContent = large ? 'Normal text' : 'Large text';
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await run('POST', '', { title: form.title.value })) form.title.value = '';
  form.title.focus();
});
at('search').addEventListener('input', show);
at('sorted').addEventListener('change', show);
at('theme').addEventListener('click', () => {
  chosen = other(current(chosen, device.matches));
  paint();
  try {
    localStorage.setItem('theme', chosen);
  } catch {
    // Then the choice lasts until the page is closed
  }
});
at('text').addEventListener('click', () => {
  large = !large;
  paint();
  try {
    localStorage.setItem('text', large ? 'large' : 'normal');
  } catch {
    // Then the choice lasts until the page is closed
  }
});
/** What had the focus before the help panel opened */
let before = null;
document.addEventListener('keydown', (e) => {
  const { key, code, ctrlKey, altKey, metaKey, isComposing } = e;
  const { tagName: tag, type } = document.activeElement ?? {};
  const does = action({ key, code, ctrlKey, altKey, metaKey, isComposing, tag, type, helpOpen: at('help').open });
  if (!does) return;
  // While the password is asked for, these boxes are hidden
  if ((does === 'search' && at('list').hidden) || (does === 'add' && form.hidden)) return;
  e.preventDefault();
  if (does === 'search') at('search').focus();
  if (does === 'add') form.title.focus();
  if (does === 'help') {
    before = document.activeElement;
    at('help').showModal();
  }
  if (does === 'close') at('help').close();
});
at('help').addEventListener('close', () => before?.focus());
device.addEventListener('change', paint);
paint();
run('GET');
