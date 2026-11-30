# 青衣游戏 QingYi Game

青衣游戏是基于原生 JavaScript ES Modules、Supabase 与 Cloudflare Pages 的游戏资讯及玩家社区平台。

## 当前主要功能
- 专业版首页、游戏资料库、编辑精选及游戏大厅
- 全站公告、游戏专属公告及独立详情阅读
- 游戏详情页、开服时间、版本设定、礼包、冠名规则及兑换码
- Supabase Auth、玩家资料、签到、积分、经验、等级、称号及成就
- 玩家公开主页、关注、私信、社区发帖、评论、回复和点赞
- 售后客服、玩家论坛与交流群入口
- 青衣网站管理后台：游戏、公告、兑换码、玩家及社区审核
- 管理日志及 5D 数据统计
- 第六阶段 6A–6C：商城商品目录、玩家商城、积分兑换、订单与退款管理
- 第六阶段 6D：限时商城专题、成长任务、活动期进度核验及一次性积分/经验奖励
- 第七阶段 7A–7C：持久化玩家通知中心、Realtime/轮询提醒、通知偏好、私信/社区/成长/商城通知

## 技术结构
- 前端业务逻辑：`src/app.js`
- 全站样式：`src/styles.css`
- 页面入口：`index.html`
- 原始兼容数据：`data/data.json`
- Supabase 迁移：`supabase/migrations/`
- 旧版备份：`legacy/index-legacy.html`

前台优先读取 Supabase 内容库；在数据库内容读取未就绪或暂时失败时，使用 `data/data.json` 作为回退数据源。数据库迁移按文件名顺序及各阶段 SETUP 文档执行，**不要重复运行已经成功的旧迁移**。

## 管理后台
- `#admin`：管理总览
- `#admin/games`：游戏管理
- `#admin/announcements`：公告管理
- `#admin/codes`：兑换码管理
- `#admin/players`：玩家管理
- `#admin/community`：社区审核
- `#admin/stats`：数据统计
- `#admin/audit`：管理操作日志
- `#notifications`：玩家个人通知中心（登录后可查看、筛选、标记已读和删除）
- `#admin/operators`：管理员专属游戏运营后台账号模板

所有敏感写入必须经过 Supabase RLS 或受保护的管理员 RPC。浏览器端仅使用 Supabase Publishable Key；**不得将 Service Role Key 或 Secret Key 放入前端**。

游戏详情中的 `adminUrl` 仍然指向各款游戏自己的运营后台，与青衣网站 `#admin` 管理后台相互独立。

## 5D 统计口径
- 支持最近 7、30、90 天，按 `Asia/Shanghai` 日期汇总。
- 活跃玩家按统计期内主动签到、发帖、评论、点赞、测评、关注或发送私信的未封禁普通玩家去重。
- 玩家等级与积分分布使用现有 `qy_player_stats`。
- 游戏社区参与度使用游戏关联帖子浏览/点赞及测评数。
- 当前未单独采集游戏详情页浏览量，因此不展示游戏详情页浏览量，不以社区帖子浏览量替代。
- 管理操作日志采用每页 50 条的服务器端分页及多条件筛选。

具体部署和迁移说明见：
- `CONTENT-MANAGEMENT-SETUP.md`
- `ADMIN-CONTENT-5B.md`
- `ADMIN-MODERATION-5C.md`
- `ADMIN-ANALYTICS-5D.md`
- `SHOP-6A-SETUP.md`

## 本地预览
需要 Python 3：

```bash
python -m http.server 8000
```

打开 `http://localhost:8000`。本地预览仍需要有效的 Supabase 配置及允许的站点来源，部分登录和数据库功能不能仅凭静态文件测试。

## 青衣商城 6C

6C 增加玩家实际兑换、订单记录、待处理订单取消退款及管理员订单履约。购买/取消/管理员状态变更由 `202611300026_qy_shop_checkout_orders.sql` 中的安全 RPC 处理；订单表对客户端只读，积分与库存不允许客户端直接写入。部署和交易规则请查看 `SHOP-6C-SETUP.md`。

## 青衣商城 6D

