-- 青衣游戏 060：公开数据摘要/按需详情、游戏订阅管理、资料来源台账、徽章稀有度与赛季体系
-- 安全原则：公开函数 SECURITY INVOKER 遵守现有 RLS；私有/管理功能通过 SECURITY DEFINER + auth.uid()/qy_is_admin() 校验。
-- 本迁移不删除或重置现有玩家、积分、通知、商城、聊天及成就数据。

begin;

do $check$
begin
  if to_regclass('public.qy_games') is null
     or to_regclass('public.qy_announcements') is null
     or to_regclass('public.qy_redeem_codes') is null
     or to_regclass('public.qy_profiles') is null
     or to_regclass('public.qy_experience_transactions') is null
     or to_regclass('public.qy_achievements') is null
     or to_regclass('public.qy_user_achievements') is null
     or to_regclass('public.qy_game_notification_subscriptions') is null
     or to_regprocedure('public.qy_is_admin()') is null
     or to_regprocedure('public.qy_award_community_experience(uuid,integer,text,text,text)') is null
     or to_regprocedure('public.qy_refresh_player_achievements_for(uuid)') is null
     or to_regprocedure('public.qy_notifications_insert_internal(uuid,text,text,text,text,uuid,text,text,text,jsonb,text)') is null then
    raise exception '缺少青衣游戏基础表/函数；请先部署 001–059 迁移后再执行 060';
  end if;
end;
$check$;

-- ---------------------------------------------------------------------------
-- A. 公开摘要优先：首页仅取得游戏卡片摘要与全站公告列表；详情另行按需读取。
-- ---------------------------------------------------------------------------
create or replace function public.qy_get_public_home_content()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, public
as $function$
  select pg_catalog.jsonb_build_object(
    'games', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', g.id,
          'name', g.name,
          'status', g.status,
          'statusLabel', g.status_label,
          'isBest', g.is_best,
          'sortOrder', g.sort_order,
          'createdAt', g.created_at,
          'publishedAt', g.published_at,
          'updatedAt', g.updated_at,
          'avatar', g.content_data ->> 'avatar',
          'type', g.content_data ->> 'type',
          'score', g.content_data -> 'score',
          'description', pg_catalog.left(coalesce(g.content_data ->> 'description', ''), 180),
          'region', g.content_data ->> 'region',
          'platforms', coalesce(g.content_data -> 'platforms', '[]'::jsonb),
          'language', g.content_data -> 'language',
          'tags', coalesce(g.content_data -> 'tags', '[]'::jsonb)
        ) order by g.sort_order asc, g.id asc
      )
      from public.qy_games g
      where g.is_published = true
    ), '[]'::jsonb),
    'announcements', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'sourceKey', a.source_key,
          'scope', a.scope,
          'gameId', a.game_id,
          'category', a.category,
          'title', a.title,
          'date', a.date,
          'publishTime', a.publish_time,
          'content', pg_catalog.left(coalesce(a.content, ''), 360),
          'pinned', a.pinned,
          'bannerImages', a.banner_images,
          'sortOrder', a.sort_order,
          'createdAt', a.created_at,
          'relatedGameIds', coalesce(a.content_data -> 'relatedGameIds', '[]'::jsonb),
          'redeemCodes', coalesce(a.content_data -> 'redeemCodes', '[]'::jsonb)
        ) order by a.pinned desc, a.date desc, a.publish_time desc, a.sort_order asc, a.source_key asc
      )
      from (
        select a.*
        from public.qy_announcements a
        where a.is_published = true and a.scope = 'site'
        order by a.pinned desc, a.date desc, a.publish_time desc, a.sort_order asc, a.source_key asc
        limit 30
      ) a
    ), '[]'::jsonb),
    'gameAnnouncements', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'sourceKey', a.source_key,
          'scope', a.scope,
          'gameId', a.game_id,
          'category', a.category,
          'title', a.title,
          'date', a.date,
          'publishTime', a.publish_time,
          'content', pg_catalog.left(coalesce(a.content, ''), 360),
          'pinned', a.pinned,
          'bannerImages', a.banner_images,
          'sortOrder', a.sort_order,
          'createdAt', a.created_at,
          'relatedGameIds', coalesce(a.content_data -> 'relatedGameIds', '[]'::jsonb),
          'redeemCodes', coalesce(a.content_data -> 'redeemCodes', '[]'::jsonb)
        ) order by a.pinned desc, a.date desc, a.publish_time desc, a.sort_order asc, a.source_key asc
      )
      from (
        select a.*
        from public.qy_announcements a
        join public.qy_games g on g.id = a.game_id and g.is_published = true
        where a.is_published = true and a.scope = 'game'
          and (coalesce(a.category, '') || ' ' || coalesce(a.title, '')) ~* '(新游上架|新游上线|游戏上新)'
        order by a.pinned desc, a.date desc, a.publish_time desc, a.sort_order asc, a.source_key asc
        limit 30
      ) a
    ), '[]'::jsonb),
    'settings', (
      select coalesce(s.value, '{}'::jsonb) - array['adminUrl','admin_url','privateNotes','private_notes','adminPassword','admin_password','password','secret','apiKey','api_key','accessToken','access_token','refreshToken','refresh_token']::text[]
      from public.qy_site_settings s where s.setting_key = 'main' limit 1
    )
  );
$function$;

