# 玩家最后活跃时间部署说明（046）

## 目标

玩家管理页显示玩家最近一次成功访问青衣游戏的时间。该字段与 Supabase Auth 的 `last_sign_in_at` 不同：重新登录只是活跃的一种场景，已登录玩家浏览网站时也会更新最后活跃时间。

## 记录规则

- 仅追踪已登录且已取得有效 Supabase 会话的玩家。
- 玩家首次打开网站或登录后，前台页面会立即尝试记录一次。
- 页面标签处于前台可见状态时，约每 60 秒发送一次心跳。
- 玩家切换站内 hash 路由、从其他标签页/应用切回网站、页面从 BFCache 恢复时，会尝试立即更新；客户端与数据库都有节流，数据库至少间隔 15 秒才写入一次。
- 页面进入后台或隐藏时暂停周期心跳；登出时停止追踪。
- 游客不记录；不会记录访问 URL、页面内容或浏览历史。

## 新增对象

- 表：`public.qy_player_activity`
- 玩家写入 RPC：`public.qy_touch_player_activity()`
- 管理员分页 RPC：`public.qy_admin_list_players_with_activity(text, integer, integer)`
- 迁移：`supabase/migrations/202611300046_qy_player_activity_tracking.sql`

## 依赖

执行 046 前，确认数据库具备：

- `public.qy_profiles`
- `public.qy_player_stats`
- `public.community_posts`
- `public.game_reviews`
- `public.qy_is_admin()`

这对应项目已有的玩家成长、内容管理及玩家管理基础（001、010、023）。本迁移不要求重跑这些旧迁移；也不要求重跑 044。

## 部署顺序

1. 先备份 Supabase 数据库。
2. 检查上述依赖对象确实存在。
3. 在 Supabase SQL Editor 执行本迁移 046，一次即可。
4. 执行后可以在 SQL Editor 验证对象：

```sql
select to_regclass('public.qy_player_activity') as activity_table,
       to_regprocedure('public.qy_touch_player_activity()') as touch_rpc,
       to_regprocedure('public.qy_admin_list_players_with_activity(text,integer,integer)') as admin_list_rpc;
```

三列都应返回非 NULL。

5. 将本补丁中的 `src/app.js`、`version.json`、`README.md` 和新迁移/说明文件同步到 `dev`。
6. Preview 部署后，用普通玩家账号登录并浏览网站至少 1–2 分钟。
7. 使用管理员账号打开 `#admin/players`，确认该玩家显示最近活跃时间。
8. 使用第二个玩家测试；游客不应出现在活跃记录表中。

## 安全与数据行为

- `qy_player_activity` 启用 RLS，并撤销 `public`、`anon`、`authenticated` 对表的直接权限。
- 玩家只能调用无参数 RPC，数据库从 `auth.uid()` 取得当前用户，不能指定其他用户 UID。
- 时间由 PostgreSQL `clock_timestamp()` 生成，不信任浏览器客户端时间。
- 管理列表 RPC 要求 `qy_is_admin()` 为真；不向浏览器开放 `auth.users`。
- 每位玩家仅保留一行最新活动时间，不形成逐分钟历史表。
- 表使用 `auth.users(id) on delete cascade`；删除账号时对应活动行随之删除。

## 准确性边界

这不是精确的鼠标/键盘操作追踪，也无法在设备断网、浏览器进程被强制结束、系统休眠或页面突然关闭时获知最后一秒。显示的是最后一次成功写入时间；正常前台浏览时更新时间约为 60 秒一跳。玩家可能把页面留在前台但暂时没有操作，这种情况下仍会持续更新，因此它应理解为“最近前台访问/在线时间”，而不是严格证明玩家正在操作。

本功能不会执行 Web Push、浏览器通知或定位采集。
