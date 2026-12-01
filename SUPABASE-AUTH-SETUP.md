# 青衣游戏 Supabase 邮箱账号接入说明

## 当前前端状态
已加入邮箱登录、邮箱注册、密码重置界面和 Supabase JS v2 客户端封装。
账号请求只有在配置 `src/supabase-config.js` 后才会发往 Supabase。
配置文件只允许填写 Project URL 与 anon/public/publishable key；禁止填写 service_role/secret key。

## 启用步骤
1. 打开 `src/supabase-config.js`。
2. 将 `SUPABASE_URL` 替换为现有 Supabase 项目的 Project URL。
3. 将 `SUPABASE_ANON_KEY` 替换为现有项目的 anon/public 或 publishable key。
4. 在 Supabase Dashboard → Authentication → Providers → Email 中启用 Email provider。
5. 开启邮箱确认（Confirm email），设置 Site URL 与允许的 Redirect URLs，加入本地测试地址和正式 Cloudflare Pages 域名。
6. 使用测试邮箱注册，确认邮件链接可正常返回网站，再测试登录与密码重置。

## 当前数据库审计报告中需先处理的风险
- `qy_guard_profile_sensitive_fields()` 已在迁移 023 中包含 `avatar_url` 保护逻辑；但仅有函数定义不够，必须执行新增迁移 `202612010053_qy_profile_avatar_guard_trigger.sql` 将其绑定到 `qy_profiles` UPDATE。执行后请通过 `STORAGE-AND-PROFILE-SECURITY-AUDIT-20261201.sql` 确认触发器实际存在并启用。
- `feedback-images` bucket 是 public，且上传策略没有限制对象路径属于当前用户 UID；建议先新增 UID 文件夹限制，并核对旧站上传路径后再收紧，避免旧站上传功能中断。
- `community_comments` 有作者 UPDATE policy，但没有管理员 UPDATE policy；如果管理员需要直接编辑评论，当前策略不满足该需求。管理员删除策略存在。
- `community_posts` / `community_comments` 的 RLS 均检查帖子未锁定，符合锁定后普通用户不能编辑/回复的目标；仍应在真实账号下做正反向测试。
- 14 张 public 表均启用 RLS；`force_rls=false` 本身不应单独视为漏洞。
- `community-images` 上传路径已按 UID 限制；`feedback-images` 尚未做到相同隔离。
- 当前审计 CSV 没有提供 Auth Email Confirmation 实际配置、Redirect URL 清单或真实登录测试结果，因此不能据此断言邮箱验证已开启。

## 数据保护
不要重建 Supabase 项目或删除旧表。任何 SQL policy/trigger 修改前先导出备份，并在现有项目中逐项执行、验证。