create or replace function public.qy_get_public_game_detail(p_game_id text)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, public
as $function$
  select case when g.id is null then null else pg_catalog.jsonb_build_object(
    'game', pg_catalog.jsonb_build_object(
      'id', g.id,
      'name', g.name,
      'status', g.status,
      'statusLabel', g.status_label,
      'isBest', g.is_best,
      'sortOrder', g.sort_order,
      'createdAt', g.created_at,
      'publishedAt', g.published_at,
      'updatedAt', g.updated_at,
      'content', coalesce(g.content_data, '{}'::jsonb) - array['adminUrl','admin_url','privateNotes','private_notes','adminNotes','admin_notes','operatorCredentials','operator_credentials','adminUser','admin_user','adminPassword','admin_password','accessToken','access_token','refreshToken','refresh_token','password','secret','apiKey','api_key']::text[]
    ),
    'announcements', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'sourceKey', a.source_key, 'scope', a.scope, 'gameId', a.game_id,
        'category', a.category, 'title', a.title, 'date', a.date,
        'publishTime', a.publish_time, 'content', a.content, 'pinned', a.pinned,
        'bannerImages', a.banner_images, 'sortOrder', a.sort_order,
        'createdAt', a.created_at, 'contentData', coalesce(a.content_data, '{}'::jsonb) - array['adminUrl','admin_url','privateNotes','private_notes','adminNotes','admin_notes','operatorCredentials','operator_credentials','adminUser','admin_user','adminPassword','admin_password','accessToken','access_token','refreshToken','refresh_token','password','secret','apiKey','api_key']::text[]
      ) order by a.sort_order asc, a.date desc, a.publish_time desc)
      from public.qy_announcements a
      where a.is_published = true and a.scope = 'game' and a.game_id = g.id
    ), '[]'::jsonb),
    'redeemCodes', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'code', c.code, 'reward', c.reward, 'expiresAt', c.expires_at,
        'source', c.source, 'sortOrder', c.sort_order, 'publishedAt', c.published_at,
        'createdAt', c.created_at, 'contentData', coalesce(c.content_data, '{}'::jsonb) - array['adminUrl','admin_url','privateNotes','private_notes','adminNotes','admin_notes','operatorCredentials','operator_credentials','adminUser','admin_user','adminPassword','admin_password','accessToken','access_token','refreshToken','refresh_token','password','secret','apiKey','api_key']::text[]
      ) order by c.published_at asc, c.id asc)
      from public.qy_redeem_codes c
      where c.is_published = true and c.game_id = g.id
    ), '[]'::jsonb)
  ) end
  from public.qy_games g
  where g.id = pg_catalog.btrim(coalesce(p_game_id, '')) and g.is_published = true;
$function$;

create or replace function public.qy_get_public_site_announcement(p_source_key text)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, public
as $function$
  select pg_catalog.jsonb_build_object(
    'sourceKey', a.source_key, 'scope', a.scope, 'gameId', a.game_id,
    'category', a.category, 'title', a.title, 'date', a.date,
    'publishTime', a.publish_time, 'content', a.content, 'pinned', a.pinned,
    'bannerImages', a.banner_images, 'sortOrder', a.sort_order,
    'createdAt', a.created_at,
    'relatedGameIds', coalesce(a.content_data -> 'relatedGameIds', '[]'::jsonb),
    'redeemCodes', coalesce(a.content_data -> 'redeemCodes', '[]'::jsonb)
  )
  from public.qy_announcements a
  where a.source_key = pg_catalog.btrim(coalesce(p_source_key, ''))
    and a.scope = 'site' and a.is_published = true;
$function$;

create or replace function public.qy_get_public_site_announcements(p_limit integer default 30, p_offset integer default 0)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, public
as $function$
  with page as (
    select a.*
    from public.qy_announcements a
    where a.is_published = true and a.scope = 'site'
    order by a.pinned desc, a.date desc, a.publish_time desc, a.sort_order asc, a.source_key asc
    limit greatest(1, least(coalesce(p_limit, 30), 50))
    offset greatest(0, least(coalesce(p_offset, 0), 50000))
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'sourceKey', a.source_key,
    'scope', a.scope,
    'gameId', a.game_id,
    'category', a.category,
    'title', a.title,
    'date', a.date,
    'publishTime', a.publish_time,
    'content', pg_catalog.left(coalesce(a.content, ''), 360),
    'pinned', a.pinned,
    'bannerImages', a.banner_images,
    'sortOrder', a.sort_order,
    'createdAt', a.created_at,
    'relatedGameIds', coalesce(a.content_data -> 'relatedGameIds', '[]'::jsonb),
    'redeemCodes', coalesce(a.content_data -> 'redeemCodes', '[]'::jsonb)
  ) order by a.pinned desc, a.date desc, a.publish_time desc, a.sort_order asc), '[]'::jsonb)
  from page a;
$function$;

