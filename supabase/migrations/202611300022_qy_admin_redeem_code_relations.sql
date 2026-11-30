-- 青衣游戏 5B：兑换码编辑/删除时维护公告中的兑换码引用。
-- 仅新增两个管理员 RPC；不改表结构，不改变既有 RLS 策略。
begin;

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
  v_new_code text;
  v_new_expires timestamptz;
  v_content jsonb;
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以修改兑换码' using errcode = '42501';
  end if;
  if p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object' then
    raise exception '兑换码资料格式不正确';
  end if;

  select * into v_current
  from public.qy_redeem_codes
  where id = p_code_id
  for update;
  if not found then
    raise exception '兑换码不存在';
  end if;

  v_new_code := pg_catalog.btrim(coalesce(p_payload->>'code',''));
  if v_new_code = '' then
    raise exception '兑换码不能为空';
  end if;
  v_new_expires := nullif(p_payload->>'expires_at','')::timestamptz;
  v_content := coalesce(p_payload->'content_data','{}'::jsonb);
  if pg_catalog.jsonb_typeof(v_content) <> 'object' then
    raise exception '兑换码扩展资料必须是 JSON 对象';
  end if;
  v_content := pg_catalog.jsonb_set(v_content,'{code}',pg_catalog.to_jsonb(v_new_code),true);

  update public.qy_redeem_codes
  set code = v_new_code,
      reward = coalesce(p_payload->>'reward',''),
      expires_at = v_new_expires,
      source = coalesce(p_payload->>'source',''),
      sort_order = coalesce((p_payload->>'sort_order')::integer,0),
      is_published = coalesce((p_payload->>'is_published')::boolean,true),
      content_data = v_content
  where id = p_code_id
  returning * into v_updated;

  -- 更新同一游戏及明确关联该游戏的网站公告中的码值引用。
  -- 与兑换码写入处于同一事务；任何失败都会整体回滚。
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

  return pg_catalog.to_jsonb(v_updated);
end;
$$;

create or replace function public.qy_admin_delete_redeem_code(p_code_id bigint)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_current public.qy_redeem_codes%rowtype;
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以删除兑换码' using errcode = '42501';
  end if;

  select * into v_current
  from public.qy_redeem_codes
  where id = p_code_id
  for update;
  if not found then
    raise exception '兑换码不存在';
  end if;

  -- 删除公告中指向该游戏/兑换码的旧引用，避免详情页留下失效兑换码。
  update public.qy_announcements a
  set content_data = pg_catalog.jsonb_set(
    coalesce(a.content_data,'{}'::jsonb),
    '{redeemCodes}',
    (
      select coalesce(
        pg_catalog.jsonb_agg(pg_catalog.to_jsonb(item.value) order by item.ordinality),
        '[]'::jsonb
      )
      from pg_catalog.jsonb_array_elements_text(a.content_data->'redeemCodes')
        with ordinality as item(value, ordinality)
      where item.value <> v_current.code
    ),
    true
  )
  where (a.game_id = v_current.game_id
    or (a.scope = 'site' and coalesce(a.content_data->'relatedGameIds','[]'::jsonb) ? v_current.game_id))
    and pg_catalog.jsonb_typeof(a.content_data->'redeemCodes') = 'array'
    and (a.content_data->'redeemCodes') ? v_current.code;

  delete from public.qy_redeem_codes where id = p_code_id;
  return pg_catalog.jsonb_build_object('deleted',true,'id',p_code_id,'game_id',v_current.game_id,'code',v_current.code);
end;
$$;

revoke all on function public.qy_admin_update_redeem_code(bigint,jsonb) from public,anon;
revoke all on function public.qy_admin_delete_redeem_code(bigint) from public,anon;
grant execute on function public.qy_admin_update_redeem_code(bigint,jsonb) to authenticated;
grant execute on function public.qy_admin_delete_redeem_code(bigint) to authenticated;

commit;
