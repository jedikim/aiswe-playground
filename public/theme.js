/** The theme on the screen, 'light' or 'dark': the one the person chose, or the one of the device when there is no choice */
export function current(chosen, deviceIsDark) {
  if (chosen === 'light' || chosen === 'dark') return chosen;
  return deviceIsDark ? 'dark' : 'light';
}

/** The theme to switch to */
export function other(theme) {
  return theme === 'dark' ? 'light' : 'dark';
}
