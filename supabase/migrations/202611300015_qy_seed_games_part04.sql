-- 青衣游戏第五阶段 SQL 修正版：分批执行，避免 SQL Editor 超长输入截断。
begin;
insert into public.qy_games(id,name,status,status_label,is_best,sort_order,is_published,content_data)
select x->>'id',x->>'name',coalesce(x->>'status',''),coalesce(x->>'statusLabel',''),
       coalesce((x->>'isBest')::boolean,false),coalesce((x->>'__seed_sort_order')::integer,0),true,
       (x - 'announcements' - 'redeemCodes' - '__seed_sort_order')
from jsonb_array_elements('[{"id":"games15","name":"火影忍者：木叶高手","avatar":"images/hyrd.png","type":"经典IP / 放置卡牌策略","score":0,"status":"preparing","description":"火影IP策略卡牌手游，融合放置养成与回合制策略战斗，主打高福利招募、轻松养成及忍者阵容搭配。","isBest":false,"longDescription":"👑《火影忍者：木叶高手》\n\n火影IP策略卡牌｜热度拉满｜超高在线人数！\n\n【游戏类型】经典IP + 放置卡牌回合制策略战斗机制手游\n\n【第一亮点：高福利招募机制】\n游戏内置“千抽福利”及“百忍集结”等活动，每日登录可自选高星忍者，并设有心愿单保底机制，方便定向组建阵容。\n\n【第二亮点：轻松放置与无损养成】\n角色等级和装备支持一键继承与零损耗替换，避免前期养成失误造成资源浪费；离线也能持续积累经验与铜币。\n\n【第三亮点：流派与阵容搭配】\n忍者品质分为 SSS+、SSS、SS 和 S。主流阵容包括以卡卡西、佐助、奇拉比为核心的易伤爆发队，以及依赖护盾与反击的生存反击流。\n\n【特色福利与活动】\n• 开局直送千抽福利、VIP13\n• 爆改在线修炼时间\n• 爆改活动次数，每天活动打到爽\n• 爆改活跃度，每日、每周可获取大量忍币等稀有物品\n\n当前状态：准备中。后续开放信息请关注青衣游戏公告。","serverSchedule":[],"serverScheduleNote":"游戏目前准备中，开服时间待公布。","redeemCode":"","downloadUrl":"","registerUrl":"","shopUrl":"","adminUrl":"","region":"待补充","platforms":["待补充"],"language":"中文","updatedAt":"2026-11-29","statusLabel":"准备中","newGameDate":"2026-11-29","__seed_sort_order":14}]'::jsonb) as t(x)
on conflict (id) do nothing;
commit;
