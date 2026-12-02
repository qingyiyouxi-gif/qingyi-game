-- 青衣游戏 062：全站性能分页、公告过期策略与兑换码公告开关
-- 保留旧 RPC 签名；分页接口为新增对象，降低回归风险。
begin;

alter table public.qy_announcements
  add column if not exists expires_after_days smallint,
  add column if not exists expires_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname='qy_announcements_expires_after_days_check' and conrelid='public.qy_announcements'::regclass) then
    alter table public.qy_announcements add constraint qy_announcements_expires_after_days_check
      check (expires_after_days is null or expires_after_days between 1 and 365);
  end if;
end $$;

create index if not exists qy_announcements_expiry_cleanup_idx
  on public.qy_announcements(expires_at) where is_published = true and expires_at is not null;
create index if not exists qy_announcements_admin_order_idx
  on public.qy_announcements(date desc,publish_time desc,source_key asc);
create index if not exists qy_announcements_public_game_order_idx
  on public.qy_announcements(game_id,sort_order asc,date desc,publish_time desc,source_key asc)
  where is_published = true and scope = 'game';
create index if not exists qy_announcements_public_site_order_idx
  on public.qy_announcements(pinned desc,date desc,publish_time desc,sort_order asc,source_key asc)
  where is_published = true and scope = 'site';

create or replace function public.qy_set_announcement_expiry()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_recalculate boolean := false;
begin
  if new.is_published and new.scope='game' and new.category='新区' then
    new.expires_after_days := 1;
    if tg_op='INSERT' then
      new.expires_at := pg_catalog.now() + interval '24 hours';
    elsif not old.is_published or old.scope is distinct from new.scope or old.category is distinct from new.category then
      new.expires_at := pg_catalog.now() + interval '24 hours';
    else
      new.expires_at := coalesce(old.expires_at, pg_catalog.now() + interval '24 hours');
    end if;
    return new;
  end if;
  if tg_op='INSERT' then
    if new.is_published and new.expires_after_days is not null then
      new.expires_at := pg_catalog.now() + (new.expires_after_days * interval '1 day');
    else
      new.expires_at := null;
    end if;
    return new;
  end if;
  v_recalculate := (not old.is_published and new.is_published)
    or old.scope is distinct from new.scope
    or old.category is distinct from new.category
    or old.expires_after_days is distinct from new.expires_after_days;
  if not new.is_published then
    new.expires_at := old.expires_at;
  elsif v_recalculate then
    new.expires_at := case when new.expires_after_days is null then null
      else pg_catalog.now() + (new.expires_after_days * interval '1 day') end;
  else
    new.expires_at := old.expires_at;
  end if;
  return new;
end;
$$;

drop trigger if exists qy_announcements_set_expiry on public.qy_announcements;
create trigger qy_announcements_set_expiry
before insert or update of scope,category,is_published,expires_after_days,expires_at on public.qy_announcements
for each row execute function public.qy_set_announcement_expiry();

create or replace function public.qy_cleanup_expired_announcements()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_deleted integer := 0;
begin
  delete from public.qy_announcements
  where is_published = true and expires_at is not null and expires_at <= pg_catalog.now();
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.qy_cleanup_expired_announcements() from public, anon, authenticated;
revoke all on function public.qy_set_announcement_expiry() from public, anon, authenticated;

-- pg_cron 存在时每 5 分钟清理一次；未启用时不阻断迁移。
do $$
begin
  if pg_catalog.to_regclass('cron.job') is not null then
    execute 'select cron.unschedule(jobid) from cron.job where jobname = ''qy-clean-expired-announcements''';
    execute 'select cron.schedule(''qy-clean-expired-announcements'', ''*/5 * * * *'', ''select public.qy_cleanup_expired_announcements();'')';
  else
    raise notice 'pg_cron is not enabled; enable it in Supabase Extensions to run automatic announcement deletion every 5 minutes.';
  end if;
end $$;

