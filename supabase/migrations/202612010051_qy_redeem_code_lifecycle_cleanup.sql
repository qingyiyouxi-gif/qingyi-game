-- QingYi Game migration 051
-- Redeem-code lifecycle:
-- 1) Convert legacy year-2099 expiry sentinels to true permanent validity.
-- 2) Remove internal-test welfare/codes from games already public.
-- 3) Automatically remove those codes when a game transitions beta -> public.
-- 4) Normalize future 2099 dates, including the create-with-announcement RPC.
--
-- This migration intentionally does NOT rerun or modify migrations 001-050.

begin;

do $$
begin
  if pg_catalog.to_regclass('public.qy_games') is null then
    raise exception '缺少 public.qy_games。请先确认内容管理基础迁移 010 已执行。';
  end if;
  if pg_catalog.to_regclass('public.qy_redeem_codes') is null then
    raise exception '缺少 public.qy_redeem_codes。请先确认内容管理基础迁移 010 已执行。';
  end if;
  if pg_catalog.to_regprocedure('public.qy_sync_auto_redeem_code_announcement()') is null then
    raise exception '缺少兑换码自动公告同步函数。请先确认迁移 037 已执行。';
  end if;
end;
$$;

-- A code is considered an internal-test code only when its type/source metadata
-- explicitly identifies it as internal-test welfare or an internal-test code.
-- "有效期至内测结束" alone is NOT enough to delete a code.
create or replace function public.qy_is_internal_redeem_code(
  p_source text,
  p_reward text,
  p_content_data jsonb
)
returns boolean
language sql
stable
parallel safe
set search_path = ''
as $$
  select lower(
    pg_catalog.concat_ws(
      ' ',
      coalesce(p_source, ''),
      coalesce(p_content_data->>'source', ''),
      coalesce(p_content_data->>'codeType', ''),
      coalesce(p_content_data->>'code_type', ''),
      coalesce(p_content_data->>'type', ''),
      coalesce(p_content_data->>'category', ''),
      coalesce(p_content_data->>'tag', ''),
      coalesce(p_content_data->>'expiryLabel', ''),
      coalesce(p_content_data->>'expiryNote', ''),
      coalesce(p_reward, '')
    )
  ) ~ '(内测福利|内测兑换码|内测专属兑换码|internal[[:space:]_-]*test[[:space:]_-]*(welfare|redeem|code)|beta[[:space:]_-]*(welfare|redeem|code))';
$$;

revoke all on function public.qy_is_internal_redeem_code(text, text, jsonb) from public, anon, authenticated;

-- Normalize old 2099 sentinel values for existing rows. Updating content_data
-- also causes migration 037's AFTER UPDATE trigger to refresh auto-generated
-- redeem-code announcements, so the announcement text becomes "永久有效".
do $$
declare
  v_legacy_count integer := 0;
  v_public_internal_count integer := 0;
  v_deleted_count integer := 0;
begin
  select count(*)::integer
    into v_legacy_count
  from public.qy_redeem_codes rc
  where (
      rc.expires_at is not null
      and extract(year from (rc.expires_at at time zone 'UTC')) = 2099
    )
    or coalesce(rc.content_data->>'expiresAt', '') ~ '^[[:space:]]*2099([-T/])';

  select count(*)::integer
    into v_public_internal_count
  from public.qy_redeem_codes rc
  join public.qy_games g on g.id = rc.game_id
  where g.status = 'public'
    and public.qy_is_internal_redeem_code(rc.source, rc.reward, rc.content_data);

  update public.qy_redeem_codes rc
  set expires_at = null,
      content_data = coalesce(rc.content_data, '{}'::jsonb)
        || pg_catalog.jsonb_build_object(
             'expiresAt', null,
             'expiryMode', 'permanent',
             'expiryLabel', '永久有效'
           )
  where (
      rc.expires_at is not null
      and extract(year from (rc.expires_at at time zone 'UTC')) = 2099
    )
    or coalesce(rc.content_data->>'expiresAt', '') ~ '^[[:space:]]*2099([-T/])';

  -- The existing migration-037 DELETE trigger removes only the auto-generated
  -- announcement linked to each deleted code. Manually written announcements
  -- are not touched.
  delete from public.qy_redeem_codes rc
  using public.qy_games g
  where g.id = rc.game_id
    and g.status = 'public'
    and public.qy_is_internal_redeem_code(rc.source, rc.reward, rc.content_data);

  get diagnostics v_deleted_count = row_count;

  raise notice '兑换码核查完成：2099 永久有效标记转换 % 条；已公测游戏内测类型兑换码删除 % 条（扫描到 % 条）。',
    v_legacy_count, v_deleted_count, v_public_internal_count;
