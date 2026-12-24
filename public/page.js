import { byDue, late, today, written } from './due.js';
import { fits } from './fit.js';
import { action } from './keys.js';
import { left } from './left.js';
import { search } from './search.js';
import { tagged, used } from './tags.js';
import { current, other } from './theme.js';

const at = (id) => document.getElementById(id);
const form = at('add');
/** The whole list, as the server last answered */
let items = [];
/** The tags that the person picked to filter by, in lower case */
let picked = [];
/** The id of the item that shows its fields, or null */
let opened = null;
/** Whether the person is selecting items. All rows are closed then, and `opened` waits for the end */
let selecting = false;
/** How many times the selecting began, so that an answer from before the last time can be told apart */
let round = 0;
/** The ids of the selected items, which are all on the page */
const selected = new Set();
/** The tag that was being typed in the open item when the selecting began */
let unfinished = '';
/** What can have the focus in the list, in its order: the element, the id of its item and the name of the part of the item it is */
let parts = [];
/** The lines under the titles of closed items: the line, what always stays in it, all the tags, and the mark that counts the ones that do not fit */
let lines = [];
/** How an item can repeat, and what the page calls it */
const REPEATS = { '': 'No repeat', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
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

/** The largest file that the server takes: 5 MB, in bytes */
const LARGEST_FILE = 5 * 1024 * 1024;

/** What the server answers. A file is sent as it is, anything else as JSON. When the server refuses, the error has its reason and its status */
async function call(method, path, body) {
  const file = body instanceof File;
  const type = file && /\.csv$/i.test(body.name) ? 'text/csv' : 'application/json';
  const res = await fetch(path, {
    method,
    ...(body ? { headers: { 'content-type': type }, body: file ? body : JSON.stringify(body) } : {}),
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
  tally();
  if (on) unfold(false);
  // What is hidden has no width, so what was measured in the meantime is wrong
  else fit();
}

/** Remembers an element of a row, so that the focus finds its way back when the row is made again */
function part(item, name, element) {
  parts.push({ id: item.id, name, element });
}

/** The part of an item with this name, or undefined when it is not on the page */
const partOf = (id, name) => parts.find((p) => p.id === id && p.name === name);

/** Whether a part is the one that every row has once: its title, or its checkbox while selecting */
const isMain = ({ name }) => name === 'title' || name === 'select';

/** Puts the focus on what is now in the place of a part that had it. `old` is what `parts` was then */
function refocus(from, old) {
  const same = parts.filter((p) => p.id === from.id);
  // After the last tag comes the field for a new one, so that is what takes the place of its button
  const there = same.find((p) => p.name === from.name) ?? same[old.filter((p) => p.id === from.id).indexOf(from)];
  const ids = old.filter(isMain).map((p) => p.id);
  const place = ids.indexOf(from.id);
  // The item itself when it is closed now, or else the next one, or else the one before
  const near = [...ids.slice(place), ...ids.slice(0, place).reverse()];
  const main = near.map((id) => parts.find((p) => p.id === id && isMain(p))).find(Boolean);
  ((there ?? main)?.element ?? form.title).focus();
}

/** The tags of an item, each with a button that takes it off, and the field that puts on one more */
function tagsOf(item) {
  const all = document.createElement('div');
  const add = document.createElement('form');
  const field = document.createElement('input');
  const button = document.createElement('button');
  all.className = 'tags';
  for (const tag of item.tags ?? []) {
    const one = document.createElement('div');
    const text = document.createElement('span');
    const off = document.createElement('button');
    one.className = 'tag';
    text.textContent = tag;
    off.type = 'button';
    off.textContent = '×';
    off.setAttribute('aria-label', `Take tag ${tag} off ${item.title}`);
    off.addEventListener('click', () => {
      // Safari does not move the focus to a button that is clicked
      off.focus();
      run('PATCH', `/api/items/${item.id}`, { untag: tag });
    });
    part(item, `tag ${tag}`, off);
    one.append(text, off);
    all.append(one);
  }
  add.className = 'row';
  field.maxLength = 30;
  field.autocomplete = 'off';
  field.setAttribute('aria-label', `New tag for ${item.title}`);
  button.type = 'submit';
  button.textContent = 'Add tag';
  button.setAttribute('aria-label', `Add tag to ${item.title}`);
  add.addEventListener('submit', async (e) => {
    e.preventDefault();
    // Not on the field: it was the button that was clicked, in Safari
    if (document.activeElement !== field) button.focus();
    const tag = field.value;
    if (!(await run('PATCH', `/api/items/${item.id}`, { tag }))) return;
    const next = partOf(item.id, 'new tag')?.element;
    // The person can already have typed another one
    if (next?.value === tag) next.value = '';
    // While selecting it waits here instead, but it can be that of another item
    if (opened === item.id && unfinished === tag) unfinished = '';
    // After a press on the button the next tag can be typed, unless the person has gone somewhere else
    if (partOf(item.id, 'add tag')?.element === document.activeElement) next.focus();
  });
  part(item, 'new tag', field);
  part(item, 'add tag', button);
  add.append(field, button);
  all.append(add);
  return all;
}

/** The field that shows how an item repeats, and sets it */
function repeatOf(item) {
  const field = document.createElement('select');
  for (const [value, text] of Object.entries(REPEATS)) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    field.append(option);
  }
  field.value = item.repeat ?? '';
  field.setAttribute('aria-label', `Repeat ${item.title}`);
  field.addEventListener('change', async () => {
    // A refusal leaves the row as it is, so the field has to go back to what is set
    if (!(await run('PATCH', `/api/items/${item.id}`, { repeat: field.value || null }))) field.value = item.repeat ?? '';
  });
  part(item, 'repeat', field);
  return field;
}

/** What the mouse or a finger is pressing, or null */
let pressing = null;
/** What says that a press is over. The page does not always hear of its end, when options or a menu open, but then a key tells that the person has gone on */
const ENDS = ['pointerup', 'pointercancel', 'keydown'];
document.addEventListener('pointerdown', (e) => (pressing = e.target));
for (const name of ENDS) document.addEventListener(name, () => (pressing = null));
/** Ends the wait of pressed() */
let release = null;

/** Settles when the press that took the focus from a field is over. New rows before that would take away the button before its click, or the select with its options open */
function pressed() {
  const on = pressing;
  if (!on) return null;
  return new Promise((done) => {
    release = done;
    if (on.tagName === 'SELECT') {
      // The end of this press can go to the options instead of the page
      pressing = null;
      on.addEventListener('change', done, { once: true });
      on.addEventListener('blur', () => done(pressed()), { once: true });
    } else {
      // The click comes right after these
      for (const name of ENDS) document.addEventListener(name, () => setTimeout(done), { once: true });
    }
  });
}

/** The field for the due date. A date that is picked in the calendar is sent at once, one that is typed on Enter or when the focus leaves */
function dueOf(item) {
  const field = document.createElement('input');
  // The browser reports a change for every key, and new rows would put the person back at the first part of the date
  let typing = false;
  let unsaved = false;
  const save = (until) => {
    unsaved = false;
    run('PATCH', `/api/items/${item.id}`, { due: field.value || null }, until);
  };
  field.type = 'date';
  field.value = item.due ?? '';
  field.setAttribute('aria-label', `Due date for ${item.title}`);
  field.addEventListener('keydown', ({ key, altKey }) => {
    if (key === 'Enter' && unsaved) save();
    // Space, F4 and Alt with an arrow open the calendar, which can keep the keyup for itself
    typing = !(altKey || key === ' ' || key === 'F4');
  });
  field.addEventListener('keyup', () => (typing = false));
  field.addEventListener('change', () => {
    if (typing) unsaved = true;
    else save();
  });
  field.addEventListener('blur', () => {
    typing = false;
    // In another window the person can still come back to finish the date: then the field is still the active one
    if (unsaved && item.id === opened && document.activeElement !== field) save(pressed());
  });
  part(item, 'due', field);
  return field;
}

/** The fields and the button that change an item, which only the open one has */
function fieldsOf(item) {
  const due = dueOf(item);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = 'Delete';
  remove.setAttribute('aria-label', `Delete ${item.title}`);
  remove.addEventListener('click', () => {
    remove.focus();
    move('DELETE', `/api/items/${item.id}`);
  });
  part(item, 'remove', remove);
  return [due, repeatOf(item), remove, tagsOf(item)];
}

function row(item) {
  const li = document.createElement('li');
  const head = document.createElement('div');
  const box = document.createElement('input');
  // While selecting it opens nothing, so it is only text
  const title = document.createElement(selecting ? 'span' : 'button');
  const summary = document.createElement('div');
  const open = !selecting && item.id === opened;
  head.className = 'head';
  box.type = 'checkbox';
  title.className = 'title';
  title.textContent = item.title;
  if (selecting) {
    box.checked = selected.has(item.id);
    box.setAttribute('aria-label', `Select ${item.title}`);
    // A press on the checkbox, or Space, comes up to here too, so the checkbox does not listen itself
    li.addEventListener('click', () => {
      if (!selected.delete(item.id)) selected.add(item.id);
      box.checked = selected.has(item.id);
      box.focus();
      tally();
    });
    part(item, 'select', box);
  } else {
    box.checked = item.done;
    box.setAttribute('aria-label', `Done ${item.title}`);
    box.addEventListener('change', () => run('PATCH', `/api/items/${item.id}`, { done: box.checked, today: today(new Date()) }));
    title.type = 'button';
    title.setAttribute('aria-expanded', String(open));
    title.addEventListener('click', () => {
      title.focus();
      opened = open ? null : item.id;
      show();
    });
    part(item, 'done', box);
    part(item, 'title', title);
  }
  head.append(box, title);
  li.append(head);
  li.classList.toggle('done', item.done);
  const overdue = late(item, today(new Date()));
  li.classList.toggle('late', overdue);
  summary.className = 'summary';
  if (overdue) {
    const mark = document.createElement('strong');
    mark.textContent = 'Overdue';
    summary.append(mark);
  }
  if (open) {
    li.append(...fieldsOf(item));
  } else {
    const texts = (all) =>
      all.filter(Boolean).map((text) => {
        const one = document.createElement('span');
        one.textContent = text;
        return one;
      });
    summary.append(...texts([item.due && written(item.due), item.repeat && REPEATS[item.repeat]]));
    const tags = texts(item.tags ?? []);
    const more = document.createElement('span');
    more.className = 'more';
    const always = [...summary.children];
    summary.append(...tags);
    // An empty line does not go on the page
    if (summary.children.length > 0) lines.push({ summary, always, tags, more });
  }
  if (summary.children.length > 0) head.append(summary);
  return li;
}

/** Leaves only the tags in each line that fit, and counts the others. Where there is not even room for the count, or for what always stays, the line goes on below. First everything is put in, then all is measured, and only then is anything taken out: in turns the browser would lay out the page again for every line */
function fit() {
  const width = (element) => element.getBoundingClientRect().width;
  for (const { summary, always, tags, more } of lines) {
    // No count is wider than that of all the tags
    more.textContent = `+${tags.length}`;
    summary.replaceChildren(...always, ...tags, more);
  }
  const measured = lines.map(({ summary, always, tags, more }) => {
    const gap = parseFloat(getComputedStyle(summary).columnGap);
    const room = always.reduce((left, one) => left - width(one) - gap, width(summary));
    const count = fits(room, tags.map(width), gap, width(more));
    // Without a count the last gap is not there
    return { count, wraps: room < (count < tags.length ? width(more) : -gap) };
  });
  lines.forEach(({ summary, always, tags, more }, i) => {
    const { count, wraps } = measured[i];
    const over = tags.length - count;
    more.textContent = `+${over}`;
    summary.replaceChildren(...always, ...tags.slice(0, count), ...(over > 0 ? [more] : []));
    summary.classList.toggle('wraps', wraps);
  });
}

/** An item in the trash, with the day it goes for good */
function trashed(item) {
  const li = document.createElement('li');
  const title = document.createElement('span');
  const gone = document.createElement('span');
  const restore = document.createElement('button');
  title.textContent = item.title;
  gone.textContent = `Gone on ${today(new Date(item.gone))}`;
  restore.type = 'button';
  restore.textContent = 'Restore';
  restore.setAttribute('aria-label', `Restore ${item.title}`);
  restore.addEventListener('click', () => move('POST', `/api/trash/${item.id}/restore`));
  li.append(title, gone, restore);
  return li;
}

/** The button that picks a tag to filter by, or lets go of it */
function filter(tag) {
  const button = document.createElement('button');
  const key = tag.toLowerCase();
  const on = picked.includes(key);
  button.type = 'button';
  button.textContent = tag;
  button.setAttribute('aria-pressed', String(on));
  button.addEventListener('click', () => {
    button.focus();
    picked = on ? picked.filter((p) => p !== key) : [...picked, key];
    show();
  });
  return button;
}

/** The items that have the picked tags and match what is in the search field */
const matching = () => tagged(search(items, at('search').value), picked);

/** Shows how many items are selected, in the bar that is only there while selecting, and makes as much room under the page as the bar covers */
function tally() {
  const bar = at('bar');
  const text = `${selected.size} selected`;
  bar.hidden = !selecting || at('list').hidden;
  // The same text again could be read out again
  if (at('count').textContent !== text) at('count').textContent = text;
  at('actions').disabled = selected.size === 0;
  const room = bar.hidden ? '' : `${bar.getBoundingClientRect().height}px`;
  const { style } = document.documentElement;
  style.paddingBottom = room;
  // What gets the focus does not stay behind the bar either
  style.scrollPaddingBottom = room;
}

/** Starts or ends the selecting, with nothing selected. The rows are made for something else then, so the focus must have left them */
function choose(on) {
  if (on) {
    round++;
    unfinished = partOf(opened, 'new tag')?.element.value ?? '';
  }
  selecting = on;
  selected.clear();
  at('select').setAttribute('aria-pressed', String(on));
  at('items').classList.toggle('selecting', on);
  show();
  const field = partOf(opened, 'new tag')?.element;
  if (!on && field) field.value = unfinished;
}

/** Shows the items that have the picked tags and match what is in the search field, in the order that the checkbox asks for. The focus stays where it is in the list and on the tags above it */
function show() {
  const tags = used(items);
  // A tag that no item has any more has no button to let go of it
  picked = picked.filter((p) => tags.some((t) => t.toLowerCase() === p));
  // A deleted item can come back from the trash, and is closed then
  if (!items.some((i) => i.id === opened)) opened = null;
  const tag = [...at('tags').children].find((b) => b === document.activeElement)?.textContent.toLowerCase();
  at('tags').replaceChildren(...tags.map(filter));
  at('tags').children[tags.findIndex((t) => t.toLowerCase() === tag)]?.focus();
  at('tags').hidden = tags.length === 0;
  const found = matching();
  const ids = new Set(found.map((i) => i.id));
  // What is not on the page must not change together with what is
  for (const id of selected) if (!ids.has(id)) selected.delete(id);
  const old = parts;
  const from = old.find((p) => p.element === document.activeElement);
  // Somebody can be typing a tag when the answer to something else comes
  const typed = partOf(opened, 'new tag')?.element.value;
  parts = [];
  lines = [];
  at('items').replaceChildren(...(at('sorted').checked ? byDue(found) : found).map(row));
  fit();
  tally();
  const field = partOf(opened, 'new tag')?.element;
  if (typed && field) field.value = typed;
  if (from) refocus(from, old);
  // What was being pressed is no longer there, so there is nothing to wait for
  release?.();
}

/** How many requests were sent, and which of them gave the reason that is on the page, or 0 when there is none */
let sent = 0;
let refused = 0;

/** Says what went wrong with a request, or '' for nothing. An earlier one can end last, and then the reason of the later one stays */
function tell(mine, problem) {
  if (mine < refused) return;
  refused = problem ? mine : 0;
  at('problem').textContent = problem;
}

/** Shows what went wrong with a request, and asks for the password when the server wants it */
function failed(mine, e) {
  tell(mine, e.message);
  if (e.status === 401) {
    lock(true);
    at('password').focus();
  }
}

/** How many changes the server has accepted */
let changes = 0;
/** The last change, done when the server has answered it */
let last = Promise.resolve();

/** Sends a change after the ones before it are answered, also when they were refused. So the last answer has the newest list */
function change(...request) {
  const answer = last.then(() => call(...request));
  last = answer.catch(() => {});
  return answer;
}

/** Shows the list after a request that went well, and how much is left in it */
function accepted(mine) {
  show();
  at('left').textContent = left(items);
  at('left').hidden = items.length === 0;
  at('empty').hidden = items.length > 0;
  tell(mine, '');
}

/** Shows the list the server answered with, after `until` when that is given, or what went wrong. A list asked for before an accepted change is out of date, so nothing is done with it */
async function run(method, path = '/api/items', body, until) {
  const mine = ++sent;
  const known = changes;
  const outdated = () => method === 'GET' && changes !== known;
  try {
    const got = await (method === 'GET' ? call : change)(method, path, body);
    if (outdated()) return true;
    if (method !== 'GET') changes++;
    items = got;
    if (until) await until;
    accepted(mine);
    return true;
  } catch (e) {
    if (outdated()) return true;
    failed(mine, e);
    return false;
  }
}

/** Adds the items in a file to the list, and shows how many were new, or what went wrong */
async function bring(file) {
  const mine = ++sent;
  at('imported').textContent = '';
  try {
    // The server refuses it too, but only after all of it was sent
    if (file.size > LARGEST_FILE) {
      // In its turn, or the counts of an import before it would come next to the reason
      await last;
      throw new Error('Keep the file to 5 MB.');
    }
    const got = await change('POST', '/api/import', file);
    changes++;
    items = got.items;
    accepted(mine);
    at('imported').textContent = `Added ${got.added}, skipped ${got.skipped}.`;
  } catch (e) {
    // An import before this one can have been answered in the meantime
    at('imported').textContent = '';
    failed(mine, e);
  }
  // Else picking the same file again would not be a change
  at('file').value = '';
}

/** Goes up when the trash is asked for, opened or closed, so an answer from before that can be told apart */
let turn = 0;

/** Opens or closes the trash, with nothing in it until the server has answered */
function unfold(on) {
  turn++;
  at('bin').hidden = !on;
  at('trash').setAttribute('aria-expanded', String(on));
  at('deleted').replaceChildren();
  at('none').hidden = true;
}

/** Fills the open trash, unless it was closed or asked for again in the meantime. When it goes wrong the trash closes, so it never shows what is no longer true. `asked` is the number of the request that it belongs to, or a new one */
async function fill(asked = ++sent) {
  const mine = ++turn;
  const before = refused;
  try {
    const found = await call('GET', '/api/trash');
    if (mine !== turn) return;
    at('deleted').replaceChildren(...found.map(trashed));
    at('none').hidden = found.length > 0;
    // A reason that came in the meantime is about something else, and nobody has read it yet
    if (refused === before) tell(asked, '');
  } catch (e) {
    if (mine !== turn) return;
    unfold(false);
    failed(asked, e);
  }
}

/** Moves an item into the trash or out of it. The trash is only asked for again when it is open */
async function move(method, path) {
  const moved = run(method, path);
  // The number that run() has just taken. Reading the trash belongs to it, and is not newer than what the person did since
  const asked = sent;
  if ((await moved) && !at('bin').hidden) await fill(asked);
}

/** What the button undoes: the token of the last change of many items, and whether that moved them to the trash. Null when there is nothing to undo */
let undo = null;
/** Whether a change of many items or its undoing is not answered yet. The same one twice would leave nothing to undo, so until then another press does nothing */
let waiting = false;

/** Sends a change of many items, or its undoing. Until the answer the buttons for both are off. Not with `disabled`, which would take the focus from the one that was pressed */
function sendMany(path, body) {
  const wait = (on) => {
    waiting = on;
    for (const id of [...Object.keys(ACTIONS), 'undo']) at(id).setAttribute('aria-disabled', String(on));
  };
  wait(true);
  return change('POST', path, body).finally(() => wait(false));
}

/** Shows the button that undoes this, or takes it away for null, and then the focus does not go with it */
function offer(next) {
  const held = document.activeElement === at('undo');
  undo = next;
  at('undo').hidden = !next;
  if (held && !next) at('select').focus();
}

/** Does one thing to all selected items, which ends the selecting, or shows what went wrong and leaves them selected. `done` tells what was done to that many items */
async function bulk(input, done) {
  if (waiting) return;
  const mine = ++sent;
  const began = round;
  const trash = input.action === 'trash';
  try {
    const got = await sendMany('/api/bulk', { ids: [...selected], ...input });
    changes++;
    items = got.items;
    offer(got.undo ? { token: got.undo, trash } : null);
    // Else the person has begun to select again, and what is selected and typed now is for the next change
    if (round === began) {
      at('due').value = '';
      at('tag').value = '';
      if (selecting) {
        const now = document.activeElement;
        // The bar and the rows go away. The person can also have gone to what stays, like the search field
        const goes = now === document.body || at('bar').contains(now) || parts.some((p) => p.element === now);
        if (goes) at(undo ? 'undo' : 'select').focus();
        choose(false);
      }
    }
    accepted(mine);
    at('result').textContent = `${done(got.changed)}${got.skipped ? `, skipped ${got.skipped}` : ''}.`;
    if (trash && !at('bin').hidden) fill(mine);
  } catch (e) {
    failed(mine, e);
    // The bar is there wherever the person is in the list, the reason is above it
    at('problem').scrollIntoView({ block: 'nearest' });
  }
}

/** Undoes the last change of many items. The button stays when that can still be tried again */
async function takeBack() {
  if (waiting) return;
  const mine = ++sent;
  const { token, trash } = undo;
  try {
    const got = await sendMany('/api/bulk/undo', { undo: token });
    changes++;
    items = got.items;
    offer(null);
    accepted(mine);
    at('result').textContent = `Undone ${got.undone}${got.kept ? `, left ${got.kept} as ${got.kept === 1 ? 'it was' : 'they were'}` : ''}.`;
    if (trash && !at('bin').hidden) fill(mine);
  } catch (e) {
    failed(mine, e);
    if (e.status === 404) offer(null);
    // After the focus has moved, which scrolls too. The reason is above the button, and on a phone out of the window
    at('problem').scrollIntoView({ block: 'nearest' });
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
  // While selecting not after the answer, when the person can be in the list already
  if (selecting) form.title.focus();
  if ((await run('GET')) && !selecting) form.title.focus();
});

/** Puts the chosen theme on the page, or leaves it to the device, and the text size. Each button says what a press switches to */
function paint() {
  document.documentElement.style.colorScheme = chosen ?? '';
  at('theme').textContent = other(current(chosen, device.matches)) === 'dark' ? 'Dark mode' : 'Light mode';
  document.documentElement.dataset.text = large ? 'large' : 'normal';
  at('text').textContent = large ? 'Normal text' : 'Large text';
  fit();
  tally();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await run('POST', '/api/items', { title: form.title.value })) form.title.value = '';
  // The person can have gone on to select items before the answer
  if (!selecting) form.title.focus();
});
at('search').addEventListener('input', show);
at('sorted').addEventListener('change', show);
at('select').addEventListener('click', () => {
  // First, because a date that was typed in the open item is sent when the focus leaves it
  at('select').focus();
  choose(!selecting);
});
at('all').addEventListener('click', () => {
  at('all').focus();
  for (const { id } of matching()) selected.add(id);
  show();
});
/** The buttons that change the selected items: what each sends, and what it did to so many items */
const ACTIONS = {
  finish: [() => ({ action: 'done', today: today(new Date()) }), (n) => `Finished ${n}`],
  'set-due': [() => ({ action: 'due', due: at('due').value }), (n) => `Set the due date of ${n}`],
  'clear-due': [() => ({ action: 'due', due: null }), (n) => `Cleared the due date of ${n}`],
  'add-tag': [() => ({ action: 'tag', tag: at('tag').value }), (n) => `Tagged ${n}`],
  'to-trash': [() => ({ action: 'trash' }), (n) => `Moved ${n} to trash`],
};
for (const [id, [input, done]] of Object.entries(ACTIONS)) {
  at(id).addEventListener('click', () => {
    // Safari does not do it. Enter in a field presses its button too, and leaves the focus in the field
    if (!at('bar').contains(document.activeElement)) at(id).focus();
    bulk(input(), done);
  });
}
// The click on the button has sent it already
at('bar').addEventListener('submit', (e) => e.preventDefault());
at('undo').addEventListener('click', () => {
  at('undo').focus();
  takeBack();
});
at('trash').addEventListener('click', () => {
  unfold(at('bin').hidden);
  if (!at('bin').hidden) fill();
});
at('file').addEventListener('change', () => {
  const [file] = at('file').files;
  // Without one the person took the choice back
  if (file) bring(file);
});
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
  const inItem = parts.some((p) => p.id === opened && p.element === document.activeElement);
  const does = action({ key, code, ctrlKey, altKey, metaKey, isComposing, tag, type, inItem, selecting: selecting && !at('list').hidden, helpOpen: at('help').open });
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
  if (does === 'unselect') {
    at('select').focus();
    choose(false);
  }
  if (does === 'fold') {
    const title = partOf(opened, 'title').element;
    // Before the focus leaves the due date, so that a date that is only half typed is not sent
    opened = null;
    // From the checkbox too, which a closed item also has
    title.focus();
    show();
  }
});
at('help').addEventListener('close', () => before?.focus());
device.addEventListener('change', paint);
window.addEventListener('resize', fit);
window.addEventListener('resize', tally);
paint();
run('GET');
