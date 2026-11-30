# 青衣游戏启动数据加载故障修复（2026-12-01）

## 现象
打开 `#games` 等页面后，主内容区一直停留在“正在载入青衣游戏…”。

## 源码诊断
`index.html` 加载 `src/app.js`；`src/app.js` 静态导入 `src/auth.js`；而 `src/auth.js` 又静态导入 jsDelivr 上的 Supabase SDK。
当浏览器无法加载该 CDN 模块时，ES Module 依赖图会在入口代码执行前失败，导致末尾的 `fetch("./data/data.json")` 根本不会运行，初始 loading 占位内容就一直留在页面上。

本次没有浏览器 DevTools Console 日志，因此不能断言用户当时一定是 CDN 故障；本补丁针对这个最可能的启动阻断点增加降级，并补足本地 JSON 读取的超时与备用路径。

## 修复
- `src/auth.js`：将 Supabase SDK 改为带 7 秒超时的动态导入；CDN 加载失败时捕获错误，不再中止整个网站入口模块。
- `src/app.js`：Supabase SDK 不可用时允许公开内容继续使用本地 JSON；登录时显示准确的身份验证暂不可用提示；本地数据优先读取 `data/data.json`，失败时回退根目录 `data.json`，两次读取均设 12 秒超时；最终失败时显示可操作的错误和重新加载按钮。
- `version.json`：更新构建版本标识。

## 数据库与安全
- 不需要 SQL 迁移。
- 不访问或修改 Supabase 表、RPC、RLS 或玩家数据。
- 没有添加 Service Role Key 或其他秘密。
- Supabase SDK 加载失败时，网站的公开静态数据可降级展示；登录、管理后台和依赖 Supabase 的实时内容功能仍需要 SDK/网络恢复后才能使用。

## 检查
- `src/app.js`、`src/auth.js` 通过 Node JavaScript 语法检查。
- `version.json`、`data/data.json`、`data.json` 均为有效 JSON。
- 使用模拟的 SDK 加载失败情形验证：`auth.js` 能捕获导入错误并正常导出模块，`authReady()` 返回 false，不会因 CDN 依赖失败而阻止入口模块继续执行。

## 部署
1. 解压 Patch ZIP。
2. 将压缩包内 `qingyi-game/` 文件夹中的内容复制到本地仓库根目录，覆盖同名文件。
3. 不要覆盖或删除本地 `.git`。
4. GitHub Desktop 确认只出现本补丁的两个源码文件及版本文件变更、一个说明文档新增。
5. Commit 到 `dev` 并 Push，等待 Cloudflare Preview。
6. 验收首页、游戏大厅、游戏详情、公告和登录入口；若仍无法加载，请提供浏览器 F12 → Console 第一条红色错误，以及 Network 中 `app.js`、`auth.js`、`data/data.json` 的请求状态。

本次没有执行数据库 SQL，也没有部署正式环境。