-- 私信：最近 40 条优先，游标向前翻页。只将本次读取的收件消息标记为已读。
create or replace function public.qy_dm_get_messages_page(
  p_other_user_id uuid, p_before_created_at timestamptz default null, p_before_id bigint default null, p_limit integer default 40
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_limit integer := greatest(10,least(coalesce(p_limit,40),100)); v_result jsonb;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if p_other_user_id is null or p_other_user_id=v_uid then raise exception '私信对象无效' using errcode='22023'; end if;
  if exists(select 1 from public.qy_dm_blocks where (blocker_id=v_uid and blocked_id=p_other_user_id) or (blocker_id=p_other_user_id and blocked_id=v_uid)) then
    return pg_catalog.jsonb_build_object('messages','[]'::jsonb,'has_more',false,'next_before_created_at',null,'next_before_id',null);
  end if;
  with page as materialized (
    select m.* from public.qy_dm_messages m
    where ((m.sender_id=v_uid and m.recipient_id=p_other_user_id and m.sender_deleted_at is null)
       or (m.sender_id=p_other_user_id and m.recipient_id=v_uid and m.recipient_deleted_at is null))
      and (p_before_created_at is null or m.created_at < p_before_created_at or (m.created_at=p_before_created_at and m.id < coalesce(p_before_id,9223372036854775807)))
    order by m.created_at desc,m.id desc limit v_limit+1
  ), visible as materialized (select * from page order by created_at desc,id desc limit v_limit),
  mark_read as (
    update public.qy_dm_messages m set read_at=pg_catalog.now() from visible v
    where m.id=v.id and m.sender_id=p_other_user_id and m.recipient_id=v_uid and m.read_at is null
    returning m.id
  )
  select pg_catalog.jsonb_build_object(
    'messages',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',v.id,'sender_id',v.sender_id,'recipient_id',v.recipient_id,'content',v.content,
      'attachments',coalesce(v.attachments,'[]'::jsonb),'created_at',v.created_at,'read_at',case when v.sender_id=p_other_user_id then coalesce(v.read_at,pg_catalog.now()) else v.read_at end
    ) order by v.created_at,v.id) from visible v),'[]'::jsonb),
    'has_more',(select count(*)>v_limit from page),
    'next_before_created_at',(select v.created_at from visible v order by v.created_at,v.id limit 1),
    'next_before_id',(select v.id from visible v order by v.created_at,v.id limit 1)
  ) into v_result;
  return v_result;
end;
$$;

create or replace function public.qy_dm_group_get_messages_page(
  p_group_id uuid, p_before_created_at timestamptz default null, p_before_id bigint default null, p_limit integer default 40
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_limit integer := greatest(10,least(coalesce(p_limit,40),100)); v_result jsonb;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  update public.qy_dm_group_members set last_read_at=pg_catalog.now()
  where group_id=p_group_id and user_id=v_uid and left_at is null;
  if not found then raise exception '你不是该群聊的有效成员' using errcode='42501'; end if;
  with page as materialized (
    select msg.id,msg.group_id,msg.sender_id,msg.content,msg.attachments,msg.created_at,p.display_name,p.avatar_url
    from public.qy_dm_group_messages msg join public.qy_profiles p on p.id=msg.sender_id
    where msg.group_id=p_group_id
      and (p_before_created_at is null or msg.created_at < p_before_created_at or (msg.created_at=p_before_created_at and msg.id < coalesce(p_before_id,9223372036854775807)))
    order by msg.created_at desc,msg.id desc limit v_limit+1
  ), visible as materialized (select * from page order by created_at desc,id desc limit v_limit)
  select pg_catalog.jsonb_build_object(
    'messages',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',v.id,'sender_id',v.sender_id,'content',v.content,'attachments',coalesce(v.attachments,'[]'::jsonb),
      'created_at',v.created_at,'display_name',v.display_name,'avatar_url',v.avatar_url
    ) order by v.created_at,v.id) from (select * from visible order by created_at,id) v),'[]'::jsonb),
    'has_more',(select count(*)>v_limit from page),
    'next_before_created_at',(select v.created_at from visible v order by v.created_at,v.id limit 1),
    'next_before_id',(select v.id from visible v order by v.created_at,v.id limit 1)
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.qy_dm_get_messages_page(uuid,timestamptz,bigint,integer) from public,anon;
revoke all on function public.qy_dm_group_get_messages_page(uuid,timestamptz,bigint,integer) from public,anon;
grant execute on function public.qy_dm_get_messages_page(uuid,timestamptz,bigint,integer) to authenticated;
grant execute on function public.qy_dm_group_get_messages_page(uuid,timestamptz,bigint,integer) to authenticated;

