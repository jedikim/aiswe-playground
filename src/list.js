// The rules of the list. No files and no network here, so everything can be tested with plain values
import { isDeepStrictEqual } from 'node:util';

export const LONGEST = 200;
export const LONGEST_TAG = 30;
export const MOST_TAGS = 10;
/** For an id from a file. Node.js refuses a request whose path is too long, and then nobody could change or delete the item */
export const LONGEST_ID = 200;
/** How many items one file can bring */
export const MOST_AT_ONCE = 5000;
const REPEATS = ['daily', 'weekly', 'monthly'];
/** How long a deleted item stays in the trash: 30 days, in milliseconds */
const KEPT = 30 * 24 * 60 * 60 * 1000;

/** Something the person can fix. The message is shown on the page */
export class ListError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function clean(value, longest = LONGEST) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new ListError(400, 'Write something first.');
  if (text.length > longest) throw new ListError(400, `Keep it to ${longest} characters.`);
  return text;
}

/** A day as 'YYYY-MM-DD'. Written back it must be the same, because Date turns February 30 into March 2 */
function day(due) {
  const date = typeof due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(due) ? new Date(`${due}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(due)) throw new ListError(400, 'Pick a real date.');
  return due;
}

/** One of the three ways to repeat, for an item that is due on this day */
function rhythm(repeat, due) {
  if (!REPEATS.includes(repeat)) throw new ListError(400, 'Repeat it daily, weekly or monthly.');
  if (!due) throw new ListError(400, 'Set a due date first.');
  return repeat;
}

/** The day of the month to keep to when nobody said another one */
const dayOfMonth = (due) => Number(due.slice(8));

/** The due date after this one: whole steps on, and the first that is later than today. In UTC as in day, so the time zone of the server makes no difference */
function following({ due, repeat, repeatDay }, today) {
  const date = new Date(due);
  const end = new Date(today);
  do {
    if (repeat === 'monthly') {
      // Day 0 of a month is the last day of the month before it
      date.setUTCMonth(date.getUTCMonth() + 2, 0);
      date.setUTCDate(Math.min(repeatDay, date.getUTCDate()));
    } else date.setUTCDate(date.getUTCDate() + (repeat === 'weekly' ? 7 : 1));
  } while (date <= end);
  // Refuses what comes after the year 9999, which would not be written as 'YYYY-MM-DD'
  return day(date.toISOString().slice(0, 10));
}

function find(items, id) {
  const item = items.find((i) => i.id === id);
  if (!item) throw new ListError(404, 'That item is gone.');
  return item;
}

const inTrash = (item) => item.deleted !== undefined;
const gone = (item) => new Date(Date.parse(item.deleted) + KEPT).toISOString();

/** The items that are not in the trash */
export const listed = (items) => items.filter((i) => !inTrash(i));

/** What is compared: spaces around it and upper or lower case make no difference */
const plain = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

/** The items with these letters in the title, in the same order. Nothing to look for: all of them */
export function search(items, q) {
  const text = plain(q);
  return text ? items.filter((i) => i.title.toLowerCase().includes(text)) : items;
}

/** The items that have every one of these tags, in the same order. No tags to look for: all of them */
export function tagged(items, tags) {
  const wanted = tags.map(plain).filter(Boolean);
  return wanted.length ? items.filter((i) => wanted.every((tag) => has(i.tags, tag))) : items;
}

const has = (tags = [], tag) => tags.some((t) => plain(t) === plain(tag));

/** The tags with one more. One that is there already stays as it was written first */
function withTag(tags, tag) {
  const text = clean(tag, LONGEST_TAG);
  if (has(tags, text)) return tags;
  if (tags.length >= MOST_TAGS) throw new ListError(400, `Keep it to ${MOST_TAGS} tags.`);
  return [...tags, text];
}

export const add = (items, { title }, { id, now }) => [...items, { id, title: clean(title), done: false, created: now }];

/**
 * `tag` puts one tag on the item and `untag` takes one off. Never all at once: that would undo what somebody else just did.
 * `repeat` needs a due date and goes with it. Finishing an item that repeats adds the next one, once, with the id and the time in `made`.
 * `today` is the date where the person is who finishes it
 */
export function change(items, id, { title, done, due, tag, untag, repeat, today }, made) {
  const item = find(listed(items), id);
  const left = (item.tags ?? []).filter((t) => plain(t) !== plain(untag));
  const tags = tag === undefined ? left : withTag(left, tag);
  const next = {
    ...item,
    ...(title === undefined ? {} : { title: clean(title) }),
    ...(done === undefined ? {} : { done: done === true }),
    ...(due === undefined || due === null ? {} : { due: day(due) }),
    ...(repeat === undefined ? {} : { repeat }),
    tags,
  };
  if (due === null) delete next.due;
  if (!tags.length) delete next.tags;
  if (repeat !== undefined && repeat !== null) rhythm(repeat, next.due);
  if (!next.due || next.repeat === null) delete next.repeat;
  if (next.repeat !== 'monthly') delete next.repeatDay;
  // Only then: the 28th that February made of the 31st must not become the day to keep
  else if (repeat !== undefined || next.due !== item.due) next.repeatDay = dayOfMonth(next.due);

  const all = items.map((i) => (i === item ? next : i));
  if (!next.repeat || !next.done || item.done) return all;
  day(today);
  if (item.repeated) return all;
  all.push({ ...next, id: made.id, done: false, created: made.now, due: following(next, today) });
  next.repeated = true;
  return all;
}

/** Puts one item of the list into the trash. It goes last, so that the trash knows the order also of two deleted in the same millisecond */
export function remove(items, id, { now }) {
  const item = find(listed(items), id);
  return [...items.filter((i) => i !== item), { ...item, deleted: now }];
}

/** Takes one item out of the trash and puts it last in the list */
export function restore(items, id) {
  const item = find(items.filter(inTrash), id);
  const { deleted, ...rest } = item;
  return [...items.filter((i) => i !== item), rest];
}

function flag(value, name) {
  if (typeof value !== 'boolean') throw new ListError(400, `Write ${name} as true or false.`);
  return value;
}

/** An item from a file, checked and with nothing in it that an item of the list does not have. Only the title has to be there. Without an id it comes back without one */
function read(item, now) {
  const { id, title, done = false, created = now, due, tags = [], repeat, repeatDay, repeated = false } = item ?? {};
  const next = { title: clean(title), done: flag(done, 'done'), created };
  // The letters that the path /api/items/<id> takes. With others nobody could change or delete the item
  if (id !== undefined && !(typeof id === 'string' && /^[\w-]+$/.test(id))) throw new ListError(400, 'Write the id as text with only A-Z, a-z, 0-9, _ and -.');
  if (id?.length > LONGEST_ID) throw new ListError(400, `Keep the id to ${LONGEST_ID} characters.`);
  if (id !== undefined) next.id = id;
  if (typeof created !== 'string' || Number.isNaN(Date.parse(created))) throw new ListError(400, 'Write created as a date.');
  if (due !== undefined) next.due = day(due);
  if (!Array.isArray(tags)) throw new ListError(400, 'Write the tags as a list.');
  if (tags.length) next.tags = tags.reduce((all, tag) => withTag(all, tag), []);
  if (repeat !== undefined) next.repeat = rhythm(repeat, next.due);
  if (repeatDay !== undefined && !(Number.isInteger(repeatDay) && repeatDay >= 1 && repeatDay <= 31)) throw new ListError(400, 'Pick a day of the month from 1 to 31.');
  if (repeat === 'monthly') next.repeatDay = repeatDay ?? dayOfMonth(next.due);
  if (flag(repeated, 'repeated')) next.repeated = true;
  return next;
}

/**
 * Adds the items of a file at the end, in their order, or none of them when one is wrong.
 * An item is skipped when its id is in the list already, or was in the file before. One whose id is in the trash gets another id, so that both can be in the list.
 * How many were added is how much longer the list got: `after.length - items.length`. The rest of the file was skipped: `file.length` less that number.
 * `newId()` gives an id to an item without one. `otherId(id)` gives the id to take instead of one in the trash, and has to give the same for the same id:
 * that is how an item is known when its file comes a second time
 */
export function addAll(items, file, { newId, otherId, now }) {
  if (!Array.isArray(file)) throw new ListError(400, 'Send a list of items.');
  if (file.length > MOST_AT_ONCE) throw new ListError(400, `Keep it to ${MOST_AT_ONCE} items at once.`);
  const all = file.map((item, n) => {
    try {
      return read(item, now);
    } catch (e) {
      throw e instanceof ListError ? new ListError(e.status, `Item ${n + 1}: ${e.message}`) : e;
    }
  });

  const there = new Set(listed(items).map((i) => i.id));
  const deleted = new Set(items.filter(inTrash).map((i) => i.id));
  const seen = new Set();
  const added = new Map();
  for (const item of all) {
    let id = item.id ?? newId();
    if (seen.has(id)) continue;
    seen.add(id);
    // Also when another item of this file has just taken the id: these are two items, and none may get lost
    while (deleted.has(id) || added.has(id)) id = otherId(id);
    if (!there.has(id)) added.set(id, { ...item, id });
  }
  return [...items, ...added.values()];
}

/** What can be done to many items at once, each with the fields it changes. Of one item they are undone together or not at all */
const ACTIONS = { done: ['done'], due: ['due', 'repeat', 'repeatDay'], tag: ['tags'], trash: ['deleted'] };

/** Only these fields of an item, without those it does not have */
const part = (item, fields) => Object.fromEntries(fields.filter((f) => item[f] !== undefined).map((f) => [f, item[f]]));

/**
 * Does one thing to all items with these ids, by the rules for one item, or to none of them when one cannot take it. `action` is 'done' (with `today`), 'due' (with `due`, null takes it away),
 * 'tag' (with `tag`) or 'trash'. `newId()` gives an id to each next one of an item that repeats.
 * An id that is not in the list is skipped, and one that is there twice counts once: `new Set(ids).size - skipped` items were in the list.
 * `record` is what undoAll takes, and can be written as JSON. `record.changed` has only the items that are different now, so it is empty when there is nothing to undo
 */
export function changeAll(items, ids, { action, today, due = '', tag = '' }, { newId, now }) {
  if (!Object.hasOwn(ACTIONS, action)) throw new ListError(400, 'Pick done, due, tag or trash.');
  const input = { done: { done: true, today }, due: { due }, tag: { tag } }[action];
  /** The item as it is then, and the next one if it makes one */
  const act = (item) => {
    try {
      // In a list of its own. The other items make no difference to it, and going through all of them for each one takes long
      return action === 'trash' ? remove([item], item.id, { now }) : change([item], item.id, input, { id: newId(), now });
    } catch (e) {
      throw e instanceof ListError ? new ListError(e.status, `"${item.title}": ${e.message}`) : e;
    }
  };

  const there = new Map(listed(items).map((i) => [i.id, i]));
  const wanted = [...new Set(ids)];
  const found = wanted.filter((id) => there.has(id));
  const skipped = wanted.length - found.length;
  const results = new Map();
  const added = [];
  const changed = [];
  for (const id of found) {
    const item = there.get(id);
    const [result, next] = act(item);
    results.set(id, result);
    if (next) added.push(next);
    const [before, after] = [item, result].map((i) => part(i, ACTIONS[action]));
    if (isDeepStrictEqual(before, after)) continue;
    // `created` never changes, so it tells this item from another one that a file brings with the same id later.
    // Of the tags only the new one: the others are not what was changed here
    changed.push({ id, created: item.created, ...(action === 'tag' ? { tag: after.tags.at(-1) } : { before, after }), ...(next ? { next } : {}) });
  }
  if (action !== 'trash') return { items: [...items.map((i) => results.get(i.id) ?? i), ...added], skipped, record: { action, changed } };
  // Where they were: the whole list in its order, each id with whether it was in the trash already
  const order = items.map((i) => [i.id, inTrash(i)]);
  return { items: [...items.filter((i) => !results.has(i.id)), ...results.values()], skipped, record: { action, changed, order } };
}

/**
 * Puts items back to where they were in `order`: behind the nearest one before them that is in the list now, else first. What was added since stays behind them.
 * What was in the trash then and still is did not move, so they also go back to the right side of it
 */
function putBack(items, back, order) {
  const here = new Set(listed(items).map((i) => i.id));
  const behind = new Map();
  /** The ids that come before the next item of the list */
  let waiting = [];
  const first = waiting;
  for (const [id, deleted] of order) {
    if (back.has(id) || (deleted && !here.has(id))) waiting.push(id);
    else if (!deleted && here.has(id)) behind.set(id, (waiting = []));
  }

  const all = [];
  waiting = first;
  const putUntil = (end) => {
    while (waiting.length) {
      const id = waiting.shift();
      if (id === end) return;
      if (back.has(id)) all.push(back.get(id));
    }
  };
  for (const item of items) {
    putUntil(item.id);
    all.push(item);
    waiting = behind.get(item.id) ?? waiting;
  }
  putUntil();
  return all;
}

/**
 * Undoes what changeAll did, from its `record`. An item is only put back when what was changed is still as changeAll left it. Else somebody changed it since, and it stays as it is.
 * `undone` is how many were put back. `kept` is how many were not, and also counts the next one of an item that repeats when it stays although that item was put back
 */
export function undoAll(items, { action, changed, order }) {
  const fields = ACTIONS[action];
  const there = new Map(items.map((i) => [i.id, i]));
  const back = new Map();
  const dropped = new Set();
  let kept = 0;
  for (const { id, created, before, after, tag, next } of changed) {
    const item = there.get(id);
    // An item in the trash is out of reach, but for undoing what put it there
    const same = item && item.created === created && inTrash(item) === (action === 'trash') && (action === 'tag' ? item.tags?.includes(tag) : isDeepStrictEqual(part(item, fields), after));
    if (!same) {
      kept++;
      continue;
    }
    if (action === 'tag') {
      back.set(id, change([item], id, { untag: tag })[0]);
      continue;
    }
    const old = { ...item, ...before };
    for (const field of fields) if (!(field in before)) delete old[field];
    if (next) {
      if (isDeepStrictEqual(there.get(next.id), next)) {
        dropped.add(next.id);
        delete old.repeated;
      } else kept++; // With `repeated` still there, so that finishing it again does not make a second one
    }
    back.set(id, old);
  }
  const all = action === 'trash' ? putBack(items.filter((i) => !back.has(i.id)), back, order) : items.filter((i) => !dropped.has(i.id)).map((i) => back.get(i.id) ?? i);
  return { items: all, undone: back.size, kept };
}

/** What is in the trash, the last deleted first, each with the time when it is gone for good */
export const trash = (items) =>
  items
    .filter(inTrash)
    .reverse()
    .sort((a, b) => Date.parse(b.deleted) - Date.parse(a.deleted))
    .map((i) => ({ ...i, gone: gone(i) }));

/** The items without those whose time in the trash is over */
export const expire = (items, { now }) => items.filter((i) => !inTrash(i) || Date.parse(now) < Date.parse(gone(i)));
