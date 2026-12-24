import { byDue, late, today, written } from './due.js';
import { fits } from './fit.js';
import { action } from './keys.js';
import { left } from './left.js';
import { pieces } from './links.js';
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
/** The note that is being written, or null: the id of its item, which is the open one, the saved note as the person last saw it, the text and the cursor as they were when the rows were last made, and whether it is being saved. `clash` is the number of the save that was refused because somebody else had changed the note, as long as the person has not chosen one of the two, or else 0 */
let editing = null;
/** The id of the open item when somebody else changed the note that is being written, or null. It stays in the list also when the search and the picked tags no longer find it, until it is closed, or the person looks for something else while there are no two notes to choose between */
let kept = null;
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

/** Puts the focus on what is now in the place of a part that had it. `old` is what `parts` was then */
function refocus(from, old) {
  const same = parts.filter((p) => p.id === from.id);
  // After the last tag comes the field for a new one, so that is what takes the place of its button
  const there = same.find((p) => p.name === from.name) ?? same[old.filter((p) => p.id === from.id).indexOf(from)];
  const ids = old.filter((p) => p.name === 'title').map((p) => p.id);
  const place = ids.indexOf(from.id);
  // The item itself when it is closed now, or else the next one, or else the one before
  const near = [...ids.slice(place), ...ids.slice(0, place).reverse()];
  const title = near.map((id) => partOf(id, 'title')).find(Boolean);
  ((there ?? title)?.element ?? form.title).focus();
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
    run('PATCH', `/api/items/${item.id}`, { due: field.value || null }, { until });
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

/** The note of an item as text, with links for the addresses in it */
function noteOf(item) {
  const all = document.createElement('div');
  const hrefs = [];
  all.className = 'note';
  for (const { text, href } of pieces(item.note)) {
    const one = document.createElement(href ? 'a' : 'span');
    one.textContent = text;
    if (href) {
      one.href = href;
      one.target = '_blank';
      one.rel = 'noopener';
      // By its address, so that it is still the same link when the text around it changes. The same address can be in a note more than once
      part(item, `link ${hrefs.filter((h) => h === href).length} ${href}`, one);
      hrefs.push(href);
    }
    all.append(one);
  }
  return all;
}

/** The button that opens the field for the note of an item */
function editOf(item) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = item.note ? 'Edit note' : 'Add note';
  button.setAttribute('aria-label', item.note ? `Edit note for ${item.title}` : `Add note to ${item.title}`);
  button.addEventListener('click', () => {
    button.focus();
    const note = item.note ?? '';
    editing = { id: item.id, note, text: note, start: note.length, end: note.length, saving: false, clash: 0 };
    show();
    partOf(item.id, 'note').element.focus();
  });
  part(item, 'edit note', button);
  return button;
}

/** Whether the field for a note is open and has another text in it than the saved note as the person last saw it */
function noteChanged() {
  if (!editing) return false;
  const text = partOf(editing.id, 'note')?.element.value ?? editing.text;
  // The field makes every line break a \n
  return text !== editing.note.replace(/\r\n?/g, '\n');
}

/** Whether what is in the field for a note can go. When it would be lost, the person has to say so */
const discard = () => !noteChanged() || confirm('Discard the changes to this note?');

/** Closes the field for a note. The focus goes to the button that opens it, unless the person has gone somewhere else */
function leaveNote(id) {
  const here = ['note', 'saved note', 'save note', 'use saved', 'cancel note'].some((name) => partOf(id, name)?.element === document.activeElement);
  editing = null;
  show();
  if (here) partOf(id, 'edit note').element.focus();
}

/** The note that somebody else has saved, to choose between that and the one in the field. The page can put the focus on it, the Tab key passes it by */
function savedOf(item) {
  const all = document.createElement('div');
  const name = document.createElement('div');
  name.textContent = editing.note ? 'Saved note' : 'No saved note';
  all.className = 'saved';
  all.tabIndex = -1;
  all.setAttribute('role', 'group');
  all.setAttribute('aria-label', `${name.textContent} for ${item.title}`);
  part(item, 'saved note', all);
  all.append(name);
  // Not the note in the list, which can be a newer one that the person has not seen
  if (editing.note) all.append(noteOf({ ...item, note: editing.note }));
  return all;
}

