-- 青衣游戏 2026-11-30：修复 games16 被排到第二位的问题。
-- 将 games16 放到 games01-games15 之后；重复执行结果保持一致。

begin;

do $$
declare
  v_next_sort_order integer;
begin
  if exists (select 1 from public.qy_games where id = 'games16') then
    select coalesce(max(sort_order), -1) + 1
      into v_next_sort_order
      from public.qy_games
     where case
       when id ~ '^games[0-9]+$' then substring(id from 6)::integer < 16
       else false
     end;

    update public.qy_games
       set sort_order = v_next_sort_order
     where id = 'games16';

    raise notice 'games16 sort_order 已调整为 %', v_next_sort_order;
  else
    raise notice '未找到 games16，跳过排序修复。';
  end if;
end;
$$;

commit;
