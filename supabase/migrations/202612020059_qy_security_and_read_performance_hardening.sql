-- 青衣游戏 12/02 安全与读取性能加固
-- 1) 公开 RPC 在数据库层剔除历史游戏运营后台地址 adminUrl。
-- 2) 为公开游戏排序读取补充匹配索引。
-- 3) 社区经验奖励先锁定玩家统计行，再检查每日上限，防止并发超发。
-- SECURITY INVOKER 保留 RLS；经验奖励函数保留原 SECURITY DEFINER + 空 search_path。

begin;

do $$
begin
  if to_regprocedure('public.qy_get_public_site_content()') is null then
    raise exception '缺少 qy_get_public_site_content()；请先执行 202612020058_qy_public_site_content_bundle.sql';
  end if;
  if to_regclass('public.qy_games') is null
     or to_regclass('public.qy_player_stats') is null
     or to_regclass('public.qy_experience_transactions') is null then
    raise exception '缺少公开游戏或玩家经验基础表；请先检查前置迁移';
  end if;
end;
$$;

-- 首页查询固定为 is_published=true ORDER BY sort_order,id；使用部分索引减少排序成本。
create index if not exists qy_games_public_sort_id_idx
  on public.qy_games(sort_order asc, id asc)
  where is_published = true;

-- 历史迁移 033 已将运营后台地址转移至管理员专用表；再次清理旧字段作为数据层防御。
update public.qy_games
set content_data = coalesce(content_data, '{}'::jsonb) - 'adminUrl'
where coalesce(content_data, '{}'::jsonb) ? 'adminUrl';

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
          'content_data', coalesce(g.content_data, '{}'::jsonb) - 'adminUrl',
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
as $$
declare
  v_awarded integer;
  v_stats public.qy_player_stats;
  v_level integer;
begin
  if p_user_id is null or p_amount <= 0 or p_amount > 20
     or p_reference_key is null then
    return false;
  end if;

  -- Ensure a stats row exists, then lock it before checking the daily limit.
  -- All awards for the same player serialize on this row and cannot race past 100 EXP.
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

  insert into public.qy_experience_transactions(
    user_id, amount, source_type, description, reference_key
  ) values (
    p_user_id, p_amount, p_source_type, coalesce(p_description,''), p_reference_key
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
$$;

revoke all on function public.qy_get_public_site_content() from public, anon, authenticated;
grant execute on function public.qy_get_public_site_content() to anon, authenticated;

revoke all on function public.qy_award_community_experience(uuid, integer, text, text, text)
  from public, anon, authenticated;

comment on function public.qy_get_public_site_content() is
  '公开数据聚合接口；游戏 content_data 在数据库返回层移除 adminUrl，遵守调用者 RLS。';
comment on function public.qy_award_community_experience(uuid, integer, text, text, text) is
  '社区经验奖励；按玩家统计行加锁后检查每日100经验上限，shop_campaign 不计入社区日上限。';

notify pgrst, 'reload schema';

commit;
