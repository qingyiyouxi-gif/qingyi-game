# 2026-11-30 游戏公告订阅与个人通知页面调整

## 完成内容

1. 游戏详情页新增“订阅游戏通知 / 已订阅·取消订阅”按钮。登录玩家的订阅状态会从 Supabase 读取；游客点击后先登录。
2. 新增数据库订阅表和安全 RPC，订阅关系由 `user_id + game_id` 唯一键约束。
3. 新增公告触发器：游戏公告发布、从草稿转为发布，以及标题/正文/分类/日期/发布时间/图片等内容实质更新时，通知该游戏订阅者。网站级公告不会推送。
4. 游戏公告通知使用现有 `system` 分类，继续使用现有 `qy_notifications` 通知中心、Realtime、未读红点和 system_enabled 偏好。
5. 移除个人通知页的“平台公告”板块，个人通知仍保留原有筛选、设置、安静时段、已读和删除等功能。

## 修改文件

- `src/app.js`
- `src/styles.css`
- `version.json`
- `README.md`
- `supabase/README.txt`
- `supabase/migrations/202611300034_qy_game_announcement_subscriptions.sql`（新增）
- `GAME-ANNOUNCEMENT-SUBSCRIPTIONS-7D-SETUP.md`（新增）
- `FIX-20261130-GAME-ANNOUNCEMENT-SUBSCRIPTIONS.md`（新增）

## 数据库要求

需要执行新增 034 迁移。无须重新执行旧迁移，无须手动添加 Realtime 表；`qy_notifications` 已由 030 加入 `supabase_realtime` publication。

## 验证边界

已执行本地 JavaScript 语法、JSON、CSS 括号与 ZIP 完整性检查。没有连接用户的 Supabase 或 Cloudflare 项目，因此 SQL 运行结果和线上推送仍需在用户环境验证。
