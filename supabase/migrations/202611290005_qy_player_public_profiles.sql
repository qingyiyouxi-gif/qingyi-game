-- 青衣游戏：玩家公开资料与展示徽章（第二版）
-- 新增玩家自选展示徽章，并通过安全 RPC 提供公开资料；不开放邮箱、积分流水等隐私字段。

begin;

create table if not exists public.qy_player_public_settings (
  user_id uuid primary key references public.qy_profiles(id) on delete cascade,
  featured_achievement_key text null references public.qy_achievements(achievement_key) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.qy_player_public_settings enable row level security;
revoke all on public.qy_player_public_settings from anon, authenticated;

create or replace function public.qy_get_my_featured_achievement()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when a.achievement_key is null then null else
    jsonb_build_object(
      'achievement_key',a.achievement_key,
      'title',a.title,
      'icon',a.icon
    ) end
  from (select auth.uid() as uid) me
  left join public.qy_player_public_settings s on s.user_id=me.uid
  left join public.qy_achievements a on a.achievement_key=s.featured_achievement_key
  limit 1;
$$;

create or replace function public.qy_set_featured_achievement(p_achievement_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception '请先登录' using errcode='42501';
  end if;

  if p_achievement_key is not null and not exists (
    select 1 from public.qy_user_achievements ua
    where ua.user_id=v_uid and ua.achievement_key=p_achievement_key
  ) then
    raise exception '只能展示已经解锁的成就' using errcode='42501';
  end if;

  insert into public.qy_player_public_settings(user_id,featured_achievement_key,updated_at)
  values(v_uid,p_achievement_key,now())
  on conflict(user_id) do update
    set featured_achievement_key=excluded.featured_achievement_key,
        updated_at=now();

  select case when a.achievement_key is null then null else
    jsonb_build_object('achievement_key',a.achievement_key,'title',a.title,'icon',a.icon)
  end into v_result
  from public.qy_player_public_settings s
  left join public.qy_achievements a on a.achievement_key=s.featured_achievement_key
  where s.user_id=v_uid;

  return v_result;
end;
$$;

create or replace function public.qy_get_public_player_cards(p_user_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'user_id',p.id,
      'display_name',p.display_name,
      'role',p.role,
      'level',coalesce(ps.level,1),
      'level_title',case
        when coalesce(ps.level,1)>=50 then '青衣宗师'
        when coalesce(ps.level,1)>=30 then '一代名侠'
        when coalesce(ps.level,1)>=20 then '江湖高手'
        when coalesce(ps.level,1)>=10 then '青衣侠客'
        when coalesce(ps.level,1)>=5 then '江湖新秀'
        else '初入江湖' end,
      'featured_title',a.title,
      'featured_icon',a.icon
    )
  ),'[]'::jsonb)
  from public.qy_profiles p
  left join public.qy_player_stats ps on ps.user_id=p.id
  left join public.qy_player_public_settings s on s.user_id=p.id
  left join public.qy_achievements a on a.achievement_key=s.featured_achievement_key
  where p.id=any(coalesce(p_user_ids,'{}'::uuid[]));
$$;

create or replace function public.qy_get_public_player_profile(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'user_id',p.id,
    'display_name',p.display_name,
    'role',p.role,
    'avatar_url',p.avatar_url,
    'level',coalesce(ps.level,1),
    'experience',coalesce(ps.experience,0),
    'featured_title',fa.title,
    'featured_icon',fa.icon,
    'achievements',coalesce((
      select jsonb_agg(jsonb_build_object(
        'achievement_key',a.achievement_key,
        'title',a.title,
        'description',a.description,
        'icon',a.icon,
        'unlocked_at',ua.unlocked_at
      ) order by a.sort_order)
      from public.qy_user_achievements ua
      join public.qy_achievements a on a.achievement_key=ua.achievement_key
      where ua.user_id=p.id and a.is_active
    ),'[]'::jsonb)
  )
  from public.qy_profiles p
  left join public.qy_player_stats ps on ps.user_id=p.id
  left join public.qy_player_public_settings s on s.user_id=p.id
  left join public.qy_achievements fa on fa.achievement_key=s.featured_achievement_key
  where p.id=p_user_id;
$$;

revoke all on function public.qy_get_my_featured_achievement() from public, anon;
revoke all on function public.qy_set_featured_achievement(text) from public, anon;
revoke all on function public.qy_get_public_player_cards(uuid[]) from public;
revoke all on function public.qy_get_public_player_profile(uuid) from public;

grant execute on function public.qy_get_my_featured_achievement() to authenticated;
grant execute on function public.qy_set_featured_achievement(text) to authenticated;
grant execute on function public.qy_get_public_player_cards(uuid[]) to anon, authenticated;
grant execute on function public.qy_get_public_player_profile(uuid) to anon, authenticated;

commit;
