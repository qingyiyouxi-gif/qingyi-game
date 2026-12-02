# 部署 060 与备份启用清单

## 数据库迁移前

- [ ] 确认迁移 001–059 已在线成功执行。
- [ ] 备份当前线上数据库。
- [ ] 确认当前管理员账号能正常登录网站管理后台。

## 执行迁移

- [ ] 在 Supabase SQL Editor 执行 `supabase/migrations/202612020060_qy_operations_seasons_sources_and_summary_data.sql`。
- [ ] 确认无 SQL 错误，最后 `COMMIT` 成功。
- [ ] 等待 PostgREST schema cache reload，或在 Dashboard API 设置中 reload schema。
- [ ] 用匿名请求测试 `qy_get_public_home_content`、`qy_get_public_game_detail`、`qy_get_public_site_announcement`、`qy_get_public_site_announcements`、`qy_get_public_game_launch_announcements`。
- [ ] 用登录玩家测试 `qy_game_notification_subscriptions_list`、`qy_get_public_seasons`、`qy_get_season_leaderboard`、`qy_list_my_achievement_cards`。
- [ ] 用未解锁隐藏徽章的普通玩家直接查询 `qy_achievements`，确认隐藏记录不返回；用管理员账号核对后台可见。
- [ ] 用非管理员账号调用来源管理/赛季管理 RPC，确认返回权限错误。

## 部署前端

- [ ] 覆盖本地项目并保留本地 `.git`。
- [ ] 检查 Git diff，不提交任何 `.env`、数据库 URI、age 私钥、备份文件。
- [ ] GitHub Preview / Cloudflare Preview 测试无误后再部署正式环境。

## 启用备份

- [ ] GitHub Secrets：`SUPABASE_DB_URL`、`AGE_RECIPIENT`。
- [ ] 本地离线保存 age 私钥的至少两份受保护副本。
- [ ] 如需长期备份，配置 R2 Secrets 和 `R2_BACKUP_BUCKET` Repository Variable。
- [ ] 在 Actions 中手动运行 `Supabase encrypted database backup`。
- [ ] 下载 Artifact 并使用私钥解密，运行 `pg_restore --list`。
- [ ] 至少每月恢复到 Staging 并验证登录、游戏、商城、通知、聊天、工单等核心功能。

## 玩家体验验收

- [ ] 首页首次打开无本地 JSON 回退，摘要 RPC 正常。
- [ ] 点击游戏后才读取完整游戏详情。
- [ ] 站点公告详情能读取全文；网络失败时不会把摘要当全文。
- [ ] 玩家能订阅/取消游戏通知，并收到新公告通知。
- [ ] 玩家只能看到已解锁的隐藏徽章。
- [ ] 赛季排行榜不会把商城活动赠送经验计入排名。
- [ ] 管理员能新增、编辑来源，并查看到期/过期状态。
- [ ] 管理员能创建赛季；赛季结束后只允许通过结算动作发放前三名徽章。
