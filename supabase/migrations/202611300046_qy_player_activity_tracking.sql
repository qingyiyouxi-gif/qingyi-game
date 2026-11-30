-- 青衣游戏 2026-11-30：记录玩家最后一次前台浏览活动时间。
-- 仅保存每位玩家一条最新时间，不保存页面路径、浏览内容或完整活动历史。
-- 依赖：001 玩家资料/成长基础、010 内容管理基础、023 玩家管理/RPC 基础。
-- 不修改 auth.users，不替代 Auth last_sign_in_at，也不重复执行任何旧迁移。

begin;

do $$
begin
  if to_regclass('public.qy_profiles') is null then
    raise exception '缺少 public.qy_profiles；请先确认 010 内容管理基础迁移已成功执行';
  end if;
  if to_regclass('public.qy_player_stats') is null then
    raise exception '缺少 public.qy_player_stats；请先确认 001 玩家成长基础迁移已成功执行';
  end if;
  if to_regclass('public.community_posts') is null or to_regclass('public.game_reviews') is null then
    raise exception '缺少社区帖子或游戏测评表；请先确认 010/023 相关基础迁移状态';
  end if;
  if to_regprocedure('public.qy_is_admin()') is null then
    raise exception '缺少 public.qy_is_admin()；请先确认管理员权限基础迁移已成功执行';
  end if;
end;
$$;

create table if not exists public.qy_player_activity (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_seen_at timestamptz not null default pg_catalog.clock_timestamp(),
  created_at timestamptz not null default pg_catalog.clock_timestamp()
);

create index if not exists qy_player_activity_last_seen_idx
  on public.qy_player_activity(last_seen_at desc);

comment on table public.qy_player_activity is
  '每位玩家仅保留最近一次前台网站活动时间；不保存页面路径或浏览内容。';
comment on column public.qy_player_activity.last_seen_at is
  '最近一次由已认证玩家前台页面成功写入的服务端时间；心跳周期约 60 秒。';

alter table public.qy_player_activity enable row level security;
revoke all on table public.qy_player_activity from public, anon, authenticated;

-- 玩家只能通过 RPC 更新自己的活跃时间；服务端时间为准。
-- 15 秒节流可避免快速路由切换或恶意高频调用造成不必要写入。
create or replace function public.qy_touch_player_activity()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_last_seen timestamptz;
begin
  if v_user_id is null then
    raise exception '请先登录后记录网站活跃时间' using errcode = '42501';
  end if;

  insert into public.qy_player_activity as current_activity(user_id,last_seen_at)
  values(v_user_id,v_now)
  on conflict(user_id) do update
    set last_seen_at = excluded.last_seen_at
    where current_activity.last_seen_at < excluded.last_seen_at - interval '15 seconds'
  returning last_seen_at into v_last_seen;

  if v_last_seen is null then
    select a.last_seen_at into v_last_seen
    from public.qy_player_activity a
    where a.user_id = v_user_id;
  end if;

  return v_last_seen;
end;
$$;

revoke all on function public.qy_touch_player_activity() from public, anon;
grant execute on function public.qy_touch_player_activity() to authenticated;

-- 管理员专用分页列表：不向浏览器开放 auth.users 或活跃表的直接查询权限。
create or replace function public.qy_admin_list_players_with_activity(
  p_search text default '',
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  user_id uuid,
  email text,
  display_name text,
  role text,
  is_banned boolean,
  avatar_url text,
  created_at timestamptz,
  last_seen_at timestamptz,
  level integer,
  experience bigint,
  points bigint,
  post_count bigint,
  review_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_search text := coalesce(pg_catalog.btrim(p_search),'');
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以查看玩家活跃时间' using errcode = '42501';
  end if;

  return query
  select
    p.id,
    u.email::text,
    p.display_name,
    p.role,
    p.is_banned,
    p.avatar_url,
    p.created_at,
    a.last_seen_at,
    coalesce(ps.level,1),
    coalesce(ps.experience,0),
    coalesce(ps.points,0),
    (select pg_catalog.count(*)::bigint from public.community_posts cp where cp.author_id=p.id),
    (select pg_catalog.count(*)::bigint from public.game_reviews gr where gr.user_id=p.id)
  from public.qy_profiles p
  left join auth.users u on u.id=p.id
  left join public.qy_player_stats ps on ps.user_id=p.id
  left join public.qy_player_activity a on a.user_id=p.id
  where v_search = ''
     or p.display_name ilike '%'||v_search||'%'
     or u.email ilike '%'||v_search||'%'
     or p.id::text ilike '%'||v_search||'%'
  order by p.created_at desc
  limit least(greatest(coalesce(p_limit,50),1),100)
  offset greatest(coalesce(p_offset,0),0);
end;
$$;

revoke all on function public.qy_admin_list_players_with_activity(text,integer,integer) from public, anon;
grant execute on function public.qy_admin_list_players_with_activity(text,integer,integer) to authenticated;

commit;
