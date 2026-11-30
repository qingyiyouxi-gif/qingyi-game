# 青衣游戏修复记录：公告管理、上新标签、开服表、玩家最后登录与统计 RPC

## 修复内容
- 公告管理：增加按游戏筛选；列表按公告 date + publish_time（北京时间 UTC+8）倒序，created_at 作为兜底排序。
- 游戏大厅：近 72 小时首次公开上架的游戏显示“新”标签。历史已发布游戏以 created_at 作为 published_at 初始值；草稿首次发布时记录 published_at。
- 开服时间表：增强新区公告结构化字段和正文日期格式识别，允许标题/正文明确标注新区、区服、开服/开放的公告进入解析；仍要求同时识别到区服名和明确开服时间，不猜测日期。
- 玩家管理：使用管理员专用 RPC 从 auth.users 返回 last_sign_in_at，浏览器不直接读取 auth.users。
- 数据统计：修复 024 原 RPC 的 ORDER BY 错误（引用不存在的 community_post_count，正确列为 post_count）。

## 新迁移
- 044：替换 qy_admin_get_analytics(integer)；新增 qy_admin_list_players_with_last_login(text,integer,integer)。
- 045：新增 qy_games.published_at、首次发布触发器及索引。

## 部署顺序
1. 备份 Supabase，并确认 010、023、024 已成功部署；不重复执行旧迁移。
2. 执行 044，再用管理员账号打开数据统计和玩家管理验收。
3. 执行 045，再部署本次前端；此迁移把现有已发布游戏的 published_at 回填为 created_at。
4. 部署前端到 Preview，验证公告筛选/排序、近三天新标签、开服表和最后登录。

## 线上验证边界
本修复包仅包含源码和 SQL 文件；没有连接线上 Supabase、没有执行迁移，也没有部署 Cloudflare。统计 RPC 需要在迁移 044 成功后由管理员真实调用验证。
