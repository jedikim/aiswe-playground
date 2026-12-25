import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 3000);
const file = process.env.DATA_FILE ?? new URL('../data/items.db', import.meta.url).pathname;
createApp({ file, password: process.env.PASSWORD, adminPassword: process.env.ADMIN_PASSWORD }).listen(port, () => console.log(`http://localhost:${port}`));
