# 青衣游戏启动与数据加载热修复（2026-12-02）

## 本轮发现

1. `src/app.js` 的 `loadContentFromSupabase()` 在成功取得首页摘要后，记录性能指标时引用了没有声明的 `requestMode`。这会在数据已返回后产生 `ReferenceError`，导致本轮首次数据初始化进入失败处理分支。
2. 上传截图仍显示 `index.html` 中最初的“正在载入青衣游戏…”占位文案，而不是应用脚本启动后显示的数据库加载状态。仅凭截图不能确定是模块脚本请求失败、部署文件缺失、浏览器拦截还是模块执行异常，因此在 `index.html` 增加启动失败/12 秒超时提示，避免无提示地停留在初始占位界面。

## 已修复

- 将性能指标的传输方式定义为 `bundleResult.transport || "rest"`，避免未声明变量。
- 为首页主模块增加错误事件处理和 12 秒启动看门狗；检测到模块文件未加载或应用仍停留在初始占位界面时，显示明确提示及重新加载按钮。
- 更新静态专项测试，防止 `requestMode` 未声明问题再次出现，并检查启动看门狗。
- 更新 `version.txt`，让已部署页面能识别本次构建版本。

## 数据库与部署注意事项

- 当前前端首页依赖迁移 `202612020060_qy_operations_seasons_sources_and_summary_data.sql` 提供的 `qy_get_public_home_content()` 等 RPC。若线上尚未执行 060，首页 RPC 会返回数据库错误；请先确认 001–059 已执行，再执行 060。
- 本轮没有连接生产 Supabase，也没有执行线上 SQL。静态检查不能替代线上 RLS、RPC 和数据权限验收。
- 若重新部署后仍出现启动失败，请在浏览器开发者工具的 Network 中检查 `src/app.js`、`src/auth.js` 是否为 HTTP 200 且返回 JavaScript；再查看 Console 是否有模块导入错误。

## 检查

- `node --check`：`src/app.js`、`src/auth.js`、`src/legal-consent.js`、`src/supabase-config.js`、`test-db-only-loader.cjs` 均通过。
- `node test-db-only-loader.cjs`：通过。
- 未修改原有数据库迁移、`.gitignore`、Supabase 项目配置或 `supabase_guest_reviews.sql`。
