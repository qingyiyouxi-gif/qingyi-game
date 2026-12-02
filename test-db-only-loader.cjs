const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// The browser loads app.js as an ES module. Keep syntax checks in module mode;
// CommonJS --check alone can miss module-grammar failures in this project.
for (const rel of ['src/app.js', 'src/auth.js', 'src/supabase-config.js', 'src/legal-consent.js']) {
  const source = fs.readFileSync(path.join(__dirname, rel), 'utf8');
  const result = spawnSync(process.execPath, ['--input-type=module', '--check'], {
    input: source,
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, `${rel} must parse as an ES module: ${result.stderr || result.stdout}`);
}

const root = __dirname;
const app = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/202612020060_qy_operations_seasons_sources_and_summary_data.sql'), 'utf8');
const workflow = fs.readFileSync(path.join(root, '.github/workflows/supabase-daily-backup.yml'), 'utf8');
const backupScript = fs.readFileSync(path.join(root, 'scripts/backup-supabase.sh'), 'utf8');

// Database-only and summary-first public content contract.
assert.match(app, /rpc\/qy_get_public_home_content/);
assert.match(app, /const requestMode=bundleResult\?\.transport\|\|"rest"/);
assert.match(app, /rpc\/qy_get_public_game_detail/);
assert.match(app, /rpc\/qy_get_public_site_announcement/);
assert.match(app, /rpc\/qy_get_public_site_announcements/);
assert.match(app, /rpc\/qy_get_public_game_launch_announcements/);
assert.match(app, /item\.sourceKey\|\|item\.source_key/);
assert.match(app, /announcementLoadMore/);
assert.match(app, /p_game_id:\s*id\s*\}/, 'PostgREST RPC parameter must be a raw scalar, not an eq. filter');
assert.match(app, /p_source_key:\s*summary\.sourceKey\s*\}/, 'announcement RPC parameter must be a raw source key');
assert.match(app, /async function detail\(id\)[\s\S]*?hydrateGameSummary\(id\)/);
assert.match(app, /async function gameContentDetail\(gameId,token\)[\s\S]*?hydrateGameSummary\(gameId\)/);
assert.match(app, /publicGameDetailCache\.clear\(\)/);
assert.doesNotMatch(app, /fetch\(['"]\.\/data\/data\.json/);
assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /青衣游戏页面启动失败[\s\S]*?超过 12 秒仍未启动/);
assert.doesNotMatch(app, /fetch\(['"]\.\/data\.json/);

// Subscription / source provenance / seasonal feature wiring.
assert.match(app, /qy_game_notification_subscriptions_list/);
assert.match(app, /function profileGameSubscriptionsPage\(/);
assert.match(app, /function adminGameSourcesPage\(/);
assert.match(app, /function adminSeasonsPage\(/);
assert.match(app, /function seasonPage\(/);
assert.match(app, /qy_get_season_leaderboard/);
assert.match(app, /qy_admin_season_finalize/);
assert.ok(app.indexOf('const {error:refreshError}=await supabase.rpc("qy_refresh_my_achievements");') < app.indexOf('supabase.rpc("qy_list_my_achievement_cards")'), 'achievement list must load after unlock refresh completes');

// SQL security, hidden achievements, anti-manipulation and data-source permissions.
assert.match(migration, /create or replace function public\.qy_get_public_home_content\(\)/);
assert.match(migration, /create or replace function public\.qy_get_public_game_detail\(p_game_id text\)/);
assert.match(migration, /create or replace function public\.qy_get_public_site_announcements\(p_limit integer default 30, p_offset integer default 0\)/);
assert.match(migration, /create or replace function public\.qy_get_public_game_launch_announcements\(p_limit integer default 30, p_offset integer default 0\)/);
assert.match(migration, /'gameAnnouncements'/);
assert.match(migration, /coalesce\(s\.value, '\{\}'::jsonb\) - array\['adminUrl','admin_url'/, 'public site settings must remove known sensitive keys at the database layer');
assert.match(migration, /on public\.qy_announcements\(pinned desc, date desc, publish_time desc, sort_order asc, source_key asc\)/, 'announcement archive index must match stable pagination sort');
assert.match(migration, /create table if not exists public\.qy_game_sources/);
assert.match(migration, /create table if not exists public\.qy_seasons/);
assert.match(migration, /create table if not exists public\.qy_season_player_scores/);
assert.match(migration, /drop policy if exists "qy_achievements_read_active"/);
assert.match(migration, /not is_hidden[\s\S]*?public\.qy_is_admin\(\)[\s\S]*?qy_user_achievements/);
assert.match(migration, /grant select on public\.qy_user_achievements to anon;[\s\S]*?using \(false\)/, 'anonymous nested RLS check must fail closed');
assert.match(migration, /'description', pg_catalog\.left\(coalesce\(g\.content_data ->> 'description', ''\), 180\)/, 'home card descriptions must be truncated');
assert.match(migration, /if new\.source_type = 'shop_campaign' then\s+return new;/);
assert.match(migration, /t\.source_type <> 'shop_campaign'[\s\S]*?t\.amount > 0/);
assert.match(migration, /perform public\.qy_admin_rebuild_season_scores\(p_season_id\)/);
assert.match(migration, /order by s\.id\s+for share[\s\S]*?if v_season\.status = 'active'[\s\S]*?qy_season_player_scores/);
assert.match(migration, /qy_award_community_experience[\s\S]*?for share[\s\S]*?qy_experience_transactions/);
assert.match(migration, /已结算赛季的排名已封存，不允许重建/);
assert.doesNotMatch(migration, /pg_catalog\.greatest|pg_catalog\.least/);
assert.match(migration, /if p_status = 'active' then[\s\S]*?qy_admin_rebuild_season_scores\(v_id\)/);
assert.match(migration, /只有进行中的赛季可以结算/);
assert.match(migration, /pg_catalog\.tstzrange/);

// Backup flow encrypts before artifact / R2 storage and uses no committed credentials.
assert.match(workflow, /cron: '0 20 \* \* \*'/);
assert.match(workflow, /age -r "\$AGE_RECIPIENT"/);
assert.match(workflow, /retention-days: 90/);
assert.match(workflow, /R2_ACCOUNT_ID/);
assert.match(backupScript, /pg_dump --format=custom --no-owner --no-acl/);
assert.match(backupScript, /age -r "\$AGE_RECIPIENT"/);
assert.match(backupScript, /\| age -r/, 'local backup streams directly into encryption');
assert.doesNotMatch(backupScript, /--file=/, 'local backup must not write an unencrypted temporary dump');

const jsonFiles = [];
function walk(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.name === '.git' || item.name === 'node_modules') continue;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full);
    else if (/\.json5?$|\.jsonl$/i.test(item.name)) jsonFiles.push(path.relative(root, full));
  }
}
walk(root);
assert.deepEqual(jsonFiles, [], `unexpected local JSON data/config files found: ${jsonFiles.join(', ')}`);

console.log('PASS: database-only summary/detail reads, raw RPC parameters, subscription/source/season UI, hidden badge RLS, shop EXP exclusion, season settlement safeguards, encrypted backup workflow, and no local JSON files.');
