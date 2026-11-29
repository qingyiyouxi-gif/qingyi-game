-- 青衣游戏：公开玩家活动统计（第六阶段）
-- 为公开玩家资料 RPC 增加聚合统计；不公开邮箱、积分流水或私密信息。

begin;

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

revoke all on function public.qy_get_public_player_profile(uuid) from public;
grant execute on function public.qy_get_public_player_profile(uuid) to anon, authenticated;

commit;
