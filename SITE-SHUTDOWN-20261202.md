# 青衣游戏停运执行说明（2026-12-02）

## 本版本做了什么

- `index.html` 已替换为独立停运公告页，不加载 `src/app.js`、`src/auth.js`、Supabase SDK 或其他业务脚本。
- CSP 设置 `script-src 'none'` 与 `connect-src 'none'`，页面无法执行脚本，也不能发出 fetch/XHR/WebSocket 等数据请求。
- `_redirects` 将旧页面路径统一重写到停运公告，避免 `/legacy/` 等旧入口继续提供玩家功能。
- `legacy/index-legacy.html` 也已转为停运跳转页。
- `_headers` 使用 no-store 并禁止搜索引擎索引。
- GitHub 自动备份的每日定时触发已关闭，但保留 `workflow_dispatch`，供管理员在最终备份时手动运行。
- 未删除 Supabase 表、玩家数据、交易记录、对象存储文件、历史迁移或业务源码。

## 推荐执行顺序

1. **先完成最终备份，再暂停数据库项目。** 在 Supabase 仍运行时，使用 GitHub Actions 手动运行 `Supabase final manual database backup`。下载加密备份，确认文件大小非零，并在安全环境验证 age 私钥可以解密。age 私钥必须离线保存。若配置了 R2，也检查备份对象已经上传。
2. **另行备份 Storage 文件。** 数据库 `pg_dump` 不包含 Storage 对象本身。项目目前使用的主要 bucket 名称包括 `qy-chat-media`、`qy-group-media`、`qy-content-images`、`shop-detail-media`、`shop-product-media`。如需保留图片/附件，需从 Supabase Storage 单独导出这些对象。
3. 将本项目推送至 GitHub，并通过 Cloudflare Pages 部署停运版本。部署后检查首页、旧 hash 路由、`/legacy/index-legacy.html` 均显示停运公告。
4. 完成必要的订单/交付/退款凭证保存后，进入 Supabase Dashboard，根据当前套餐及项目政策确认暂停/保留选项，再执行项目 Pause（暂停）。暂停 Supabase 是阻止旧标签页或直接 REST/Auth 请求继续访问后端的最强方式；它会同时停止管理员使用 Supabase 的能力。
5. 如果暂时不暂停 Supabase，至少在 Supabase Dashboard 中关闭公开注册，并评估关闭 Data API/项目 API。仅部署静态停运页不会阻止已经打开的旧页面或掌握公开 anon key 的客户端直接请求 Supabase。

## 重要边界

- 本 ZIP 只关闭网站前端并提供数据库定时任务停止脚本；它不会代替管理员在 Cloudflare、Supabase 或 GitHub Dashboard 执行操作。
- `stop_scheduled_jobs.sql` 建议在最终备份完成后执行。它只取消两个自动运营 cron job，不删除业务数据。
- 不要在没有备份的情况下删除 Supabase 项目、清空数据库、删除 Storage bucket 或轮换/撤销仍用于备份的数据库凭据。
- 若希望今后彻底放弃项目，应在已确认数据库与 Storage 备份可恢复后，再单独决定是否删除 Supabase 项目、Cloudflare Pages 项目和 GitHub 仓库。删除操作不包含在本次停运包内。
