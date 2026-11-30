-- 青衣游戏 2026-11-30：群聊管理、群角色、默认官方群及自动入群
-- 依赖 035 群聊基础表；不得重跑 001-038。
begin;

do $$
begin
  if to_regclass('public.qy_dm_groups') is null
     or to_regclass('public.qy_dm_group_members') is null
     or to_regclass('public.qy_dm_group_messages') is null
     or to_regclass('public.qy_profiles') is null
     or to_regclass('public.qy_player_follows') is null
     or to_regclass('public.qy_dm_blocks') is null then
    raise exception '缺少群聊基础表或玩家关系表；请先确认 035 群聊迁移及其依赖已经部署';
  end if;
end;
$$;

-- 在批量补齐成员与安装触发器期间阻止并发创建玩家资料，避免漏掉刚注册的账号。
lock table public.qy_profiles in share row exclusive mode;

alter table public.qy_dm_groups
  add column if not exists is_default boolean not null default false,
  add column if not exists default_members_backfilled boolean not null default false,
  add column if not exists avatar_url text,
  add column if not exists announcement text not null default '',
  add column if not exists is_muted boolean not null default false;

-- 035 原本只允许 owner/member；扩展为 owner/admin/member。
alter table public.qy_dm_group_members
  drop constraint if exists qy_dm_group_members_member_role_check;
alter table public.qy_dm_group_members
  add constraint qy_dm_group_members_member_role_check
  check (member_role in ('owner','admin','member'));

-- 每个群组的创建者是唯一群主；修正历史资料后建立活动群主唯一索引。
update public.qy_dm_group_members m
set member_role='member'
from public.qy_dm_groups g
where g.id=m.group_id
  and m.member_role='owner'
  and m.user_id<>g.created_by;

insert into public.qy_dm_group_members(group_id,user_id,member_role,left_at)
select g.id,g.created_by,'owner',null
from public.qy_dm_groups g
on conflict (group_id,user_id) do update
set member_role='owner',left_at=null;

create unique index if not exists qy_dm_group_one_active_owner_idx
  on public.qy_dm_group_members(group_id)
  where member_role='owner' and left_at is null;

-- 将已经存在的“青衣游戏网站”群设为官方默认群；若已经配置默认群则保留原 ID。
do $$
declare
  v_default_group_id uuid;
begin
  select id into v_default_group_id
  from public.qy_dm_groups
  where is_default
  order by created_at,id
  limit 1;

  if v_default_group_id is null then
    select id into v_default_group_id
    from public.qy_dm_groups
    where btrim(name)='青衣游戏网站'
    order by created_at,id
    limit 1;
  end if;

  if v_default_group_id is null then
    raise exception '找不到已创建的“青衣游戏网站”群聊。请先确认该群聊已通过网站建立，再执行本迁移';
  end if;

  update public.qy_dm_groups
  set is_default=(id=v_default_group_id)
  where is_default is distinct from (id=v_default_group_id);
end;
$$;

create unique index if not exists qy_dm_group_single_default_idx
  on public.qy_dm_groups(is_default)
  where is_default;

-- 首次部署时补齐已注册玩家；用完成标记避免误重跑迁移时把后来被踢出的玩家重新加回。
do $$
declare
  v_default_group_id uuid;
  v_backfilled boolean;
begin
  select id,default_members_backfilled
  into v_default_group_id,v_backfilled
  from public.qy_dm_groups
  where is_default
  limit 1;

  if not coalesce(v_backfilled,false) then
    insert into public.qy_dm_group_members as existing(group_id,user_id,member_role,left_at)
    select v_default_group_id,p.id,'member',null
    from public.qy_profiles p
    on conflict (group_id,user_id) do update
    set left_at=null,
        last_read_at=pg_catalog.now(),
        member_role=case when existing.member_role='owner' or (existing.member_role='admin' and existing.left_at is null) then existing.member_role else 'member' end;

    update public.qy_dm_groups
    set default_members_backfilled=true
    where id=v_default_group_id;
  end if;
end;
$$;

