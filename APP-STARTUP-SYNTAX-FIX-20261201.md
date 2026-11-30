# App Startup Syntax Recovery — 2026-12-01

## Root cause

`src/app.js` contained a malformed template literal in `adminPlayerLastActivityMarkup()`. The final branch of the relative-time ternary opened a template literal but did not close it before the fallback branch. Because `index.html` loads `src/app.js` as an ES module, the browser rejected the entire module during parsing and never initialized the application.

## Fix

Closed the template literal after the `天前` text:

```js
const relative=elapsed<1?"刚刚":elapsed<60?`${elapsed}分钟前`:elapsed<1440?`${Math.floor(elapsed/60)}小时前`:elapsed<43200?`${Math.floor(elapsed/1440)}天前`:"较早之前";
```

Updated `version.json` to force clients to recognize the recovery build.

## Database

No SQL changes. No Supabase data or schema changes.

## Validation

- ES module syntax check for project JavaScript files.
- Relative-time function behavior: just now, minutes, hours, days, old activity.
- ZIP integrity check.

## Deployment

Copy the patch contents into the existing repository while preserving `.git`, commit to `dev`, push, and verify Cloudflare Preview before merging to `main`.
