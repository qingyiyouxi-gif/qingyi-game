# 青衣游戏问题修复：私信实时显示、运营账号列表刷新、管理表单弹窗

本次基于最新上传的 `qingyi-game(8).zip` 修改。

## 1. 私信实时更新

- 收到私信通知后，立即刷新当前打开的私信收件箱或对应聊天内容。
- 当前正在与发件人聊天时，直接更新消息列表，不重新创建整页，因此不会清空正在输入的草稿。
- 当前处于收件箱时，更新会话摘要和未读数量。
- 保留头像菜单的通知红点；Realtime 断线时每 20 秒进行一次轻量轮询兜底，并在页面重新显示时刷新。
- 不开放 `qy_dm_messages` 的客户端直接读取权限，仍通过原有安全 RPC 读取私信。

依赖原有迁移 `202611300029_qy_notifications_growth_link.sql` 与 `202611300030_qy_notifications_realtime.sql` 已成功执行。本次没有新增数据库迁移。

## 2. 游戏运营后台保存反馈

- 保存账号后，重新读取整个运营账号列表，不再只重新读取编辑卡片。
- 上方游戏卡片会同步更新账号、备注和“已保存密码”状态。
- 保存 RPC 返回值会检查 `saved=true`；没有数据库成功确认时不会弹出成功提示。
- 密码仍由 Supabase Vault 保存，不会写入公开游戏资料、浏览器存储或审计日志。

## 3. 管理表单弹窗

以下表单改为居中弹窗卡片：

- 发布公告 / 编辑公告
- 新增游戏 / 编辑游戏
- 新增新区并发布游戏公告

支持点击遮罩关闭、右上角关闭、取消按钮和 Esc 关闭；表单较长时在弹窗内滚动，手机屏幕也会限制在可视区域内。保存成功后关闭弹窗并刷新列表。

## 4. 关于 `p_game_id` SQL 语法错误

如果 Supabase SQL Editor 显示：

`syntax error at or near "p_game_id"`，并且 `LINE 1` 就是 `p_game_id text,`，说明此次执行的 SQL 从函数参数片段开始了。`p_game_id text,` 不是独立 SQL 语句，必须包含完整的 `CREATE OR REPLACE FUNCTION ... (` 函数声明头。

例如新区 RPC 的声明必须从下面这一行开始，而不是从 `p_game_id text,` 开始：

```sql
create or replace function public.qy_admin_publish_server_open(
  p_game_id text,
  p_server_name text,
  p_open_at timestamptz,
  p_announcement_title text,
  p_announcement_content text,
  p_source_key text,
  p_is_published boolean default true,
  p_pinned boolean default false
)
```

请在 SQL Editor 中打开并执行完整迁移文件，不要只选中函数参数行执行。本次前端更新没有新增 SQL，不需要因为本次 ZIP 重跑 032 或 033。已经成功执行过的旧迁移不要重复执行。

## 5. 本次变更文件

- `src/app.js`
- `src/styles.css`
- `version.json`
- `README.md`
- `FIX-20261130-DM-ADMIN-UX.md`

数据库迁移：无新增。
