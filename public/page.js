import { byDue, late, today, written } from './due.js';
import { fits } from './fit.js';
import { action } from './keys.js';
import { left } from './left.js';
import { search } from './search.js';
import { tagged, used } from './tags.js';
import { current, other } from './theme.js';
import { TURN, applied, counted, drop, endTurn, marked, myTurn, newId, newKey, newTab, refusal, rejected, rejection, request, store, unmade, waiting } from './waiting.js';

const at = (id) => document.getElementById(id);
const form = at('add');
/** The whole list, as the server last answered. What is shown has the waiting changes too */
let items = [];
/** Whether there is such a list, from the server or from the device */
let seen = false;
/** Whether the server could not be reached the last time it was asked */
let offline = false;
/** The tags that the person picked to filter by, in lower case */
let picked = [];
/** The id of the item that shows its fields, or null */
let opened = null;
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
/** How long the server has for its answer, and how long the page waits before it asks again while offline, in milliseconds. Together they stay under the 10 seconds in which the page notices that the server is back */
const LIMIT = 5000;
const AGAIN = 3000;
/** How long the page waits before it looks again whether it has the turn to send, in milliseconds. What another tab has written is there by then */
const LOOK = 200;
/** This tab, for when it takes turns with the others */
const TAB = newTab();

/** Whether this is what the app answers when it accepts a request: the list or the trash, the list in an object for an import, and an empty object for the password */
function fromApp(path, got) {
  if (path === '/api/login') return Object.keys(got).length === 0;
  return Array.isArray(path === '/api/import' ? got.items : got);
}

/** The error when the server cannot be reached. It has a message only for a change: that the page is offline is said elsewhere */
const unreached = (method) => Object.assign(new Error(method === 'GET' ? '' : 'The server cannot be reached, so the change was not made.'), { unreached: true });

/** What the server answers. A file is sent as it is, anything else as JSON. When the server refuses, the error has its reason and its status. When it cannot be reached, the error is marked as `unreached` */
async function call(method, path, body) {
  const file = body instanceof File;
  const type = file && /\.csv$/i.test(body.name) ? 'text/csv' : 'application/json';
  const res = await fetch(path, {
    method,
    // A large file can take longer
    ...(file ? {} : { signal: AbortSignal.timeout(LIMIT) }),
    ...(body ? { headers: { 'content-type': type }, body: file ? body : JSON.stringify(body) } : {}),
  }).catch(() => null);
  const got = await res?.json().catch(() => null);
  // The app gives a reason with every refusal, and no status over 500. Anything else comes from something in between, such as a proxy
  if (!got || (res.ok ? !fromApp(path, got) : !got.error || res.status > 500)) throw unreached(method);
  if (!res.ok) throw Object.assign(new Error(got.error), { status: res.status });
  return got;
}

/** Takes over the list that the server answered with, and keeps it on the device for when the server cannot be reached */
function keep(got) {
  items = got;
  seen = true;
  wanted = false;
  save(got);
}

/** What has no room on the device: the copy of the list, or null, and the refused changes that nobody has dismissed yet, by their keys */
let copy = null;
const untold = new Map();

/** Writes a list to the device, unless the same is there already */
function save(list) {
  const text = JSON.stringify(list);
  try {
    if (text !== localStorage.getItem('list')) localStorage.setItem('list', text);
    copy = null;
  } catch {
    // Until it is written, the page has no list, or an older one, when it is opened without the server
    copy = list;
  }
}

/** Writes something to the device that counts more than the copy of the list, which makes room for it. Throws when there is still none. settle() has to come after it */
function roomFor(write) {
  try {
    return write();
  } catch {
    copy ??= stored();
    drop(localStorage, 'list');
    return write();
  }
}

/** Writes what had no room on the device, as far as it fits now: the refused changes first */
function settle() {
  for (const [key, one] of untold) {
    try {
      roomFor(() => store(localStorage, key, one));
      untold.delete(key);
    } catch {
      // It stays on the page, and is tried again when something was taken off the device
    }
  }
  if (copy) save(copy);
}

/** The list on the device, or null when there is none to show */
function stored() {
  try {
    return JSON.parse(localStorage.getItem('list'));
  } catch {
    return null;
  }
}