end;
$$;

-- Normalize any future insert/update that still sends a 2099 sentinel.
create or replace function public.qy_redeem_codes_normalize_2099_permanent()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_json_expiry text;
  v_is_2099 boolean := false;
begin
  v_json_expiry := coalesce(new.content_data->>'expiresAt', '');

  if new.expires_at is not null
     and extract(year from (new.expires_at at time zone 'UTC')) = 2099 then
    v_is_2099 := true;
  elsif v_json_expiry ~ '^[[:space:]]*2099([-T/])' then
    v_is_2099 := true;
  end if;

  if v_is_2099 then
    new.expires_at := null;
    new.content_data := coalesce(new.content_data, '{}'::jsonb)
      || pg_catalog.jsonb_build_object(
           'expiresAt', null,
           'expiryMode', 'permanent',
           'expiryLabel', '永久有效'
         );
  end if;

  return new;
end;
$$;

revoke all on function public.qy_redeem_codes_normalize_2099_permanent() from public, anon, authenticated;

drop trigger if exists qy_redeem_codes_00_normalize_2099_permanent on public.qy_redeem_codes;
create trigger qy_redeem_codes_00_normalize_2099_permanent
before insert or update of expires_at, content_data
on public.qy_redeem_codes
for each row
execute function public.qy_redeem_codes_normalize_2099_permanent();

-- When a game changes from beta to public, delete ALL matching internal-test
-- codes (published or hidden). Migration 037's delete trigger also removes
-- their auto-generated "兑换码更新" announcements in the same transaction.
create or replace function public.qy_cleanup_internal_redeem_codes_on_public_release()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted_count integer := 0;
begin
  if old.status = 'beta' and new.status = 'public' then
    delete from public.qy_redeem_codes rc
    where rc.game_id = new.id
      and public.qy_is_internal_redeem_code(rc.source, rc.reward, rc.content_data);

    get diagnostics v_deleted_count = row_count;

    if v_deleted_count > 0 then
      raise notice '游戏 % 从内测转为公测，已自动删除 % 条内测福利/内测兑换码。',
        new.id, v_deleted_count;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.qy_cleanup_internal_redeem_codes_on_public_release() from public, anon, authenticated;

drop trigger if exists qy_games_cleanup_internal_codes_after_public_release on public.qy_games;
create trigger qy_games_cleanup_internal_codes_after_public_release
after update of status
on public.qy_games
for each row
when (old.status is distinct from new.status)
execute function public.qy_cleanup_internal_redeem_codes_on_public_release();

-- Keep the create-code RPC's announcement text aligned with the normalized
-- database value when an old client submits a custom date in year 2099.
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
  );

  return pg_catalog.jsonb_build_object(
    'saved',true,
    'game_id',v_game_id,
    'game_name',v_game_name,
    'redeem_code_id',v_code_id,
    'announcement_source_key',v_announcement_key,
    'announcement_published',v_is_published,
    'expiry_mode',v_expiry_mode
  );
end;
$$;

revoke all on function public.qy_admin_create_redeem_code_with_announcement(jsonb) from public, anon;
grant execute on function public.qy_admin_create_redeem_code_with_announcement(jsonb) to authenticated;

comment on function public.qy_is_internal_redeem_code(text, text, jsonb) is
  'Returns true only for redemption codes explicitly labelled as internal-test welfare/code; beta-end expiry by itself is not treated as a deletion type.';
comment on function public.qy_cleanup_internal_redeem_codes_on_public_release() is
  'Deletes internal-test welfare/codes when a game transitions from beta to public.';

commit;
