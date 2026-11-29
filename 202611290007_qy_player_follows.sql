-- 青衣游戏：玩家关注系统（第一版）
-- 提供关注/取消关注、关注与粉丝列表、公开关注数，以及关注动态所需的关注用户 ID。
-- 玩家只能以自己的 UID 发起或删除关注关系；不允许关注自己或重复关注。

begin;

create table if not exists public.qy_player_follows (
  follower_id uuid not null references public.qy_profiles(id) on delete cascade,
  following_id uuid not null references public.qy_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint qy_player_follows_pk primary key(follower_id,following_id),
  constraint qy_player_follows_no_self check(follower_id <> following_id)
);

create index if not exists qy_player_follows_following_idx
  on public.qy_player_follows(following_id,created_at desc);

alter table public.qy_player_follows enable row level security;
revoke all on public.qy_player_follows from anon, authenticated;

create or replace function public.qy_follow_player(p_target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if p_target_user_id is null or p_target_user_id=v_uid then
    raise exception '不能关注自己' using errcode='22023';
  end if;
  if not exists(select 1 from public.qy_profiles where id=p_target_user_id and coalesce(is_banned,false)=false) then
    raise exception '该玩家不存在或不可关注' using errcode='22023';
  end if;
  insert into public.qy_player_follows(follower_id,following_id)
  values(v_uid,p_target_user_id)
  on conflict(follower_id,following_id) do nothing;
end;
$$;

create or replace function public.qy_unfollow_player(p_target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  delete from public.qy_player_follows
  where follower_id=v_uid and following_id=p_target_user_id;
end;
$$;

create or replace function public.qy_get_player_follow_info(p_target_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'follower_count',(select count(*) from public.qy_player_follows where following_id=p_target_user_id),
    'following_count',(select count(*) from public.qy_player_follows where follower_id=p_target_user_id),
    'is_following',case when auth.uid() is null then false else exists(
      select 1 from public.qy_player_follows
      where follower_id=auth.uid() and following_id=p_target_user_id
    ) end
  )
  where exists(select 1 from public.qy_profiles where id=p_target_user_id);
$$;

create or replace function public.qy_get_player_follow_list(p_target_user_id uuid,p_mode text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id',p.id,
    'display_name',p.display_name,
    'avatar_url',p.avatar_url,
    'level',coalesce(ps.level,1),
    'level_title',case
      when coalesce(ps.level,1)>=50 then '青衣宗师'
      when coalesce(ps.level,1)>=30 then '一代名侠'
      when coalesce(ps.level,1)>=20 then '江湖高手'
      when coalesce(ps.level,1)>=10 then '青衣侠客'
      when coalesce(ps.level,1)>=5 then '江湖新秀'
      else '初入江湖' end
  ) order by f.created_at desc),'[]'::jsonb)
  from public.qy_player_follows f
  join public.qy_profiles p on p.id=case when p_mode='followers' then f.follower_id else f.following_id end
  left join public.qy_player_stats ps on ps.user_id=p.id
  where p_target_user_id is not null
    and p_mode in ('followers','following')
    and case when p_mode='followers' then f.following_id=p_target_user_id else f.follower_id=p_target_user_id end;
$$;

create or replace function public.qy_get_my_following_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(following_id),'{}'::uuid[])
  from public.qy_player_follows
  where follower_id=auth.uid();
$$;

revoke all on function public.qy_follow_player(uuid) from public, anon;
revoke all on function public.qy_unfollow_player(uuid) from public, anon;
revoke all on function public.qy_get_player_follow_info(uuid) from public;
revoke all on function public.qy_get_player_follow_list(uuid,text) from public;
revoke all on function public.qy_get_my_following_ids() from public, anon;

grant execute on function public.qy_follow_player(uuid) to authenticated;
grant execute on function public.qy_unfollow_player(uuid) to authenticated;
grant execute on function public.qy_get_player_follow_info(uuid) to anon, authenticated;
grant execute on function public.qy_get_player_follow_list(uuid,text) to anon, authenticated;
grant execute on function public.qy_get_my_following_ids() to authenticated;

commit;
