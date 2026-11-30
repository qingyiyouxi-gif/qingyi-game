-- 青衣游戏第六阶段 6D：活动管理与安全成长奖励 RPC
-- 依赖 027_qy_shop_campaigns_growth.sql 创建的活动表。

begin;

do $$
begin
  if to_regclass('public.qy_shop_campaigns') is null
     or to_regclass('public.qy_shop_campaign_products') is null
     or to_regclass('public.qy_shop_campaign_claims') is null then
    raise exception '缺少 6D 活动表；请先执行 202611300027_qy_shop_campaigns_growth.sql';
  end if;
end;
$$;

-- 活动经验单独记录，不占用原有社区互动每日100经验上限。
-- 仅从社区经验日累计中排除 shop_campaign；原有浏览、点赞、评论等来源规则不变。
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

  if exists (
    select 1 from public.qy_experience_transactions
    where reference_key = p_reference_key
  ) then
    return false;
  end if;

  insert into public.qy_player_stats(user_id)
  values (p_user_id) on conflict (user_id) do nothing;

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

create or replace function public.qy_admin_save_shop_campaign(
  p_campaign_id bigint,
  p_payload jsonb,
  p_product_ids bigint[] default '{}'::bigint[]
)
returns public.qy_shop_campaigns
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_campaign public.qy_shop_campaigns%rowtype;
  v_exists boolean := false;
  v_type text := coalesce(p_payload->>'campaign_type','promotion');
  v_metric text := nullif(p_payload->>'metric_key','');
  v_slug text := lower(btrim(coalesce(p_payload->>'slug','')));
  v_title text := btrim(coalesce(p_payload->>'title',''));
  v_start timestamptz;
  v_end timestamptz;
  v_target bigint := coalesce(nullif(p_payload->>'target_value','')::bigint,0);
  v_reward_points bigint := coalesce(nullif(p_payload->>'reward_points','')::bigint,0);
  v_reward_experience integer := coalesce(nullif(p_payload->>'reward_experience','')::integer,0);
  v_max_participants integer := nullif(p_payload->>'max_participants','')::integer;
  v_product_ids bigint[] := coalesce(p_product_ids,'{}'::bigint[]);
  v_valid_products integer := 0;
  v_is_active boolean := coalesce((p_payload->>'is_active')::boolean,false);
  v_is_featured boolean := coalesce((p_payload->>'is_featured')::boolean,false);