create or replace function public.qy_get_public_game_launch_announcements(p_limit integer default 30, p_offset integer default 0)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, public
as $function$
  with page as (
    select a.*
    from public.qy_announcements a
    join public.qy_games g on g.id = a.game_id and g.is_published = true
    where a.is_published = true and a.scope = 'game'
      and (coalesce(a.category, '') || ' ' || coalesce(a.title, '')) ~* '(新游上架|新游上线|游戏上新)'
    order by a.pinned desc, a.date desc, a.publish_time desc, a.sort_order asc, a.source_key asc
    limit greatest(1, least(coalesce(p_limit, 30), 50))
    offset greatest(0, least(coalesce(p_offset, 0), 50000))
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'sourceKey', a.source_key,
    'scope', a.scope,
    'gameId', a.game_id,
    'category', a.category,
    'title', a.title,
    'date', a.date,
    'publishTime', a.publish_time,
    'content', pg_catalog.left(coalesce(a.content, ''), 360),
    'pinned', a.pinned,
    'bannerImages', a.banner_images,
    'sortOrder', a.sort_order,
    'createdAt', a.created_at,
    'relatedGameIds', coalesce(a.content_data -> 'relatedGameIds', '[]'::jsonb),
    'redeemCodes', coalesce(a.content_data -> 'redeemCodes', '[]'::jsonb)
  ) order by a.pinned desc, a.date desc, a.publish_time desc, a.sort_order asc, a.source_key asc), '[]'::jsonb)
  from page a;
$function$;

revoke all on function public.qy_get_public_home_content() from public;
revoke all on function public.qy_get_public_game_detail(text) from public;
revoke all on function public.qy_get_public_site_announcement(text) from public;
revoke all on function public.qy_get_public_site_announcements(integer, integer) from public;
revoke all on function public.qy_get_public_game_launch_announcements(integer, integer) from public;
grant execute on function public.qy_get_public_home_content() to anon, authenticated;
grant execute on function public.qy_get_public_game_detail(text) to anon, authenticated;
grant execute on function public.qy_get_public_site_announcement(text) to anon, authenticated;
grant execute on function public.qy_get_public_site_announcements(integer, integer) to anon, authenticated;
grant execute on function public.qy_get_public_game_launch_announcements(integer, integer) to anon, authenticated;

create index if not exists qy_announcements_public_site_listing_idx
  on public.qy_announcements(pinned desc, date desc, publish_time desc, sort_order asc, source_key asc)
  where is_published = true and scope = 'site';
create index if not exists qy_announcements_public_game_listing_idx
  on public.qy_announcements(game_id, sort_order asc, date desc)
  where is_published = true and scope = 'game';
create index if not exists qy_announcements_game_launch_archive_idx
  on public.qy_announcements(pinned desc, date desc, publish_time desc, sort_order asc, source_key asc)
  where is_published = true and scope = 'game';
create index if not exists qy_redeem_codes_public_game_listing_idx
  on public.qy_redeem_codes(game_id, published_at asc, id asc)
  where is_published = true;

-- ---------------------------------------------------------------------------
-- B. 游戏订阅中心：玩家集中查看/取消已订阅游戏。订阅写入仍只能通过既有受控 RPC。
-- ---------------------------------------------------------------------------
create or replace function public.qy_game_notification_subscriptions_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception '请先登录后查看游戏订阅' using errcode = '42501';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'game_id', g.id,
    'game_name', g.name,
    'avatar', g.content_data ->> 'avatar',
    'status', g.status,
    'subscribed_at', s.created_at
  ) order by s.created_at desc), '[]'::jsonb)
  into v_result
  from public.qy_game_notification_subscriptions s
  join public.qy_games g on g.id = s.game_id and g.is_published = true
  where s.user_id = v_uid;

  return v_result;
end;
$function$;
revoke all on function public.qy_game_notification_subscriptions_list() from public, anon;
grant execute on function public.qy_game_notification_subscriptions_list() to authenticated;

-- ---------------------------------------------------------------------------
-- C. 游戏资料来源台账：只有管理员可读取/增删改，公开游戏 RPC 不包含来源内部备注。
-- ---------------------------------------------------------------------------
create table if not exists public.qy_game_sources (
  id uuid primary key default gen_random_uuid(),
  game_id text not null references public.qy_games(id) on update cascade on delete cascade,
  source_type text not null default 'official_site'
    check (source_type in ('official_site','publisher','official_social','app_store','community','other')),
  source_name text not null,
  source_url text not null,
  notes text not null default '',
  verification_status text not null default 'pending'
    check (verification_status in ('pending','verified','stale')),
  verified_at timestamptz,
  next_review_at date,
  verified_by uuid references public.qy_profiles(id) on delete set null,
  created_by uuid references public.qy_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qy_game_sources_name_nonempty check (length(btrim(source_name)) > 0),
  constraint qy_game_sources_url_nonempty check (length(btrim(source_url)) > 0)
);
create unique index if not exists qy_game_sources_game_url_uidx
  on public.qy_game_sources(game_id, source_url);
create index if not exists qy_game_sources_review_idx
  on public.qy_game_sources(verification_status, next_review_at, updated_at desc);
create index if not exists qy_game_sources_game_review_idx
  on public.qy_game_sources(game_id, verification_status, next_review_at, updated_at desc);
alter table public.qy_game_sources enable row level security;
revoke all on public.qy_game_sources from public, anon, authenticated;

create or replace function public.qy_admin_game_sources_list(p_game_id text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_result jsonb;
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '管理员权限不足' using errcode = '42501';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', s.id, 'game_id', s.game_id, 'source_type', s.source_type,
    'source_name', s.source_name, 'source_url', s.source_url, 'notes', s.notes,
    'verification_status', case when s.next_review_at < current_date and s.verification_status = 'verified' then 'stale' else s.verification_status end, 'verified_at', s.verified_at,
    'next_review_at', s.next_review_at, 'verified_by', s.verified_by,
    'created_at', s.created_at, 'updated_at', s.updated_at
  ) order by case when s.next_review_at < current_date then 0 when s.verification_status = 'stale' then 0 when s.verification_status = 'pending' then 1 else 2 end,
             s.next_review_at asc nulls last, s.updated_at desc), '[]'::jsonb)
  into v_result
  from public.qy_game_sources s
  where p_game_id is null or s.game_id = p_game_id;
  return v_result;
