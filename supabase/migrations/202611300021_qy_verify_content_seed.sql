-- 青衣游戏第五阶段 SQL 修正版：分批执行，避免 SQL Editor 超长输入截断。
begin;
do $$
declare v_games integer; v_ann integer; v_codes integer; v_settings integer;
begin
  select count(*) into v_games from public.qy_games where id in ('games01','games02','games03','games04','games05','games06','games07','games08','games09','games10','games11','games12','games13','games14','games15');
  select count(*) into v_ann from public.qy_announcements where source_key like 'site:%' or source_key like 'game:%';
  select count(*) into v_codes from public.qy_redeem_codes;
  select count(*) into v_settings from public.qy_site_settings where setting_key='main';
  if v_games < 15 then raise exception '游戏初始导入不完整：应至少有 15 款，实际 %',v_games; end if;
  if v_ann < 16 then raise exception '公告初始导入不完整：应至少有 16 条，实际 %',v_ann; end if;
  if v_codes < 53 then raise exception '兑换码初始导入不完整：应至少有 53 条，实际 %',v_codes; end if;
  if v_settings <> 1 then raise exception '网站设置初始化失败'; end if;
end;
$$;
commit;