create index if not exists qy_dm_messages_sender_recipient_cursor_idx
  on public.qy_dm_messages(sender_id,recipient_id,created_at desc,id desc);
create index if not exists qy_dm_messages_recipient_sender_cursor_idx
  on public.qy_dm_messages(recipient_id,sender_id,created_at desc,id desc);

-- 社区帖子评论游标分页：只读取最近一页，按时间顺序输出；访问仍服从原表 RLS。
create or replace function public.qy_get_community_comments_page(
  p_post_id bigint,p_before_created_at timestamptz default null,p_before_id bigint default null,p_limit integer default 30
) returns jsonb language sql stable security invoker set search_path=pg_catalog,public as $function$
  with bounded as (
    select greatest(10,least(coalesce(p_limit,30),50)) as n
  ), page as materialized (
    select c.id,c.post_id,c.author_id,c.content,c.parent_comment_id,c.created_at
    from public.community_comments c,bounded b
    where c.post_id=p_post_id
      and (p_before_created_at is null or c.created_at<p_before_created_at or (c.created_at=p_before_created_at and c.id<p_before_id))
    order by c.created_at desc,c.id desc limit (select n+1 from bounded)
  ), visible as materialized (
    select p.* from page p order by p.created_at desc,p.id desc limit (select n from bounded)
  )
  select pg_catalog.jsonb_build_object(
    'items',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',v.id,'post_id',v.post_id,'author_id',v.author_id,'content',v.content,'parent_comment_id',v.parent_comment_id,'created_at',v.created_at
    ) order by v.created_at asc,v.id asc) from visible v),'[]'::jsonb),
    'has_more',(select count(*)>(select n from bounded) from page),
    'next_before_created_at',(select v.created_at from visible v order by v.created_at asc,v.id asc limit 1),
    'next_before_id',(select v.id from visible v order by v.created_at asc,v.id asc limit 1),
    'total_count',case when p_before_created_at is null then (select count(*) from public.community_comments c where c.post_id=p_post_id) else null end
  );
$function$;
revoke all on function public.qy_get_community_comments_page(bigint,timestamptz,bigint,integer) from public;
grant execute on function public.qy_get_community_comments_page(bigint,timestamptz,bigint,integer) to anon,authenticated;
create index if not exists community_comments_post_cursor_idx on public.community_comments(post_id,created_at desc,id desc);

-- 关注列表游标分页。
create or replace function public.qy_get_player_follow_list_page(
  p_target_user_id uuid,p_mode text,p_before_created_at timestamptz default null,p_before_user_id uuid default null,p_limit integer default 30
) returns jsonb language sql stable security definer set search_path = '' as $$
  with page as materialized (
    select p.id,p.display_name,p.avatar_url,coalesce(ps.level,1) as level,f.created_at,
      case when coalesce(ps.level,1)>=50 then '青衣宗师' when coalesce(ps.level,1)>=30 then '一代名侠'
        when coalesce(ps.level,1)>=20 then '江湖高手' when coalesce(ps.level,1)>=10 then '青衣侠客'
        when coalesce(ps.level,1)>=5 then '江湖新秀' else '初入江湖' end as level_title
    from public.qy_player_follows f
    join public.qy_profiles p on p.id=case when p_mode='followers' then f.follower_id else f.following_id end
    left join public.qy_player_stats ps on ps.user_id=p.id
    where p_target_user_id is not null and p_mode in ('followers','following')
      and case when p_mode='followers' then f.following_id=p_target_user_id else f.follower_id=p_target_user_id end
      and (p_before_created_at is null or f.created_at<p_before_created_at or (f.created_at=p_before_created_at and p.id<p_before_user_id))
    order by f.created_at desc,p.id desc limit greatest(10,least(coalesce(p_limit,30),50))+1
  ), visible as materialized (select * from page order by created_at desc,id desc limit greatest(10,least(coalesce(p_limit,30),50)))
  select pg_catalog.jsonb_build_object(
    'items',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',v.id,'display_name',v.display_name,'avatar_url',v.avatar_url,'level',v.level,'level_title',v.level_title) order by v.created_at desc,v.id desc) from visible v),'[]'::jsonb),
    'has_more',(select count(*)>greatest(10,least(coalesce(p_limit,30),50)) from page),
    'next_created_at',(select v.created_at from visible v order by v.created_at asc,v.id asc limit 1),
    'next_user_id',(select v.id from visible v order by v.created_at asc,v.id asc limit 1)
  );
