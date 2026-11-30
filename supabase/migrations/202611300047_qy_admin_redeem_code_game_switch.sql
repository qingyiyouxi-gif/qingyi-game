-- 青衣游戏：允许管理员编辑兑换码时切换所属游戏。
-- 自动生成的兑换码公告根据 redeemCodeId 一并迁移；人工公告保持原归属。
-- 不重跑 022 / 037；此迁移仅替换管理员更新 RPC。
begin;

do $$
begin
  if pg_catalog.to_regclass('public.qy_redeem_codes') is null then
    raise exception '缺少 public.qy_redeem_codes。请先确认内容管理基础迁移 010 已成功执行。';
  end if;
  if pg_catalog.to_regclass('public.qy_announcements') is null then
    raise exception '缺少 public.qy_announcements。请先确认内容管理基础迁移 010 已成功执行。';
  end if;
  if pg_catalog.to_regprocedure('public.qy_is_admin()') is null then
    raise exception '缺少 public.qy_is_admin()。请先确认管理员权限基础迁移已成功执行。';
  end if;
end;
$$;

create or replace function public.qy_admin_update_redeem_code(
  p_code_id bigint,
  p_payload jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_current public.qy_redeem_codes%rowtype;
  v_updated public.qy_redeem_codes%rowtype;
  v_new_game_id text;
  v_new_game_name text;
  v_new_code text;
  v_new_expires timestamptz;
  v_content jsonb;
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以修改兑换码' using errcode = '42501';
  end if;
  if p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object' then
    raise exception '兑换码资料格式不正确' using errcode = '22023';
  end if;

  select * into v_current
  from public.qy_redeem_codes
  where id = p_code_id
  for update;
  if not found then
    raise exception '兑换码不存在';
  end if;

  -- 老版本调用方若没有传 game_id，则保持当前所属游戏不变。
  v_new_game_id := pg_catalog.btrim(coalesce(nullif(p_payload->>'game_id',''),v_current.game_id));
  v_new_code := pg_catalog.btrim(coalesce(p_payload->>'code',''));
  if v_new_game_id = '' then
    raise exception '请选择所属游戏' using errcode = '22023';
  end if;
  if v_new_code = '' then
    raise exception '兑换码不能为空' using errcode = '22023';
  end if;

  select g.name into v_new_game_name
  from public.qy_games g
  where g.id = v_new_game_id;
  if not found then
    raise exception '目标游戏不存在，请刷新游戏列表后重试' using errcode = '22023';
  end if;

  -- 先给出清楚的冲突提示；数据库唯一约束仍是最终保护。
  if exists (
    select 1
    from public.qy_redeem_codes c
    where c.game_id = v_new_game_id
      and c.code = v_new_code
      and c.id <> p_code_id
  ) then
    raise exception '目标游戏已经存在相同兑换码，请先检查该游戏的兑换码列表' using errcode = '23505';
  end if;

  v_new_expires := nullif(p_payload->>'expires_at','')::timestamptz;
  v_content := coalesce(p_payload->'content_data','{}'::jsonb);
  if pg_catalog.jsonb_typeof(v_content) <> 'object' then
    raise exception '兑换码扩展资料必须是 JSON 对象' using errcode = '22023';
  end if;
  v_content := pg_catalog.jsonb_set(v_content,'{code}',pg_catalog.to_jsonb(v_new_code),true);

  update public.qy_redeem_codes
  set game_id = v_new_game_id,
      code = v_new_code,
      reward = coalesce(p_payload->>'reward',''),
      expires_at = v_new_expires,
      source = coalesce(p_payload->>'source',''),
      sort_order = coalesce((p_payload->>'sort_order')::integer,0),
      is_published = coalesce((p_payload->>'is_published')::boolean,true),
      content_data = v_content
  where id = p_code_id
  returning * into v_updated;

  -- 如果码值同时发生改变，沿用 022 的引用同步逻辑；只修改引用了原码值的公告。
  if v_current.code <> v_new_code then
    update public.qy_announcements a
    set content_data = pg_catalog.jsonb_set(
      coalesce(a.content_data,'{}'::jsonb),
      '{redeemCodes}',
      (
        select coalesce(
          pg_catalog.jsonb_agg(
            pg_catalog.to_jsonb(case when item.value = v_current.code then v_new_code else item.value end)
            order by item.ordinality
          ),
          '[]'::jsonb
        )
        from pg_catalog.jsonb_array_elements_text(a.content_data->'redeemCodes')
          with ordinality as item(value, ordinality)
      ),
      true
    )
    where (a.game_id = v_current.game_id
      or (a.scope = 'site' and coalesce(a.content_data->'relatedGameIds','[]'::jsonb) ? v_current.game_id))
      and pg_catalog.jsonb_typeof(a.content_data->'redeemCodes') = 'array'
      and (a.content_data->'redeemCodes') ? v_current.code;
  end if;

  -- 只迁移明确绑定此兑换码的系统自动公告，绝不更改人工创建公告的游戏归属。
  update public.qy_announcements a
  set game_id = v_new_game_id
  where a.scope = 'game'
    and a.content_data->>'autoType' = 'redeem-code'
    and a.content_data->>'redeemCodeId' = p_code_id::text
    and a.game_id is distinct from v_new_game_id;

  return pg_catalog.jsonb_build_object(
    'saved',true,
    'id',v_updated.id,
    'previous_game_id',v_current.game_id,
    'game_id',v_updated.game_id,
    'game_name',v_new_game_name,
    'game_changed',v_current.game_id is distinct from v_new_game_id,
    'code',v_updated.code,
    'is_published',v_updated.is_published
  );
end;
$$;

revoke all on function public.qy_admin_update_redeem_code(bigint,jsonb) from public, anon;
grant execute on function public.qy_admin_update_redeem_code(bigint,jsonb) to authenticated;

commit;
