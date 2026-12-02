# 青衣游戏｜安全、数据性能与长期运营建设

基线：`qingyi-game(20261202-060346).zip`  
本轮新增：数据库迁移 060、加密备份工作流、备份/恢复手册、公开数据摘要与按需详情、游戏订阅中心、游戏资料来源台账、赛季与徽章。

## 一、方向 1：安全与备份

### 本轮实现

- 新增 `.github/workflows/supabase-daily-backup.yml`：每日 UTC 20:00（马来西亚时间次日 04:00）创建全库 PostgreSQL Custom Format dump，再使用 `age` 公钥加密。
- GitHub Actions Artifact 保存加密文件 90 天；可选复制到 Cloudflare R2 私有 Bucket 作为长期独立副本。
- 新增 `scripts/backup-supabase.sh`，供受信任本地环境手动加密备份。
- 新增 `docs/operations/SECURITY-BACKUP-AND-RESTORE-20261202.md`，说明密钥、连接 URI、R2、解密、Staging 恢复演练和生产恢复禁区。
- 数据库 060 迁移把 `qy_game_sources`、`qy_seasons`、`qy_season_player_scores` 的直接表权限全部收回，仅允许经过权限校验的 RPC 访问。
- 隐藏成就改为 RPC + RLS 双层过滤，玩家不能通过直接查询 `qy_achievements` 看到尚未解锁的隐藏徽章。

### 仍需管理员完成的运维动作

- 在 GitHub Repository Secrets 设置 `SUPABASE_DB_URL`、`AGE_RECIPIENT`。
- 离线保存 age 私钥；丢失私钥则备份不可解密。
- 建议配置 Cloudflare R2 相关 Secrets/Variable，并为 Bucket 设私有访问及生命周期/保留规则。
- 手动运行一次 GitHub Action，确认加密备份成功；定期恢复到 Staging 验证。
- 在 Supabase Dashboard 检查项目自身备份/PITR 能力与保留策略。GitHub 备份是独立副本，不替代平台备份。
- Storage 对象文件需要独立备份策略；数据库 dump 仅保存对象元数据和引用，不等于下载了 Storage 文件。

## 二、方向 2：首页摘要优先、详情按需加载

### 本轮实现

- `qy_get_public_home_content()` 仅返回游戏卡片摘要、最多 30 条站点公告摘要和公开站点设置。
- 游戏长介绍、充值礼包/版本资料、该游戏公告与兑换码仅在玩家进入对应游戏详情时，通过 `qy_get_public_game_detail(p_game_id)` 读取。
- 站点公告详情在打开时通过 `qy_get_public_site_announcement(p_source_key)` 获取全文，不再把 360 字摘要误显示成完整公告；公告中心对站点公告与新游上架公告分别分页，旧公告不会永久被首页最近 30 条限制；全文请求失败会提示重试。
- 相关游戏公告需要兑换码时，再按引用的游戏读取完整资料。
- 首页数据量、游戏详情缓存、公告全文读取均保留性能指标；首页游戏卡片简介在数据库聚合层截断为 180 字，避免摘要带入完整长文。
- 公开游戏详情在数据库返回层剔除管理后台地址、内部备注、账号凭据、token、password、secret、API key 等已知敏感字段；前端再保留必要的二次防护。
- 详情/公告异步请求增加路由一致性检查，防止玩家快速切页后旧请求覆盖新页面。
- 为公开游戏、公告、兑换码列表增加匹配过滤/排序的部分索引。

### 后续实测方向

- 使用 `DATABASE-PERFORMANCE-SECURITY-LIVE-AUDIT-20261202.sql` 记录首页摘要和单款游戏详情的 `payload_bytes`、`Execution Time` 与 `Buffers`。
- 若首页摘要 P95 仍高，按首页实际展示内容进一步缩短字段或分批读取；不建议只为追求“一次 RPC”把所有字段重新塞回一个 JSON。
- 对公开摘要评估 15–30 秒 Cloudflare Edge Cache；写入游戏/公告后应清理对应缓存。不可缓存私有个人资料、订单、私信、客服工单或管理 RPC。
- 长期公告历史、兑换码历史和商品目录后续加入分页；不能无限制返回全部历史记录。

## 三、方向 3：订阅、资料来源、徽章和赛季

### 玩家游戏订阅

沿用既有 `qy_game_notification_subscriptions`、`qy_game_notification_set_subscription` 和公告发布通知触发器；新增 `qy_game_notification_subscriptions_list()` 及个人中心“我的游戏订阅”页面。玩家可以查看已订阅游戏并取消订阅；新公告仍进入个人“我的通知”。

### 游戏资料来源管理

新增管理员专属 `qy_game_sources` 台账，记录游戏关联、来源类别、来源名称/URL、内部备注、核实状态、核实人、最近核实时间和下次复核日期。到期未复核的来源会在后台列表里优先显示为待复核/过期。公开 RPC 不输出内部来源备注。

管理员入口：网站管理后台 → 游戏资料来源管理；也可以从单款游戏管理行进入该游戏的来源记录。

### 徽章与赛季

- 为现有成就增加普通、稀有、史诗、传说稀有度、分类、隐藏和限时属性；玩家端按解锁状态显示。
- 通过 RLS 和“我的成就”RPC 隐藏未解锁隐藏徽章；匿名角色对玩家徽章解锁记录显式 `USING (false)`，仅允许 RLS 内部检查返回空结果，不开放读取。
- 新增赛季配置、赛季经验流水累计和公开排行榜。
- 赛季榜以正数经验流水为准；排除 `shop_campaign` 商城活动赠送经验，避免付费/促销活动直接影响竞技排名；赛季锁按 ID 顺序获取；经验奖励 RPC 在写入经验流水前先对有效赛季取得共享锁，赛季结算取得排他锁，确保结算不会漏掉结算前已进入事务的经验。已结算赛季禁止重建排名。
- 管理员可创建草稿/进行中赛季、重建分数；赛季结束后结算操作会先从权威经验流水重算，再封存排名并给前三名发放限定徽章与站内通知。已结算赛季不可重新打开。

管理员入口：网站管理后台 → 赛季与徽章运营。玩家入口：个人中心 → 青衣赛季、我的成就与徽章。

## 四、数据库执行与上线顺序

1. 先确认此前 001–059 已成功部署。
2. 备份线上数据库（建议先完成本轮新增备份流程配置，或至少在 Supabase Dashboard 创建可恢复备份）。
3. 在 Supabase SQL Editor 执行：`supabase/migrations/202612020060_qy_operations_seasons_sources_and_summary_data.sql`。
4. 检查 SQL 执行成功，并在 API Settings/Function schema cache 刷新后测试 RPC。
5. 覆盖项目、推送 GitHub、部署 Cloudflare Pages。
6. 用匿名玩家、普通登录玩家、管理员三种身份验收：首页、游戏详情、公告全文、订阅管理、隐藏成就、赛季排行榜、资料来源后台。
7. GitHub Actions 手动运行一次加密备份，随后做 Staging 恢复演练。

060 迁移不删除玩家账号、帖子、消息、积分、订单、工单或现有成就记录。它会改变隐藏成就的 SELECT RLS 规则，并增加管理来源/赛季所需表和 RPC。

## 五、静态检查边界

静态测试可以检查语法、HTML/CSS 结构、迁移脚本结构、前端传参与结果处理；不能证明线上 RLS、Storage、数据库性能和 GitHub Secrets 已配置。生产上线前必须完成真人账号和真实 Supabase 验收。
