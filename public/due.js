/** Whether an item should have been done before today ('YYYY-MM-DD', which sorts like the dates). Without a due date it never is */
export function late(item, today) {
  return !item.done && item.due !== undefined && item.due < today;
}

/** The date where the person is, as 'YYYY-MM-DD'. toISOString() would give the date in UTC */
export function today(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** A due date ('YYYY-MM-DD') as a person writes it, like 'Dec 31, 2026'. It is read as UTC, so it has to be written as UTC too */
export function written(due) {
  return new Date(due).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
}

/** The items with the earliest due date first, as a new list. The ones without a due date go last, and equal ones keep their order */
export function byDue(items) {
  const dated = items.filter((i) => i.due !== undefined);
  const undated = items.filter((i) => i.due === undefined);
  return [...dated.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)), ...undated];
}
