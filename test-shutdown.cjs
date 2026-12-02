const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const headers = fs.readFileSync(path.join(root, '_headers'), 'utf8');
const redirects = fs.readFileSync(path.join(root, '_redirects'), 'utf8').trim();
const legacy = fs.readFileSync(path.join(root, 'legacy/index-legacy.html'), 'utf8');
const workflow = fs.readFileSync(path.join(root, '.github/workflows/supabase-daily-backup.yml'), 'utf8');
const cronSql = fs.readFileSync(path.join(root, 'supabase/shutdown/stop_scheduled_jobs.sql'), 'utf8');

assert.doesNotMatch(html, /<script\b/i, 'shutdown page must not load JavaScript');
assert.doesNotMatch(html, /<form\b|<iframe\b/i, 'shutdown page must not submit or embed player actions');
assert.doesNotMatch(html, /supabase\.co|src\/(?:app|auth)\.js|supabase-js/i, 'shutdown page must not load Supabase or app modules');
assert.match(html, /停止运营公告/);
assert.match(html, /2026 年 12 月 2 日/);
assert.match(html, /不会删除玩家账号/);
assert.match(headers, /script-src 'none'/);
assert.match(headers, /connect-src 'none'/);
assert.match(headers, /Cache-Control: no-store/);
assert.match(headers, /X-Robots-Tag: noindex/);
assert.equal(redirects, '/* /index.html 200', 'all legacy routes must rewrite to the shutdown page');
assert.match(legacy, /http-equiv="refresh" content="0;url=\/"/);
assert.doesNotMatch(workflow, /cron:\s*['"]0 20 \* \* \*['"]/);
assert.match(workflow, /workflow_dispatch:/, 'manual final backup must remain available');
assert.match(cronSql, /qy-auto-public-release/);
assert.match(cronSql, /qy-clean-expired-announcements/);
assert.match(cronSql, /cron\.unschedule/);

console.log('PASS: static shutdown page, no JavaScript/API calls, CSP blocks scripts and connections, no-store/noindex, legacy route rewrite, manual-only backup workflow, and optional pg_cron shutdown script.');
