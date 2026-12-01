# 青衣游戏：站内客服与私信/群聊图片附件（2026-12-01）

## 本次行为

- 游戏售后客服页面不再展示邮件、微信、QQ、Telegram 等外部联系方式卡片。
- 登录玩家点击「私信网站客服」后，前端调用 `qy_get_website_support_user()`，定位一个有效网站管理员并跳转到现有一对一私信路由。
- 客服账号优先匹配 `qy_site_settings.value.contact.email` 对应的 Auth 邮箱；匹配不到时回退到最早创建且未封禁的管理员。
- 未登录玩家点击时先打开现有登录/注册弹窗。
- 玩家交流群（Discord/Telegram 群组）页面与客服渠道分离，本次不删除玩家交流群入口。

## 图片消息

- 一对一私信与群聊都可以附带图片，也支持纯图片消息。
- 每条消息最多 4 张；每张最大 5 MB。
- 支持 JPG、PNG、WEBP、GIF。
- 图片存储在新的 Supabase Storage 私有桶 `qy-chat-media`。
- 消息记录只保存附件对象路径；前端按访问权限生成 1 小时 Signed URL。
- 私信附件只有消息双方可读；群聊附件只有当前有效群成员可读。
- 不能通过公开 URL 匿名访问聊天图片。
- 上传路径按会话/群组及上传者分层，RPC 再验证附件路径属于当前会话，并检查对象确实存在。

## 修改文件

- `src/app.js`：站内客服入口及私信/群聊图片选择、上传、预览和显示。
- `src/styles.css`：客服卡片与聊天图片控件的桌面/手机响应式样式。
- `version.json`：更新版本号。

## 新增文件

- `supabase/migrations/202612010048_qy_in_site_support_and_chat_images.sql`
- `SUPPORT-AND-CHAT-IMAGE-UPLOAD-20261201.md`

无删除文件。

## 数据库迁移

必须先确认以下基础迁移已在目标 Supabase 项目成功执行：

- 008：私信基础表及 RPC
- 010：网站设置、内容管理基础
- 035：群聊基础表及 RPC
- 039：群聊管理字段（`is_muted`、`member_role`）及群头像存储

再执行 048，一次即可。不要重跑旧迁移。

048 将：
1. 为 `qy_dm_messages` 与 `qy_dm_group_messages` 添加 `attachments jsonb`，默认空数组，不改写旧消息内容。
2. 创建 `qy-chat-media` 私有 Storage bucket（单文件上限 5 MB）。
3. 增加 Storage 上传、读取及未关联对象清理权限函数/策略。
4. 新增站内客服账号解析 RPC。
5. 新增私信/群聊图片发送 RPC。
6. 更新私信和群聊消息读取 RPC，使结果包含 attachments 路径。

不使用 Service Role Key，不公开聊天附件，不直接修改 `auth.users` 或玩家资料。

## 发布验收

1. 在测试 Supabase 执行 048。
2. 确认 `qy-chat-media` 存在且 `public=false`。
3. 一对一私信：分别用两个真实账号互发文字、单张图片、多张图片和纯图片。
4. 群聊：用两个或更多真实成员测试上传与查看；非成员不应取得 Signed URL。
5. 屏蔽双方后，历史私信与附件不应再通过聊天页面读取。
6. 普通用户访问客服页面，点击按钮应跳到配置的客服管理员私信。
7. 未登录访问客服页面，按钮应引导登录。
8. 手机端检查图片预览、发送控件及图片宽度，不应产生横向滚动。

本次代码静态检查不等于线上 Supabase Storage/RPC 已通过验收；迁移和 Preview 部署状态须独立确认。
