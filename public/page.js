import { left } from './left.js';
import { search } from './search.js';

const at = (id) => document.getElementById(id);
const form = document.querySelector('form');
/** The whole list, as the server last answered */
let items = [];

async function call(method, path = '', body) {
  const res = await fetch(`/api/items${path}`, {
    method,
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const got = await res.json();
  if (!res.ok) throw new Error(got.error);
  return got;
}

function row(item) {
  const li = document.createElement('li');
  const label = document.createElement('label');
  const box = document.createElement('input');
  const title = document.createElement('span');
  const remove = document.createElement('button');
  box.type = 'checkbox';
  box.checked = item.done;
  box.addEventListener('change', () => run('PATCH', `/${item.id}`, { done: box.checked }));
  title.textContent = item.title;
  remove.type = 'button';
  remove.textContent = 'Delete';
  remove.setAttribute('aria-label', `Delete ${item.title}`);
  remove.addEventListener('click', () => run('DELETE', `/${item.id}`));
  label.append(box, title);
  li.append(label, remove);
  li.classList.toggle('done', item.done);
  return li;
}

/** Shows the items that match what is in the search field */
function show() {
  at('items').replaceChildren(...search(items, at('search').value).map(row));
}

/** Shows the list the server answered with, or what went wrong */
async function run(...request) {
  try {
    items = await call(...request);
    show();
    at('left').textContent = left(items);
    at('left').hidden = items.length === 0;
    at('empty').hidden = items.length > 0;
    at('problem').textContent = '';
    return true;
  } catch (e) {
    at('problem').textContent = e.message;
    return false;
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await run('POST', '', { title: form.title.value })) form.title.value = '';
  form.title.focus();
});
at('search').addEventListener('input', show);
run('GET');