/** The field for the note that is being written, and the buttons that save it or leave it as it was. When somebody else has changed the note, also that one and the button that takes it */
function writingOf(item) {
  const field = document.createElement('textarea');
  const buttons = document.createElement('div');
  const save = document.createElement('button');
  const use = document.createElement('button');
  const cancel = document.createElement('button');
  const send = async () => {
    const mine = editing;
    if (mine.saving) return;
    mine.saving = true;
    const note = field.value;
    const asked = ++sent;
    const refusal = await attempt(asked, 'PATCH', `/api/items/${item.id}`, { note, noteWas: mine.note });
    const clash = refusal?.status === 409;
    // The person can leave the note before an answer comes
    const wanted = () => editing === mine;
    let failure = refusal;
    if (clash && wanted()) {
      // Before any list with the other note comes, because the search can look for what is no longer in it
      kept = item.id;
      // Only the list has the note of somebody else. Asking for it belongs to the save, and is not newer than what the person did since
      failure = await attempt(asked, 'GET', '/api/items', undefined, { wanted });
    }
    mine.saving = false;
    if (failure !== null) return;
    // Not what was sent: the server takes nothing but spaces for no note
    mine.note = items.find((i) => i.id === item.id)?.note ?? '';
    mine.clash = clash ? asked : 0;
    // The list that came after it has taken the reason away
    if (clash) tell(asked, refusal.message);
    if (!wanted()) return;
    // What the person wrote after it was sent is not saved yet
    if (!clash && mine.text === note) {
      leaveNote(item.id);
      return;
    }
    // The person can have looked for something else before the list came
    if (clash) kept = item.id;
    const here = clash && ['save note', 'use saved'].some((name) => partOf(item.id, name)?.element === document.activeElement);
    show();
    // Pressing Enter once more would choose before the person has read the saved note
    if (here) partOf(item.id, 'saved note').element.focus();
  };
  // No maxLength: the browser would cut a long text that is pasted without a word, and the server says why it refuses it
  field.value = editing.text;
  field.setSelectionRange(editing.start, editing.end);
  field.setAttribute('aria-label', `Note for ${item.title}`);
  field.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
    e.preventDefault();
    // Keys that are held down for too long do not choose between two notes
    if (!e.repeat) send();
  });
  buttons.className = 'row';
  save.type = 'button';
  save.textContent = editing.clash ? 'Save mine' : 'Save';
  save.setAttribute('aria-label', editing.clash ? `Save mine as note for ${item.title}` : `Save note for ${item.title}`);
  save.addEventListener('click', () => {
    save.focus();
    send();
  });
  use.type = 'button';
  use.textContent = 'Use saved';
  use.setAttribute('aria-label', `Use saved note for ${item.title}`);
  use.addEventListener('click', () => {
    use.focus();
    // The other choice was sent already, and cannot be taken back
    if (editing.saving) return;
    tell(editing.clash, '');
    leaveNote(item.id);
  });
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  cancel.setAttribute('aria-label', `Cancel note for ${item.title}`);
  cancel.addEventListener('click', () => {
    cancel.focus();
    if (discard()) leaveNote(item.id);
    else field.focus();
  });
  part(item, 'note', field);
  const saved = editing.clash ? [savedOf(item)] : [];
  part(item, 'save note', save);
  if (editing.clash) part(item, 'use saved', use);
  part(item, 'cancel note', cancel);
  buttons.append(save, ...(editing.clash ? [use] : []), cancel);
  return [field, ...saved, buttons];
}

/** What only the open item has: its note with the button that changes it, or the field while it is being written, and the other fields and the button that deletes it */
function fieldsOf(item) {
  // First, because `parts` has the order of the page
  const note = editing ? writingOf(item) : [...(item.note ? [noteOf(item)] : []), editOf(item)];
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
  return [...note, due, repeatOf(item), remove, tagsOf(item)];
}

function row(item) {
  const li = document.createElement('li');
  const head = document.createElement('div');
  const box = document.createElement('input');
  const title = document.createElement('button');
  const summary = document.createElement('div');
  const open = item.id === opened;
  head.className = 'head';
  box.type = 'checkbox';
  box.checked = item.done;
  box.setAttribute('aria-label', `Done ${item.title}`);
  box.addEventListener('change', () => run('PATCH', `/api/items/${item.id}`, { done: box.checked, today: today(new Date()) }));
  title.type = 'button';
  title.className = 'title';
  title.textContent = item.title;
  title.setAttribute('aria-expanded', String(open));
  title.addEventListener('click', () => {
    title.focus();
    if (!discard()) {
      // Not on the page while the search or a tag hides the item
      partOf(editing.id, 'note')?.element.focus();
      return;
    }
    opened = open ? null : item.id;
    show();
  });
  part(item, 'done', box);
  part(item, 'title', title);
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
    summary.append(...texts([item.due && written(item.due), item.repeat && REPEATS[item.repeat], item.note && 'Note']));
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
    look();
  });
  return button;
}

