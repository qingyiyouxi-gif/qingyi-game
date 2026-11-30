-- 青衣游戏 7C：玩家通知类别偏好与安静时段
-- 依赖 029 的 qy_notifications 与内部通知写入函数；030 Realtime 继续沿用。
-- 默认所有类别开启；关闭类别只影响迁移执行后产生的新通知，历史通知不删除。

begin;

do $check$
begin
  if to_regclass('public.qy_notifications') is null
     or to_regprocedure('public.qy_notifications_insert_internal(uuid,text,text,text,text,uuid,text,text,text,jsonb,text)') is null then
    raise exception '缺少通知中心基础对象；请先确认 029 已成功执行';
  end if;
  if to_regprocedure('public.qy_is_admin()') is null then
    raise exception '缺少基础权限函数 qy_is_admin()';
  end if;
end;
$check$;

create table if not exists public.qy_notification_preferences (
  user_id uuid primary key references public.qy_profiles(id) on delete cascade,
  social_enabled boolean not null default true,
  message_enabled boolean not null default true,
  growth_enabled boolean not null default true,
  shop_enabled boolean not null default true,
  system_enabled boolean not null default true,
  quiet_hours_enabled boolean not null default false,
  quiet_start time without time zone not null default time '22:00',
  quiet_end time without time zone not null default time '08:00',
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint qy_notification_preferences_quiet_range_check
    check (not quiet_hours_enabled or quiet_start <> quiet_end)
);

comment on table public.qy_notification_preferences is
  '玩家个人通知类别偏好和设备本地时钟安静时段；类别关闭后不再生成该类别的新通知，历史通知保留。';
comment on column public.qy_notification_preferences.quiet_start is
  '按玩家当前设备本地时钟解释；只抑制站内弹出和浏览器桌面提醒，不阻止通知入库。';

alter table public.qy_notification_preferences enable row level security;
revoke all on public.qy_notification_preferences from public, anon, authenticated;

-- 为迁移时已存在的玩家创建默认偏好；新玩家无记录时也按全部开启处理。
insert into public.qy_notification_preferences(user_id)
select p.id from public.qy_profiles p
on conflict (user_id) do nothing;

create or replace function public.qy_notifications_get_preferences()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception '请先登录后管理通知偏好' using errcode='42501';
  end if;

  insert into public.qy_notification_preferences(user_id)
  values (v_uid)
  on conflict (user_id) do nothing;

  select jsonb_build_object(
    'social_enabled',p.social_enabled,
    'message_enabled',p.message_enabled,
    'growth_enabled',p.growth_enabled,
    'shop_enabled',p.shop_enabled,
    'system_enabled',p.system_enabled,
    'quiet_hours_enabled',p.quiet_hours_enabled,
    'quiet_start',to_char(p.quiet_start,'HH24:MI'),
    'quiet_end',to_char(p.quiet_end,'HH24:MI'),
    'updated_at',p.updated_at
  ) into v_result
  from public.qy_notification_preferences p
  where p.user_id=v_uid;

  return coalesce(v_result,'{}'::jsonb);
end;
$fn$;

create or replace function public.qy_notifications_update_preferences(
  p_social_enabled boolean default null,
  p_message_enabled boolean default null,
  p_growth_enabled boolean default null,
  p_shop_enabled boolean default null,
  p_system_enabled boolean default null,
  p_quiet_hours_enabled boolean default null,
  p_quiet_start time without time zone default null,
  p_quiet_end time without time zone default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception '请先登录后管理通知偏好' using errcode='42501';
  end if;

  insert into public.qy_notification_preferences(user_id)
  values (v_uid)
  on conflict (user_id) do nothing;

  update public.qy_notification_preferences p
  set social_enabled=coalesce(p_social_enabled,p.social_enabled),
      message_enabled=coalesce(p_message_enabled,p.message_enabled),
      growth_enabled=coalesce(p_growth_enabled,p.growth_enabled),
      shop_enabled=coalesce(p_shop_enabled,p.shop_enabled),
      system_enabled=coalesce(p_system_enabled,p.system_enabled),
      quiet_hours_enabled=coalesce(p_quiet_hours_enabled,p.quiet_hours_enabled),
      quiet_start=coalesce(p_quiet_start,p.quiet_start),
      quiet_end=coalesce(p_quiet_end,p.quiet_end),
      updated_at=pg_catalog.now()
  where p.user_id=v_uid;

  select jsonb_build_object(
    'social_enabled',p.social_enabled,
    'message_enabled',p.message_enabled,
    'growth_enabled',p.growth_enabled,
    'shop_enabled',p.shop_enabled,
    'system_enabled',p.system_enabled,
    'quiet_hours_enabled',p.quiet_hours_enabled,
    'quiet_start',to_char(p.quiet_start,'HH24:MI'),
    'quiet_end',to_char(p.quiet_end,'HH24:MI'),
    'updated_at',p.updated_at
  ) into v_result
  from public.qy_notification_preferences p
  where p.user_id=v_uid;

  return coalesce(v_result,'{}'::jsonb);
end;
$fn$;

revoke all on function public.qy_notifications_get_preferences() from public, anon;
revoke all on function public.qy_notifications_update_preferences(boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone) from public, anon;
grant execute on function public.qy_notifications_get_preferences() to authenticated;
grant execute on function public.qy_notifications_update_preferences(boolean,boolean,boolean,boolean,boolean,boolean,time without time zone,time without time zone) to authenticated;

-- 中央写入器按玩家偏好过滤新通知。默认无设置记录时全部开启。
-- 保持 029 原有函数签名，以便所有既有业务触发器继续调用，不需重建触发器。
create or replace function public.qy_notifications_insert_internal(
  p_recipient_id uuid,
  p_notification_type text,
  p_category text,
  p_title text,
  p_body text default '',
  p_actor_id uuid default null,
  p_target_url text default '#notifications',
  p_entity_type text default '',
  p_entity_id text default '',
  p_metadata jsonb default '{}'::jsonb,
  p_dedupe_key text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_id bigint;
  v_enabled boolean := true;
  v_target text := coalesce(nullif(p_target_url,''),'#notifications');
begin
  if p_recipient_id is null then return null; end if;
  if p_category not in ('social','message','growth','shop','system') then
    raise exception '通知分类无效' using errcode='22023';
  end if;
  if left(v_target,1) <> '#' then v_target := '#notifications'; end if;

  select case p_category
    when 'social' then p.social_enabled
    when 'message' then p.message_enabled
    when 'growth' then p.growth_enabled
    when 'shop' then p.shop_enabled
    when 'system' then p.system_enabled
    else true
  end
  into v_enabled
  from public.qy_notification_preferences p
  where p.user_id=p_recipient_id;

  if not coalesce(v_enabled,true) then
    return null;
  end if;

  insert into public.qy_notifications(
    recipient_id,actor_id,notification_type,category,title,body,target_url,
    entity_type,entity_id,metadata,dedupe_key
  ) values (
    p_recipient_id,p_actor_id,p_notification_type,p_category,
    left(coalesce(nullif(btrim(p_title),''),'青衣游戏通知'),160),
    left(coalesce(p_body,''),1000),v_target,
    coalesce(p_entity_type,''),coalesce(p_entity_id,''),
    case when jsonb_typeof(p_metadata)='object' then p_metadata else '{}'::jsonb end,
    p_dedupe_key
  )
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  return v_id;
end;
$fn$;

revoke all on function public.qy_notifications_insert_internal(uuid,text,text,text,text,uuid,text,text,text,jsonb,text) from public, anon, authenticated;

commit;