6D 增加限时商城专题与成长任务。专题活动只展示活动说明及关联商品，不自动更改商品售价；成长任务通过现有签到、帖子、评论、测评及已完成订单记录核验进度，玩家通过 `qy_shop_claim_campaign()` 一次性领取活动积分/经验。活动领取表对客户端只读，积分余额、经验和交易流水只能由安全 RPC 原子写入。迁移顺序为 `202611300027_qy_shop_campaigns_growth.sql`、`202611300028_qy_shop_campaigns_rpc.sql`，部署说明见 `SHOP-6D-SETUP.md`。


## 第七阶段 7A：通知中心与成长事件联动

7A 增加持久化通知表 `qy_notifications`。通知由数据库触发器生成，覆盖帖子点赞、评论/回复、评论点赞、新粉丝、私信、每日签到、成就解锁、等级提升、商城订单状态和成长任务奖励。私信正文不会复制到通知中；阅读私信时，对应私信通知会同步标记已读。

玩家通过 `#notifications` 查看个人通知，可按类别筛选、仅看未读、标记单条/全部已读、删除及加载更多。头像菜单显示未读数量；Realtime 新通知事件即时更新，并保留轮询兜底。私信页面在收到私信通知时同步刷新当前收件箱或聊天窗口。

本迁移同时将既有成就核对从“访问成就页时核对”扩展为签到、发帖、评论、获赞及升级事件后自动核对；保留现有10项成就条件，不改变原有签到奖励、社区每日100 EXP上限、商城订单和活动奖励规则。部署前请备份数据库，并单独执行 `202611300029_qy_notifications_growth_link.sql`。详细说明见 `NOTIFICATIONS-7A-SETUP.md`。


## 第七阶段 7B：通知实时更新与桌面提醒

- 使用 Supabase Realtime 订阅当前玩家自己的新通知，保留 20 秒轮询兜底。
- 通知中心支持玩家主动开启/关闭浏览器桌面提醒。
- 浏览器页面关闭后不提供推送；本阶段不含 Web Push 或邮件通知。
- 新增迁移：`202611300030_qy_notifications_realtime.sql`。
- 部署说明：`NOTIFICATIONS-7B-SETUP.md`。


## 第七阶段 7C：通知偏好与分组

- 通知中心按今天、昨天、近 7 天、更早分组，并可折叠日期组。
- 玩家可分别启用/停用社区互动、私信、玩家成长、商城订单和系统通知；关闭类别只阻止新通知生成，不删除历史通知。
- 支持按设备本地时钟设置安静时段；安静时段只抑制站内 toast 与浏览器桌面提醒，通知仍会保存并更新未读数。
- 桌面提醒开关按玩家 UID 分别保存在当前浏览器；浏览器 Notification 权限仍由玩家主动授权。
- Realtime、20 秒轮询兜底、历史通知、RLS 和原有触发器继续保留。
- 新增迁移：`202611300031_qy_notification_preferences.sql`；部署说明见 `NOTIFICATIONS-7C-SETUP.md`。


本轮最终整合部署与回归清单见 `FINAL-RELEASE-CHECKLIST.md`。

## Optimization 2.0

- 原游戏运营后台入口已从公开游戏详情移至管理员专属 `#admin/operators` 模板。
- 游戏运营后台密码通过 Supabase Vault 加密保存；管理员单条读取，不在列表、公开 JSON 或审计日志中批量暴露。
- 游戏管理器新增版本设定、玩家礼包、冠名规则与每日福利的结构化表单；常见内容维护不再需要手动编辑 JSON。
- 部署请执行新增迁移 `202611300033_qy_game_operator_vault_and_structured_game_editor.sql`，详见 `GAME-OPERATOR-TEMPLATE-2.0.md`。


## 2026-11-30 私信与管理后台体验修复

- 私信支持 Realtime 通知驱动的聊天/收件箱局部刷新，并使用 20 秒轮询兜底。
- 游戏运营账号保存后会重新加载上方账号列表，立即更新账号与密码状态。
- 公告、游戏和新区编辑表单使用弹窗卡片，支持遮罩、Esc、关闭按钮及移动端滚动。
- 本次仅修改前端和版本标记，不新增 SQL 迁移；详细说明见 `FIX-20261130-DM-ADMIN-UX.md`。
