# App module syntax repair — 2026-12-02

## Root cause

`src/app.js` is loaded by `index.html` with `type="module"`. In `adminGameSourcesPage()` the callback passed to `rows.map(row => { ... })` was missing its closing `}` before `.join("")`. This caused the browser module parser to stop with `SyntaxError: Unexpected token ')'` around line 4553 and prevented the whole application module from starting.

## Repair

- Added the missing callback brace: ``</tr>`}).join("")``.
- Added a permanent regression check that parses each entry module with Node's ES-module parser.
- Added version query parameters to the module entry points and imports so browsers fetch the repaired module graph rather than a stale cached copy.
- No database migrations or Supabase data were changed.

## Validation

Run `node test-db-only-loader.cjs` from the project root. The test now includes ES-module syntax checks for `src/app.js`, `src/auth.js`, `src/supabase-config.js`, and `src/legal-consent.js` before the existing loader / security / feature assertions.