end;
$function$;

create or replace function public.qy_admin_game_source_upsert(
  p_source_id uuid,
  p_game_id text,
  p_source_type text,
  p_source_name text,
  p_source_url text,
  p_notes text default '',
  p_verification_status text default 'pending',
  p_next_review_at date default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_status text := coalesce(nullif(pg_catalog.btrim(p_verification_status), ''), 'pending');
  v_type text := coalesce(nullif(pg_catalog.btrim(p_source_type), ''), 'other');
begin
  if v_uid is null or not public.qy_is_admin() then
    raise exception '管理员权限不足' using errcode = '42501';
  end if;
  if p_game_id is null or not exists (select 1 from public.qy_games g where g.id = p_game_id) then
    raise exception '请选择有效游戏' using errcode = '22023';
  end if;
  if p_source_name is null or length(pg_catalog.btrim(p_source_name)) = 0 or length(p_source_name) > 120 then
    raise exception '来源名称必填且不能超过120字' using errcode = '22023';
  end if;
  if p_source_url is null or length(p_source_url) > 2048 or p_source_url !~* '^https?://' then
    raise exception '来源网址必须是有效的 HTTP/HTTPS 地址' using errcode = '22023';
  end if;
  if coalesce(length(p_notes),0) > 2000 then
    raise exception '内部备注不能超过2000字' using errcode = '22023';
  end if;
  if v_type not in ('official_site','publisher','official_social','app_store','community','other') then
    raise exception '来源类型无效' using errcode = '22023';
  end if;
  if v_status not in ('pending','verified','stale') then
    raise exception '核实状态无效' using errcode = '22023';
  end if;

  if p_source_id is null then
    insert into public.qy_game_sources(
      game_id, source_type, source_name, source_url, notes, verification_status,
      verified_at, next_review_at, verified_by, created_by
    ) values (
      p_game_id, v_type, pg_catalog.btrim(p_source_name), pg_catalog.btrim(p_source_url),
      coalesce(p_notes,''), v_status,
      case when v_status = 'verified' then pg_catalog.now() else null end,
      p_next_review_at, case when v_status = 'verified' then v_uid else null end, v_uid
    ) returning id into v_id;
  else
    update public.qy_game_sources s set
      game_id = p_game_id,
      source_type = v_type,
      source_name = pg_catalog.btrim(p_source_name),
      source_url = pg_catalog.btrim(p_source_url),
      notes = coalesce(p_notes,''),
      verification_status = v_status,
      verified_at = case when v_status = 'verified' then case when s.source_url is distinct from pg_catalog.btrim(p_source_url) or s.verification_status <> 'verified' then pg_catalog.now() else s.verified_at end else null end,
      next_review_at = p_next_review_at,
      verified_by = case when v_status = 'verified' then
        case when s.source_url is distinct from pg_catalog.btrim(p_source_url) or s.verification_status <> 'verified' then v_uid else s.verified_by end
        else null end,
      updated_at = pg_catalog.now()
    where s.id = p_source_id returning s.id into v_id;
    if v_id is null then raise exception '来源记录不存在' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end;
$function$;

create or replace function public.qy_admin_game_source_delete(p_source_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '管理员权限不足' using errcode = '42501';
  end if;
  delete from public.qy_game_sources where id = p_source_id;
  return found;
end;
$function$;

revoke all on function public.qy_admin_game_sources_list(text) from public, anon;
revoke all on function public.qy_admin_game_source_upsert(uuid,text,text,text,text,text,text,date) from public, anon;
revoke all on function public.qy_admin_game_source_delete(uuid) from public, anon;
grant execute on function public.qy_admin_game_sources_list(text) to authenticated;
grant execute on function public.qy_admin_game_source_upsert(uuid,text,text,text,text,text,text,date) to authenticated;
grant execute on function public.qy_admin_game_source_delete(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- D. 赛季、赛季经验榜和限时徽章。
-- 赛季积分以赛季期间实际写入的社区经验流水为准；不会重算/改动玩家累计经验。
-- ---------------------------------------------------------------------------
create table if not exists public.qy_seasons (
  id uuid primary key default gen_random_uuid(),
  season_key text not null unique,
  name text not null,
  description text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'draft' check (status in ('draft','active','completed')),
  created_by uuid references public.qy_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint qy_seasons_key_format check (season_key ~ '^[A-Za-z0-9_-]{2,32}$'),
  constraint qy_seasons_date_order check (starts_at < ends_at),
  constraint qy_seasons_name_nonempty check (length(btrim(name)) > 0)
);
create index if not exists qy_seasons_status_dates_idx on public.qy_seasons(status, starts_at, ends_at);

create table if not exists public.qy_season_player_scores (
  season_id uuid not null references public.qy_seasons(id) on delete cascade,
  user_id uuid not null references public.qy_profiles(id) on delete cascade,
  season_score bigint not null default 0 check (season_score >= 0),
  activity_count bigint not null default 0 check (activity_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (season_id, user_id)
);
create index if not exists qy_season_player_scores_rank_idx
  on public.qy_season_player_scores(season_id, season_score desc, activity_count desc, updated_at asc, user_id asc);
create index if not exists qy_experience_transactions_season_scan_idx
  on public.qy_experience_transactions(created_at, user_id)
  where source_type <> 'shop_campaign';

-- Experience awards lock eligible season rows before inserting their ledger row.
-- Finalization takes an exclusive lock on the same row, so it cannot settle while
-- a pre-expiry award is still in flight and silently omit that award from ranking.
create or replace function public.qy_award_community_experience(
  p_user_id uuid,
  p_amount integer,
  p_source_type text,
  p_description text,
  p_reference_key text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_awarded integer;
  v_stats public.qy_player_stats;
  v_level integer;
  v_experience_at timestamptz;
  v_season record;
begin
  if p_user_id is null or p_amount <= 0 or p_amount > 20 or p_reference_key is null then
    return false;
  end if;

  insert into public.qy_player_stats(user_id)
  values (p_user_id) on conflict (user_id) do nothing;

  select * into v_stats
  from public.qy_player_stats
  where user_id = p_user_id
  for update;

  if exists (
    select 1 from public.qy_experience_transactions
    where reference_key = p_reference_key
  ) then
    return false;
  end if;

  select coalesce(sum(amount),0)::integer into v_awarded
  from public.qy_experience_transactions
  where user_id = p_user_id
    and source_type <> 'shop_campaign'
    and created_at >= date_trunc('day', now() at time zone 'Asia/Shanghai')
                         at time zone 'Asia/Shanghai';

  if v_awarded >= 100 then
    return false;
  end if;
  p_amount := least(p_amount, 100 - v_awarded);
  v_experience_at := pg_catalog.clock_timestamp();

  if coalesce(p_source_type,'') <> 'shop_campaign' then
    for v_season in
      select s.id, s.status
      from public.qy_seasons s
      where v_experience_at >= s.starts_at and v_experience_at < s.ends_at
      order by s.id
      for share
    loop
      if v_season.status = 'completed' then
        raise exception '赛季正在结算，请稍后重试经验奖励' using errcode = '40001';
      end if;
    end loop;
  end if;

  insert into public.qy_experience_transactions(
    user_id, amount, source_type, description, reference_key, created_at
  ) values (
    p_user_id, p_amount, coalesce(p_source_type,''), coalesce(p_description,''), p_reference_key, v_experience_at
  ) on conflict (reference_key) do nothing;

  if not found then return false; end if;

  update public.qy_player_stats
  set experience = experience + p_amount,
      updated_at = now()
  where user_id = p_user_id
  returning * into v_stats;

  v_level := greatest(v_stats.level,1);
  while v_stats.experience >= (v_level * 100) loop
    v_stats.experience := v_stats.experience - (v_level * 100);
    v_level := v_level + 1;
  end loop;

  update public.qy_player_stats
  set level = v_level,
      experience = v_stats.experience,
      updated_at = now()
  where user_id = p_user_id;

  return true;
end;
$function$;
alter table public.qy_seasons enable row level security;
alter table public.qy_season_player_scores enable row level security;
revoke all on public.qy_seasons from public, anon, authenticated;
revoke all on public.qy_season_player_scores from public, anon, authenticated;

alter table public.qy_achievements
  add column if not exists rarity text not null default 'common'
    check (rarity in ('common','rare','epic','legendary'));
alter table public.qy_achievements
  add column if not exists category text not null default 'growth';
alter table public.qy_achievements
  add column if not exists is_hidden boolean not null default false;
alter table public.qy_achievements
  add column if not exists is_limited boolean not null default false;
alter table public.qy_achievements
  add column if not exists season_id uuid references public.qy_seasons(id) on delete set null;

-- 隐藏徽章不仅要在 RPC 中过滤，也必须在直接表读取的 RLS 层隐藏未解锁项目。
-- The policy below checks a player's unlock row. Granting anon SELECT with an
-- explicit deny-all RLS policy lets the nested EXISTS evaluate to zero rows
-- without granting anonymous users access to achievement ownership records.
grant select on public.qy_user_achievements to anon;
drop policy if exists "qy_user_achievements_anon_deny" on public.qy_user_achievements;
create policy "qy_user_achievements_anon_deny"
  on public.qy_user_achievements for select to anon
  using (false);

drop policy if exists "qy_achievements_read_active" on public.qy_achievements;
create policy "qy_achievements_read_active"
  on public.qy_achievements for select to anon, authenticated
  using (
    is_active
    and (
      not is_hidden
      or public.qy_is_admin()
      or exists (
        select 1 from public.qy_user_achievements ua
        where ua.achievement_key = qy_achievements.achievement_key
          and ua.user_id = (select auth.uid())
      )
    )
  );

update public.qy_achievements set rarity = 'rare' where achievement_key in ('checkin_30','post_likes_10','level_10');
update public.qy_achievements set category = 'community' where achievement_key in ('first_post','posts_10','first_comment','comments_20','post_likes_10');
update public.qy_achievements set category = 'checkin' where achievement_key in ('first_checkin','checkin_7','checkin_30');
update public.qy_achievements set category = 'growth' where achievement_key in ('level_5','level_10');

create or replace function public.qy_season_score_experience_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_season record;
begin
  if new.source_type = 'shop_campaign' then
    return new;
  end if;

  -- Lock every season whose time window contains this transaction, including
  -- drafts. This makes activation/finalization serialize with in-flight writes:
  -- after the lock is released, the trigger re-checks the committed status.
  for v_season in
    select s.id, s.status
    from public.qy_seasons s
    where new.created_at >= s.starts_at
      and new.created_at < s.ends_at
    order by s.id
    for share
  loop
    if v_season.status = 'active' then
      insert into public.qy_season_player_scores as current_score(season_id, user_id, season_score, activity_count, updated_at)
      values (v_season.id, new.user_id, new.amount, 1, pg_catalog.now())
      on conflict (season_id, user_id) do update
        set season_score = current_score.season_score + excluded.season_score,
            activity_count = current_score.activity_count + 1,
            updated_at = pg_catalog.now();
    end if;
  end loop;
  return new;
end;
$function$;
revoke all on function public.qy_season_score_experience_insert() from public, anon, authenticated;
drop trigger if exists qy_experience_season_score_after_insert on public.qy_experience_transactions;
create trigger qy_experience_season_score_after_insert
after insert on public.qy_experience_transactions
for each row execute function public.qy_season_score_experience_insert();

create or replace function public.qy_get_active_seasons()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'season_key', s.season_key, 'name', s.name, 'description', s.description,
    'starts_at', s.starts_at, 'ends_at', s.ends_at, 'status', s.status
  ) order by s.starts_at desc), '[]'::jsonb)
  from public.qy_seasons s
  where s.status = 'active' and pg_catalog.now() >= s.starts_at and pg_catalog.now() < s.ends_at;
$function$;

create or replace function public.qy_get_public_seasons()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'season_key', s.season_key, 'name', s.name, 'description', s.description,
    'starts_at', s.starts_at, 'ends_at', s.ends_at, 'status', s.status
  ) order by s.starts_at desc), '[]'::jsonb)
  from public.qy_seasons s
  where (s.status = 'active' and pg_catalog.now() >= s.starts_at and pg_catalog.now() < s.ends_at)
     or s.status = 'completed';
