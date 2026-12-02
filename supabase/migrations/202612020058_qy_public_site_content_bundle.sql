-- 青衣游戏：公开首页内容聚合读取接口
-- 将公开游戏、公告、兑换码和站点设置合并为一次只读请求，减少首次加载的网络往返。
-- SECURITY INVOKER 保留调用者权限与现有 RLS，不使用 service_role，也不绕过公开读取策略。

begin;

create index if not exists qy_announcements_published_sort_idx
  on public.qy_announcements(is_published, sort_order, source_key);

create index if not exists qy_redeem_codes_published_order_idx
  on public.qy_redeem_codes(is_published, published_at, id)
  where is_published = true;

create index if not exists qy_shop_products_public_featured_idx
  on public.qy_shop_products(is_featured desc, sort_order asc, created_at desc)
  where is_published = true and is_archived = false;

create or replace function public.qy_get_public_site_content()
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
          'status_label', g.status_label,
          'is_best', g.is_best,
          'sort_order', g.sort_order,
          'content_data', g.content_data,
          'created_at', g.created_at,
          'published_at', g.published_at
        ) order by g.sort_order asc, g.id asc
      )
      from public.qy_games as g
      where g.is_published = true
    ), '[]'::jsonb),
    'announcements', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'source_key', a.source_key,
          'scope', a.scope,
          'game_id', a.game_id,
          'category', a.category,
          'title', a.title,
          'date', a.date,
          'publish_time', a.publish_time,
          'content', a.content,
          'pinned', a.pinned,
          'banner_images', a.banner_images,
          'sort_order', a.sort_order,
          'content_data', a.content_data,
          'created_at', a.created_at
        ) order by a.sort_order asc
      )
      from public.qy_announcements as a
      where a.is_published = true
    ), '[]'::jsonb),
    'redeemCodes', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', c.id,
          'game_id', c.game_id,
          'code', c.code,
          'reward', c.reward,
          'expires_at', c.expires_at,
          'source', c.source,
          'sort_order', c.sort_order,
          'published_at', c.published_at,
          'created_at', c.created_at,
          'content_data', c.content_data
        ) order by c.published_at asc, c.id asc
      )
      from public.qy_redeem_codes as c
      where c.is_published = true
    ), '[]'::jsonb),
    'settings', (
      select s.value
      from public.qy_site_settings as s
      where s.setting_key = 'main'
      limit 1
    ),
    'shopCategories', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'slug', c.slug,
          'description', c.description,
          'icon', c.icon,
          'sort_order', c.sort_order
        ) order by c.sort_order asc, c.id asc
      )
      from public.qy_shop_categories as c
      where c.is_active = true
    ), '[]'::jsonb),
    'shopProducts', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', p.id,
          'category_id', p.category_id,
          'sku', p.sku,
          'name', p.name,
          'subtitle', p.subtitle,
          'short_description', p.short_description,
          'product_type', p.product_type,
          'image_url', p.image_url,
          'price_points', p.price_points,
          'is_price_pending', p.is_price_pending,
          'required_level', p.required_level,
          'stock_quantity', p.stock_quantity,
          'is_featured', p.is_featured,
          'sort_order', p.sort_order,
          'created_at', p.created_at
        ) order by p.is_featured desc, p.sort_order asc, p.created_at desc
      )
      from public.qy_shop_products as p
      where p.is_published = true and p.is_archived = false
    ), '[]'::jsonb)
  );
$function$;

revoke all on function public.qy_get_public_site_content() from public, anon, authenticated;
grant execute on function public.qy_get_public_site_content() to anon, authenticated;

comment on function public.qy_get_public_site_content() is
  '返回遵守调用者 RLS 的公开游戏、公告、兑换码、主站设置和商城目录，用于减少前台首次内容读取往返。';

notify pgrst, 'reload schema';

commit;