begin
  if v_actor is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以管理商城活动' using errcode='42501';
  end if;
  if p_payload is null or v_title = '' or length(v_title) > 160 then
    raise exception '请填写有效的活动标题（1–160字）' using errcode='22023';
  end if;
  if v_slug !~ '^[a-z0-9-]{2,80}$' then
    raise exception '活动标识仅允许2–80位小写字母、数字和连字符' using errcode='22023';
  end if;
  if v_type not in ('promotion','mission') then
    raise exception '活动类型无效' using errcode='22023';
  end if;
  v_start := nullif(p_payload->>'starts_at','')::timestamptz;
  v_end := nullif(p_payload->>'ends_at','')::timestamptz;
  if v_start is null or v_end is null or v_end <= v_start then
    raise exception '请设置有效的活动开始及结束时间' using errcode='22023';
  end if;
  if v_max_participants is not null and v_max_participants < 1 then
    raise exception '限额人数必须大于0，留空表示不限人数' using errcode='22023';
  end if;
  if v_type='mission' then
    if v_metric is null or v_metric not in ('checkins','posts','comments','reviews','fulfilled_orders','fulfilled_points')
       or v_target < 1 or (v_reward_points=0 and v_reward_experience=0)
       or v_reward_points < 0 or v_reward_experience < 0
       or v_reward_points > 1000000000 or v_reward_experience > 5000 then
      raise exception '成长任务目标或奖励设置无效' using errcode='22023';
    end if;
  else
    v_metric := null;
    v_target := 0;
    v_reward_points := 0;
    v_reward_experience := 0;
    v_max_participants := null;
  end if;

  if p_campaign_id is not null then
    select * into v_campaign from public.qy_shop_campaigns c where c.id=p_campaign_id for update;
    if not found then raise exception '找不到要编辑的活动' using errcode='P0002'; end if;
    v_exists := true;
    if exists (select 1 from public.qy_shop_campaign_claims cl where cl.campaign_id=p_campaign_id)
       and (v_campaign.campaign_type is distinct from v_type
         or v_campaign.metric_key is distinct from v_metric
         or v_campaign.target_value is distinct from v_target
         or v_campaign.reward_points is distinct from v_reward_points
         or v_campaign.reward_experience is distinct from v_reward_experience
         or v_campaign.starts_at is distinct from v_start
         or v_campaign.ends_at is distinct from v_end) then
      raise exception '该活动已有玩家领取奖励，不能修改任务条件、奖励或活动时间；请另建新活动' using errcode='P0001';
    end if;
  end if;

  if cardinality(v_product_ids) > 0 then
    select count(distinct p.id)::integer into v_valid_products
    from public.qy_shop_products p
    where p.id=any(v_product_ids) and not p.is_archived;
    if v_valid_products <> cardinality(v_product_ids) then
      raise exception '关联商品中包含重复、已归档或不存在的商品' using errcode='22023';
    end if;
  end if;

  if v_exists then
    update public.qy_shop_campaigns set
      slug=v_slug,title=v_title,
      subtitle=left(coalesce(p_payload->>'subtitle',''),240),
      description=left(coalesce(p_payload->>'description',''),12000),
      banner_url=left(coalesce(p_payload->>'banner_url',''),2000),
      campaign_type=v_type,metric_key=v_metric,target_value=v_target,
      reward_points=v_reward_points,reward_experience=v_reward_experience,
      starts_at=v_start,ends_at=v_end,max_participants=v_max_participants,
      is_featured=v_is_featured,is_active=(v_is_active and not is_archived),
      sort_order=coalesce(nullif(p_payload->>'sort_order','')::integer,0),
      content_data=case when jsonb_typeof(p_payload->'content_data')='object' then p_payload->'content_data' else '{}'::jsonb end,
      updated_by=v_actor
    where id=p_campaign_id returning * into v_campaign;
  else
    insert into public.qy_shop_campaigns(
      slug,title,subtitle,description,banner_url,campaign_type,metric_key,target_value,
      reward_points,reward_experience,starts_at,ends_at,max_participants,is_featured,
      is_active,is_archived,sort_order,content_data,created_by,updated_by
    ) values (
      v_slug,v_title,left(coalesce(p_payload->>'subtitle',''),240),
      left(coalesce(p_payload->>'description',''),12000),left(coalesce(p_payload->>'banner_url',''),2000),
      v_type,v_metric,v_target,v_reward_points,v_reward_experience,v_start,v_end,v_max_participants,
      v_is_featured,v_is_active,false,coalesce(nullif(p_payload->>'sort_order','')::integer,0),
      case when jsonb_typeof(p_payload->'content_data')='object' then p_payload->'content_data' else '{}'::jsonb end,
      v_actor,v_actor
    ) returning * into v_campaign;
  end if;

  delete from public.qy_shop_campaign_products cp where cp.campaign_id=v_campaign.id;
  if cardinality(v_product_ids)>0 then
    insert into public.qy_shop_campaign_products(campaign_id,product_id)
    select v_campaign.id, x.product_id from unnest(v_product_ids) as x(product_id);
  end if;
  return v_campaign;
end;
$$;

create or replace function public.qy_admin_set_shop_campaign_state(
  p_campaign_id bigint,
  p_is_active boolean,
  p_is_archived boolean default false
)
returns public.qy_shop_campaigns
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign public.qy_shop_campaigns%rowtype;
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以调整活动状态' using errcode='42501';
  end if;
  if p_campaign_id is null or p_campaign_id<1 then
    raise exception '活动编号无效' using errcode='22023';
  end if;
  update public.qy_shop_campaigns
  set is_archived=coalesce(p_is_archived,false),
      is_active=(coalesce(p_is_active,false) and not coalesce(p_is_archived,false)),
      updated_by=auth.uid()
  where id=p_campaign_id
  returning * into v_campaign;
  if not found then raise exception '找不到该活动' using errcode='P0002'; end if;
  return v_campaign;
end;
$$;

create or replace function public.qy_shop_get_my_campaign_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_banned boolean := false;
  v_campaign public.qy_shop_campaigns%rowtype;
  v_progress bigint;
  v_claimed boolean;
  v_claimed_count bigint;
  v_now timestamptz := pg_catalog.now();
  v_items jsonb := '[]'::jsonb;
  v_products jsonb;
  v_live boolean;
  v_can_claim boolean;
