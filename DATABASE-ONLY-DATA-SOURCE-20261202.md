# 青衣游戏｜Supabase 数据库唯一数据源改造（2026-12-02）

## 本轮目标

网站业务内容不再从本地 JSON 文件读取，也不以本地 JSON 作为 Supabase 故障时的替代数据源。Supabase 是游戏、公告、兑换码、站点设置和商城公开目录的唯一真实来源。

## 已完成修改

### 1. 移除本地业务 JSON

已从项目中移除：

- `data.json`
- `data/data.json`

`src/app.js` 不再包含或调用：

- `fetchLocalContentFallback()`
- `mergeRemoteContentWithLocal()`
- `./data/data.json`
- `./data.json`

旧 `legacy/index-legacy.html` 已改为跳转新版入口，避免旧版页面继续请求本地 `data.json`。

### 2. 公开数据读取规则

前台首选调用 Supabase RPC：

`public.qy_get_public_site_content()`

该 RPC 来自已存在的迁移：

`supabase/migrations/202612020058_qy_public_site_content_bundle.sql`

一次读取以下公开数据：

- `qy_games`
- `qy_announcements`
- `qy_redeem_codes`
- `qy_site_settings` 的 `main` 配置
- `qy_shop_categories`
- `qy_shop_products`

若 RPC 尚未部署或暂时不可用，前端只会并行读取上述 Supabase 表；个别 REST 查询失败时，可由 Supabase JS SDK 再次查询对应数据库表。两条兼容路径都不会使用本地 JSON。

所有必需资源均须返回有效数据结构后，前端才将数据源标记为 `supabase` 并进入正常页面。游戏列表为空是有效数据库结果，不会被误判为失败；站点 `main` 设置必须存在。

### 3. 数据库不可用时的行为

首次读取失败时：

- 不显示本地旧数据。
- 展示“暂时无法连接青衣数据库”的页面。
- 显示错误原因和“重新连接数据库”按钮。
- 按 3.5 秒、8 秒、18 秒、40 秒、60 秒间隔自动重试。
- 浏览器网络恢复或页面重新可见时，会立即再次尝试。

网站已进入正常状态后，后台刷新失败会保留最近一次成功从 Supabase 读取的内存数据，并继续重试。这是本次页面会话中的数据库结果，不是本地 JSON 文件，也不会被用作首次访问的数据源。

### 4. 版本检查文件

原 `version.json` 已改为纯文本 `version.txt`，保留部署版本检查功能。它只包含构建版本标识，不包含游戏、公告、玩家或商城业务数据。因此当前网站入口不再请求任何本地 JSON 文件。

浏览器 localStorage/sessionStorage 中仍可能保存桌面通知偏好、构建版本标识或未完成购买请求幂等键；这些是浏览器功能状态，不是业务内容数据库的替代数据源。

## 部署步骤

1. 确认 Supabase 已成功部署迁移 058：`202612020058_qy_public_site_content_bundle.sql`。
2. 不需要新增数据库迁移，本次只修改前端读取策略和静态文件。
3. 将本项目更新到 GitHub 并部署 Cloudflare Pages。
4. 使用 Chrome 无痕窗口打开网站。
5. 打开开发者工具 → Network，确认首次公开内容读取包含 `rpc/qy_get_public_site_content`。
6. Console 执行：

```js
window.qyPerformance.getPublicContentSource()
window.qyPerformance.getLastPublicContentSync()
```

预期数据源为 `supabase`；性能对象应包含读取耗时、响应大小、请求模式和六组资源状态。

## 验收清单

- [ ] 项目中不再存在 `data.json` 和 `data/data.json`。
- [ ] 当前入口没有对本地 `.json` 文件发起业务数据请求。
- [ ] `rpc/qy_get_public_site_content` 返回完整六组数据。
- [ ] 首页游戏、公告和兑换码来自数据库最新记录。
- [ ] 商城目录来自数据库聚合结果。
- [ ] 个人资料、聊天、订单、通知和工单继续通过各自受 RLS/RPC 保护的数据库接口读取。
- [ ] 临时断网时显示连接错误，不显示本地旧游戏内容；网络恢复后可自动重试。
- [ ] 管理员后台内容数据源提示显示 Supabase 数据库。

## 本轮未声称完成的事项

当前环境没有连接用户的线上 Supabase，也未执行真实浏览器交互与线上速度测试。因此本次可以确认代码已移除本地 JSON 回退，且静态检查通过；不能据此声称 Cloudflare 部署后已经达到一秒加载，或线上所有 RLS/RPC 均已实测正常。