$$;
revoke all on function public.qy_get_player_follow_list_page(uuid,text,timestamptz,uuid,integer) from public;
grant execute on function public.qy_get_player_follow_list_page(uuid,text,timestamptz,uuid,integer) to anon,authenticated;

-- 个人中心的扩展摘要从 6 次往返合并为一次；仅允许读取当前登录者。
create or replace function public.qy_get_my_dashboard_summary(p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_result jsonb;
begin
  if v_uid is null or p_user_id is distinct from v_uid then raise exception '无权读取该玩家的个人中心摘要' using errcode='42501'; end if;
  select pg_catalog.jsonb_build_object(
    'publicInfo',public.qy_get_public_player_profile(v_uid),
    'posts',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.created_at desc) from (
      select id,game_id,target_type,category,title,content,status,is_locked,created_at,view_count,like_count
      from public.community_posts where author_id=v_uid order by created_at desc limit 2
    ) x),'[]'::jsonb),
    'reviews',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.updated_at desc) from (
      select id,game_id,user_id,display_name,rating,comment,created_at,updated_at
      from public.game_reviews where user_id=v_uid order by updated_at desc limit 2
    ) x),'[]'::jsonb),
    'reviewCount',(select count(*) from public.game_reviews where user_id=v_uid),
    'followInfo',public.qy_get_player_follow_info(v_uid),
    'featured',public.qy_get_my_featured_achievement()
  ) into v_result;
  return v_result;
end;
$$;
revoke all on function public.qy_get_my_dashboard_summary(uuid) from public,anon;
grant execute on function public.qy_get_my_dashboard_summary(uuid) to authenticated;

-- 商城目录服务端筛选与分页，避免下载全部商品后再在浏览器筛选。
create or replace function public.qy_get_public_shop_products_page(
  p_limit integer default 24,p_offset integer default 0,p_category_id bigint default null,p_search text default null,p_sort text default 'recommended'
) returns jsonb language sql stable security invoker set search_path = pg_catalog,public as $$
  with filtered as materialized (
    select p.id,p.category_id,p.sku,p.name,p.subtitle,p.short_description,p.product_type,p.item_group,p.currency_type,p.image_url,
      p.price_points,p.price_qingyi_coins,p.is_price_pending,p.required_level,p.stock_quantity,p.is_featured,p.sort_order,p.created_at
    from public.qy_shop_products p
    where p.is_published=true and p.is_archived=false
      and (p_category_id is null or p.category_id=p_category_id)
      and (nullif(pg_catalog.btrim(coalesce(p_search,'')),'') is null or (coalesce(p.name,'')||' '||coalesce(p.subtitle,'')||' '||coalesce(p.short_description,'')||' '||coalesce(p.sku,'')) ilike '%'||pg_catalog.btrim(p_search)||'%')
  ), page as (
    select * from filtered
    order by
      case when p_sort='newest' then created_at end desc nulls last,
      case when p_sort in ('price-asc','price-desc') then currency_type end asc nulls last,
      case when p_sort='price-asc' then case when currency_type='points' then coalesce(price_points,0) else coalesce(price_qingyi_coins,0) end end asc nulls last,
      case when p_sort='price-desc' then case when currency_type='points' then coalesce(price_points,0) else coalesce(price_qingyi_coins,0) end end desc nulls last,
      case when p_sort='recommended' or p_sort not in ('newest','price-asc','price-desc') then is_featured::integer end desc nulls last,
      sort_order asc,created_at desc,id asc
    limit greatest(1,least(coalesce(p_limit,24),48)) offset greatest(0,coalesce(p_offset,0))
  )
  select pg_catalog.jsonb_build_object(
    'items',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(page)) from page),'[]'::jsonb),
    'total_count',(select count(*) from filtered)
  );