-- 新注册账号建立 qy_profiles 后自动加入官方默认群。
create or replace function public.qy_dm_group_auto_join_default()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group_id uuid;
begin
  select id into v_group_id
  from public.qy_dm_groups
  where is_default
  limit 1;

  if v_group_id is null then
    raise exception '青衣游戏网站默认群尚未配置，暂时无法完成账号初始化';
  end if;

  insert into public.qy_dm_group_members as existing(group_id,user_id,member_role,left_at)
  values(v_group_id,new.id,'member',null)
  on conflict (group_id,user_id) do update
  set left_at=null,
      last_read_at=pg_catalog.now(),
      member_role=case when existing.member_role='owner' or (existing.member_role='admin' and existing.left_at is null) then existing.member_role else 'member' end;

  return new;
end;
$$;

revoke all on function public.qy_dm_group_auto_join_default() from public,anon,authenticated;
drop trigger if exists qy_profiles_auto_join_default_group on public.qy_profiles;
create trigger qy_profiles_auto_join_default_group
after insert on public.qy_profiles
for each row execute function public.qy_dm_group_auto_join_default();

-- 群聊列表增加头像、官方群和禁言状态。
create or replace function public.qy_dm_group_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;

  select coalesce(jsonb_agg(q.item order by q.last_at desc nulls last),'[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object(
      'group_id',g.id,
      'group_name',g.name,
      'avatar_url',g.avatar_url,
      'announcement',g.announcement,
      'is_default',g.is_default,
      'is_muted',g.is_muted,
      'member_count',(select count(*)::integer from public.qy_dm_group_members m where m.group_id=g.id and m.left_at is null),
      'last_message',coalesce(last_msg.content,'群聊已创建，开始聊天吧'),
      'last_message_at',coalesce(last_msg.created_at,g.created_at),
      'unread_count',(
        select count(*)::integer from public.qy_dm_group_messages unread
        where unread.group_id=g.id and unread.sender_id<>v_uid
          and unread.created_at>coalesce(mine.last_read_at,mine.joined_at)
      ),
      'my_role',mine.member_role
    ) as item,
    coalesce(last_msg.created_at,g.created_at) as last_at
    from public.qy_dm_groups g
    join public.qy_dm_group_members mine
      on mine.group_id=g.id and mine.user_id=v_uid and mine.left_at is null
    left join lateral (
      select msg.content,msg.created_at
      from public.qy_dm_group_messages msg
      where msg.group_id=g.id
      order by msg.created_at desc,msg.id desc
      limit 1
    ) last_msg on true
  ) q;

  return v_result;
end;
$$;

-- 聊天页只读取轻量摘要，避免官方群成员较多时每次打开聊天都加载全部成员。
create or replace function public.qy_dm_group_get_summary(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if not exists(
    select 1 from public.qy_dm_group_members
    where group_id=p_group_id and user_id=v_uid and left_at is null
  ) then
    raise exception '你不是该群聊的有效成员' using errcode='42501';
  end if;

  update public.qy_dm_group_members
  set last_read_at=pg_catalog.now()
  where group_id=p_group_id and user_id=v_uid and left_at is null;

  select jsonb_build_object(
    'group_id',g.id,
    'group_name',g.name,
    'avatar_url',g.avatar_url,
    'announcement',g.announcement,
    'is_default',g.is_default,
    'is_muted',g.is_muted,
    'created_by',g.created_by,
    'my_role',mine.member_role,
    'member_count',(select count(*)::integer from public.qy_dm_group_members m where m.group_id=g.id and m.left_at is null),
    'member_preview',coalesce((
      select jsonb_agg(preview.item order by preview.role_order,preview.joined_at)
      from (
        select jsonb_build_object('display_name',p.display_name) as item,
               case when m.member_role='owner' then 0 when m.member_role='admin' then 1 else 2 end as role_order,
               m.joined_at
        from public.qy_dm_group_members m
        join public.qy_profiles p on p.id=m.user_id
        where m.group_id=g.id and m.left_at is null
        order by case when m.member_role='owner' then 0 when m.member_role='admin' then 1 else 2 end,m.joined_at
        limit 8
      ) preview
    ),'[]'::jsonb)
  ) into v_result
  from public.qy_dm_groups g
  join public.qy_dm_group_members mine
    on mine.group_id=g.id and mine.user_id=v_uid and mine.left_at is null
  where g.id=p_group_id;

  return v_result;
end;
$$;

-- 群聊详情供所有有效成员查看；角色和管理状态由服务器返回。
create or replace function public.qy_dm_group_get_details(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;

  if not exists(
    select 1 from public.qy_dm_group_members
    where group_id=p_group_id and user_id=v_uid and left_at is null
  ) then
    raise exception '你不是该群聊的有效成员' using errcode='42501';
  end if;

  update public.qy_dm_group_members
  set last_read_at=pg_catalog.now()
  where group_id=p_group_id and user_id=v_uid and left_at is null;

  select jsonb_build_object(
    'group_id',g.id,
    'group_name',g.name,
    'avatar_url',g.avatar_url,
    'announcement',g.announcement,
    'is_default',g.is_default,
    'is_muted',g.is_muted,
    'created_by',g.created_by,
    'my_role',mine.member_role,
    'member_count',(select count(*)::integer from public.qy_dm_group_members m where m.group_id=g.id and m.left_at is null),
    'members',coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id',p.id,
        'display_name',p.display_name,
        'avatar_url',p.avatar_url,
        'member_role',m.member_role,
        'joined_at',m.joined_at
      ) order by case when m.member_role='owner' then 0 when m.member_role='admin' then 1 else 2 end,m.joined_at,p.display_name)
      from public.qy_dm_group_members m
      join public.qy_profiles p on p.id=m.user_id
      where m.group_id=g.id and m.left_at is null
    ),'[]'::jsonb)
  ) into v_result
  from public.qy_dm_groups g
  join public.qy_dm_group_members mine
    on mine.group_id=g.id and mine.user_id=v_uid and mine.left_at is null
  where g.id=p_group_id;

  return v_result;