$function$;

create or replace function public.qy_get_season_leaderboard(p_season_key text, p_limit integer default 50)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with season as (
    select id from public.qy_seasons
    where season_key = pg_catalog.btrim(coalesce(p_season_key,''))
      and status in ('active','completed')
  ), ranked as (
    select s.user_id, s.season_score, s.activity_count,
      pg_catalog.row_number() over(order by s.season_score desc, s.activity_count desc, s.updated_at asc, s.user_id asc) as rank
    from public.qy_season_player_scores s
    join season x on x.id = s.season_id
    join public.qy_profiles visible_profile on visible_profile.id = s.user_id
    where coalesce(visible_profile.is_banned,false) = false
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'user_id', r.user_id, 'display_name', p.display_name, 'avatar_url', p.avatar_url,
    'level', coalesce(ps.level,1), 'season_score', r.season_score,
    'activity_count', r.activity_count, 'rank', r.rank
  ) order by r.rank), '[]'::jsonb)
  from ranked r
  join public.qy_profiles p on p.id = r.user_id
  left join public.qy_player_stats ps on ps.user_id = r.user_id
  where r.rank <= greatest(1, least(coalesce(p_limit,50),100));
$function$;

create or replace function public.qy_admin_seasons_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_result jsonb;
begin
  if auth.uid() is null or not public.qy_is_admin() then raise exception '管理员权限不足' using errcode='42501'; end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', s.id, 'season_key', s.season_key, 'name', s.name, 'description', s.description,
    'starts_at', s.starts_at, 'ends_at', s.ends_at, 'status', s.status,
    'player_count', (select count(*) from public.qy_season_player_scores x where x.season_id=s.id)
  ) order by s.starts_at desc), '[]'::jsonb) into v_result
  from public.qy_seasons s;
  return v_result;