$$;
revoke all on function public.qy_get_public_shop_products_page(integer,integer,bigint,text,text) from public;
grant execute on function public.qy_get_public_shop_products_page(integer,integer,bigint,text,text) to anon,authenticated;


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
        where a.is_published = true and (a.expires_at is null or a.expires_at > pg_catalog.now()) and a.scope = 'site'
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
        where a.is_published = true and (a.expires_at is null or a.expires_at > pg_catalog.now()) and a.scope = 'game'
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
      'id', g.id, 'name', g.name, 'status', g.status, 'statusLabel', g.status_label,
      'isBest', g.is_best, 'sortOrder', g.sort_order, 'createdAt', g.created_at,
      'publishedAt', g.published_at, 'updatedAt', g.updated_at,
      'content', coalesce(g.content_data, '{}'::jsonb) - array['adminUrl','admin_url','privateNotes','private_notes','adminNotes','admin_notes','operatorCredentials','operator_credentials','adminUser','admin_user','adminPassword','admin_password','accessToken','access_token','refreshToken','refresh_token','password','secret','apiKey','api_key']::text[]
    ),
    'announcements', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'sourceKey',a.source_key,'scope',a.scope,'gameId',a.game_id,'category',a.category,'title',a.title,
        'date',a.date,'publishTime',a.publish_time,'content',a.content,'pinned',a.pinned,
        'bannerImages',a.banner_images,'sortOrder',a.sort_order,'createdAt',a.created_at,
        'contentData',coalesce(a.content_data,'{}'::jsonb) - array['adminUrl','admin_url','privateNotes','private_notes','adminNotes','admin_notes','operatorCredentials','operator_credentials','adminUser','admin_user','adminPassword','admin_password','accessToken','access_token','refreshToken','refresh_token','password','secret','apiKey','api_key']::text[]
      ) order by a.sort_order asc,a.date desc,a.publish_time desc,a.source_key asc)
      from (select a.* from public.qy_announcements a
        where a.is_published=true and a.scope='game' and a.game_id=g.id
          and (a.expires_at is null or a.expires_at>pg_catalog.now())
        order by a.sort_order asc,a.date desc,a.publish_time desc,a.source_key asc limit 30) a
    ),'[]'::jsonb),
    'redeemCodes', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id',c.id,'code',c.code,'reward',c.reward,'expiresAt',c.expires_at,'source',c.source,
        'sortOrder',c.sort_order,'publishedAt',c.published_at,'createdAt',c.created_at,
        'contentData',coalesce(c.content_data,'{}'::jsonb) - array['adminUrl','admin_url','privateNotes','private_notes','adminNotes','admin_notes','operatorCredentials','operator_credentials','adminUser','admin_user','adminPassword','admin_password','accessToken','access_token','refreshToken','refresh_token','password','secret','apiKey','api_key']::text[]
      ) order by c.published_at asc,c.id asc)
      from (select c.* from public.qy_redeem_codes c
        where c.is_published=true and c.game_id=g.id
        order by c.published_at asc,c.id asc limit 30) c
    ),'[]'::jsonb)
  ) end
  from public.qy_games g
  where g.id=pg_catalog.btrim(coalesce(p_game_id,'')) and g.is_published=true;
$function$;

-- Game detail follow-up pages. Return exact totals and bounded result pages.
create or replace function public.qy_get_public_game_announcements_page(p_game_id text,p_limit integer default 30,p_offset integer default 30)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public as $function$
  with filtered as materialized (
    select a.* from public.qy_announcements a
    join public.qy_games g on g.id=a.game_id and g.is_published=true
    where a.game_id=pg_catalog.btrim(coalesce(p_game_id,'')) and a.scope='game' and a.is_published=true
      and (a.expires_at is null or a.expires_at>pg_catalog.now())
  ), page as (
    select * from filtered order by sort_order asc,date desc,publish_time desc,source_key asc
    limit greatest(1,least(coalesce(p_limit,30),50)) offset greatest(0,coalesce(p_offset,30))
  )
  select pg_catalog.jsonb_build_object(
    'items',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'sourceKey',a.source_key,'scope',a.scope,'gameId',a.game_id,'category',a.category,'title',a.title,
      'date',a.date,'publishTime',a.publish_time,'content',a.content,'pinned',a.pinned,
      'bannerImages',a.banner_images,'sortOrder',a.sort_order,'createdAt',a.created_at,
      'contentData',coalesce(a.content_data,'{}'::jsonb) - array['adminUrl','admin_url','privateNotes','private_notes','adminNotes','admin_notes','adminUser','admin_user','adminPassword','admin_password','accessToken','access_token','refreshToken','refresh_token','password','secret','apiKey','api_key']::text[]
    ) order by a.sort_order asc,a.date desc,a.publish_time desc,a.source_key asc) from page a),'[]'::jsonb),
    'total_count',(select count(*) from filtered)
  );
