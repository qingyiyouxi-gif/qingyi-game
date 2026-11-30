-- 青衣游戏第五阶段 SQL 修正版：分批执行，避免 SQL Editor 超长输入截断。
begin;
insert into public.qy_site_settings(setting_key,value)
values ('main', '{"siteName":"青衣游戏","contact":{"qq":"暂无","wechat":"sanmoupeijiangqingyi","email":"qingyiyouxi@gmail.com","hours":"每日 10:00 - 22:00","groupQQ":"暂无","groupDiscord":"https://discord.gg/GSWmzabxp","groupTelegram":"https://t.me/+dlhM_MvHJm9hNzU1","telegramSupport":"@zhou9759"},"ticker":["欢迎来到青衣游戏，本站将为各位持续更新"]}'::jsonb)
on conflict (setting_key) do nothing;
commit;
