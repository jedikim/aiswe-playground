/** What a key press means: 'search', 'add', 'help', 'close' for the help, 'fold' for the open item, or null for nothing. `tag` and `type` are the tagName and type of the element with the focus, `inItem` is whether that is in the open item, the other names but `helpOpen` are those of the keydown event */
export function action({ key, code, ctrlKey, altKey, metaKey, isComposing, tag, type, inItem, helpOpen }) {
  if (ctrlKey || altKey || metaKey || isComposing) return null;
  if (helpOpen) return key === 'Escape' ? 'close' : null;
  // Escape is not typed, so it also works in the fields of the item
  if (key === 'Escape' && inItem) return 'fold';
  // In a select a letter picks the option that starts with it
  if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && type !== 'checkbox')) return null;
  if (key === '/') return 'search';
  if (key === '?') return 'help';
  // With Korean input the key is 'ㅜ' or 'Process', and only the code tells that it is the N key. A Latin letter is what the person meant, wherever it is on the keyboard
  if (key === 'n' || key === 'N' || (code === 'KeyN' && !/^[\p{ASCII}\p{Script=Latin}]$/u.test(key))) return 'add';
  return null;
}
