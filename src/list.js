// The rules of the list. No files and no network here, so everything can be tested with plain values
export const LONGEST = 200;
export const LONGEST_TAG = 30;
export const MOST_TAGS = 10;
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
  if (repeat !== undefined && repeat !== null) {
    if (!REPEATS.includes(repeat)) throw new ListError(400, 'Repeat it daily, weekly or monthly.');
    if (!next.due) throw new ListError(400, 'Set a due date first.');
  }
  if (!next.due || next.repeat === null) delete next.repeat;
  if (next.repeat !== 'monthly') delete next.repeatDay;
  // Only then: the 28th that February made of the 31st must not become the day to keep
  else if (repeat !== undefined || next.due !== item.due) next.repeatDay = Number(next.due.slice(8));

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

/** What is in the trash, the last deleted first, each with the time when it is gone for good */
export const trash = (items) =>
  items
    .filter(inTrash)
    .reverse()
    .sort((a, b) => Date.parse(b.deleted) - Date.parse(a.deleted))
    .map((i) => ({ ...i, gone: gone(i) }));

/** The items without those whose time in the trash is over */
export const expire = (items, { now }) => items.filter((i) => !inTrash(i) || Date.parse(now) < Date.parse(gone(i)));
