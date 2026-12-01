-- 青衣游戏：站内客服路由与私信/群聊图片附件
-- 新增迁移 048；不修改、重跑旧迁移。
-- 图片存储使用 private bucket，只有消息参与者/有效群成员可以读取已发送的附件。

begin;

do $check$
begin
  if to_regclass('public.qy_profiles') is null
     or to_regclass('public.qy_dm_messages') is null
     or to_regclass('public.qy_dm_blocks') is null
     or to_regclass('public.qy_dm_groups') is null
     or to_regclass('public.qy_dm_group_members') is null
     or to_regclass('public.qy_dm_group_messages') is null
     or to_regclass('public.qy_site_settings') is null then
    raise exception '缺少客服/聊天附件依赖表；请先确认玩家资料、私信、群聊及网站设置迁移已部署';
  end if;
  if not exists(
    select 1 from information_schema.columns
    where table_schema='public' and table_name='qy_dm_groups' and column_name='is_muted'
  ) or not exists(
    select 1 from information_schema.columns
    where table_schema='public' and table_name='qy_dm_group_members' and column_name='member_role'
  ) then
    raise exception '缺少群聊管理字段；请先确认 039 群聊管理迁移已成功执行';
  end if;
  if to_regprocedure('public.qy_is_admin()') is null then
    raise exception '缺少 public.qy_is_admin()；停止部署，不能绕过现有管理员权限体系';
  end if;
end;
$check$;

alter table public.qy_dm_messages
  add column if not exists attachments jsonb not null default '[]'::jsonb;
alter table public.qy_dm_group_messages
  add column if not exists attachments jsonb not null default '[]'::jsonb;

do $constraint$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.qy_dm_messages'::regclass
      and conname='qy_dm_messages_attachments_array_check'
  ) then
    alter table public.qy_dm_messages
      add constraint qy_dm_messages_attachments_array_check
      check (pg_catalog.jsonb_typeof(attachments)='array') not valid;
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.qy_dm_group_messages'::regclass
      and conname='qy_dm_group_messages_attachments_array_check'
  ) then
    alter table public.qy_dm_group_messages
      add constraint qy_dm_group_messages_attachments_array_check
      check (pg_catalog.jsonb_typeof(attachments)='array') not valid;
  end if;
end;
$constraint$;

alter table public.qy_dm_messages validate constraint qy_dm_messages_attachments_array_check;
alter table public.qy_dm_group_messages validate constraint qy_dm_group_messages_attachments_array_check;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values (
  'qy-chat-media',
  'qy-chat-media',
  false,
  5242880,
  array['image/jpeg','image/png','image/webp','image/gif']
)
on conflict (id) do update
set public=false,
    file_size_limit=5242880,
    allowed_mime_types=excluded.allowed_mime_types;