end;
$function$;

create or replace function public.qy_admin_season_save(
  p_season_key text, p_name text, p_description text,
  p_starts_at timestamptz, p_ends_at timestamptz, p_status text default 'draft'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare v_id uuid;
begin
  if auth.uid() is null or not public.qy_is_admin() then raise exception '管理员权限不足' using errcode='42501'; end if;
  if p_season_key is null or p_season_key !~ '^[A-Za-z0-9_-]{2,32}$' then raise exception '赛季编号格式无效' using errcode='22023'; end if;
  if p_name is null or length(pg_catalog.btrim(p_name))=0 or length(p_name)>80 then raise exception '赛季名称必填且不能超过80字' using errcode='22023'; end if;
  if p_starts_at is null or p_ends_at is null or p_starts_at >= p_ends_at then raise exception '赛季结束时间必须晚于开始时间' using errcode='22023'; end if;
  if p_status is null or p_status not in ('draft','active') then raise exception '赛季状态无效；已结束状态只能通过赛季结算操作设置' using errcode='22023'; end if;
  if exists(select 1 from public.qy_seasons s where s.season_key=p_season_key and s.status='completed') then
    raise exception '已结算赛季不可重新开启或修改' using errcode='22023';
  end if;
  if p_status='active' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('qy_single_active_season'));
    if exists(select 1 from public.qy_seasons s where s.status='active' and s.season_key<>p_season_key
      and pg_catalog.tstzrange(s.starts_at,s.ends_at,'[)') && pg_catalog.tstzrange(p_starts_at,p_ends_at,'[)')) then
      raise exception '该时间段与另一个进行中的赛季重叠' using errcode='23P01';
    end if;
  end if;
  insert into public.qy_seasons(season_key,name,description,starts_at,ends_at,status,created_by,updated_at)
  values(pg_catalog.btrim(p_season_key),pg_catalog.btrim(p_name),coalesce(p_description,''),p_starts_at,p_ends_at,p_status,auth.uid(),pg_catalog.now())
  on conflict(season_key) do update set name=excluded.name,description=excluded.description,
    starts_at=excluded.starts_at,ends_at=excluded.ends_at,status=excluded.status,updated_at=pg_catalog.now()
  returning id into v_id;

  -- If an administrator creates/opens a season whose start time is already in
  -- the past, backfill existing eligible experience immediately. Future writes
  -- continue to flow through the trigger above.
  if p_status = 'active' then
    perform public.qy_admin_rebuild_season_scores(v_id);
  end if;
  return v_id;