/** The changes on this device that `read` looks for, the oldest first. A browser that blocks storage has none */
function onDevice(read) {
  try {
    return read(localStorage);
  } catch {
    return [];
  }
}
/** The changes that wait on this device for the server */
const unsent = () => onDevice(waiting);

/** Switches these off while offline. They point to the sentence that says why, which is empty otherwise */
function needing(...controls) {
  for (const control of controls) {
    control.disabled = offline;
    control.setAttribute('aria-describedby', 'needs');
  }
}

/** Shows the password field instead of everything else, or the other way round */
function lock(on) {
  at('login').hidden = !on;
  form.hidden = on;
  at('list').hidden = on;
  if (on) unfold(false);
  // What is hidden has no width, so what was measured in the meantime is wrong
  else fit();
  notice();
}

/** Remembers an element of a row, so that the focus finds its way back when the row is made again. `again` is for an element that can stay: it brings it to what the item is then, and remembers it again */
function part(item, name, element, again) {
  parts.push({ id: item.id, name, element, again });
}

/** Puts these into an element instead of what is in it. `stays` can be one of them that is in it already. It is not taken out in between: the focus would go, and with it a date that is half typed */
function fillWith(parent, children, stays) {
  if (!stays) return parent.replaceChildren(...children);
  for (const child of [...parent.children]) if (child !== stays) parent.removeChild(child);
  const place = children.indexOf(stays);
  for (const child of children.slice(0, place)) parent.insertBefore(child, stays);
  parent.append(...children.slice(place + 1));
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
  // What is switched off cannot have the focus
  ((there?.element.disabled ? title : there ?? title)?.element ?? form.title).focus();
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
    needing(off);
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
  needing(field, button);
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
  needing(field);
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
  const again = (now) => {
    const due = now.due ?? '';
    if (!unsaved && field.value !== due) field.value = due;
    field.setAttribute('aria-label', `Due date for ${now.title}`);
    needing(field);
    part(now, 'due', field, again);
  };
  field.type = 'date';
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
  again(item);
  return field;
}

/** The fields and the button that change an item, which only the open one has. `kept` is the part with the field for the due date when that stays */
function fieldsOf(item, kept) {
  const due = kept?.element ?? dueOf(item);
  kept?.again(item);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = 'Delete';
  remove.setAttribute('aria-label', `Delete ${item.title}`);
  remove.addEventListener('click', () => {
    remove.focus();
    move(make({ kind: 'delete', id: item.id, title: item.title }));
  });
  part(item, 'remove', remove);
  return [due, repeatOf(item), remove, tagsOf(item)];
}