/** Shows the list after the person has changed what to look for */
function look() {
  // The note can be written again after the choice, and then it is an ordinary one
  if (!editing?.clash) kept = null;
  show();
}

/** Shows the items that have the picked tags and match what is in the search field, and the one that is kept, in the order that the checkbox asks for. The focus stays where it is in the list and on the tags above it */
function show() {
  const tags = used(items);
  // A tag that no item has any more has no button to let go of it
  picked = picked.filter((p) => tags.some((t) => t.toLowerCase() === p));
  // A deleted item can come back from the trash, and is closed then
  if (!items.some((i) => i.id === opened)) opened = null;
  if (editing?.id !== opened) editing = null;
  if (kept !== opened) kept = null;
  // Not on the page when the button was only just pressed, or while the search or a tag hides the item
  const writing = editing && partOf(editing.id, 'note')?.element;
  if (writing) Object.assign(editing, { text: writing.value, start: writing.selectionStart, end: writing.selectionEnd });
  const tag = [...at('tags').children].find((b) => b === document.activeElement)?.textContent.toLowerCase();
  at('tags').replaceChildren(...tags.map(filter));
  at('tags').children[tags.findIndex((t) => t.toLowerCase() === tag)]?.focus();
  at('tags').hidden = tags.length === 0;
  const matching = tagged(search(items, at('search').value), picked);
  const found = kept === null ? matching : items.filter((i) => i.id === kept || matching.includes(i));
  const old = parts;
  const from = old.find((p) => p.element === document.activeElement);
  // Somebody can be typing a tag when the answer to something else comes
  const typed = partOf(opened, 'new tag')?.element.value;
  parts = [];
  lines = [];
  at('items').replaceChildren(...(at('sorted').checked ? byDue(found) : found).map(row));
  fit();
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

/** How many times the list was asked for by itself, and which of these is the newest that was shown */
let reads = 0;
let newest = 0;

/** Shows the list the server answered with, after `until` when that is given, or what went wrong. A list asked for before an accepted change, or before another list that was shown, is out of date, so nothing is done with it. Nothing is done with the answer either when `wanted` says that nobody waits for it any more. `mine` is the number of the request, or of the one that it belongs to. Answers with null when the list on the page is up to date, with the error when it went wrong, or with undefined when it was not wanted */
async function attempt(mine, method, path = '/api/items', body, { until, wanted = () => true } = {}) {
  const known = changes;
  const read = method === 'GET' ? ++reads : null;
  const outdated = () => read !== null && (changes !== known || read < newest);
  try {
    const got = await (read === null ? change : call)(method, path, body);
    if (!wanted()) return undefined;
    if (outdated()) return null;
    if (read === null) changes++;
    else newest = read;
    items = got;
    if (until) await until;
    accepted(mine);
    return null;
  } catch (e) {
    if (!wanted()) return undefined;
    if (outdated()) return null;
    failed(mine, e);
    return e;
  }
}

/** Makes a request with a number of its own, and answers whether it went well */
async function run(...request) {
  return (await attempt(++sent, ...request)) === null;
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
  // Before the answer: a note that was being written is on the page again, and the person can go on with it in the meantime
  form.title.focus();
  await run('GET');
});

/** Puts the chosen theme on the page, or leaves it to the device, and the text size. Each button says what a press switches to */
function paint() {
  document.documentElement.style.colorScheme = chosen ?? '';
  at('theme').textContent = other(current(chosen, device.matches)) === 'dark' ? 'Dark mode' : 'Light mode';
  document.documentElement.dataset.text = large ? 'large' : 'normal';
  at('text').textContent = large ? 'Normal text' : 'Large text';
  fit();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  // Before the answer, so that it does not take the focus from where the person goes in the meantime
  form.title.focus();
  if (await run('POST', '/api/items', { title: form.title.value })) form.title.value = '';
});
at('search').addEventListener('input', look);
at('sorted').addEventListener('change', show);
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
  const does = action({ key, code, ctrlKey, altKey, metaKey, isComposing, tag, type, inItem, helpOpen: at('help').open });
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
  // The focus has not moved yet, so when the person keeps the note it stays where it is, also in a date that is only half typed
  if (does === 'fold' && discard()) {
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
window.addEventListener('beforeunload', (e) => {
  // The browser asks, in its own words
  if (noteChanged()) e.preventDefault();
});
paint();
run('GET');
