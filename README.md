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

## 本地预览
需要 Python 3：

```bash
python -m http.server 8000
```

打开 `http://localhost:8000`。本地预览仍需要有效的 Supabase 配置及允许的站点来源，部分登录和数据库功能不能仅凭静态文件测试。
