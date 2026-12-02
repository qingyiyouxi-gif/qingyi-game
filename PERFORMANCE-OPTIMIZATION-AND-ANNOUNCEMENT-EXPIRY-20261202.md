# 青衣游戏全站性能优化与公告过期策略（2026-12-02）

## 本次实施范围

本轮以 `qingyi-game(20261202-134319).zip` 为基线，新增 Supabase 迁移 `062`，并保留历史迁移与 `supabase_guest_reviews.sql` 的逻辑。

### 第一阶段：请求与数据加载

- 私信与群聊历史改为最近 40 条优先，使用 `created_at + id` 游标向前分页；读取旧消息时只标记本页收件消息为已读。
- 私信图片签名逻辑抽取到 `src/dm-media.js`，复用 `createSignedUrls` 批量生成、50 分钟内存缓存、按需加载图片；只有批量签名不可用时才逐项回退。
- 通知策略保留：Realtime 已订阅时不轮询；Realtime 断线时每 45 秒兜底检查，页面隐藏时不发轮询请求。
- 社区评论改为每页 30 条游标分页，批量读取该页评论作者卡片及点赞数据。
- 公共内容同步保留 45 秒节流，并使用 `contentSyncInFlight` 去重并发请求；此部分在基线版本中已实现，本轮不重复增加计时器。

### 第二阶段：后台与业务数据

- 游戏详情页首批读取最多 30 条游戏公告和 30 个兑换码；点击“加载更多”后从数据库分页读取。
- 管理后台公告和兑换码列表首批各读取 50 条，支持按需加载后续页；公告列表使用 `source_key` 作为稳定排序键之一。
- 关注者/关注列表沿用基线已有的游标分页 RPC。
- 商城先读取分类与 24 个商品，搜索、分类、排序与分页由新 RPC `qy_get_public_shop_products_page` 在数据库端执行。
- 个人中心扩展信息沿用基线已有的 `qy_get_my_dashboard_summary` 聚合 RPC，不重复请求。

### 第三阶段：前端资源与缓存

- 对 `images/` 内 PNG 进行无损优化；JPEG 使用高质量渐进式编码，保留原文件名、扩展名与像素尺寸，不改变数据库中已有图片路径。
- 新上传的 JPG / PNG / WEBP 图片会在浏览器端尝试缩放并转为 WebP；只有生成文件至少缩小 8% 才使用新文件。GIF 保留原动画与格式，压缩失败不会阻断原图上传。聊天图片最长边限制 1600px，群头像 640px，后台内容图片 2000px。
- 社区评论只在第一页统计总数，加载更早评论时不再重复扫描整篇帖子的评论总数。管理员删除游戏时，关联全站公告检查使用 JSONB containment/count 查询，不再把全部公告扩展字段下载到浏览器。
- 图片总量约从 26.2 MB 减少约 2.1 MB（实际值以本 ZIP 的文件统计为准）。
- `_headers` 对 `/`、`/index.html`、`/version.txt` 使用 no-store；`/src/*` 与 `/images/*` 使用 1 天缓存和 stale-while-revalidate。
- HTML 内 CSS、主模块与法律脚本带版本参数，避免部署后继续命中旧版本。
- Supabase JS SDK 固定为 `2.57.4`。SDK CDN 改为先尝试主源，再按超时回退第二源；不再在固定 URL 后追加每次变化的时间戳，避免破坏浏览器缓存。
- 将聊天媒体与签名 URL 管理拆到独立 `src/dm-media.js`。主 `app.js` 仍是较大的高耦合模块；更广泛的页面级拆分不在此轮强行进行，以免移动大量共享状态导致回归风险。

## 公告规则

### 管理员发布普通公告

公告编辑器新增“自动删除时间”：

- 永不过期
- 发布后 1、3、7、14、30、90、180 或 365 天删除

计时从首次发布或草稿重新发布时开始。编辑已发布公告的正文或图片不会无故重置原到期时间；管理员修改到期天数后才重新计算。

### 新区公告

当 `scope='game'` 且 `category='新区'` 并且公告发布时，数据库触发器强制设置 `expires_after_days=1`，并以数据库时间加 24 小时设置 `expires_at`。即使前端绕过下拉框，数据库仍执行该规则。

### 自动删除作业

迁移会在 `pg_cron` 已启用时创建每 5 分钟运行一次的作业 `qy-clean-expired-announcements`，调用 `public.qy_cleanup_expired_announcements()` 删除已到期的已发布公告。

**重要：** 若执行迁移时 `pg_cron` 未启用，迁移不会失败，但会显示 NOTICE，自动清理作业不会创建。请先在 Supabase Dashboard 的 Database / Extensions 中启用 `pg_cron`，再运行下面的 SQL 创建作业：

```sql
select cron.unschedule(jobid)
from cron.job
where jobname = 'qy-clean-expired-announcements';

select cron.schedule(
  'qy-clean-expired-announcements',
  '*/5 * * * *',
  'select public.qy_cleanup_expired_announcements();'
);
```

即使清理任务尚未运行，公共首页、公告详情和游戏详情 RPC 已按 `expires_at` 过滤到期公告，不会继续对玩家展示。

## 兑换码公告规则

- 新增兑换码时，表单默认不发布公告。
- 管理员可勾选“同时发布一条兑换码公告”。
- 若兑换码被设置为隐藏，勾选生成的关联公告也会保存为草稿；是否发布仍由原有发布状态控制。
- 数据库 RPC 的 `publish_announcement` 默认值为 `false`，不依赖前端默认值保障规则。
- 编辑既有兑换码时不新增重复公告。

## 数据库迁移

新增文件：

`supabase/migrations/202612020062_qy_performance_pagination_and_announcement_expiry.sql`

迁移包括聊天与评论游标分页 RPC、公告与游戏详情分页 RPC、商城分页 RPC、个人中心摘要 RPC、游标/公告索引、公告到期字段和触发器、自动清理函数、兑换码公告可选开关。

不要重复创建或修改历史迁移。上线前请确认项目已有 001–061，并先在 Supabase 测试项目执行 062。

## 部署顺序

1. 备份当前 Supabase 数据库。
2. 确认历史迁移 001–061 已部署。
3. 在测试项目先启用 `pg_cron`（建议），再运行 062。
4. 检查 062 中新增 RPC 的权限与 RLS 行为：匿名用户只能读取公开分页内容；聊天分页仅 authenticated；个人中心摘要仅当前用户；管理员兑换码创建 RPC 仅 authenticated 且通过 `qy_is_admin()`。
5. 将项目文件覆盖到本地项目，保留本机 `.git` 目录。
6. 推送 GitHub，并通过 Cloudflare Pages Preview 先验收。
7. 正式部署后强制刷新浏览器缓存。
8. 在 Supabase `cron.job` 确认 `qy-clean-expired-announcements` 存在；插入一条测试公告，设置 1 天或在测试库手动设置短到期时间，确认清理函数会删除它。
9. 验收兑换码新增时默认不发布公告，勾选时才创建公告；验收新区公告 24 小时规则。

## 回归与限制

- `test-db-only-loader.cjs`
- `test-dual-currency.cjs`
- `test-profile-dashboard.cjs`
- `test-performance-optimization.cjs`
- JavaScript ES Module 语法检查

本轮完成源码静态检查和项目内回归测试；没有连接生产 Supabase 执行迁移，也没有用真实玩家数据测量 P50/P95 或浏览器 Lighthouse 指标。因此不声称生产环境已经验收。
