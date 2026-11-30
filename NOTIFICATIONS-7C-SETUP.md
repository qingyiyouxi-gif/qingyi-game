# 青衣游戏第七阶段 7C：通知偏好、分组与提醒控制

## 本阶段内容

- 通知中心按本地日期分组：今天、昨天、近 7 天、更早；各日期组可折叠。
- 增加五类持久化通知接收偏好：社区互动、私信、玩家成长、商城订单、系统通知。
- 玩家关闭某类别后，数据库中央通知写入器会跳过该类别后续新通知；已存在的历史通知不会删除。
- 增加安静时段设置。安静时段按当前设备本地时钟计算，只暂停站内弹出提示及浏览器桌面提醒；通知仍正常写入、保留未读计数及 Realtime 更新。
- 桌面提醒开关改为按当前玩家 UID 分开保存，避免同一浏览器上不同账号共用一个开关状态。
- 保留 7B Supabase Realtime、60 秒轮询兜底及主动授权的 Notification API，不实现 Web Push 或邮件推送。

## 数据库迁移

只执行：

`supabase/migrations/202611300031_qy_notification_preferences.sql`

依赖：029 通知表及内部通知写入器、030 Realtime publication。

迁移新增：
- `public.qy_notification_preferences`
- `public.qy_notifications_get_preferences()`
- `public.qy_notifications_update_preferences(...)`

同时以原签名替换 `public.qy_notifications_insert_internal(...)`，按接收者的类别偏好决定是否写入新通知。原有 029 触发器不需要重建，通知表及历史通知不变，030 Realtime 配置不变。

## 安全规则

- `qy_notification_preferences` 开启 RLS，客户端不获得直接表读写权限。
- 玩家只能通过两个受保护 RPC 读取/修改自己的偏好；RPC 使用 `auth.uid()` 确定目标用户，不接受客户端传入 user_id。
- `qy_notifications_insert_internal` 继续撤销客户端执行权限，仅由受信任数据库触发器在受保护上下文中调用。
- 类别默认全部开启；关闭类别只阻止之后的新通知，不删除历史记录。
- 安静时段仅在客户端决定是否显示 toast / 浏览器桌面提醒，不改变通知入库、未读数、Realtime 和通知中心历史。
- 桌面提醒授权仍是浏览器级权限，偏好开关按账号保存在当前浏览器 localStorage；关闭浏览器后仍不提供 Web Push。

## 部署步骤

1. 备份 Supabase。
2. 确认 029、030 已经成功执行。
3. 单独执行 `202611300031_qy_notification_preferences.sql`。
4. 上传本说明列出的代码文件并部署 Cloudflare Pages。
5. 使用两个普通玩家账号验证偏好隔离、类别开关、安静时段、通知分组和 Realtime。
6. 将桌面提醒分别在两个账号下开启/关闭，确认状态按 UID 独立保存。

## 文件变更

修改：
- `src/app.js`
- `src/styles.css`
- `README.md`

新增：
- `supabase/migrations/202611300031_qy_notification_preferences.sql`
- `NOTIFICATIONS-7C-SETUP.md`

删除：无。

## 验证 SQL

执行后可用以下只读语句核对对象与默认设置：

```sql
select to_regclass('public.qy_notification_preferences') as preferences_table,
       to_regprocedure('public.qy_notifications_get_preferences()') as get_preferences_rpc,
       to_regprocedure('public.qy_notifications_update_preferences(boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone)') as update_preferences_rpc;

select count(*) as preference_rows,
       count(*) filter (where social_enabled and message_enabled and growth_enabled and shop_enabled and system_enabled) as all_categories_enabled
from public.qy_notification_preferences;
```

不要查询或导出其他玩家的偏好内容给普通用户；上述统计仅供管理员在 SQL Editor 中核对迁移对象和默认行数。
