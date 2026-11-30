-- 青衣游戏 5C：玩家管理、社区审核与封禁边界加固
-- 依赖 001-010、现有社区与私信结构、现有 qy_is_admin()/qy_is_banned()。
-- 不新增表，不删除玩家内容；仅增加安全 RPC、修正玩家写入策略并强化管理操作审计。

begin;

do $$
begin
  if to_regprocedure('public.qy_is_admin()') is null then
    raise exception '缺少 public.qy_is_admin()；请先确认 5A 管理员基础已部署';
  end if;
  if to_regprocedure('public.qy_is_banned()') is null then
    raise exception '缺少 public.qy_is_banned()；请先确认现有封禁函数';
  end if;
  if to_regclass('public.qy_admin_audit_logs') is null
     or to_regclass('public.community_posts') is null
     or to_regclass('public.community_comments') is null
     or to_regclass('public.game_reviews') is null
     or to_regclass('public.qy_avatar_requests') is null then
    raise exception '缺少 5C 所需的现有表；请先确认 5A 与旧社区数据库结构';
  end if;
end;
$$;

-- 1. 防止玩家绕过头像申请流程，直接更新 qy_profiles.avatar_url。
-- 管理员审核 RPC 仍可更新；普通玩家需经 qy_review_avatar_request 审核。
create or replace function public.qy_guard_profile_sensitive_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id then
    raise exception 'Profile ID cannot be changed';
  end if;

  if not public.qy_is_admin() then
    if new.role is distinct from old.role
       or new.is_banned is distinct from old.is_banned
       or new.created_at is distinct from old.created_at then
      raise exception 'You are not allowed to modify protected profile fields';
    end if;
    if new.avatar_url is distinct from old.avatar_url then
      raise exception '头像必须通过头像申请与管理员审核流程更新';
    end if;
  end if;
  return new;
end;
$$;

-- 2. game_reviews 原策略没有检查封禁状态；替换 INSERT / UPDATE 策略。
drop policy if exists "Users can submit their own game reviews" on public.game_reviews;
create policy "Users can submit their own game reviews"
  on public.game_reviews for insert to authenticated
  with check (auth.uid() = user_id and not public.qy_is_banned());

drop policy if exists "Users can update their own game reviews" on public.game_reviews;
create policy "Users can update their own game reviews"
  on public.game_reviews for update to authenticated
  using (auth.uid() = user_id and not public.qy_is_banned())
  with check (auth.uid() = user_id and not public.qy_is_banned());

-- 删除本人旧测评仍允许，管理员删除审核仍由 010 的策略及 RPC 保护。

-- 3. 已封禁玩家不能继续提交头像审核申请。
drop policy if exists qy_avatar_requests_insert_own on public.qy_avatar_requests;
create policy qy_avatar_requests_insert_own
  on public.qy_avatar_requests for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and reviewed_at is null
    and reviewed_by is null
    and not public.qy_is_banned()
  );

-- 4. 玩家角色调整：禁止修改自己的角色；不能把已封禁玩家直接提升为管理员；
--    不能移除最后一名管理员，避免后台失去管理入口。
create or replace function public.qy_admin_set_player_role(p_user_id uuid,p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_role text;
  v_is_banned boolean;
  v_admin_count bigint;
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以调整玩家角色' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id = auth.uid() then
    raise exception '不能修改当前管理员自己的角色' using errcode = '22023';
  end if;
  if p_role is null or p_role not in ('user','admin') then
    raise exception '角色值无效' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('qy_admin_role_change')::bigint);
  select role,coalesce(is_banned,false) into v_old_role,v_is_banned
  from public.qy_profiles where id=p_user_id for update;
  if not found then raise exception '玩家不存在'; end if;
  if p_role='admin' and v_is_banned then
    raise exception '请先解除玩家封禁，再授予管理员权限' using errcode = '22023';
  end if;
  if v_old_role='admin' and p_role='user' then
    select count(*) into v_admin_count from public.qy_profiles where role='admin';
    if v_admin_count <= 1 then
      raise exception '不能移除最后一名网站管理员' using errcode = '42501';
    end if;
  end if;
  update public.qy_profiles set role=p_role,updated_at=pg_catalog.now() where id=p_user_id;
end;
$$;

