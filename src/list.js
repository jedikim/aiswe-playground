// The rules of the list. No files and no network here, so everything can be tested with plain values
export const LONGEST = 200;
export const LONGEST_NOTE = 5000;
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

/** A note, exactly as it was written, or '' when there is nothing but spaces and line breaks in it */
function written(note) {
  if (typeof note !== 'string') throw new ListError(400, 'Write the note as text.');
  if (!note.trim()) return '';
  if (note.length > LONGEST_NOTE) throw new ListError(400, `Keep the note to ${LONGEST_NOTE} characters.`);
  return note;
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

/** The items with these letters in the title or the note, in the same order. Nothing to look for: all of them */
export function search(items, q) {
  const text = plain(q);
  return text ? items.filter((i) => [i.title, i.note ?? ''].some((t) => t.toLowerCase().includes(text))) : items;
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
 * `noteWas` is the note that the person began to edit, '' for none. When it is another one by now, `note` is refused.
 * `repeat` needs a due date and goes with it. Finishing an item that repeats adds the next one, once, with the id and the time in `made`.
 * `today` is the date where the person is who finishes it
 */
export function change(items, id, { title, done, due, note, noteWas, tag, untag, repeat, today }, made) {
  const item = find(listed(items), id);
  if (note !== undefined && noteWas !== undefined && noteWas !== (item.note ?? '')) throw new ListError(409, 'Somebody else changed this note.');
  const left = (item.tags ?? []).filter((t) => plain(t) !== plain(untag));
  const tags = tag === undefined ? left : withTag(left, tag);
  const next = {
    ...item,
    ...(title === undefined ? {} : { title: clean(title) }),
    ...(done === undefined ? {} : { done: done === true }),
    ...(due === undefined || due === null ? {} : { due: day(due) }),
    ...(note === undefined ? {} : { note: note === null ? '' : written(note) }),
    ...(repeat === undefined ? {} : { repeat }),
    tags,
  };
  if (due === null) delete next.due;
  if (!next.note) delete next.note;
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
  const { id, title, done = false, created = now, due, note, tags = [], repeat, repeatDay, repeated = false } = item ?? {};
  const next = { title: clean(title), done: flag(done, 'done'), created };
  // The letters that the path /api/items/<id> takes. With others nobody could change or delete the item
  if (id !== undefined && !(typeof id === 'string' && /^[\w-]+$/.test(id))) throw new ListError(400, 'Write the id as text with only A-Z, a-z, 0-9, _ and -.');
  if (id?.length > LONGEST_ID) throw new ListError(400, `Keep the id to ${LONGEST_ID} characters.`);
  if (id !== undefined) next.id = id;
  if (typeof created !== 'string' || Number.isNaN(Date.parse(created))) throw new ListError(400, 'Write created as a date.');
  if (due !== undefined) next.due = day(due);
  if (note !== undefined && written(note)) next.note = note;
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

/** What is in the trash, the last deleted first, each with the time when it is gone for good */
export const trash = (items) =>
  items
    .filter(inTrash)
    .reverse()
    .sort((a, b) => Date.parse(b.deleted) - Date.parse(a.deleted))
    .map((i) => ({ ...i, gone: gone(i) }));

/** The items without those whose time in the trash is over */
export const expire = (items, { now }) => items.filter((i) => !inTrash(i) || Date.parse(now) < Date.parse(gone(i)));
