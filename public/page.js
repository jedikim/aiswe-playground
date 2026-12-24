import { byDue, late, today } from './due.js';
import { left } from './left.js';
import { search } from './search.js';
import { current, other } from './theme.js';

const at = (id) => document.getElementById(id);
const form = at('add');
/** The whole list, as the server last answered */
let items = [];
/** The token of the share link this page was opened with, or null. With one the list can only be looked at */
const shared = new URLSearchParams(location.search).get('share');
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
  // Only offer brings it back, when the server has said what the link is now
  at('share').hidden = true;
}

function row(item) {
  const li = document.createElement('li');
  const label = document.createElement('label');
  const box = document.createElement('input');
  const title = document.createElement('span');
  const due = document.createElement('input');
  box.type = 'checkbox';
  box.checked = item.done;
  title.textContent = item.title;
  due.type = 'date';
  due.value = item.due ?? '';
  due.setAttribute('aria-label', `Due date for ${item.title}`);
  label.append(box, title);
  li.append(label, due);
  if (shared === null) {
    const remove = document.createElement('button');
    box.addEventListener('change', () => run('PATCH', `/${item.id}`, { done: box.checked }));
    due.addEventListener('change', () => run('PATCH', `/${item.id}`, { due: due.value || null }));
    remove.type = 'button';
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete ${item.title}`);
    remove.addEventListener('click', () => run('DELETE', `/${item.id}`));
    li.append(remove);
  } else {
    box.disabled = true;
    due.disabled = true;
  }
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

/** Shows what went wrong. Asks for the password when the server wants it, or hides the list when it is the share link that no longer works */
function failed(e) {
  at('problem').textContent = e.message;
  if (e.status !== 401) return;
  if (shared !== null) {
    at('list').hidden = true;
    return;
  }
  lock(true);
  at('password').focus();
}

/** Shows the list the server answered with, or what went wrong */
async function run(method, path = '', body) {
  try {
    items = await call(method, `/api/items${path}${shared === null ? '' : `?share=${encodeURIComponent(shared)}`}`, body);
    show();
    at('left').textContent = left(items);
    at('left').hidden = items.length === 0;
    at('empty').hidden = items.length > 0;
    at('problem').textContent = '';
    return true;
  } catch (e) {
    failed(e);
    return false;
  }
}

/** Done when everything that was asked about the share link so far is answered */
let answered = Promise.resolve();
/**
 * Shows the button that makes a share link, and the link if there is one. GET asks for the link of now, POST for a new one, DELETE for none.
 * Asks only after the answer before: two could arrive the wrong way round, and leave a link that was cut on the page
 */
const offer = (method) => (answered = answered.then(() => ask(method)));
async function ask(method) {
  try {
    const { share } = await call(method, '/api/share');
    // The button that was pressed goes away, and would take the focus with it
    if (share === null && document.activeElement === at('stop')) at('make').focus();
    at('link').value = share === null ? '' : `${location.origin}${location.pathname}?share=${encodeURIComponent(share)}`;
    at('made').hidden = share === null;
    at('share').hidden = false;
    at('problem').textContent = '';
  } catch (e) {
    // Without a password on the server there is nothing to share, and nothing wrong as long as nobody pressed a button
    if (method !== 'GET' || e.status !== 404) failed(e);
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
  if (!(await run('GET'))) return;
  form.title.focus();
  offer('GET');
});
/** Whether the server is making or ending a share link */
let sharing = false;
/** Makes or ends the share link. A press before the answer does nothing */
async function reshare(method) {
  // The buttons are not disabled instead: that takes the focus off them
  if (sharing) return;
  sharing = true;
  try {
    await offer(method);
  } finally {
    sharing = false;
  }
}
at('make').addEventListener('click', () => reshare('POST'));
at('stop').addEventListener('click', () => reshare('DELETE'));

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
device.addEventListener('change', paint);
paint();
form.hidden = shared !== null;
run('GET').then((shown) => {
  if (shown && shared === null) offer('GET');
});
