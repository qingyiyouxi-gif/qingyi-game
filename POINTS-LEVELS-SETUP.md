# 青衣游戏 — 等级、经验与积分数据库基础

本阶段基于最新用户上传 ZIP 创建，仅增加待审阅的 SQL migration，不会自动连接或修改线上数据库。

## 新增对象

- `public.qy_player_stats`：每位玩家一条统计记录，字段包括 `level`、`experience`、`points`、`lifetime_points_earned`。
- `public.qy_point_transactions`：积分增减流水，保留变动额、变动后余额、类型、说明、引用键和时间。
- `qy_profiles` 新增资料时自动创建初始统计行；迁移时也会为现有资料补建统计行。
- 玩家只能读取自己的统计和流水；管理员可读取全部。
- 客户端不能直接 INSERT/UPDATE/DELETE 余额或流水。
- `qy_adjust_points` 仅允许管理员调用，并检查余额不能为负数，支持 reference_key 防止重复入账。

## 尚未决定的产品规则

本阶段没有擅自设定：
- 每日签到奖励多少积分/经验
- 发帖、评论、点赞如何获得经验
- 各等级所需经验门槛
- 积分商城兑换规则及退款规则

这些规则确定后，再开发对应的受控数据库 RPC 和前端 UI。`level` 目前默认 1，`experience` 与积分默认 0。

## 部署注意

1. 先备份 Supabase 数据库。
2. 先在独立测试项目审阅并执行 migration。
3. 确认新表、RLS、触发器和管理员 RPC 正常后，才考虑正式项目。
4. 不要把 service_role / secret key 放入浏览器。
5. 本 ZIP 未执行任何线上 SQL，数据库仍保持原状。
