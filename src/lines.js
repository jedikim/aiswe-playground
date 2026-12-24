// The list as lines for a terminal. No files and no network here, as in list.js
import { byDue } from '../public/due.js';
import { listed } from './list.js';

/** On one line, and without the control characters that a terminal would obey */
export const harmless = (text) => text.replace(/[\t\n\v\f\r\x85\u2028\u2029]+/g, ' ').replace(/\p{Cc}/gu, '\ufffd');

/** One line for each item that is left, the earliest due date first. With `all` also the ones that are done, and a box in front that says which */
export function lines(items, { all = false } = {}) {
  const box = ({ done }) => (all ? (done ? '[x] ' : '[ ] ') : '');
  return byDue(listed(items).filter((i) => all || !i.done)).map((i) => harmless(`${box(i)}${(i.due ?? '').padEnd(10)}  ${i.title}`));
}