end;
$$;

-- 所有有效成员都可以邀请与自己互相关注且不存在屏蔽关系的玩家。
-- 官方默认群不受 100 人上限约束；普通群仍最多 100 人。
create or replace function public.qy_dm_group_add_members(p_group_id uuid,p_member_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_default boolean;
  v_members uuid[];
  v_member uuid;
  v_member_count integer;
  v_added_count integer := 0;
  v_rows integer;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if exists(select 1 from public.qy_profiles where id=v_uid and coalesce(is_banned,false)) then
    raise exception '账号目前受到互动限制，不能邀请群成员' using errcode='42501';
  end if;
  if pg_catalog.cardinality(coalesce(p_member_ids,'{}'::uuid[]))>100 then
    raise exception '每次最多可以邀请 100 位玩家，请分批添加' using errcode='22023';
  end if;

  select is_default into v_is_default
  from public.qy_dm_groups
  where id=p_group_id
  for update;
  if not found then raise exception '群聊不存在' using errcode='P0002'; end if;

  if not exists(
    select 1 from public.qy_dm_group_members
    where group_id=p_group_id and user_id=v_uid and left_at is null
  ) then
    raise exception '只有群聊成员可以邀请新成员' using errcode='42501';
  end if;

  select coalesce(pg_catalog.array_agg(distinct x.user_id),'{}'::uuid[])
  into v_members
  from pg_catalog.unnest(coalesce(p_member_ids,'{}'::uuid[])) as x(user_id)
  where x.user_id is not null and x.user_id<>v_uid;

  select count(*)::integer into v_member_count
  from public.qy_dm_group_members
  where group_id=p_group_id and left_at is null;

  foreach v_member in array v_members loop
    if not exists(select 1 from public.qy_profiles p where p.id=v_member and coalesce(p.is_banned,false)=false) then
      raise exception '所选玩家不存在或目前不可参与群聊' using errcode='22023';
    end if;

    if not exists(
      select 1 from public.qy_player_follows f
      where f.follower_id=v_uid and f.following_id=v_member
        and exists(
          select 1 from public.qy_player_follows r
          where r.follower_id=v_member and r.following_id=v_uid
        )
    ) then
      raise exception '只能邀请与你互相关注的玩家' using errcode='42501';
    end if;

    if exists(
      select 1 from public.qy_dm_blocks b
      where (b.blocker_id=v_uid and b.blocked_id=v_member)
         or (b.blocker_id=v_member and b.blocked_id=v_uid)
    ) then
      raise exception '该玩家与你存在屏蔽关系，不能加入同一群聊' using errcode='42501';
    end if;

    if exists(
      select 1 from public.qy_dm_group_members
      where group_id=p_group_id and user_id=v_member and left_at is null
    ) then
      continue;
    end if;

    if not coalesce(v_is_default,false) and v_member_count>=100 then
      raise exception '普通群聊最多只能有 100 位有效成员' using errcode='22023';
    end if;

    insert into public.qy_dm_group_members as existing(group_id,user_id,member_role,left_at,joined_at,last_read_at)
    values(p_group_id,v_member,'member',null,pg_catalog.now(),pg_catalog.now())
    on conflict (group_id,user_id) do update
    set member_role=case when existing.member_role in ('owner','admin') and existing.left_at is null then existing.member_role else 'member' end,
        left_at=null,
        joined_at=pg_catalog.now(),
        last_read_at=pg_catalog.now()
    where existing.left_at is not null;

    get diagnostics v_rows = row_count;
    if v_rows>0 then
      v_added_count:=v_added_count+1;
      v_member_count:=v_member_count+1;
    end if;
  end loop;

  update public.qy_dm_groups set updated_at=pg_catalog.now() where id=p_group_id;

  return pg_catalog.jsonb_build_object(
    'added_count',v_added_count,
    'member_count',v_member_count
  );
end;
$$;

-- 群主/管理员修改群名称和公告。
create or replace function public.qy_dm_group_update_info(
  p_group_id uuid,
  p_name text default null,
  p_announcement text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_name text := case when p_name is null then null else pg_catalog.btrim(p_name) end;
  v_announcement text := coalesce(p_announcement,'');
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if v_name is not null and pg_catalog.char_length(v_name) not between 2 and 40 then
    raise exception '群聊名称须为 2–40 个字符' using errcode='22023';
  end if;
  if pg_catalog.char_length(v_announcement)>2000 then
    raise exception '群公告不能超过 2000 个字符' using errcode='22023';
  end if;

  select member_role into v_role
  from public.qy_dm_group_members
  where group_id=p_group_id and user_id=v_uid and left_at is null;
  if not found then raise exception '你不是该群聊的有效成员' using errcode='42501'; end if;
  if v_role not in ('owner','admin') then raise exception '仅群主或管理员可以修改群资料' using errcode='42501'; end if;

  update public.qy_dm_groups
  set name=coalesce(v_name,name),
      announcement=v_announcement,
      updated_at=pg_catalog.now()
  where id=p_group_id;

  return pg_catalog.jsonb_build_object('success',true,'group_id',p_group_id);
end;
$$;

-- 群主/管理员修改群头像；头像必须来自本项目的 qy-group-media 公共存储桶且属于当前群。
create or replace function public.qy_dm_group_update_avatar(p_group_id uuid,p_avatar_url text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_url text := pg_catalog.btrim(coalesce(p_avatar_url,''));
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;

  select member_role into v_role
  from public.qy_dm_group_members
  where group_id=p_group_id and user_id=v_uid and left_at is null;
  if not found then raise exception '你不是该群聊的有效成员' using errcode='42501'; end if;
  if v_role not in ('owner','admin') then raise exception '仅群主或管理员可以修改群头像' using errcode='42501'; end if;

  if v_url='' or pg_catalog.length(v_url)>2048
     or v_url not like '%/storage/v1/object/public/qy-group-media/'||p_group_id::text||'/%' then
    raise exception '群头像地址无效，请重新上传' using errcode='22023';
  end if;

  update public.qy_dm_groups
  set avatar_url=v_url,updated_at=pg_catalog.now()
  where id=p_group_id;

  return pg_catalog.jsonb_build_object('success',true,'group_id',p_group_id);
end;
$$;

-- 群主/管理员开启或解除全群禁言；禁言时普通成员不能发送，群主和管理员仍可发言。
create or replace function public.qy_dm_group_set_muted(p_group_id uuid,p_muted boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  select member_role into v_role
  from public.qy_dm_group_members
  where group_id=p_group_id and user_id=v_uid and left_at is null;
  if not found then raise exception '你不是该群聊的有效成员' using errcode='42501'; end if;
  if v_role not in ('owner','admin') then raise exception '仅群主或管理员可以禁言群聊' using errcode='42501'; end if;

  update public.qy_dm_groups
  set is_muted=coalesce(p_muted,false),updated_at=pg_catalog.now()
  where id=p_group_id;

  return pg_catalog.jsonb_build_object('success',true,'group_id',p_group_id);
end;
$$;

-- 群主/管理员只能踢出普通成员；不能踢群主或管理员。
create or replace function public.qy_dm_group_kick_member(p_group_id uuid,p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_target_role text;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  perform 1 from public.qy_dm_groups where id=p_group_id for update;
  if not found then raise exception '群聊不存在' using errcode='P0002'; end if;
  select member_role into v_role
  from public.qy_dm_group_members
  where group_id=p_group_id and user_id=v_uid and left_at is null;
  if not found then raise exception '你不是该群聊的有效成员' using errcode='42501'; end if;
  if v_role not in ('owner','admin') then raise exception '仅群主或管理员可以踢出成员' using errcode='42501'; end if;
  if p_user_id is null or p_user_id=v_uid then raise exception '不能踢出自己' using errcode='22023'; end if;

  select member_role into v_target_role
  from public.qy_dm_group_members
  where group_id=p_group_id and user_id=p_user_id and left_at is null
  for update;
  if not found then raise exception '该玩家不是当前群聊成员' using errcode='P0002'; end if;
  if v_target_role<>'member' then raise exception '只能踢出普通成员；群主和管理员不能通过此操作移除' using errcode='42501'; end if;

  update public.qy_dm_group_members
  set left_at=pg_catalog.now()
  where group_id=p_group_id and user_id=p_user_id and left_at is null;

  update public.qy_dm_groups set updated_at=pg_catalog.now() where id=p_group_id;

  return pg_catalog.jsonb_build_object('success',true,'group_id',p_group_id);
end;
$$;

-- 仅群主可设置/取消管理员；每个群最多 3 名有效管理员。
create or replace function public.qy_dm_group_set_member_role(p_group_id uuid,p_user_id uuid,p_role text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_target_role text;
  v_admin_count integer;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if p_role is null or p_role not in ('admin','member') then raise exception '角色只能设置为管理员或普通成员' using errcode='22023'; end if;

  perform 1 from public.qy_dm_groups where id=p_group_id for update;
  if not found then raise exception '群聊不存在' using errcode='P0002'; end if;

  select member_role into v_role
  from public.qy_dm_group_members
  where group_id=p_group_id and user_id=v_uid and left_at is null;
  if not found then raise exception '你不是该群聊的有效成员' using errcode='42501'; end if;
  if v_role<>'owner' then raise exception '只有群主可以设置或取消管理员' using errcode='42501'; end if;
  if p_user_id is null or p_user_id=v_uid then raise exception '不能修改群主自己的角色' using errcode='22023'; end if;

  select member_role into v_target_role
  from public.qy_dm_group_members
  where group_id=p_group_id and user_id=p_user_id and left_at is null
  for update;
  if not found then raise exception '该玩家不是当前群聊成员' using errcode='P0002'; end if;
  if v_target_role='owner' then raise exception '不能修改群主角色' using errcode='42501'; end if;

  if p_role='admin' and v_target_role<>'admin' then
    select count(*)::integer into v_admin_count
    from public.qy_dm_group_members
    where group_id=p_group_id and member_role='admin' and left_at is null;
    if v_admin_count>=3 then raise exception '每个群聊最多只能设置 3 名管理员' using errcode='22023'; end if;
  end if;

  update public.qy_dm_group_members
  set member_role=p_role
  where group_id=p_group_id and user_id=p_user_id and left_at is null;

  return pg_catalog.jsonb_build_object('success',true,'group_id',p_group_id);
end;
$$;

-- 全群禁言期间，只允许群主/管理员发送群聊消息。
create or replace function public.qy_dm_group_send_message(p_group_id uuid,p_content text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_content text := pg_catalog.btrim(coalesce(p_content,''));
  v_id bigint;
  v_role text;
  v_is_muted boolean;
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if pg_catalog.char_length(v_content)<1 or pg_catalog.char_length(v_content)>4000 then
    raise exception '消息长度必须为 1–4000 个字符' using errcode='22023';
  end if;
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

  insert into public.qy_dm_group_messages(group_id,sender_id,content)
  values(p_group_id,v_uid,v_content)
  returning id into v_id;

  update public.qy_dm_groups set updated_at=pg_catalog.now() where id=p_group_id;
  return v_id;
end;
$$;

-- 新增群管理/成员操作 RPC 仅允许登录用户调用，函数内部再次校验成员角色。
revoke all on function public.qy_dm_group_list() from public,anon;
revoke all on function public.qy_dm_group_get_summary(uuid) from public,anon;
revoke all on function public.qy_dm_group_get_details(uuid) from public,anon;
revoke all on function public.qy_dm_group_add_members(uuid,uuid[]) from public,anon;
revoke all on function public.qy_dm_group_update_info(uuid,text,text) from public,anon;
revoke all on function public.qy_dm_group_update_avatar(uuid,text) from public,anon;
revoke all on function public.qy_dm_group_set_muted(uuid,boolean) from public,anon;
revoke all on function public.qy_dm_group_kick_member(uuid,uuid) from public,anon;
revoke all on function public.qy_dm_group_set_member_role(uuid,uuid,text) from public,anon;
revoke all on function public.qy_dm_group_send_message(uuid,text) from public,anon;

grant execute on function public.qy_dm_group_list() to authenticated;
grant execute on function public.qy_dm_group_get_summary(uuid) to authenticated;
grant execute on function public.qy_dm_group_get_details(uuid) to authenticated;
grant execute on function public.qy_dm_group_add_members(uuid,uuid[]) to authenticated;
grant execute on function public.qy_dm_group_update_info(uuid,text,text) to authenticated;
grant execute on function public.qy_dm_group_update_avatar(uuid,text) to authenticated;
grant execute on function public.qy_dm_group_set_muted(uuid,boolean) to authenticated;
grant execute on function public.qy_dm_group_kick_member(uuid,uuid) to authenticated;
grant execute on function public.qy_dm_group_set_member_role(uuid,uuid,text) to authenticated;
grant execute on function public.qy_dm_group_send_message(uuid,text) to authenticated;

-- 群头像使用独立公共桶；写入/删除必须是对应群聊的有效群主或管理员。
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values (
  'qy-group-media','qy-group-media',true,5242880,
  array['image/jpeg','image/png','image/webp']
)
on conflict (id) do nothing;

create or replace function public.qy_dm_group_can_manage_avatar(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists(
    select 1 from public.qy_dm_group_members m
    where m.group_id=p_group_id
      and m.user_id=auth.uid()
      and m.left_at is null
      and m.member_role in ('owner','admin')
  );
$$;
revoke all on function public.qy_dm_group_can_manage_avatar(uuid) from public,anon;
grant execute on function public.qy_dm_group_can_manage_avatar(uuid) to authenticated;

drop policy if exists qy_group_media_public_read on storage.objects;
create policy qy_group_media_public_read
on storage.objects for select to anon,authenticated
using (bucket_id='qy-group-media');

drop policy if exists qy_group_media_manager_insert on storage.objects;
create policy qy_group_media_manager_insert
on storage.objects for insert to authenticated
with check (
  bucket_id='qy-group-media'
  and split_part(name,'/',2)=auth.uid()::text
  and case
    when split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.qy_dm_group_can_manage_avatar(split_part(name,'/',1)::uuid)
    else false
  end
);

drop policy if exists qy_group_media_manager_delete on storage.objects;
create policy qy_group_media_manager_delete
on storage.objects for delete to authenticated
using (
  bucket_id='qy-group-media'
  and case
    when split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.qy_dm_group_can_manage_avatar(split_part(name,'/',1)::uuid)
    else false
  end
);

comment on column public.qy_dm_groups.is_default is '是否为青衣游戏全站默认群；新注册玩家由 qy_profiles 触发器自动加入。';
comment on column public.qy_dm_groups.is_muted is '全群禁言开关；开启后普通成员不能发言，群主和管理员仍可发言。';
comment on function public.qy_dm_group_add_members(uuid,uuid[]) is '所有有效群成员可邀请与自己互相关注且无屏蔽关系的玩家；普通群上限100，默认群不限人数。';
comment on function public.qy_dm_group_set_member_role(uuid,uuid,text) is '仅群主可设置管理员；每群最多3名有效管理员。';

commit;