end;
$function$;

create or replace function public.qy_admin_rebuild_season_scores(p_season_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $function$
declare v_season public.qy_seasons; v_count bigint;
begin
  if auth.uid() is null or not public.qy_is_admin() then raise exception '管理员权限不足' using errcode='42501'; end if;
  select * into v_season from public.qy_seasons where id=p_season_id for update;
  if not found then raise exception '赛季不存在' using errcode='P0002'; end if;
  if v_season.status='completed' then raise exception '已结算赛季的排名已封存，不允许重建' using errcode='22023'; end if;
  delete from public.qy_season_player_scores where season_id=p_season_id;
  insert into public.qy_season_player_scores(season_id,user_id,season_score,activity_count,updated_at)
  select p_season_id,t.user_id,sum(t.amount)::bigint,count(*)::bigint,pg_catalog.now()
  from public.qy_experience_transactions t
  where t.created_at>=v_season.starts_at and t.created_at<v_season.ends_at
    and t.source_type <> 'shop_campaign'
    and t.amount > 0
  group by t.user_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

create or replace function public.qy_admin_season_finalize(p_season_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_season public.qy_seasons;
  v_badge_key text;
  v_badge_title text;
  v_icon text;
  v_rank integer;
  v_user uuid;
  v_awarded integer := 0;
begin
  if auth.uid() is null or not public.qy_is_admin() then raise exception '管理员权限不足' using errcode='42501'; end if;
  select * into v_season from public.qy_seasons where id=p_season_id for update;
  if not found then raise exception '赛季不存在' using errcode='P0002'; end if;
  if v_season.status='completed' then raise exception '该赛季已经结算' using errcode='22023'; end if;
  if v_season.status<>'active' then raise exception '只有进行中的赛季可以结算' using errcode='22023'; end if;
  if pg_catalog.now()<v_season.ends_at then raise exception '赛季尚未结束，暂时不能结算' using errcode='22023'; end if;
  perform public.qy_admin_rebuild_season_scores(p_season_id);
  update public.qy_seasons set status='completed',updated_at=pg_catalog.now() where id=p_season_id;

  for v_rank,v_user in
    select row_number() over(order by s.season_score desc,s.activity_count desc,s.updated_at asc,s.user_id asc)::integer,s.user_id
    from public.qy_season_player_scores s
    join public.qy_profiles eligible_profile on eligible_profile.id=s.user_id
    where s.season_id=p_season_id and coalesce(eligible_profile.is_banned,false)=false
    order by s.season_score desc,s.activity_count desc,s.updated_at asc,s.user_id asc limit 3
  loop
    v_badge_key := 'season_'||v_season.season_key||'_rank_'||v_rank::text;
    v_badge_title := v_season.name || case v_rank when 1 then ' · 赛季冠军' when 2 then ' · 赛季亚军' else ' · 赛季季军' end;
    v_icon := case v_rank when 1 then '🥇' when 2 then '🥈' else '🥉' end;
    insert into public.qy_achievements(achievement_key,title,description,icon,sort_order,is_active,rarity,category,is_hidden,is_limited,season_id)
    values(v_badge_key,v_badge_title,'在'||v_season.name||'中取得第'||v_rank||'名。',v_icon,9000+v_rank,true,
      case v_rank when 1 then 'legendary' when 2 then 'epic' else 'rare' end,'season',false,true,p_season_id)
    on conflict(achievement_key) do update set title=excluded.title,description=excluded.description,icon=excluded.icon,
      is_active=true,rarity=excluded.rarity,category='season',is_limited=true,season_id=p_season_id;
    insert into public.qy_user_achievements(user_id,achievement_key) values(v_user,v_badge_key) on conflict(user_id,achievement_key) do nothing;
    if found then
      v_awarded:=v_awarded+1;
      perform public.qy_notifications_insert_internal(
        v_user,'achievement_unlocked','growth','获得赛季限定徽章',
        '恭喜你在'||v_season.name||'中获得第'||v_rank||'名，已解锁限定徽章。',
        null,'#achievements','achievement',v_badge_key,
        pg_catalog.jsonb_build_object('achievement_key',v_badge_key,'season_key',v_season.season_key,'rank',v_rank),
        'season-badge:'||v_season.season_key||':'||v_rank::text||':'||v_user::text
      );
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('season_key',v_season.season_key,'badges_awarded',v_awarded,'status','completed');
end;
$function$;

-- 旧刷新 RPC 原本会把全部隐藏成就标题/描述返回给玩家；保留原自动解锁逻辑，但不泄露未解锁的隐藏成就。
create or replace function public.qy_refresh_my_achievements()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception '请先登录后查看成就' using errcode = '42501';
  end if;
  perform public.qy_refresh_player_achievements_for(v_uid);
  return (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'achievement_key',a.achievement_key,'title',a.title,'description',a.description,
      'icon',a.icon,'sort_order',a.sort_order,'unlocked_at',ua.unlocked_at
    ) order by a.sort_order),'[]'::jsonb)
    from public.qy_achievements a
    left join public.qy_user_achievements ua
      on ua.achievement_key=a.achievement_key and ua.user_id=v_uid
    where a.is_active and (not a.is_hidden or ua.unlocked_at is not null)
  );
