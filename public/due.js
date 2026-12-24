/** Whether an item should have been done before today ('YYYY-MM-DD', which sorts like the dates). Without a due date it never is */
export function late(item, today) {
  return !item.done && item.due !== undefined && item.due < today;
}

/** The date where the person is, as 'YYYY-MM-DD'. toISOString() would give the date in UTC */
export function today(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}