/** A row of the list. `waits` is whether a change of the item is not sent yet. With `kept`, the part with a field that stays, it is the row that has that already */
function row(item, waits, kept) {
  const li = kept?.element.parentElement ?? document.createElement('li');
  const head = document.createElement('div');
  const box = document.createElement('input');
  const title = document.createElement('button');
  const summary = document.createElement('div');
  const open = item.id === opened;
  head.className = 'head';
  box.type = 'checkbox';
  box.checked = item.done;
  box.setAttribute('aria-label', `Done ${item.title}`);
  box.addEventListener('change', async () => {
    // As with the repeat: what was not made is not shown
    if (!(await make({ kind: 'done', id: item.id, title: item.title, done: box.checked, today: today(new Date()) }))) box.checked = item.done;
  });
  title.type = 'button';
  title.className = 'title';
  title.textContent = item.title;
  title.setAttribute('aria-expanded', String(open));
  title.addEventListener('click', () => {
    title.focus();
    opened = open ? null : item.id;
    show();
  });
  part(item, 'done', box);
  part(item, 'title', title);
  head.append(box, title);
  li.classList.toggle('done', item.done);
  const overdue = late(item, today(new Date()));
  li.classList.toggle('late', overdue);
  summary.className = 'summary';
  if (overdue) {
    const mark = document.createElement('strong');
    mark.textContent = 'Overdue';
    summary.append(mark);
  }
  if (waits) {
    const mark = document.createElement('span');
    mark.className = 'unsent';
    mark.textContent = 'Not sent yet';
    summary.append(mark);
  }
  if (open) {
    fillWith(li, [head, ...fieldsOf(item, kept)], kept?.element);
  } else {
    li.append(head);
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
  restore.addEventListener('click', () => move(run('POST', `/api/trash/${item.id}/restore`)));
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

/** Shows the items that have the picked tags and match what is in the search field, in the order that the checkbox asks for. The focus stays where it is in the list and on the tags above it */
function show() {
  const waits = unsent();
  const all = applied(items, waits);
  const marks = marked(waits);
  const tags = used(all);
  // A tag that no item has any more has no button to let go of it
  picked = picked.filter((p) => tags.some((t) => t.toLowerCase() === p));
  // A deleted item can come back from the trash, and is closed then
  if (!all.some((i) => i.id === opened)) opened = null;
  const tag = [...at('tags').children].find((b) => b === document.activeElement)?.textContent.toLowerCase();
  at('tags').replaceChildren(...tags.map(filter));
  at('tags').children[tags.findIndex((t) => t.toLowerCase() === tag)]?.focus();
  at('tags').hidden = tags.length === 0;
  const found = tagged(search(all, at('search').value), picked);
  const old = parts;
  const from = old.find((p) => p.element === document.activeElement);
  // Somebody can be typing a tag when the answer to something else comes
  const typed = partOf(opened, 'new tag')?.element.value;
  // Or a date, also in another window for a while. Then that field stays, with what is typed in it. Offline it is switched off like the others
  const kept = from?.name === 'due' && !offline ? from : undefined;
  parts = [];
  lines = [];
  const rows = (at('sorted').checked ? byDue(found) : found).map((item) => row(item, marks.has(item.id), kept?.id === item.id ? kept : undefined));
  fillWith(at('items'), rows, rows.find((li) => li === kept?.element.parentElement));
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
/** Whether that reason is why the list did not come */
let listless = false;

/** Says what went wrong with a request, or '' for nothing. An earlier one can end last, and then the reason of the later one stays. `list` is whether it was a request for the list */
function tell(mine, problem, list = false) {
  if (mine < refused) return;
  // The page asks for the list by itself, and nobody may have read yet why a change was not made
  if (list && refused && !listless) return;
  // It can ask again and again, and a screen reader would read the same each time
  const same = list && listless && at('problem').textContent === problem;
  refused = problem ? mine : 0;
  listless = list;
  if (!same) at('problem').textContent = problem;
}

/** Says that the page is offline when it is, and which list this is unless that is hidden */
function notice() {
  // Items that wait to be added can be there without the list
  const list = seen ? 'This is the list as last seen.' : 'The list is not stored on this device.';
  at('offline').textContent = offline ? `You are offline: the server cannot be reached.${at('list').hidden ? '' : ` ${list}`}` : '';
}

/** The notices on the page about changes that were refused, by the keys of these: the line and its button */
const notices = new Map();

/** Says which change was not made and why, with a button that dismisses it */
function noticeOf(one) {
  const li = document.createElement('li');
  const text = document.createElement('span');
  const button = document.createElement('button');
  text.textContent = `${unmade(one)}: ${one.error}`;
  button.type = 'button';
  button.textContent = 'Dismiss';
  button.setAttribute('aria-label', `Dismiss: ${unmade(one)}`);
  button.addEventListener('click', () => {
    button.focus();
    untold.delete(one.key);
    drop(localStorage, one.key);
    settle();
    showRejected();
  });
  li.append(text, button);
  return { li, button };
}

/** Shows the waiting changes that the server has refused, until they are dismissed. The other notices stay as they are, since a screen reader reads what is put on the page. The focus goes from a dismissed one to the next, else to the one before, else to the box for a new item */
function showRejected() {
  const all = [...onDevice(rejected), ...Array.from(untold, ([key, one]) => ({ ...one, key }))];
  for (const one of all) {
    if (notices.has(one.key)) continue;
    notices.set(one.key, noticeOf(one));
    at('rejected').append(notices.get(one.key).li);
  }
  for (const [key, { li, button }] of notices) {
    if (all.some((one) => one.key === key)) continue;
    const keys = [...notices.keys()];
    const place = keys.indexOf(key);
    if (document.activeElement === button) (notices.get(keys[place + 1] ?? keys[place - 1])?.button ?? form.title).focus();
    notices.delete(key);
    at('rejected').removeChild(li);
  }
}

/** Whether the page asks for the list until it comes. That begins when a request is refused while changes wait: they are sent when the list comes. It goes on when they are over without having brought the list. It also begins when another tab has changed something */
let wanted = false;
/** What asks for the list again, while offline or while it is wanted */
let timer;
const askLater = () => (timer = setTimeout(() => run('GET'), AGAIN));

/** Takes note of whether the server was reached with the request that has this number, and answers whether that is new. While it is not, the page says so, has the list as last seen, switches off what needs the server, and asks for the list again and again */
function reached(on, mine) {
  clearTimeout(timer);
  if (!on) {
    askLater();
    // A later one can still be on its way, and what it brings counts
    read = Math.max(read, mine);
  }
  if (offline !== on) return false;
  offline = !on;
  if (offline) {
    unfold(false);
    const kept = seen ? null : (copy ?? stored());
    if (kept) {
      items = kept;
      seen = true;
    }
  }
  notice();
  at('needs').textContent = offline
    ? 'Due dates, repeats, tags, the trash, downloads and adding from a file need the server. Items can be added, completed and deleted, and that is sent when the server is back.'
    : '';
  needing(at('trash'), at('file'));
  for (const link of at('export').children) {
    // A link has no disabled
    link.setAttribute('aria-disabled', String(offline));
    link.setAttribute('aria-describedby', 'needs');
  }
  return true;
}

/** Shows what went wrong with a request, and asks for the password when the server wants it. `list` is whether it was a request for the list */
function failed(mine, e, list) {
  const locks = e.status === 401;
  if (e.message) tell(mine, e.message, list && !locks);
  wanted ||= unsent().length > 0;
  const news = reached(!e.unreached, mine);
  if (news) showAll();
  // From before the page was opened, when the first answer is a refusal. Not earlier: they name items, and the password can be wanted
  else showRejected();
  if (locks) {
    lock(true);
    at('password').focus();
  } else if (news && !offline) {
    // The server is back, but this answer did not bring the list
    run('GET');
  } else if (!offline && wanted) {
    askLater();
  }
}

/** How many changes the server has accepted */
let changes = 0;
/** The number of the last request that brought the list or did not reach the server, or a new one from when the password was accepted. What a request for the list with a lower number brings is out of date */
let read = 0;
/** The number of the last request that was sent when a list came from another tab. The list that a request up to that one brings can be older. Whether the server wants the password is not in it, so a refusal still counts */
let heard = 0;
/** The last change, done when the server has answered it */
let last = Promise.resolve();

/** Does this after the changes before it are answered, also when they were refused. So the last answer has the newest list */
function inLine(job) {
  const done = last.then(job);
  last = done.catch(() => {});
  return done;
}

/** Sends a change in its turn, after what waits from before it. `unanswered` is called when there is no answer, before the next change has its turn, with the key that keeps the place of this one among those that wait */
function change(method, path, body, unanswered) {
  // Now and not in its turn: until then a later one can be stored
  const key = newKey(unsent());
  return inLine(async () => {
    try {
      await deliverTo(key);
      return await call(method, path, body);
    } catch (e) {
      if (e.unreached) unanswered?.(key);
      throw e;
    }
  });
}

/** Shows the list, how much is left in it, how many changes wait for the server, and which it has refused */
function showAll() {
  show();
  showRejected();
  const waits = unsent();
  const all = applied(items, waits);
  at('left').textContent = left(all);
  at('left').hidden = all.length === 0;
  at('empty').hidden = !seen || all.length > 0;
  at('waiting').textContent = counted(waits);
}

/** Shows the list after a request that went well or a waiting change that was refused, and sends what waits. When the request was sent before the page went offline, the page stays so and asks again */
function accepted(mine) {
  reached(!offline || mine >= read, mine);
  showAll();
  if (offline) return;
  send();
  if (wanted) askLater();
}

/** Keeps a change on the device until the server has answered it, and then shows it, or says why it was not made. Answers whether it is kept */
function hold(mine, key, one) {
  let problem = refusal(one);
  try {
    if (!problem) store(localStorage, key, one);
  } catch {
    problem = 'The change could not be stored on this device, so it was not made.';
  }
  tell(mine, problem);
  showAll();
  return !problem;
}

/** Makes a change that can wait: an item that is added, ticked, unticked or deleted. The server gets it at once, unless it cannot be reached or others wait already. Then the change is kept on the device. Answers whether it was made or is kept */
async function make(one) {
  const before = unsent();
  // The server does not read a title to its end that is far too long, and then its answer can get lost. So the page refuses that itself
  const tooLong = one.title && refusal(one);
  if (!offline && !before.length && !tooLong) {
    return run(...request(one), undefined, (mine, key) => {
      reached(false, mine);
      return hold(mine, key, one);
    });
  }
  const kept = hold(++sent, newKey(before), one);
  if (!offline) send();
  return kept;
}

/** The key of the newest waiting change that has its place in the line, or '' */
let placed = '';

/** Gives the waiting changes that have none yet their place in the line. One that is made later gets its own, so that it does not overtake what cannot wait and is in the line already */
function send() {
  const key = unsent().at(-1)?.key ?? '';
  if (key <= placed) return;
  placed = key;
  inLine(async () => {
    // One before these was not answered, so they go on waiting too
    if (placed < key) return;
    await deliverTo(key).catch(() => {});
    if (placed === key) placed = '';
    // What was deleted is there now. It has the number 0, so that a reason that came meanwhile stays
    if (!at('bin').hidden) fill(0);
  });
}

/** Whether this tab can send its next change, since no other tab of this browser sends. Browsers have locks for that only on https:// and localhost, and deliverTo() uses them there. Elsewhere the tabs take turns with a note on the device. That the server takes a change a second time is not enough: when that comes after a later change of the same item, it undoes that one */
function canSend() {
  if (navigator.locks) return true;
  try {
    return roomFor(() => myTurn(localStorage, TAB, performance.now(), LIMIT));
  } catch {
    // Not even the note has room, so to wait for it would be to wait for ever
    return true;
  }
}

/** Sends the waiting changes up to this key one after another, the oldest first. Each is read from the device when its turn comes, and only while this is the one tab that sends: what another tab has sent before is no longer there then. Throws when one is not answered, and sends no more then */
async function deliverTo(key) {
  const next = () => unsent().find((one) => one.key <= key);
  const all = async () => {
    for (let one = next(); one; one = next()) {
      if (offline) throw unreached('PATCH');
      if (canSend()) await deliver(one);
      else await new Promise((done) => setTimeout(done, LOOK));
    }
  };
  try {
    // With nothing to send there is no reason to wait for another tab. And a browser that blocks storage can refuse the lock too
    if (!next()) return;
    if (navigator.locks) return await navigator.locks.request('waiting', all);
    try {
      await all();
    } finally {
      endTurn(localStorage, TAB);
      settle();
    }
  } catch (e) {
    placed = '';
    throw e;
  }
}

/** The ids of the items that waiting changes found deleted, each with the number of the last request that was sent by then. The answers to the requests up to that one can still have the item */
const missing = new Map();

/** Sends one waiting change, and takes it off the device when the server has answered. Throws when it has not */
async function deliver(one) {
  const mine = ++sent;
  try {
    const got = await call(...request(one));
    changes++;
    keep(got);
  } catch (e) {
    // It goes on waiting, also when the server did not look at it because it wants the password
    if (e.unreached || e.status === 401) {
      failed(mine, e.unreached ? { unreached: true } : e);
      throw e;
    }
    const gone = e.status === 404;
    if (gone) {
      // Somebody else has deleted the item. This can be the last change, and then no newer list comes
      missing.set(one.id, sent);
      const rest = (seen ? items : (copy ?? stored()))?.filter((i) => i.id !== one.id);
      if (seen) items = rest;
      if (rest) save(rest);
    }
    // Gone is what the person wanted a deleted one to be. And when the change is no longer on the device, another tab has sent it too and had its answer first: a notice about that can be dismissed already
    if (!(gone && one.kind === 'delete') && unsent().some(({ key }) => key === one.key)) {
      untold.set(...rejection(one, e.message));
      settle();
    }
  }
  drop(localStorage, one.key);
  // On a full device there can be room only now. Where there is room, all is written before the drop, so that nothing is lost when the page is closed in between
  settle();
  accepted(mine);
}

/** Shows the list the server answered with, after `until` when that is given, or what went wrong. A list asked for before an accepted change, before a list that is here already, before a request that did not reach the server, or before the password was accepted, is out of date, so nothing is done with it. `unanswered` is for a change that can wait: it gets the number of the request that did not reach the server and the key for the change, and answers whether the change is kept */
async function run(method, path = '/api/items', body, until, unanswered) {
  const mine = ++sent;
  const known = changes;
  const outdated = () => method === 'GET' && (changes !== known || mine < read);
  /** What unanswered() has answered */
  let kept;
  try {
    const got = await (method === 'GET' ? call(method, path) : change(method, path, body, unanswered && ((key) => (kept = unanswered(mine, key)))));
    if (outdated() || (method === 'GET' && mine <= heard)) return true;
    if (method === 'GET') read = mine;
    else changes++;
    // A change has its answer after that of the one before it, but a request for the list can have been on its way
    keep(method === 'GET' ? got.filter((i) => !(missing.get(i.id) >= mine)) : got);
    if (until) await until;
    accepted(mine);
    // Why a change was not made stays, since nobody may have read it yet. Why the list did not come is over now
    if (method !== 'GET' || listless) tell(mine, '');
    return true;
  } catch (e) {
    if (outdated()) return true;
    if (kept !== undefined) return kept;
    // Going offline makes new rows too
    if (e.unreached) await until;
    failed(mine, e, method === 'GET');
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
      // Nobody asked the server, so the page stays offline when it is
      throw Object.assign(new Error('Keep the file to 5 MB.'), { unreached: offline });
    }
    const got = await change('POST', '/api/import', file);
    changes++;
    keep(got.items);
    accepted(mine);
    tell(mine, '');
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

/** Takes a change that was just sent, and moves an item into the trash or out of it. The trash is only asked for again when it is open */
async function move(moved) {
  // The number that the change has just taken. Reading the trash belongs to it, and is not newer than what the person did since
  const asked = sent;
  if ((await moved) && !at('bin').hidden) await fill(asked);
}

/** Shows what another tab of this browser has changed on the device: the list, the changes that wait and the refused ones. `key` is null when everything was taken off */
function shared({ key }) {
  if (['theme', 'text', TURN].includes(key)) return;
  const list = key === 'list' && stored();
  if (list) {
    items = list;
    seen = true;
    copy = null;
    heard = sent;
    notice();
  }
  showAll();
  // Another tab has got an answer, so the server can be back
  if (offline && list) run('GET');
  if (offline || !at('login').hidden) return;
  // An answer that was on its way to both tabs can have left an older list on the device. So the page asks once more when the other tab is done, and that also sends what it has left
  wanted = true;
  clearTimeout(timer);
  askLater();
}

at('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const mine = ++sent;
  try {
    await call('POST', '/api/login', { password: at('password').value });
  } catch (e) {
    // A later try was accepted in the meantime
    if (at('login').hidden) return;
    // Without a status it is not the server's own reason, and could quote what was sent
    at('problem').textContent = e.status ? e.message : 'Something went wrong.';
    if (reached(!e.unreached, mine)) showAll();
    at('password').focus();
    return;
  }
  // Who asked for the list before this can still be told to enter the password
  read = ++sent;
  at('password').value = '';
  tell(sent, '');
  lock(false);
  if (reached(true, sent)) {
    // The list on the page is the one as last seen, until that of the server comes
    wanted = true;
    showAll();
  }
  // Without waiting for the list, which can be refused
  send();
  if (await run('GET')) form.title.focus();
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
  const typed = form.title.value;
  // Without the network the answer takes seconds, and the person can already have typed another one
  if ((await make({ kind: 'add', id: newId(), title: typed.trim() })) && form.title.value === typed) form.title.value = '';
  form.title.focus();
});
at('search').addEventListener('input', show);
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
at('export').addEventListener('click', (e) => {
  if (offline) e.preventDefault();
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
// What the browser thinks of the network is only a reason to ask the server
window.addEventListener('online', () => offline && run('GET'));
window.addEventListener('offline', () => run('GET'));
// Only the other tabs hear of what one of them writes
window.addEventListener('storage', shared);
paint();
// Before the first answer: that can also be a refusal, and then nothing else shows them
at('waiting').textContent = counted(unsent());
run('GET');
// Keeps the files of the page on the device. Browsers have this only on https:// and localhost
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    // Then the page opens only with a network, as without a service worker
  });
}
