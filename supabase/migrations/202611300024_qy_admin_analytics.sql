-- 青衣游戏第五阶段 5D：管理员数据统计与趋势分析
-- 依赖现有 001-023 迁移及原社区数据表。
-- 不新增业务表，不删除或改写历史数据；仅增加查询索引和管理员统计 RPC。

begin;

do $$
begin
  if to_regprocedure('public.qy_is_admin()') is null then
    raise exception '缺少 public.qy_is_admin()；请先确认 5A 管理员基础已部署';
  end if;
  if to_regclass('public.qy_profiles') is null
     or to_regclass('public.qy_player_stats') is null
     or to_regclass('public.qy_daily_checkins') is null
     or to_regclass('public.community_posts') is null
     or to_regclass('public.community_comments') is null
     or to_regclass('public.community_likes') is null
     or to_regclass('public.community_comment_likes') is null
     or to_regclass('public.game_reviews') is null
     or to_regclass('public.qy_player_follows') is null
     or to_regclass('public.qy_dm_messages') is null
     or to_regclass('public.qy_point_transactions') is null
     or to_regclass('public.qy_experience_transactions') is null
     or to_regclass('public.qy_games') is null
     or to_regclass('public.qy_announcements') is null
     or to_regclass('public.qy_redeem_codes') is null
     or to_regclass('public.qy_admin_audit_logs') is null then
    raise exception '缺少 5D 统计所需的现有数据表；请先确认 5A-5C 迁移已成功执行';
  end if;
end;
$$;

-- 为按时间范围聚合的统计查询增加轻量索引；不改变原表数据或 RLS。
create index if not exists qy_profiles_created_at_analytics_idx
  on public.qy_profiles(created_at);
create index if not exists qy_daily_checkins_date_analytics_idx
  on public.qy_daily_checkins(checkin_date);
create index if not exists community_posts_created_at_analytics_idx
  on public.community_posts(created_at);
create index if not exists community_comments_created_at_analytics_idx
  on public.community_comments(created_at);
create index if not exists community_likes_created_at_analytics_idx
  on public.community_likes(created_at);
create index if not exists community_comment_likes_created_at_analytics_idx
  on public.community_comment_likes(created_at);
create index if not exists game_reviews_created_at_analytics_idx
  on public.game_reviews(created_at);
create index if not exists qy_player_follows_created_at_analytics_idx
  on public.qy_player_follows(created_at);
create index if not exists qy_dm_messages_created_at_analytics_idx
  on public.qy_dm_messages(created_at);
create index if not exists qy_point_transactions_created_at_analytics_idx
  on public.qy_point_transactions(created_at);
create index if not exists qy_experience_transactions_created_at_analytics_idx
  on public.qy_experience_transactions(created_at);