$function$;

create or replace function public.qy_get_public_game_redeem_codes_page(p_game_id text,p_limit integer default 30,p_offset integer default 30)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public as $function$
  with filtered as materialized (
    select c.* from public.qy_redeem_codes c
    join public.qy_games g on g.id=c.game_id and g.is_published=true
    where c.game_id=pg_catalog.btrim(coalesce(p_game_id,'')) and c.is_published=true
  ), page as (
    select * from filtered order by published_at asc,id asc
    limit greatest(1,least(coalesce(p_limit,30),50)) offset greatest(0,coalesce(p_offset,30))
  )
  select pg_catalog.jsonb_build_object(
    'items',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',c.id,'code',c.code,'reward',c.reward,'expiresAt',c.expires_at,'source',c.source,
      'sortOrder',c.sort_order,'publishedAt',c.published_at,'createdAt',c.created_at,
      'contentData',coalesce(c.content_data,'{}'::jsonb) - array['adminUrl','admin_url','privateNotes','private_notes','adminNotes','admin_notes','adminUser','admin_user','adminPassword','admin_password','accessToken','access_token','refreshToken','refresh_token','password','secret','apiKey','api_key']::text[]
    ) order by c.published_at asc,c.id asc) from page c),'[]'::jsonb),
    'total_count',(select count(*) from filtered)
  );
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
    and a.scope = 'site' and a.is_published = true
    and (a.expires_at is null or a.expires_at > pg_catalog.now());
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
    where a.is_published = true and (a.expires_at is null or a.expires_at > pg_catalog.now()) and a.scope = 'site'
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
    where a.is_published = true and (a.expires_at is null or a.expires_at > pg_catalog.now()) and a.scope = 'game'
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

