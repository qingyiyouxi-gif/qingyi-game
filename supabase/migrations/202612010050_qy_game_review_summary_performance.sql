-- 青衣游戏 2026-12-01：游戏评分聚合查询，替代前端逐页读取全部评分。
-- 依赖现有 public.game_reviews 表及迁移 042 创建的 (game_id, created_at desc) 查询索引。
-- 仅返回聚合分数，不暴露评价者身份或评论正文；遵循调用者现有 RLS 权限。

begin;

do $$
begin
  if to_regclass('public.game_reviews') is null then
    raise exception '缺少 public.game_reviews；请先确认原有游戏评分表及迁移 042 状态。';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='game_reviews' and column_name='game_id'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='game_reviews' and column_name='rating'
  ) then
    raise exception 'public.game_reviews 缺少 game_id 或 rating 字段；未修改任何评分数据。';
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_indexes
    where schemaname='public'
      and tablename='game_reviews'
      and indexname='game_reviews_game_created_at_idx'
  ) then
    raise exception '缺少 game_reviews_game_created_at_idx；请先核实迁移 042 是否成功执行。050 未创建替代表，也未修改评分数据。';
  end if;
end;
$$;

create or replace function public.qy_get_game_review_summary(p_game_id text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'total', pg_catalog.count(*)::bigint,
    'average', pg_catalog.round(pg_catalog.avg(r.rating)::numeric, 1),
    'distribution', pg_catalog.jsonb_build_object(
      '1', pg_catalog.count(*) filter (where r.rating = 1),
      '2', pg_catalog.count(*) filter (where r.rating = 2),
      '3', pg_catalog.count(*) filter (where r.rating = 3),
      '4', pg_catalog.count(*) filter (where r.rating = 4),
      '5', pg_catalog.count(*) filter (where r.rating = 5)
    )
  )
  from public.game_reviews r
  where r.game_id = p_game_id
    and r.rating between 1 and 5;
$$;

revoke all on function public.qy_get_game_review_summary(text) from public;
grant execute on function public.qy_get_game_review_summary(text) to anon, authenticated;

commit;