-- 5. 封禁玩家由 qy_profiles.is_banned 控制；社区发帖、评论、点赞、签到已有 qy_is_banned 检查。
--    同时补齐关注和私信 RPC 的发送方检查，防止保留登录会话的被封禁用户继续互动。
create or replace function public.qy_follow_player(p_target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if public.qy_is_banned() then raise exception '账号已被限制，暂时不能关注玩家' using errcode='42501'; end if;
  if p_target_user_id is null or p_target_user_id=v_uid then
    raise exception '不能关注自己' using errcode='22023';
  end if;
  if not exists(select 1 from public.qy_profiles where id=p_target_user_id and coalesce(is_banned,false)=false) then
    raise exception '该玩家不存在或不可关注' using errcode='22023';
  end if;
  insert into public.qy_player_follows(follower_id,following_id)
  values(v_uid,p_target_user_id)
  on conflict(follower_id,following_id) do nothing;
end;
$$;

create or replace function public.qy_dm_send_message(p_recipient_id uuid,p_content text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid:=auth.uid();
  v_id bigint;
  v_content text:=pg_catalog.trim(coalesce(p_content,''));
begin
  if v_uid is null then raise exception '请先登录' using errcode='42501'; end if;
  if public.qy_is_banned() then raise exception '账号已被限制，暂时不能发送私信' using errcode='42501'; end if;
  if p_recipient_id is null or p_recipient_id=v_uid then raise exception '不能给自己发送私信' using errcode='22023'; end if;
  if pg_catalog.char_length(v_content)<1 or pg_catalog.char_length(v_content)>4000 then
    raise exception '消息长度必须为 1–4000 个字符' using errcode='22023';
  end if;
  if not exists(select 1 from public.qy_profiles where id=p_recipient_id and coalesce(is_banned,false)=false) then
    raise exception '该玩家不存在或不可接收消息' using errcode='22023';
  end if;
  if exists(select 1 from public.qy_dm_blocks where (blocker_id=v_uid and blocked_id=p_recipient_id) or (blocker_id=p_recipient_id and blocked_id=v_uid)) then
    raise exception '你们之间存在屏蔽关系，暂时无法发送消息' using errcode='42501';
  end if;
  insert into public.qy_dm_messages(sender_id,recipient_id,content)
  values(v_uid,p_recipient_id,v_content) returning id into v_id;
  return v_id;
end;
$$;

-- 6. 管理员删除帖子及修改处理状态的事务型 RPC，完整写入审计日志。
create or replace function public.qy_admin_delete_community_post(p_post_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_old jsonb;
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以删除帖子' using errcode='42501';
  end if;
  select pg_catalog.to_jsonb(p) into v_old
  from public.community_posts p where p.id=p_post_id for update;
  if v_old is null then raise exception '帖子不存在'; end if;
  delete from public.community_posts where id=p_post_id;
  insert into public.qy_admin_audit_logs(actor_id,action,entity_type,entity_id,old_data)
  values(auth.uid(),'delete','community_posts',p_post_id::text,v_old);
end;
$$;

create or replace function public.qy_admin_set_community_post_status(p_post_id bigint,p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_old_status text;
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以修改帖子处理状态' using errcode='42501';
  end if;
  if p_status is null or p_status not in ('normal','in_progress','fixed','adopted','not_adopted') then
    raise exception '帖子处理状态无效' using errcode='22023';
  end if;
  select status into v_old_status from public.community_posts where id=p_post_id for update;
  if not found then raise exception '帖子不存在'; end if;
  if v_old_status is distinct from p_status then
    update public.community_posts set status=p_status,updated_at=pg_catalog.now() where id=p_post_id;
    insert into public.qy_admin_audit_logs(actor_id,action,entity_type,entity_id,old_data,new_data)
    values(auth.uid(),'status','community_posts',p_post_id::text,
      pg_catalog.jsonb_build_object('status',v_old_status),
      pg_catalog.jsonb_build_object('status',p_status));
  end if;
end;
$$;

-- 7. 保留原有头像审核流程，并增加审核日志。
create or replace function public.qy_review_avatar_request(p_request_id bigint,p_decision text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.qy_avatar_requests%rowtype;
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅管理员可以审核头像' using errcode='42501';
  end if;
  if p_decision is null or p_decision not in ('approved','rejected') then
    raise exception '无效的审核结果' using errcode='22023';
  end if;
  select * into v_request from public.qy_avatar_requests
  where id=p_request_id and status='pending' for update;
  if not found then raise exception '申请不存在或已处理'; end if;

  update public.qy_avatar_requests
  set status=p_decision,reviewed_at=pg_catalog.now(),reviewed_by=auth.uid()
  where id=p_request_id;
  if p_decision='approved' then
    update public.qy_profiles set avatar_url=v_request.avatar_url where id=v_request.user_id;
  end if;
  insert into public.qy_admin_audit_logs(actor_id,action,entity_type,entity_id,old_data,new_data)
  values(auth.uid(),case when p_decision='approved' then 'approve' else 'reject' end,
    'qy_avatar_requests',p_request_id::text,
    pg_catalog.jsonb_build_object('user_id',v_request.user_id,'status','pending','avatar_url',v_request.avatar_url),
    pg_catalog.jsonb_build_object('user_id',v_request.user_id,'status',p_decision));
end;
$$;

-- 严格收紧函数入口：登录用户可调用，函数体再次逐次验证管理员身份。
revoke all on function public.qy_admin_set_player_role(uuid,text) from public,anon;
revoke all on function public.qy_follow_player(uuid) from public,anon;
revoke all on function public.qy_dm_send_message(uuid,text) from public,anon;
revoke all on function public.qy_admin_delete_community_post(bigint) from public,anon;
revoke all on function public.qy_admin_set_community_post_status(bigint,text) from public,anon;
revoke all on function public.qy_review_avatar_request(bigint,text) from public,anon;
grant execute on function public.qy_admin_set_player_role(uuid,text) to authenticated;
grant execute on function public.qy_follow_player(uuid) to authenticated;
grant execute on function public.qy_dm_send_message(uuid,text) to authenticated;
grant execute on function public.qy_admin_delete_community_post(bigint) to authenticated;
grant execute on function public.qy_admin_set_community_post_status(bigint,text) to authenticated;
grant execute on function public.qy_review_avatar_request(bigint,text) to authenticated;

commit;