begin
  if v_uid is null then raise exception '请先登录后查看成长任务进度' using errcode='28000'; end if;
  v_banned := public.qy_is_banned();
  for v_campaign in
    select c.* from public.qy_shop_campaigns c
    where c.is_active and not c.is_archived
    order by c.is_featured desc,c.sort_order asc,c.starts_at desc,c.id desc
  loop
    v_progress := 0;
    if v_campaign.campaign_type='mission' then
      case v_campaign.metric_key
        when 'checkins' then
          select count(*)::bigint into v_progress from public.qy_daily_checkins d
          where d.user_id=v_uid and d.created_at>=v_campaign.starts_at and d.created_at<=v_now;
        when 'posts' then
          select count(*)::bigint into v_progress from public.community_posts p
          where p.author_id=v_uid and p.created_at>=v_campaign.starts_at and p.created_at<=v_now;
        when 'comments' then
          select count(*)::bigint into v_progress from public.community_comments c
          where c.author_id=v_uid and c.created_at>=v_campaign.starts_at and c.created_at<=v_now;
        when 'reviews' then
          select count(*)::bigint into v_progress from public.game_reviews r
          where r.user_id=v_uid and r.created_at>=v_campaign.starts_at and r.created_at<=v_now;
        when 'fulfilled_orders' then
          select count(*)::bigint into v_progress from public.qy_shop_orders o
          where o.user_id=v_uid and o.status='fulfilled' and o.fulfilled_at>=v_campaign.starts_at and o.fulfilled_at<=v_now;
        when 'fulfilled_points' then
          select coalesce(sum(o.total_points),0)::bigint into v_progress from public.qy_shop_orders o
          where o.user_id=v_uid and o.status='fulfilled' and o.fulfilled_at>=v_campaign.starts_at and o.fulfilled_at<=v_now;
        else v_progress := 0;
      end case;
    end if;
    select exists(select 1 from public.qy_shop_campaign_claims cl where cl.campaign_id=v_campaign.id and cl.user_id=v_uid)
      into v_claimed;
    select count(*)::bigint into v_claimed_count from public.qy_shop_campaign_claims cl where cl.campaign_id=v_campaign.id;
    select coalesce(pg_catalog.jsonb_agg(cp.product_id order by cp.product_id),'[]'::jsonb)
      into v_products from public.qy_shop_campaign_products cp where cp.campaign_id=v_campaign.id;
    v_live := v_now between v_campaign.starts_at and v_campaign.ends_at;
    v_can_claim := (v_campaign.campaign_type='mission' and v_live and not v_banned and not v_claimed
      and v_progress>=v_campaign.target_value
      and (v_campaign.max_participants is null or v_claimed_count<v_campaign.max_participants));
    v_items := v_items || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id',v_campaign.id,'slug',v_campaign.slug,'title',v_campaign.title,'subtitle',v_campaign.subtitle,
      'description',v_campaign.description,'banner_url',v_campaign.banner_url,
      'campaign_type',v_campaign.campaign_type,'metric_key',v_campaign.metric_key,
      'target_value',v_campaign.target_value,'progress',v_progress,
      'reward_points',v_campaign.reward_points,'reward_experience',v_campaign.reward_experience,
      'starts_at',v_campaign.starts_at,'ends_at',v_campaign.ends_at,
      'max_participants',v_campaign.max_participants,'claimed_count',v_claimed_count,
      'is_featured',v_campaign.is_featured,'is_live',v_live,'is_claimed',v_claimed,
      'is_banned',v_banned,'can_claim',v_can_claim,'product_ids',v_products,
      'content_data',v_campaign.content_data
    ));
  end loop;
  return v_items;
end;
$$;

