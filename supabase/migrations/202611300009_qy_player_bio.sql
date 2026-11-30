-- 青衣游戏：玩家公开个人简介（第九份迁移）
-- 仅在既有公开资料设置表新增 bio 字段，并通过安全 RPC 更新/读取。
-- 不修改 qy_profiles 旧字段、不改变既有 RLS 策略、不影响账号及徽章数据。

begin;

alter table public.qy_player_public_settings
  add column if not exists bio text not null default '';

create or replace function public.qy_update_my_public_bio(p_bio text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_bio text := pg_catalog.btrim(coalesce(p_bio, ''));
begin
  if v_uid is null then
    raise exception '请先登录' using errcode = '42501';
  end if;

  if pg_catalog.char_length(v_bio) > 160 then
    raise exception '个人简介不能超过 160 字' using errcode = '22023';
  end if;

  insert into public.qy_player_public_settings(user_id, bio, updated_at)
  values (v_uid, v_bio, pg_catalog.now())
  on conflict (user_id) do update
    set bio = excluded.bio,
        updated_at = pg_catalog.now();

  return v_bio;
end;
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
    'bio',coalesce(s.bio,''),
    'level',coalesce(ps.level,1),
    'experience',coalesce(ps.experience,0),
    'featured_title',fa.title,
    'featured_icon',fa.icon,
    'post_count',(select count(*) from public.community_posts cp where cp.author_id=p.id),
    'comment_count',(select count(*) from public.community_comments cc where cc.author_id=p.id),
    'received_like_count',(select count(*) from public.community_likes cl
      join public.community_posts cp on cp.id=cl.post_id
      where cp.author_id=p.id and cl.user_id<>p.id),
    'checkin_count',(select count(*) from public.qy_daily_checkins dc where dc.user_id=p.id),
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

revoke all on function public.qy_update_my_public_bio(text) from public, anon;
grant execute on function public.qy_update_my_public_bio(text) to authenticated;

revoke all on function public.qy_get_public_player_profile(uuid) from public;
grant execute on function public.qy_get_public_player_profile(uuid) to anon, authenticated;

commit;
