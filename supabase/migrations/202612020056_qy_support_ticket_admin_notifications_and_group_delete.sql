-- 青衣游戏 2026-12-02：新客服工单通知管理员，并允许普通群聊群主删除群聊。
-- 依赖：029 通知中心、035 群聊基础、039 群聊管理、054 客服工单。
-- 客户端仍不获得工单/群聊表直接写权限；操作由安全 RPC/触发器执行。

begin;

do $preflight$
begin
  if to_regclass('public.qy_profiles') is null
     or to_regclass('public.qy_support_tickets') is null
     or to_regclass('public.qy_dm_groups') is null
     or to_regclass('public.qy_dm_group_members') is null then
    raise exception '缺少玩家、客服工单或群聊基础表；请先部署迁移 035、039、054';
  end if;
  if to_regprocedure('public.qy_notifications_insert_internal(uuid,text,text,text,text,uuid,text,text,text,jsonb,text)') is null
     or to_regprocedure('public.qy_support_ticket_code(bigint,timestamptz)') is null then
    raise exception '缺少通知写入器或工单编号函数；请先部署迁移 029、054';
  end if;
end;
$preflight$;

-- 新工单创建后，向所有可用的网站管理员发送系统通知。
-- 通知目标为 #admin/support，管理员点击即可打开客服工单管理队列。
create or replace function public.qy_support_notify_admins_after_ticket()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin record;
  v_player_name text;
  v_ticket_code text;
begin
  select coalesce(nullif(pg_catalog.btrim(p.display_name),''),'青衣玩家')
    into v_player_name
  from public.qy_profiles p
  where p.id=new.user_id;

  v_ticket_code := public.qy_support_ticket_code(new.id,new.created_at);

  for v_admin in
    select p.id
    from public.qy_profiles p
    where p.role='admin'
      and coalesce(p.is_banned,false)=false
    order by p.created_at,p.id
  loop
    perform public.qy_notifications_insert_internal(
      v_admin.id,
      'support_ticket_new',
      'system',
      '收到新的客服工单',
      pg_catalog.left(
        '玩家 '||coalesce(v_player_name,'青衣玩家')||' 提交了工单 '||v_ticket_code||'：'||new.subject,
        1000
      ),
      new.user_id,
      '#admin/support',
      'support_ticket',
      new.id::text,
      pg_catalog.jsonb_build_object(
        'ticket_id',new.id,
        'ticket_code',v_ticket_code,
        'category',new.category,
        'subject',new.subject,
        'status',new.status
      ),
      'support-ticket:'||new.id::text||':created:'||v_admin.id::text
    );
  end loop;

  return new;
end;
$$;

revoke all on function public.qy_support_notify_admins_after_ticket() from public,anon,authenticated;
drop trigger if exists qy_support_ticket_notify_admins on public.qy_support_tickets;
create trigger qy_support_ticket_notify_admins
after insert on public.qy_support_tickets
for each row execute function public.qy_support_notify_admins_after_ticket();

comment on function public.qy_support_notify_admins_after_ticket() is
  '每张新客服工单向所有未封禁网站管理员创建一条系统通知，目标路由为 #admin/support。';

-- 只允许有效群主删除自己拥有的普通群聊；官方默认群受到保护。
-- 删除群组会按既有外键级联删除群成员与群消息。
create or replace function public.qy_dm_group_delete(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_is_default boolean;
  v_group_name text;
begin
  if v_uid is null then
    raise exception '请先登录后删除群聊' using errcode='42501';
  end if;

  select m.member_role,g.is_default,g.name
    into v_role,v_is_default,v_group_name
  from public.qy_dm_groups g
  join public.qy_dm_group_members m
    on m.group_id=g.id
   and m.user_id=v_uid
   and m.left_at is null
  where g.id=p_group_id
  for update of g;

  if not found then
    raise exception '群聊不存在，或你已不属于该群聊' using errcode='42501';
  end if;
  if v_role<>'owner' then
    raise exception '只有群主可以删除群聊' using errcode='42501';
  end if;
  if coalesce(v_is_default,false) then
    raise exception '青衣游戏官方群不能删除' using errcode='42501';
  end if;

  delete from public.qy_dm_groups where id=p_group_id;

  return pg_catalog.jsonb_build_object(
    'success',true,
    'group_id',p_group_id,
    'group_name',v_group_name
  );
end;
$$;

revoke all on function public.qy_dm_group_delete(uuid) from public,anon;
grant execute on function public.qy_dm_group_delete(uuid) to authenticated;
comment on function public.qy_dm_group_delete(uuid) is
  '仅群主可删除普通群聊；官方默认群不可删除；群成员与消息通过既有外键级联清理。';

commit;