create or replace function public.qy_shop_claim_campaign(p_campaign_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.qy_profiles%rowtype;
  v_stats public.qy_player_stats%rowtype;
  v_campaign public.qy_shop_campaigns%rowtype;
  v_progress bigint := 0;
  v_claimed_count bigint := 0;
  v_level integer;
  v_balance bigint;
  v_claim_id bigint;
  v_now timestamptz := pg_catalog.now();
begin
  if v_uid is null then raise exception '请先登录后领取活动奖励' using errcode='28000'; end if;
  select * into v_profile from public.qy_profiles p where p.id=v_uid for update;
  if not found then raise exception '玩家资料不存在，请重新登录' using errcode='P0002'; end if;
  if coalesce(v_profile.is_banned,false) or public.qy_is_banned() then
    raise exception '账号已被限制，暂时不能领取成长奖励' using errcode='42501';
  end if;
  select * into v_stats from public.qy_player_stats s where s.user_id=v_uid for update;
  if not found then raise exception '玩家成长资料不存在' using errcode='P0002'; end if;
  select * into v_campaign from public.qy_shop_campaigns c where c.id=p_campaign_id for update;
  if not found or not v_campaign.is_active or v_campaign.is_archived then
    raise exception '活动不存在或已停止' using errcode='P0002';
  end if;
  if v_campaign.campaign_type<>'mission' then
    raise exception '该活动为商品展示活动，没有成长任务奖励' using errcode='22023';
  end if;
  if v_now<v_campaign.starts_at or v_now>v_campaign.ends_at then
    raise exception '活动尚未开始或已经结束' using errcode='P0001';
  end if;
  if exists(select 1 from public.qy_shop_campaign_claims cl where cl.campaign_id=v_campaign.id and cl.user_id=v_uid) then
    raise exception '该活动奖励已经领取，每位玩家只能领取一次' using errcode='23505';
  end if;
  select count(*)::bigint into v_claimed_count from public.qy_shop_campaign_claims cl where cl.campaign_id=v_campaign.id;
  if v_campaign.max_participants is not null and v_claimed_count>=v_campaign.max_participants then
    raise exception '活动奖励名额已领完' using errcode='P0001';
  end if;

  case v_campaign.metric_key
    when 'checkins' then
      select count(*)::bigint into v_progress from public.qy_daily_checkins d where d.user_id=v_uid and d.created_at>=v_campaign.starts_at and d.created_at<=v_now;
    when 'posts' then
      select count(*)::bigint into v_progress from public.community_posts p where p.author_id=v_uid and p.created_at>=v_campaign.starts_at and p.created_at<=v_now;
    when 'comments' then
      select count(*)::bigint into v_progress from public.community_comments c where c.author_id=v_uid and c.created_at>=v_campaign.starts_at and c.created_at<=v_now;
    when 'reviews' then
      select count(*)::bigint into v_progress from public.game_reviews r where r.user_id=v_uid and r.created_at>=v_campaign.starts_at and r.created_at<=v_now;
    when 'fulfilled_orders' then
      select count(*)::bigint into v_progress from public.qy_shop_orders o where o.user_id=v_uid and o.status='fulfilled' and o.fulfilled_at>=v_campaign.starts_at and o.fulfilled_at<=v_now;
    when 'fulfilled_points' then
      select coalesce(sum(o.total_points),0)::bigint into v_progress from public.qy_shop_orders o where o.user_id=v_uid and o.status='fulfilled' and o.fulfilled_at>=v_campaign.starts_at and o.fulfilled_at<=v_now;
    else raise exception '不支持的成长任务类型' using errcode='22023';
  end case;
  if v_progress<v_campaign.target_value then
    raise exception '成长进度尚未达标：当前 % / 目标 %',v_progress,v_campaign.target_value using errcode='P0001';
  end if;

  insert into public.qy_shop_campaign_claims(campaign_id,user_id,progress_value,reward_points,reward_experience)
  values(v_campaign.id,v_uid,v_progress,v_campaign.reward_points,v_campaign.reward_experience)
  returning id into v_claim_id;

  update public.qy_player_stats
  set points=points+v_campaign.reward_points,
      lifetime_points_earned=lifetime_points_earned+v_campaign.reward_points,
      experience=experience+v_campaign.reward_experience,
      updated_at=v_now
  where user_id=v_uid
  returning * into v_stats;
  if not found then raise exception '玩家成长资料更新失败' using errcode='P0002'; end if;

  if v_campaign.reward_points>0 then
    insert into public.qy_point_transactions(user_id,amount,balance_after,transaction_type,description,reference_key)
    values(v_uid,v_campaign.reward_points,v_stats.points,'shop_campaign_reward',
      '商城活动奖励：'||v_campaign.title,
      'qy_shop_campaign_points:'||v_campaign.id::text||':'||v_uid::text);
  end if;
  if v_campaign.reward_experience>0 then
    insert into public.qy_experience_transactions(user_id,amount,source_type,description,reference_key)
    values(v_uid,v_campaign.reward_experience,'shop_campaign',
      '商城成长任务奖励：'||v_campaign.title,
      'qy_shop_campaign_exp:'||v_campaign.id::text||':'||v_uid::text);
  end if;

  v_level:=greatest(v_stats.level,1);
  while v_stats.experience >= (v_level*100) loop
    v_stats.experience:=v_stats.experience-(v_level*100);
    v_level:=v_level+1;
  end loop;
  update public.qy_player_stats set level=v_level,experience=v_stats.experience,updated_at=v_now where user_id=v_uid;

  return pg_catalog.jsonb_build_object(
    'success',true,'claim_id',v_claim_id,'campaign_id',v_campaign.id,
    'progress',v_progress,'reward_points',v_campaign.reward_points,
    'reward_experience',v_campaign.reward_experience,
    'points_balance',v_stats.points,'level',v_level,'experience',v_stats.experience
  );
end;
$$;

revoke all on function public.qy_award_community_experience(uuid,integer,text,text,text) from public, anon, authenticated;
revoke all on function public.qy_admin_save_shop_campaign(bigint,jsonb,bigint[]) from public, anon;
revoke all on function public.qy_admin_set_shop_campaign_state(bigint,boolean,boolean) from public, anon;
revoke all on function public.qy_shop_get_my_campaign_status() from public, anon;
revoke all on function public.qy_shop_claim_campaign(bigint) from public, anon;
grant execute on function public.qy_admin_save_shop_campaign(bigint,jsonb,bigint[]) to authenticated;
grant execute on function public.qy_admin_set_shop_campaign_state(bigint,boolean,boolean) to authenticated;
grant execute on function public.qy_shop_get_my_campaign_status() to authenticated;
grant execute on function public.qy_shop_claim_campaign(bigint) to authenticated;

commit;
