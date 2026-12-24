import { harmless, lines } from './lines.js';
import { peek } from './store.js';

const file = process.env.DATA_FILE ?? new URL('../data/items.db', import.meta.url).pathname;
const all = process.argv.includes('--all');
const items = peek(file);
if (!items) console.log(harmless(`There is no list yet: ${file} does not exist.`));
else console.log(lines(items, { all }).join('\n') || (all ? 'The list is empty.' : 'Nothing left to do.'));
