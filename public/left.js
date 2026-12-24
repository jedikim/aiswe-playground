/** The line above the list: how many items are not done yet. Empty when there is no list */
export function left(items) {
  if (!items.length) return '';
  const count = items.filter((i) => !i.done).length;
  if (!count) return 'All done';
  return count === 1 ? '1 item left' : `${count} items left`;
}
