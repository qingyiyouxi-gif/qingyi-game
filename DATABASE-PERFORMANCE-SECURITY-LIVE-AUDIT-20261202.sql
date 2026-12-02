-- 青衣游戏：线上 Supabase 性能与安全只读审计
-- 用途：在当前 Supabase SQL Editor 执行，验证聚合 RPC 响应体、匿名读取计划、RLS 与 Storage。
-- 本脚本不修改业务数据、不创建索引、不更改 Policy。
-- 注意：EXPLAIN ANALYZE 会实际执行 SELECT/RPC，但只读；第一次运行建议在低峰时进行。

begin;

-- A. 以 anon 权限检查新的摘要 RPC 与单款游戏详情 RPC 的实际响应体大小。
set local role anon;
with home as (
  select public.qy_get_public_home_content() as payload
)
select
  'home-summary' as resource,
  octet_length(payload::text) as payload_bytes,
  round(octet_length(payload::text) / 1024.0, 1) as payload_kb,
  jsonb_array_length(coalesce(payload->'games','[]'::jsonb)) as game_count,
  jsonb_array_length(coalesce(payload->'announcements','[]'::jsonb)) as site_announcement_count,
  jsonb_array_length(coalesce(payload->'gameAnnouncements','[]'::jsonb)) as game_launch_announcement_count,
  (coalesce(payload->'settings','{}'::jsonb) ?| array['adminUrl','admin_url','adminPassword','password','secret','apiKey','api_key','accessToken','refreshToken']) as settings_contains_sensitive_keys
from home;

with first_game as (
  select id from public.qy_games where is_published = true order by sort_order asc, id asc limit 1
), detail as (
  select public.qy_get_public_game_detail(id) as payload from first_game
)
select
  'single-game-detail' as resource,
  octet_length(payload::text) as payload_bytes,
  round(octet_length(payload::text) / 1024.0, 1) as payload_kb,
  coalesce(payload->'game'->'content' ? 'adminUrl', false) as contains_admin_url
from detail;

explain (analyze, buffers, format text)
select public.qy_get_public_home_content();

-- B. 以 anon 权限检查首页六组数据的实际查询计划。
-- 重点看 Execution Time、Buffers、是否 Seq Scan / Index Scan，以及 Sort 是否落盘。
explain (analyze, buffers, format text)
select id,name,status,status_label,is_best,sort_order,content_data,created_at,published_at
from public.qy_games
where is_published = true
order by sort_order asc, id asc;

explain (analyze, buffers, format text)
select source_key,scope,game_id,category,title,date,publish_time,content,pinned,banner_images,sort_order,content_data,created_at
from public.qy_announcements
where is_published = true
order by sort_order asc;

explain (analyze, buffers, format text)
select id,game_id,code,reward,expires_at,source,sort_order,published_at,created_at,content_data
from public.qy_redeem_codes
where is_published = true
order by published_at asc, id asc;

explain (analyze, buffers, format text)
select value from public.qy_site_settings where setting_key='main' limit 1;

explain (analyze, buffers, format text)
select id,name,slug,description,icon,sort_order
from public.qy_shop_categories where is_active = true
order by sort_order asc, id asc;

explain (analyze, buffers, format text)
select id,category_id,sku,name,subtitle,short_description,product_type,image_url,price_points,is_price_pending,required_level,stock_quantity,is_featured,sort_order,created_at
from public.qy_shop_products
where is_published = true and is_archived = false
order by is_featured desc, sort_order asc, created_at desc;

reset role;

-- C. 查看公开业务表 RLS 开关及行数估算（系统目录查询）。
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as force_rls,
  coalesce(s.n_live_tup,0) as estimated_live_rows,
  pg_size_pretty(pg_total_relation_size(c.oid)) as total_size
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid=c.relnamespace
left join pg_catalog.pg_stat_user_tables s on s.relid=c.oid
where n.nspname='public' and c.relkind='r'
order by pg_total_relation_size(c.oid) desc;

-- D. 新增来源台账和赛季内部表必须保持 RLS 开启，且不向 anon/authenticated 直接开放。
select c.relname as table_name, c.relrowsecurity as rls_enabled,
       has_table_privilege('anon', c.oid, 'SELECT') as anon_can_select,
       has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_can_select
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('qy_game_sources','qy_seasons','qy_season_player_scores')
order by c.relname;

-- E. 核验匿名游戏评价策略；确认是否存在公开 INSERT，以及是否已另有服务端限流措施。
select schemaname,tablename,policyname,roles,cmd,qual,with_check
from pg_catalog.pg_policies
where schemaname='public' and tablename='game_reviews'
order by policyname;

-- F. 列出所有 Storage Bucket 和对象策略；重点复核旧 feedback-images 的 UID 路径约束。
select id,name,public,file_size_limit,allowed_mime_types
from storage.buckets
order by id;

select schemaname,tablename,policyname,roles,cmd,qual,with_check
from pg_catalog.pg_policies
where schemaname='storage' and tablename='objects'
order by policyname;

-- G. 只统计 Storage 对象数量，不读取文件内容。
select bucket_id,count(*) as object_count
from storage.objects
group by bucket_id
order by bucket_id;

rollback;