create or replace function public.qy_admin_get_analytics(p_days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer := coalesce(p_days, 30);
  v_end_date date := (pg_catalog.now() at time zone 'Asia/Shanghai')::date;
  v_start_date date;
  v_start_ts timestamptz;
  v_end_ts timestamptz;
  v_result jsonb;
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以查看数据统计' using errcode = '42501';
  end if;
  if v_days not in (7, 30, 90) then
    raise exception '统计范围只支持 7、30 或 90 天' using errcode = '22023';
  end if;

  v_start_date := v_end_date - (v_days - 1);
  v_start_ts := v_start_date::timestamp at time zone 'Asia/Shanghai';
  v_end_ts := (v_end_date + 1)::timestamp at time zone 'Asia/Shanghai';

  with
  day_spine as (
    select generate_series(v_start_date::timestamp, v_end_date::timestamp, interval '1 day')::date as day
  ),
  registrations as (
    select (p.created_at at time zone 'Asia/Shanghai')::date as day, count(*)::bigint as total
    from public.qy_profiles p
    where p.created_at >= v_start_ts and p.created_at < v_end_ts and p.role = 'user'
    group by 1
  ),
  checkins as (
    select c.checkin_date as day, count(*)::bigint as total
    from public.qy_daily_checkins c
    where c.checkin_date between v_start_date and v_end_date
    group by 1
  ),
  posts as (
    select (p.created_at at time zone 'Asia/Shanghai')::date as day, count(*)::bigint as total
    from public.community_posts p
    where p.created_at >= v_start_ts and p.created_at < v_end_ts
    group by 1
  ),
  comments as (
    select (c.created_at at time zone 'Asia/Shanghai')::date as day, count(*)::bigint as total
    from public.community_comments c
    where c.created_at >= v_start_ts and c.created_at < v_end_ts
    group by 1
  ),
  post_likes as (
    select (l.created_at at time zone 'Asia/Shanghai')::date as day, count(*)::bigint as total
    from public.community_likes l
    where l.created_at >= v_start_ts and l.created_at < v_end_ts
    group by 1
  ),
  comment_likes as (
    select (l.created_at at time zone 'Asia/Shanghai')::date as day, count(*)::bigint as total
    from public.community_comment_likes l
    where l.created_at >= v_start_ts and l.created_at < v_end_ts
    group by 1
  ),
  reviews as (
    select (r.created_at at time zone 'Asia/Shanghai')::date as day, count(*)::bigint as total
    from public.game_reviews r
    where r.created_at >= v_start_ts and r.created_at < v_end_ts
    group by 1
  ),
  follows as (
    select (f.created_at at time zone 'Asia/Shanghai')::date as day, count(*)::bigint as total
    from public.qy_player_follows f
    where f.created_at >= v_start_ts and f.created_at < v_end_ts
    group by 1
  ),
  messages as (
    select (m.created_at at time zone 'Asia/Shanghai')::date as day, count(*)::bigint as total
    from public.qy_dm_messages m
    where m.created_at >= v_start_ts and m.created_at < v_end_ts
    group by 1
  ),
  points as (
    select (t.created_at at time zone 'Asia/Shanghai')::date as day,
           coalesce(sum(case when t.amount > 0 then t.amount else 0 end), 0)::bigint as total
    from public.qy_point_transactions t
    where t.created_at >= v_start_ts and t.created_at < v_end_ts
    group by 1
  ),
  experience as (
    select (t.created_at at time zone 'Asia/Shanghai')::date as day,
           coalesce(sum(t.amount), 0)::bigint as total
    from public.qy_experience_transactions t
    where t.created_at >= v_start_ts and t.created_at < v_end_ts
    group by 1
  ),
  admin_actions as (
    select (a.created_at at time zone 'Asia/Shanghai')::date as day, count(*)::bigint as total
    from public.qy_admin_audit_logs a
    where a.created_at >= v_start_ts and a.created_at < v_end_ts
    group by 1
  ),
  daily as (
    select d.day,
      coalesce(r.total,0)::bigint as registrations,
      coalesce(c.total,0)::bigint as checkins,
      coalesce(p.total,0)::bigint as posts,
      coalesce(cm.total,0)::bigint as comments,
      coalesce(pl.total,0)::bigint as post_likes,
      coalesce(cl.total,0)::bigint as comment_likes,
      coalesce(rv.total,0)::bigint as reviews,
      coalesce(f.total,0)::bigint as follows,
      coalesce(m.total,0)::bigint as messages_sent,
      coalesce(pt.total,0)::bigint as points_added,
      coalesce(ex.total,0)::bigint as experience_awarded,
      coalesce(aa.total,0)::bigint as admin_actions
    from day_spine d
    left join registrations r on r.day=d.day
    left join checkins c on c.day=d.day
    left join posts p on p.day=d.day
    left join comments cm on cm.day=d.day
    left join post_likes pl on pl.day=d.day
    left join comment_likes cl on cl.day=d.day
    left join reviews rv on rv.day=d.day
    left join follows f on f.day=d.day
    left join messages m on m.day=d.day
    left join points pt on pt.day=d.day
    left join experience ex on ex.day=d.day
    left join admin_actions aa on aa.day=d.day
  ),
  active_users as (
    select distinct activity.user_id
    from (
      select p.author_id as user_id from public.community_posts p where p.created_at >= v_start_ts and p.created_at < v_end_ts
      union all
      select c.author_id from public.community_comments c where c.created_at >= v_start_ts and c.created_at < v_end_ts
      union all
      select l.user_id from public.community_likes l where l.created_at >= v_start_ts and l.created_at < v_end_ts
      union all
      select l.user_id from public.community_comment_likes l where l.created_at >= v_start_ts and l.created_at < v_end_ts
      union all
      select c.user_id from public.qy_daily_checkins c where c.checkin_date between v_start_date and v_end_date
      union all
      select r.user_id from public.game_reviews r where r.created_at >= v_start_ts and r.created_at < v_end_ts
      union all
      select f.follower_id from public.qy_player_follows f where f.created_at >= v_start_ts and f.created_at < v_end_ts
      union all
      select m.sender_id from public.qy_dm_messages m where m.created_at >= v_start_ts and m.created_at < v_end_ts
    ) activity
    join public.qy_profiles p on p.id=activity.user_id
    where p.role='user' and coalesce(p.is_banned,false)=false
  ),
  level_ranges(sort_order,label,min_level,max_level) as (
    values (1,'Lv.1–4',1,4),(2,'Lv.5–9',5,9),(3,'Lv.10–19',10,19),
           (4,'Lv.20–29',20,29),(5,'Lv.30–49',30,49),(6,'Lv.50+',50,2147483647)
  ),
  level_distribution as (
    select lr.sort_order, lr.label, count(p.id)::bigint as total
    from level_ranges lr
    left join public.qy_player_stats s on s.level between lr.min_level and lr.max_level
    left join public.qy_profiles p on p.id=s.user_id and p.role='user'
    group by lr.sort_order,lr.label
    order by lr.sort_order
  ),
  point_ranges(sort_order,label,min_points,max_points) as (
    values (1,'0–99',0,99),(2,'100–499',100,499),(3,'500–999',500,999),
           (4,'1,000–4,999',1000,4999),(5,'5,000+',5000,9223372036854775807::bigint)
  ),
  point_distribution as (
    select pr.sort_order,pr.label,count(p.id)::bigint as total
    from point_ranges pr
    left join public.qy_player_stats s on s.points between pr.min_points and pr.max_points
    left join public.qy_profiles p on p.id=s.user_id and p.role='user'
    group by pr.sort_order,pr.label
    order by pr.sort_order
  ),
  rating_ranges(rating) as (values (1),(2),(3),(4),(5)),
  rating_distribution as (
    select rr.rating, count(r.id)::bigint as total
    from rating_ranges rr
    left join public.game_reviews r on r.rating=rr.rating
    group by rr.rating order by rr.rating
  ),
  post_game_metrics as (
    select p.game_id,count(*)::bigint as post_count,
           coalesce(sum(greatest(coalesce(p.view_count,0),0)),0)::bigint as post_views,
           coalesce(sum(greatest(coalesce(p.like_count,0),0)),0)::bigint as post_likes
    from public.community_posts p
    where p.game_id is not null and btrim(p.game_id)<>''
    group by p.game_id
  ),
  review_game_metrics as (
    select r.game_id,count(*)::bigint as review_count,
           round(avg(r.rating)::numeric,2) as average_rating
    from public.game_reviews r
    where r.game_id is not null and btrim(r.game_id)<>''
    group by r.game_id
  ),
  game_metrics as (
    select g.id as game_id,g.name,
      coalesce(pm.post_count,0)::bigint as post_count,
      coalesce(pm.post_views,0)::bigint as community_post_views,
      coalesce(pm.post_likes,0)::bigint as community_post_likes,
      coalesce(rm.review_count,0)::bigint as review_count,
      rm.average_rating
    from public.qy_games g
    left join post_game_metrics pm on pm.game_id=g.id
    left join review_game_metrics rm on rm.game_id=g.id
    where g.is_published=true
  )
  select pg_catalog.jsonb_build_object(
    'period', pg_catalog.jsonb_build_object('days',v_days,'start_date',v_start_date,'end_date',v_end_date,'timezone','Asia/Shanghai'),
    'summary', pg_catalog.jsonb_build_object(
      'players',(select count(*)::bigint from public.qy_profiles where role='user'),
      'new_players',(select count(*)::bigint from public.qy_profiles where role='user' and created_at>=v_start_ts and created_at<v_end_ts),
      'active_players',(select count(*)::bigint from active_users),
      'banned_players',(select count(*)::bigint from public.qy_profiles where role='user' and coalesce(is_banned,false)),
      'admin_users',(select count(*)::bigint from public.qy_profiles where role='admin'),
      'points_balance_total',(select coalesce(sum(points),0)::bigint from public.qy_player_stats),
      'experience_balance_total',(select coalesce(sum(experience),0)::bigint from public.qy_player_stats),
      'checkins_total',(select count(*)::bigint from public.qy_daily_checkins),
      'checkins_period',(select count(*)::bigint from public.qy_daily_checkins where checkin_date between v_start_date and v_end_date),
      'posts_total',(select count(*)::bigint from public.community_posts),
      'comments_total',(select count(*)::bigint from public.community_comments),
      'post_likes_total',(select count(*)::bigint from public.community_likes),
      'comment_likes_total',(select count(*)::bigint from public.community_comment_likes),
      'post_views_total',(select coalesce(sum(greatest(coalesce(view_count,0),0)),0)::bigint from public.community_posts),
      'reviews_total',(select count(*)::bigint from public.game_reviews),
      'average_rating',(select round(avg(rating)::numeric,2) from public.game_reviews),
      'follows_total',(select count(*)::bigint from public.qy_player_follows),
      'messages_total',(select count(*)::bigint from public.qy_dm_messages),
      'games_total',(select count(*)::bigint from public.qy_games),
      'published_games',(select count(*)::bigint from public.qy_games where is_published),
      'announcements_total',(select count(*)::bigint from public.qy_announcements),
      'published_announcements',(select count(*)::bigint from public.qy_announcements where is_published),
      'redeem_codes_total',(select count(*)::bigint from public.qy_redeem_codes),
      'admin_actions_total',(select count(*)::bigint from public.qy_admin_audit_logs),
      'admin_actions_period',(select count(*)::bigint from public.qy_admin_audit_logs where created_at>=v_start_ts and created_at<v_end_ts)
    ),
    'daily', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'date',d.day,'registrations',d.registrations,'checkins',d.checkins,'posts',d.posts,'comments',d.comments,
      'post_likes',d.post_likes,'comment_likes',d.comment_likes,'reviews',d.reviews,'follows',d.follows,
      'messages_sent',d.messages_sent,'points_added',d.points_added,'experience_awarded',d.experience_awarded,'admin_actions',d.admin_actions
    ) order by d.day),'[]'::jsonb) from daily d),
    'level_distribution', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label',label,'count',total) order by sort_order),'[]'::jsonb) from level_distribution),
    'point_distribution', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label',label,'count',total) order by sort_order),'[]'::jsonb) from point_distribution),
    'rating_distribution', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('rating',rating,'count',total) order by rating),'[]'::jsonb) from rating_distribution),
    'games', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'game_id',game_id,'name',name,'community_post_count',post_count,'community_post_views',community_post_views,
      'community_post_likes',community_post_likes,'review_count',review_count,'average_rating',average_rating
    ) order by community_post_views desc,review_count desc,community_post_count desc,name asc),'[]'::jsonb)
      from (select * from game_metrics order by community_post_views desc,review_count desc,post_count desc,name asc limit 10) ranked_games),
    'daily_source_note','每日趋势按 Asia/Shanghai 日期汇总；游戏详情页浏览量当前未单独采集。',
    'game_ranking_note','游戏参与度参考社区帖子累计浏览/点赞及游戏测评数量，不代表游戏详情页浏览量或实际玩家人数。'
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.qy_admin_get_analytics(integer) from public, anon;
grant execute on function public.qy_admin_get_analytics(integer) to authenticated;

commit;
