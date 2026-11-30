# QingYi Game 优化 2.0 部署说明

本次包含两个主要升级：

1. 将各游戏原有运营后台入口和登录资料集中到管理员专属「游戏运营后台模板」。
2. 游戏管理编辑器增加版本设定、玩家礼包、冠名规则与每日福利的简易表单。

## 一、数据库迁移

先备份 Supabase，再单独执行：

`supabase/migrations/202611300033_qy_game_operator_vault_and_structured_game_editor.sql`

迁移依赖现有 5A–7C 结构及 `public.qy_is_admin()`。迁移会启用/使用 Supabase Vault；若提示 Vault 扩展不可用，请先在 Supabase Dashboard → Database → Extensions 启用 Vault，再重新执行这份迁移。

不需要重新执行 001–032。

## 二、运营后台模板

入口：青衣网站管理后台 → 游戏运营后台模板，或游戏管理列表中单款游戏的「运营账号」。

- 原 `adminUrl` 会自动迁移到运营后台模板的登录地址。
- 迁移后从 `qy_games.content_data` 和公开 JSON 中移除 `adminUrl`。
- 每款游戏一行，包含封面、名称、登录 URL、账号、备注和是否已有密码。
- 密码用 Supabase Vault 加密；列表 RPC 不返回密码明文，只有管理员打开单款游戏编辑器时才读取该条密码。
- 留空密码表示不修改；勾选清除密码才会删除 Vault 中的保存值。
- 运营账号修改会进入管理审计日志，但日志不包含密码或 Vault secret ID。

本次不会自动生成或猜测用户名、密码；原资料只有后台 URL，没有密码的游戏需要管理员自行录入账号和密码。

## 三、游戏资料简易编辑

进入青衣网站管理后台 → 游戏管理 → 编辑游戏：

- 版本设定：添加章节，填写标题、说明、每行一个要点、备注。
- 玩家礼包：新增礼包区块，逐项填写名称、奖励和备注。
- 冠名规则与奖励：新增冠名区块，逐项填写规则/奖励。
- 每日福利：普通文本框。

保存时仍生成与现有前台兼容的 `versionSettings`、`rechargePackages` 和 `dailyBenefits` 数据结构。高级 JSON 仅保留开服时间表、长介绍等其他扩展字段。

## 四、上传 GitHub

详见本次交付消息的变更文件清单。至少包含 `src/app.js`、`src/styles.css`、两个 JSON 回退文件、`version.json`、本说明及 SQL 033。

`version.json` 已升级版本号。部署后，现有版本检查器会提醒仍打开旧页面的玩家刷新；有未保存表单时不会强制丢弃输入。

## 五、安全说明

- 不在前端配置 Service Role Key。
- 不把密码写入 JSON、`qy_games.content_data`、浏览器 localStorage 或审计日志。
- 运营账号表不授予 anon/authenticated 直接访问权限，只通过管理员 RPC 使用。
- 密码保存在 Supabase Vault；实际读取/保存权限由 `qy_is_admin()` 检查。
- 若 Vault 未启用，迁移会报错停止，不会降级为明文存储。
