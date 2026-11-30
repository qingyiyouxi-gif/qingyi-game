-- 青衣游戏第五阶段 SQL 修正版：分批执行，避免 SQL Editor 超长输入截断。
begin;
insert into public.qy_announcements(
  source_key,scope,game_id,category,title,date,publish_time,content,pinned,banner_images,sort_order,is_published,content_data
)
select x->>'source_key',x->>'scope',nullif(x->>'game_id',''),coalesce(x->>'category','公告'),
       coalesce(x->>'title','未命名公告'),coalesce(x->>'date',''),coalesce(x->>'publish_time',''),
       coalesce(x->>'content',''),coalesce((x->>'pinned')::boolean,false),
       array(select jsonb_array_elements_text(coalesce(x->'banner_images','[]'::jsonb))),
       coalesce((x->>'sort_order')::integer,0),true,x->'content_data'
from jsonb_array_elements('[{"source_key":"game:games15:0","scope":"game","game_id":"games15","category":"游戏上新","title":"👑 火影忍者：木叶高手｜新游上架，准备中","date":"2026-11-29","publish_time":"17:16","content":"👑【火影忍者：木叶高手】现已加入青衣游戏，当前状态：准备中。\n\n➡️ 火影IP策略卡牌｜热度拉满｜超高在线人数！\n\n✨【游戏类型】经典IP + 放置卡牌回合制策略战斗机制手游\n\n✅【第一亮点：高福利招募机制】\n游戏内置“千抽福利”及“百忍集结”等活动，每日登录可自选高星忍者，且设有心愿单保底机制，方便定向组建阵容。\n\n✅【第二亮点：轻松放置与无损养成】\n角色等级和装备支持一键继承与零损耗替换，避免前期养错卡浪费资源；离线也能持续积累经验与铜币。\n\n✅【第三亮点：流派与阵容搭配】\n忍者品质分为 SSS+、SSS、SS 和 S。主流阵容包括以卡卡西、佐助、奇拉比为核心的易伤爆发队，以及依赖护盾与反击的生存反击流。\n\n🔥【开局福利】\n• 开局直送千抽福利、VIP13\n• 爆改在线修炼时间\n• 爆改活动次数，每天活动打到爽\n• 爆改活跃度，每日、每周白嫖大量忍币等稀有物品\n\n📌 当前状态：准备中。游戏下载、注册及开服信息待后续公布，敬请关注青衣游戏！","pinned":false,"banner_images":[],"sort_order":0,"content_data":{"date":"2026-11-29","publishTime":"17:16","category":"游戏上新","title":"👑 火影忍者：木叶高手｜新游上架，准备中","content":"👑【火影忍者：木叶高手】现已加入青衣游戏，当前状态：准备中。\n\n➡️ 火影IP策略卡牌｜热度拉满｜超高在线人数！\n\n✨【游戏类型】经典IP + 放置卡牌回合制策略战斗机制手游\n\n✅【第一亮点：高福利招募机制】\n游戏内置“千抽福利”及“百忍集结”等活动，每日登录可自选高星忍者，且设有心愿单保底机制，方便定向组建阵容。\n\n✅【第二亮点：轻松放置与无损养成】\n角色等级和装备支持一键继承与零损耗替换，避免前期养错卡浪费资源；离线也能持续积累经验与铜币。\n\n✅【第三亮点：流派与阵容搭配】\n忍者品质分为 SSS+、SSS、SS 和 S。主流阵容包括以卡卡西、佐助、奇拉比为核心的易伤爆发队，以及依赖护盾与反击的生存反击流。\n\n🔥【开局福利】\n• 开局直送千抽福利、VIP13\n• 爆改在线修炼时间\n• 爆改活动次数，每天活动打到爽\n• 爆改活跃度，每日、每周白嫖大量忍币等稀有物品\n\n📌 当前状态：准备中。游戏下载、注册及开服信息待后续公布，敬请关注青衣游戏！"}}]'::jsonb) as t(x)
on conflict (source_key) do nothing;
commit;
