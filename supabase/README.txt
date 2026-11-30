# 青衣游戏第五阶段 5A：Supabase 内容库与管理员基础（SQL 修正版）

## 修正原因

原版单文件迁移约 159 KB，包含整份游戏、公告和兑换码 JSON。Supabase SQL Editor 本次在兑换码 JSON 字符串结束前截断输入，触发 `unterminated dollar-quoted string`。这不是某个兑换码内容错误。

现在将内容拆成多个较小 SQL 文件；数据使用转义后的 JSON 字符串字面量，不再把大型数据集放在同一个 dollar-quoted 字符串中。每个数据批次都有独立 `BEGIN/COMMIT`，并保留 `ON CONFLICT DO NOTHING`，可安全重跑，不覆盖管理员后来编辑的数据。

## 执行前

1. 确认 Supabase 项目仍是青衣游戏正在使用的项目。
2. 建议先建立数据库备份/恢复点。
3. 本方案依赖现有 `public.qy_is_admin()`、`qy_profiles`、`qy_player_stats`、`community_posts`、`community_comments`、`game_reviews`、`qy_avatar_requests` 和 Supabase Storage。
4. 不要重新执行 001–009 旧迁移。
5. 不要把 Service Role / Secret Key 放在前端。
6. **不要再运行旧的 159 KB 单文件版本**；它已被本目录中的 schema-only 010 文件替换。

## 执行方式

请在 Supabase Dashboard → SQL Editor 中，按以下顺序逐份打开并运行。每次只运行一个文件，等待成功后再运行下一个，不要把所有文件合并成一次超长提交。

1. `202611300010_qy_content_management_foundation.sql`（24,388 bytes）
2. `202611300011_qy_seed_site_settings.sql`（597 bytes）
3. `202611300012_qy_seed_games_part01.sql`（15,307 bytes）
4. `202611300013_qy_seed_games_part02.sql`（16,270 bytes）
5. `202611300014_qy_seed_games_part03.sql`（16,361 bytes）
6. `202611300015_qy_seed_games_part04.sql`（2,325 bytes）
7. `202611300016_qy_seed_announcements_part01.sql`（15,395 bytes）
8. `202611300017_qy_seed_announcements_part02.sql`（15,860 bytes）
9. `202611300018_qy_seed_announcements_part03.sql`（3,635 bytes）
10. `202611300019_qy_seed_redeem_codes_part01.sql`（18,070 bytes）
11. `202611300020_qy_seed_redeem_codes_part02.sql`（7,375 bytes）
12. `202611300021_qy_verify_content_seed.sql`（1,133 bytes）

## 初始数据核对

全部脚本成功后，最后一个 `qy_verify_content_seed` 脚本会检查初始数据。应至少得到：

| 数据 | 预期数量 |
|---|---:|
| 游戏 `qy_games` | 15 |
| 公告 `qy_announcements` | 16 |
| 兑换码 `qy_redeem_codes` | 53 |
| 网站设置 `qy_site_settings` 的 `main` | 1 |

兑换码唯一键为 `(game_id, code)`，不同游戏可以使用相同码值。三国志战略版 `games12` 的 `YHSGZ888`、`YHSGZ999`、`YHSGZ666` 均会保留。

## 如果之前的 SQL 报错

原迁移使用显式 `BEGIN` 和 `COMMIT`。该次在 SQL 解析阶段报告未结束的 dollar quote，正常情况下整笔事务不会提交。新脚本均使用 `CREATE ... IF NOT EXISTS`、`DROP POLICY IF EXISTS`、`ON CONFLICT DO NOTHING` 等幂等模式；如果之前留下了少量对象，重跑前述新脚本不会删除旧表或清空数据。

若想先确认表是否存在，可先执行只读检查：

```sql
select
  to_regclass('public.qy_games') as qy_games,
  to_regclass('public.qy_announcements') as qy_announcements,
  to_regclass('public.qy_redeem_codes') as qy_redeem_codes,
  to_regclass('public.qy_site_settings') as qy_site_settings;
```

如出现其他数据库错误，请停止后续脚本并把完整错误发回，不要删除表或重复执行旧版大文件。

## 执行 SQL 后部署

本阶段应用代码变更仍为：
- `index.html`
- `src/app.js`
- `src/styles.css`

迁移文件清单见本说明前面的执行顺序。SQL 全部成功后，再部署 Cloudflare Pages 并测试网站后台与前台读取。

## 游戏运营后台模板（优化 2.0）

各款游戏原有运营后台 URL 已迁移至青衣网站管理员专属的 `#admin/operators` 模板；游戏详情页不再公开显示隐藏后台入口。运营账号、备注由管理员 RPC 管理，密码使用 Supabase Vault 加密保存。详见 `GAME-OPERATOR-TEMPLATE-2.0.md`。


## 第七阶段 7D：订阅游戏公告通知

新增增量迁移：`migrations/202611300034_qy_game_announcement_subscriptions.sql`。依赖现有内容表、通知表和通知偏好迁移已成功部署。请只执行 034，不要重跑 001–033。详细说明见项目根目录 `GAME-ANNOUNCEMENT-SUBSCRIPTIONS-7D-SETUP.md`。