create or replace function public.qy_admin_create_redeem_code_with_announcement(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_game_id text := pg_catalog.btrim(coalesce(p_payload->>'game_id',''));
  v_game_name text;
  v_code text := pg_catalog.btrim(coalesce(p_payload->>'code',''));
  v_reward text := coalesce(p_payload->>'reward','');
  v_source text := coalesce(p_payload->>'source','');
  v_expiry_mode text := coalesce(nullif(p_payload->>'expiry_mode',''),'unspecified');
  v_expires_at timestamptz;
  v_expiry_label text;
  v_sort_order integer := coalesce((p_payload->>'sort_order')::integer,0);
  v_is_published boolean := coalesce((p_payload->>'is_published')::boolean,true);
  v_publish_announcement boolean := coalesce((p_payload->>'publish_announcement')::boolean,false);
  v_content jsonb;
  v_code_id bigint;
  v_announcement_key text := 'auto-redeem-code:' || pg_catalog.gen_random_uuid()::text;
  v_date text := pg_catalog.to_char(pg_catalog.now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD');
  v_time text := pg_catalog.to_char(pg_catalog.now() at time zone 'Asia/Kuala_Lumpur','HH24:MI');
  v_expiry_text text;
  v_announcement_content text;
begin
  if v_actor is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以新增兑换码' using errcode='42501';
  end if;
  if p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object' then
    raise exception '兑换码资料格式不正确' using errcode='22023';
  end if;
  if v_game_id = '' or v_code = '' then
    raise exception '请选择所属游戏并填写兑换码' using errcode='22023';
  end if;
  if v_expiry_mode not in ('beta_end','permanent','custom','unspecified') then
    raise exception '兑换码有效期选项无效' using errcode='22023';
  end if;

  if v_expiry_mode = 'custom' then
    v_expires_at := coalesce(
      nullif(p_payload->>'expires_at','')::timestamptz,
      nullif(p_payload->'content_data'->>'expiresAt','')::timestamptz
    );
    if v_expires_at is null then
      raise exception '选择设置截止时间时，必须填写有效期截止时间' using errcode='22023';
    end if;
    if extract(year from (v_expires_at at time zone 'UTC')) = 2099 then
      v_expires_at := null;
      v_expiry_mode := 'permanent';
    end if;
  else
    v_expires_at := null;
  end if;

  v_expiry_label := case v_expiry_mode
    when 'beta_end' then '有效期至内测结束'
    when 'permanent' then '永久有效'
    when 'unspecified' then '有效期未注明'
    else ''
  end;

  if pg_catalog.jsonb_typeof(coalesce(p_payload->'content_data','{}'::jsonb)) <> 'object' then
    raise exception '兑换码扩展资料必须是 JSON 对象' using errcode='22023';
  end if;
  v_content := coalesce(p_payload->'content_data','{}'::jsonb)
    || pg_catalog.jsonb_build_object(
      'code',v_code,
      'reward',v_reward,
      'expiresAt',v_expires_at,
      'expiryMode',v_expiry_mode,
      'expiryLabel',v_expiry_label,
      'source',v_source
    );

  select g.name into v_game_name
  from public.qy_games g
  where g.id = v_game_id;
  if not found then
    raise exception '所属游戏不存在，请刷新游戏列表后重试' using errcode='22023';
  end if;

  insert into public.qy_redeem_codes(
    game_id,code,reward,expires_at,source,sort_order,is_published,content_data
  ) values (
    v_game_id,v_code,v_reward,v_expires_at,v_source,v_sort_order,v_is_published,v_content
  ) returning id into v_code_id;

  v_expiry_text := case
    when v_expires_at is not null then pg_catalog.to_char(v_expires_at at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD HH24:MI')
    else v_expiry_label
  end;
  v_announcement_content := '兑换码：' || v_code || E'\n\n'
    || '奖励内容：' || E'\n' || coalesce(nullif(pg_catalog.btrim(v_reward),''),'奖励内容暂未提供') || E'\n\n'
    || '有效期：' || coalesce(nullif(v_expiry_text,''),'有效期未注明');

  if v_publish_announcement then
    insert into public.qy_announcements(
      source_key,scope,game_id,category,title,date,publish_time,content,
      pinned,banner_images,sort_order,is_published,content_data
    ) values (
      v_announcement_key,'game',v_game_id,'兑换码更新','新增兑换码',v_date,v_time,
      v_announcement_content,false,'{}',0,v_is_published,
      pg_catalog.jsonb_build_object(
        'autoGenerated',true,
        'autoType','redeem-code',
        'redeemCodeId',v_code_id,
        'redeemCode',v_code,
        'redeemCodes',pg_catalog.jsonb_build_array(v_code)
      )
    );  else
    v_announcement_key := null;
  end if;

  return pg_catalog.jsonb_build_object(
    'saved',true,
    'game_id',v_game_id,
    'game_name',v_game_name,
    'redeem_code_id',v_code_id,
    'announcement_source_key',v_announcement_key,
    'announcement_created',v_publish_announcement,
    'announcement_published',v_publish_announcement and v_is_published,
    'expiry_mode',v_expiry_mode
  );
end;
$$;
revoke all on function public.qy_get_public_home_content() from public;
revoke all on function public.qy_get_public_game_detail(text) from public;
revoke all on function public.qy_get_public_game_announcements_page(text,integer,integer) from public;
revoke all on function public.qy_get_public_game_redeem_codes_page(text,integer,integer) from public;
revoke all on function public.qy_get_public_site_announcement(text) from public;
revoke all on function public.qy_get_public_site_announcements(integer,integer) from public;
revoke all on function public.qy_get_public_game_launch_announcements(integer,integer) from public;
grant execute on function public.qy_get_public_home_content() to anon,authenticated;
grant execute on function public.qy_get_public_game_detail(text) to anon,authenticated;
grant execute on function public.qy_get_public_game_announcements_page(text,integer,integer) to anon,authenticated;
grant execute on function public.qy_get_public_game_redeem_codes_page(text,integer,integer) to anon,authenticated;
grant execute on function public.qy_get_public_site_announcement(text) to anon,authenticated;
grant execute on function public.qy_get_public_site_announcements(integer,integer) to anon,authenticated;
grant execute on function public.qy_get_public_game_launch_announcements(integer,integer) to anon,authenticated;
revoke all on function public.qy_admin_create_redeem_code_with_announcement(jsonb) from public,anon;
grant execute on function public.qy_admin_create_redeem_code_with_announcement(jsonb) to authenticated;
commit;
