# 青衣游戏停运脚本

`stop_scheduled_jobs.sql` 用于在最终备份后停止数据库中两个自动运营任务：

- `qy-auto-public-release`：新区/公测自动发布处理器
- `qy-clean-expired-announcements`：过期公告自动清理器

该脚本只取消定时任务，不删除公告、游戏、玩家、订单、积分、青衣币或审计记录。

停运后如需重新开放自动任务，需要人工按原迁移 `041` 和 `062` 的定义重新建立对应 pg_cron job。不要在未经检查的情况下重新运行早期迁移。

`restore_scheduled_jobs.sql` 仅用于明确决定恢复运营自动化时，按迁移 041/062 的原定义重新建立两个任务。它不会恢复 Cloudflare 页面、Supabase 项目暂停状态或玩家端访问。
