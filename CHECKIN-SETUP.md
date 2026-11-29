# 青衣游戏 — 每日签到部署说明

## 规则
- 每日基础：10经验、5青衣积分。
- 第1天1.0倍；第2-6天每一天增加0.1倍；第7天起2.0倍并保持。
- 倍率奖励向下取整；如第2天为11经验、5积分。
- 每连续签到满30天，额外+100经验、+50积分；第60、90天等后续周期重复发放。
- 漏签一天连续天数重置。
- 以 Asia/Shanghai 日期为准，同日仅能签到一次。
- 等级公式当前为：当前等级×100经验升下一级。

## 文件
- `supabase/migrations/202611290001_qy_player_points_foundation.sql`
- `supabase/migrations/202611290002_qy_daily_checkin.sql`

## 执行顺序
先备份数据库，再在 Supabase SQL Editor 按顺序执行两份迁移。第二份依赖第一份。迁移文件不会自动执行。

## 前端
- 个人中心增加“每日签到与奖励”入口。
- 新增 `#checkin` 页面，读取 `qy_player_stats` 与 `qy_daily_checkins`。
- 点击签到调用 `qy_claim_daily_checkin()`，由数据库计算奖励。
- 如果迁移未执行，页面会显示错误提示，不会假装签到成功。

## 验收
用真实已登录测试账号访问 `#checkin`，验证初始余额、签到成功、当天重复签到被拒绝、流水正确。连续30天奖励需要通过测试环境的模拟数据/专用测试账号验证，不建议改动真实用户历史记录。

## 如何正确执行 SQL（重要）
不要把文件路径（例如 `supabase/migrations/...sql`）粘贴到 Supabase SQL Editor。
请在电脑上解压 ZIP，用 VS Code / Notepad 打开 `.sql` 文件，复制文件里的全部 SQL 代码，再粘贴到 SQL Editor 并点击 Run。
先执行 `202611290001_qy_player_points_foundation.sql`，成功后再执行 `202611290002_qy_daily_checkin.sql`。
第二份迁移中已修正 30、60、90 天等每个30天里程碑均会发放额外奖励的条件。
