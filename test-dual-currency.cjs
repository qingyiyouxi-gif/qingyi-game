const fs = require('node:fs');
const path = require('node:path');
const root = __dirname;
const app = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
const sql = fs.readFileSync(path.join(root, 'supabase/migrations/202612020061_qy_dual_currency_shop_and_rewards.sql'), 'utf8');
const checks = [
  ['player currency wallet RPC', app.includes('qy_get_my_currency_wallet') && sql.includes('create or replace function public.qy_get_my_currency_wallet()')],
  ['coin wallet ledger with RLS', sql.includes('qy_qingyi_coin_wallets enable row level security') && sql.includes('qy_qingyi_coin_transactions enable row level security')],
  ['points limited to cosmetics', sql.includes("currency_type='points' and item_group='cosmetic'") && sql.includes('青衣积分只能兑换装饰类商品')],
  ['coins limited to top-ups / cash', sql.includes("item_group in ('game_topup','cash_redemption')") && sql.includes('青衣币仅能兑换游戏内充值福利或现金红包')],
  ['no fixed-price zero coin products', sql.includes('qy_shop_products_qingyi_price_check') && sql.includes('price_qingyi_coins>0')],
  ['pending-price product cannot be purchased', sql.includes('该商品价格尚未确定，暂时不能兑换')],
  ['event claims award coins only within live window', sql.includes('v_now<v_campaign.starts_at or v_now>v_campaign.ends_at') && sql.includes("'event_reward'" )],
  ['season settlement is time-gated and one-shot', sql.includes('赛季尚未结束，暂时不能结算') && sql.includes('该赛季已经结算')],
  ['season coin rewards default to zero', /reward_rank1_qingyi_coins bigint not null default 0/.test(sql) && app.includes('reward_rank1_qingyi_coins??0')],
  ['public aggregate preserves private field stripping', sql.includes("'settings', (select coalesce(st.value, '{}'::jsonb) - array['adminUrl'") && sql.includes("coalesce(g.content_data, '{}'::jsonb) - array['adminUrl'")],
  ['UI presents both currencies', app.includes('青衣积分') && app.includes('青衣币') && app.includes('price_qingyi_coins')],
];
let failed = 0;
for (const [name, ok] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed++; }
if (failed) process.exit(1);
console.log(`Dual-currency static checks passed: ${checks.length}/${checks.length}`);
