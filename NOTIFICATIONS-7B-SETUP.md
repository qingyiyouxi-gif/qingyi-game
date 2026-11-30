# 青衣游戏第七阶段 7B：通知实时更新与桌面提醒

## 本阶段功能

- 为 `qy_notifications` 启用 Supabase Realtime Postgres Changes。
- 客户端按当前登录 UID 订阅 `INSERT`，并再次检查 `recipient_id` 与当前 UID 完全一致。
- 收到新通知后立即更新头像未读角标；通知中心打开时自动刷新当前列表。
- 继续保留 60 秒未读数轮询，作为 Realtime 未连接或网络异常时的兜底。
- 页面重新可见时刷新未读数；若实时通道未连接，则重新建立订阅。
- 通知中心增加可选“桌面提醒”。必须由玩家主动点击开启并授予浏览器通知权限。
- 页面在后台运行时，收到新通知可以显示浏览器系统通知；点击系统通知后回到站内目标页面，并尝试标记已读。
- 私信系统通知不展示私信正文，只提示收到新私信。
- 玩家可以关闭本浏览器的桌面提醒；设置保存在当前浏览器本地。

## 重要能力边界

本阶段使用浏览器 Notification API，不是 Web Push：
- 网站页面必须仍然在浏览器中打开（可在后台标签页）；关闭浏览器或完全关闭网站后，不会收到推送。
- 浏览器必须支持 Notification API、网站必须处于安全上下文，并由玩家授予通知权限。
- iOS/iPadOS 对网页通知有额外平台限制；本阶段不创建 PWA Service Worker，也不实现关闭网页后的 Web Push。
- 不发送邮件，不连接第三方邮件服务，不需要 VAPID 或 Service Role Key。
- 若浏览器拒绝权限，用户需要在浏览器网站权限设置中重新允许。

## 数据库迁移

只执行：

`supabase/migrations/202611300030_qy_notifications_realtime.sql`

迁移会检查 `public.qy_notifications` 和 `supabase_realtime` publication，并在表尚未加入时添加该表。
迁移不新增表、不修改 029 通知触发器、不改变 RLS 和 RPC。

若 SQL 提示 `supabase_realtime` publication 不存在，请先在 Supabase Dashboard 的 Database > Replication 中启用 Realtime，再重新执行 030。不要手动授予客户端写入通知表的权限。

## 文件变更

修改：
- `src/app.js`
- `src/styles.css`
- `README.md`

新增：
- `supabase/migrations/202611300030_qy_notifications_realtime.sql`
- `NOTIFICATIONS-7B-SETUP.md`

无数据库数据清理或历史通知迁移。

## 部署步骤

1. 备份 Supabase。
2. 确认 029 已成功执行。
3. 单独执行 SQL 030。
4. 上传本说明列出的文件。
5. 部署 Cloudflare Pages。
6. 使用两个普通玩家账号做实时通知测试。
7. 在浏览器中主动启用桌面提醒，再测试页面隐藏时的系统通知。
8. 关闭桌面提醒并测试不再弹出；关闭网站后不应预期收到通知。

## 安全与回退

- 实时订阅只监听 `public.qy_notifications` 的 INSERT，并按 `recipient_id=eq.<当前UID>` 过滤。
- 数据库仍只允许玩家 SELECT 自己的通知；客户端没有 INSERT/UPDATE/DELETE 授权。
- 若 Realtime 未启用或连接失败，60 秒轮询继续更新未读数；通知列表仍可手动刷新。
- 若 7B 前端发生问题，可回退 030 publication 配置及本轮三个前端文件；不得删除 `qy_notifications` 或历史通知。
