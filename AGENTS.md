# Working in this repository

- Run `npm test` before you finish. A change in what the app does comes with a test.
- No dependencies. Use what Node.js and the browser already have.
- `src/list.js` holds the rules of the list and touches no files or network. `src/store.js` reads and writes the file. `src/app.js` answers requests. `public/` is the page.
- Text that a person typed goes into the page with `textContent`, never as HTML.
- Never commit keys, tokens or personal data.