end;
$function$;
revoke all on function public.qy_refresh_my_achievements() from public, anon;
grant execute on function public.qy_refresh_my_achievements() to authenticated;

create or replace function public.qy_list_my_achievement_cards()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_uid uuid := auth.uid(); v_result jsonb;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'achievement_key',a.achievement_key,'title',a.title,'description',a.description,'icon',a.icon,
    'sort_order',a.sort_order,'rarity',a.rarity,'category',a.category,'is_hidden',a.is_hidden,
    'is_limited',a.is_limited,'season_id',a.season_id,'unlocked_at',ua.unlocked_at
  ) order by a.sort_order,a.title),'[]'::jsonb)
  into v_result
  from public.qy_achievements a
  left join public.qy_user_achievements ua on ua.achievement_key=a.achievement_key and ua.user_id=v_uid
  where a.is_active and (not a.is_hidden or ua.unlocked_at is not null);
  return v_result;
end;
$function$;

create or replace function public.qy_admin_grant_achievement(p_user_id uuid,p_achievement_key text,p_reason text default '')
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_inserted boolean := false;
begin
  if auth.uid() is null or not public.qy_is_admin() then raise exception '管理员权限不足' using errcode='42501'; end if;
  if p_user_id is null or not exists(select 1 from public.qy_profiles where id=p_user_id) then raise exception '玩家不存在' using errcode='P0002'; end if;
  if not exists(select 1 from public.qy_achievements where achievement_key=p_achievement_key and is_active) then raise exception '徽章不存在或已停用' using errcode='22023'; end if;
  insert into public.qy_user_achievements(user_id,achievement_key) values(p_user_id,p_achievement_key) on conflict(user_id,achievement_key) do nothing;
  v_inserted := found;
  if v_inserted then
    perform public.qy_notifications_insert_internal(
      p_user_id,'achievement_unlocked','growth','获得新徽章',
      coalesce(nullif(pg_catalog.btrim(p_reason),''),'管理员为你授予了一枚特别徽章。'),
      null,'#achievements','achievement',p_achievement_key,
      pg_catalog.jsonb_build_object('achievement_key',p_achievement_key),
      'admin-achievement:'||p_user_id::text||':'||p_achievement_key
    );
  end if;
  return v_inserted;
end;
$function$;

revoke all on function public.qy_get_active_seasons() from public;
revoke all on function public.qy_get_public_seasons() from public;
revoke all on function public.qy_get_season_leaderboard(text,integer) from public;
revoke all on function public.qy_admin_seasons_list() from public, anon;
revoke all on function public.qy_admin_season_save(text,text,text,timestamptz,timestamptz,text) from public, anon;
revoke all on function public.qy_admin_rebuild_season_scores(uuid) from public, anon;
revoke all on function public.qy_admin_season_finalize(uuid) from public, anon;
revoke all on function public.qy_list_my_achievement_cards() from public, anon;
revoke all on function public.qy_admin_grant_achievement(uuid,text,text) from public, anon;
grant execute on function public.qy_get_active_seasons() to anon, authenticated;
grant execute on function public.qy_get_public_seasons() to anon, authenticated;
grant execute on function public.qy_get_season_leaderboard(text,integer) to anon, authenticated;
grant execute on function public.qy_admin_seasons_list() to authenticated;
grant execute on function public.qy_admin_season_save(text,text,text,timestamptz,timestamptz,text) to authenticated;
grant execute on function public.qy_admin_rebuild_season_scores(uuid) to authenticated;
grant execute on function public.qy_admin_season_finalize(uuid) to authenticated;
grant execute on function public.qy_list_my_achievement_cards() to authenticated;
grant execute on function public.qy_admin_grant_achievement(uuid,text,text) to authenticated;

comment on function public.qy_get_public_home_content() is '首页摘要接口；不传输游戏长介绍、开服列表、礼包明细或兑换码。';
comment on function public.qy_award_community_experience(uuid,integer,text,text,text) is '社区经验奖励；写入经验流水前先锁定有效赛季，避免赛季结算遗漏并发中的经验。';
comment on function public.qy_get_public_game_detail(text) is '按需读取单款已发布游戏完整公开资料、游戏公告和兑换码。';
comment on function public.qy_get_public_site_announcements(integer, integer) is '公告中心按页读取全站公告摘要，不限制于首页最近 30 条。';
comment on function public.qy_get_public_game_launch_announcements(integer, integer) is '公告中心按页读取新游上架公告摘要，详情按需读取对应游戏资料。';
comment on table public.qy_game_sources is '管理员内部游戏资料来源台账，包含核实状态、核实人和复核日期。';
comment on table public.qy_seasons is '青衣游戏赛季配置；赛季经验以有效期内的社区经验流水累计。';
comment on table public.qy_season_player_scores is '赛季内累计经验和活动次数排行榜数据。';

notify pgrst, 'reload schema';
commit;