-- 以下 SECURITY DEFINER helper 仅用于 Storage RLS 判断，避免 Storage Policy
-- 因聊天表本身的 RLS/客户端撤权而无法检查消息参与者。
create or replace function public.qy_chat_can_upload_attachment(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_parts text[] := pg_catalog.string_to_array(coalesce(p_name,''),'/');
  v_group_id uuid;
  v_peer_id uuid;
begin
  if v_uid is null or pg_catalog.cardinality(v_parts)<>4 then return false; end if;
  if v_parts[4] !~* '^[a-z0-9-]+\.(jpg|jpeg|png|webp|gif)$' then return false; end if;

  if v_parts[1]='dm' then
    if v_parts[2]<>v_uid::text then return false; end if;
    begin v_peer_id:=v_parts[3]::uuid; exception when others then return false; end;
    return v_peer_id<>v_uid
      and exists(select 1 from public.qy_profiles p where p.id=v_uid and coalesce(p.is_banned,false)=false)
      and exists(select 1 from public.qy_profiles p where p.id=v_peer_id and coalesce(p.is_banned,false)=false)
      and not exists(
        select 1 from public.qy_dm_blocks b
        where (b.blocker_id=v_uid and b.blocked_id=v_peer_id)
           or (b.blocker_id=v_peer_id and b.blocked_id=v_uid)
      );
  elsif v_parts[1]='groups' then
    if v_parts[3]<>v_uid::text then return false; end if;
    begin v_group_id:=v_parts[2]::uuid; exception when others then return false; end;
    return exists(
      select 1
      from public.qy_dm_group_members m
      join public.qy_dm_groups g on g.id=m.group_id
      join public.qy_profiles p on p.id=m.user_id
      where m.group_id=v_group_id
        and m.user_id=v_uid
        and m.left_at is null
        and coalesce(p.is_banned,false)=false
        and (not coalesce(g.is_muted,false) or m.member_role in ('owner','admin'))
    );
  end if;
  return false;
end;
$$;

create or replace function public.qy_chat_can_read_attachment(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and (
    exists(
      select 1
      from public.qy_dm_messages m
      where m.attachments ? p_name
        and (
          (m.sender_id=auth.uid() and m.sender_deleted_at is null)
          or
          (m.recipient_id=auth.uid() and m.recipient_deleted_at is null)
        )
        and not exists(
          select 1 from public.qy_dm_blocks b
          where (b.blocker_id=m.sender_id and b.blocked_id=m.recipient_id)
             or (b.blocker_id=m.recipient_id and b.blocked_id=m.sender_id)
        )
    )
    or exists(
      select 1
      from public.qy_dm_group_messages gm
      join public.qy_dm_group_members member
        on member.group_id=gm.group_id
       and member.user_id=auth.uid()
       and member.left_at is null
      where gm.attachments ? p_name
    )
  );
$$;

create or replace function public.qy_chat_can_delete_unattached_file(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_parts text[] := pg_catalog.string_to_array(coalesce(p_name,''),'/');
begin
  if v_uid is null or pg_catalog.cardinality(v_parts)<>4 then return false; end if;
  if v_parts[1]='dm' and v_parts[2]=v_uid::text then
    return not exists(
      select 1 from public.qy_dm_messages m where m.attachments ? p_name
    );
  elsif v_parts[1]='groups' and v_parts[3]=v_uid::text then
    return not exists(
      select 1 from public.qy_dm_group_messages m where m.attachments ? p_name
    );
  end if;
  return false;
end;
$$;

revoke all on function public.qy_chat_can_upload_attachment(text) from public,anon;
revoke all on function public.qy_chat_can_read_attachment(text) from public,anon;
revoke all on function public.qy_chat_can_delete_unattached_file(text) from public,anon;
grant execute on function public.qy_chat_can_upload_attachment(text) to authenticated;
grant execute on function public.qy_chat_can_read_attachment(text) to authenticated;
grant execute on function public.qy_chat_can_delete_unattached_file(text) to authenticated;

drop policy if exists qy_chat_media_authenticated_read on storage.objects;
create policy qy_chat_media_authenticated_read
on storage.objects for select to authenticated
using (
  bucket_id='qy-chat-media'
  and public.qy_chat_can_read_attachment(name)
);

drop policy if exists qy_chat_media_authenticated_insert on storage.objects;
create policy qy_chat_media_authenticated_insert
on storage.objects for insert to authenticated
with check (
  bucket_id='qy-chat-media'
  and public.qy_chat_can_upload_attachment(name)
);

drop policy if exists qy_chat_media_authenticated_delete_unattached on storage.objects;
create policy qy_chat_media_authenticated_delete_unattached
on storage.objects for delete to authenticated
using (
  bucket_id='qy-chat-media'
  and public.qy_chat_can_delete_unattached_file(name)
);

-- 站内客服账号解析：优先使用网站设置中的 contact.email 对应管理员；
-- 若未匹配，则回退到最早创建且未封禁的管理员账号。只返回单个客服资料，不暴露管理员列表。
create or replace function public.qy_get_website_support_user()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_support_email text;
  v_result jsonb;
begin
  if v_uid is null then raise exception '请先登录后联系网站客服' using errcode='42501'; end if;

  select pg_catalog.lower(pg_catalog.btrim(s.value #>> '{contact,email}'))
    into v_support_email
  from public.qy_site_settings s
  where s.setting_key='main'
  limit 1;

  select pg_catalog.jsonb_build_object(
    'user_id',p.id,
    'display_name',p.display_name,
    'avatar_url',p.avatar_url
  )
  into v_result
  from public.qy_profiles p
  left join auth.users u on u.id=p.id
  where p.role='admin'
    and coalesce(p.is_banned,false)=false
  order by
    case when v_support_email is not null and pg_catalog.lower(coalesce(u.email,''))=v_support_email then 0 else 1 end,
    p.created_at asc,
    p.id asc
  limit 1;

  return v_result;
end;
$$;

revoke all on function public.qy_get_website_support_user() from public,anon;
grant execute on function public.qy_get_website_support_user() to authenticated;

-- 私信图片发送 RPC：消息和附件路径一次性写入同一消息记录。
create or replace function public.qy_dm_send_message_with_attachments(
  p_recipient_id uuid,
  p_content text,
  p_attachments jsonb default '[]'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_content text := pg_catalog.btrim(coalesce(p_content,''));
  v_attachments jsonb := coalesce(p_attachments,'[]'::jsonb);
  v_path text;
  v_id bigint;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if p_recipient_id is null or p_recipient_id=v_uid then
    raise exception '不能给自己发送私信' using errcode='22023';
  end if;
  if exists(select 1 from public.qy_profiles where id=v_uid and coalesce(is_banned,false)) then
    raise exception '账号目前受到互动限制，不能发送私信' using errcode='42501';
  end if;
  if not exists(select 1 from public.qy_profiles where id=p_recipient_id and coalesce(is_banned,false)=false) then
    raise exception '该玩家不存在或不可接收消息' using errcode='22023';
  end if;
  if exists(
    select 1 from public.qy_dm_blocks
    where (blocker_id=v_uid and blocked_id=p_recipient_id)
       or (blocker_id=p_recipient_id and blocked_id=v_uid)
  ) then
    raise exception '你们之间存在屏蔽关系，暂时无法发送消息' using errcode='42501';
  end if;
  if pg_catalog.jsonb_typeof(v_attachments)<>'array' then
    raise exception '图片附件格式无效' using errcode='22023';
  end if;
  if pg_catalog.jsonb_array_length(v_attachments)>4 then
    raise exception '每条消息最多附带 4 张图片' using errcode='22023';
  end if;
  if v_content='' and pg_catalog.jsonb_array_length(v_attachments)>0 then v_content:='图片消息'; end if;
  if pg_catalog.char_length(v_content)<1 or pg_catalog.char_length(v_content)>4000 then
    raise exception '消息内容必须为 1–4000 个字符' using errcode='22023';
  end if;

  for v_path in select pg_catalog.jsonb_array_elements_text(v_attachments)
  loop
    if pg_catalog.left(v_path,pg_catalog.length('dm/'||v_uid::text||'/'||p_recipient_id::text||'/'))<>'dm/'||v_uid::text||'/'||p_recipient_id::text||'/'
       or v_path !~* '\.(jpg|jpeg|png|webp|gif)$'
       or not exists(select 1 from storage.objects o where o.bucket_id='qy-chat-media' and o.name=v_path) then
      raise exception '图片附件无效或不属于当前私信会话' using errcode='42501';
    end if;
  end loop;

  insert into public.qy_dm_messages(sender_id,recipient_id,content,attachments)
  values(v_uid,p_recipient_id,v_content,v_attachments)
  returning id into v_id;
  return v_id;
end;
$$;

-- 群聊图片发送 RPC：保留 039 的成员、封禁和全群禁言校验。
create or replace function public.qy_dm_group_send_message_with_attachments(
  p_group_id uuid,
  p_content text,
  p_attachments jsonb default '[]'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_content text := pg_catalog.btrim(coalesce(p_content,''));
  v_attachments jsonb := coalesce(p_attachments,'[]'::jsonb);
  v_path text;
  v_id bigint;
  v_role text;
  v_is_muted boolean;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if exists(select 1 from public.qy_profiles where id=v_uid and coalesce(is_banned,false)) then
    raise exception '账号目前受到互动限制，不能发送群聊消息' using errcode='42501';
  end if;
  select m.member_role,g.is_muted
    into v_role,v_is_muted
  from public.qy_dm_group_members m
  join public.qy_dm_groups g on g.id=m.group_id
  where m.group_id=p_group_id and m.user_id=v_uid and m.left_at is null
  for share of g;
  if not found then raise exception '你不是该群聊的有效成员' using errcode='42501'; end if;
  if coalesce(v_is_muted,false) and v_role not in ('owner','admin') then
    raise exception '本群已开启全员禁言，只有群主和管理员可以发言' using errcode='42501';
  end if;

  if pg_catalog.jsonb_typeof(v_attachments)<>'array' then
    raise exception '图片附件格式无效' using errcode='22023';
  end if;
  if pg_catalog.jsonb_array_length(v_attachments)>4 then
    raise exception '每条消息最多附带 4 张图片' using errcode='22023';
  end if;
  if v_content='' and pg_catalog.jsonb_array_length(v_attachments)>0 then v_content:='图片消息'; end if;
  if pg_catalog.char_length(v_content)<1 or pg_catalog.char_length(v_content)>4000 then
    raise exception '消息内容必须为 1–4000 个字符' using errcode='22023';
  end if;

  for v_path in select pg_catalog.jsonb_array_elements_text(v_attachments)
  loop
    if pg_catalog.left(v_path,pg_catalog.length('groups/'||p_group_id::text||'/'||v_uid::text||'/'))<>'groups/'||p_group_id::text||'/'||v_uid::text||'/'
       or v_path !~* '\.(jpg|jpeg|png|webp|gif)$'
       or not exists(select 1 from storage.objects o where o.bucket_id='qy-chat-media' and o.name=v_path) then
      raise exception '图片附件无效或不属于当前群聊' using errcode='42501';
    end if;
  end loop;

  insert into public.qy_dm_group_messages(group_id,sender_id,content,attachments)
  values(p_group_id,v_uid,v_content,v_attachments)
  returning id into v_id;
  update public.qy_dm_groups set updated_at=pg_catalog.now() where id=p_group_id;
  return v_id;
end;
$$;

-- 读取私信时返回附件路径；消息访问边界仍与原 RPC 一致。
create or replace function public.qy_dm_get_messages(p_other_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid:=auth.uid();
  v_result jsonb;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if exists(
    select 1 from public.qy_dm_blocks
    where (blocker_id=v_uid and blocked_id=p_other_user_id)
       or (blocker_id=p_other_user_id and blocked_id=v_uid)
  ) then
    return '[]'::jsonb;
  end if;

  update public.qy_dm_messages
  set read_at=pg_catalog.now()
  where sender_id=p_other_user_id and recipient_id=v_uid
    and read_at is null and recipient_deleted_at is null;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'id',m.id,
      'sender_id',m.sender_id,
      'recipient_id',m.recipient_id,
      'content',m.content,
      'attachments',m.attachments,
      'created_at',m.created_at,
      'read_at',m.read_at
    ) order by m.created_at,m.id
  ),'[]'::jsonb)
  into v_result
  from public.qy_dm_messages m
  where (
    (m.sender_id=v_uid and m.recipient_id=p_other_user_id and m.sender_deleted_at is null)
    or
    (m.sender_id=p_other_user_id and m.recipient_id=v_uid and m.recipient_deleted_at is null)
  );
  return v_result;
end;
$$;

-- 读取群聊最近 200 条消息并包含附件路径，保留成员校验与已读时间更新。
create or replace function public.qy_dm_group_get_messages(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid:=auth.uid();
  v_result jsonb;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  update public.qy_dm_group_members
  set last_read_at=pg_catalog.now()
  where group_id=p_group_id and user_id=v_uid and left_at is null;
  if not found then raise exception '你不是该群聊的有效成员' using errcode='42501'; end if;

  select coalesce(pg_catalog.jsonb_agg(q.item order by q.created_at,q.id),'[]'::jsonb)
    into v_result
  from (
    select msg.id,msg.created_at,
      pg_catalog.jsonb_build_object(
        'id',msg.id,
        'sender_id',msg.sender_id,
        'content',msg.content,
        'attachments',msg.attachments,
        'created_at',msg.created_at,
        'display_name',p.display_name,
        'avatar_url',p.avatar_url
      ) as item
    from public.qy_dm_group_messages msg
    join public.qy_profiles p on p.id=msg.sender_id
    where msg.group_id=p_group_id
    order by msg.created_at desc,msg.id desc
    limit 200
  ) q;
  return v_result;
end;
$$;

revoke all on function public.qy_get_website_support_user() from public,anon;
revoke all on function public.qy_dm_send_message_with_attachments(uuid,text,jsonb) from public,anon;
revoke all on function public.qy_dm_group_send_message_with_attachments(uuid,text,jsonb) from public,anon;
revoke all on function public.qy_dm_get_messages(uuid) from public,anon;
revoke all on function public.qy_dm_group_get_messages(uuid) from public,anon;

grant execute on function public.qy_get_website_support_user() to authenticated;
grant execute on function public.qy_dm_send_message_with_attachments(uuid,text,jsonb) to authenticated;
grant execute on function public.qy_dm_group_send_message_with_attachments(uuid,text,jsonb) to authenticated;
grant execute on function public.qy_dm_get_messages(uuid) to authenticated;
grant execute on function public.qy_dm_group_get_messages(uuid) to authenticated;

commit;
