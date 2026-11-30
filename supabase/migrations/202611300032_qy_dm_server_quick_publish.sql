-- 2026-11-30: 私信发送修复 + 新区快捷发布（游戏开服资料与游戏公告原子写入）
begin;

-- 1. 修复 023 迁移中 pg_catalog.trim(text) 不存在的问题。
-- PostgreSQL 的 btrim(text) 是可调用函数；发送权限、封禁及屏蔽规则保持不变。
create or replace function public.qy_dm_send_message(p_recipient_id uuid,p_content text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id bigint;
  v_content text := pg_catalog.btrim(coalesce(p_content,''));
begin
  if v_uid is null then
    raise exception '请先登录' using errcode='42501';
  end if;
  if public.qy_is_banned() then
    raise exception '账号已被限制，暂时不能发送私信' using errcode='42501';
  end if;
  if p_recipient_id is null or p_recipient_id=v_uid then
    raise exception '不能给自己发送私信' using errcode='22023';
  end if;
  if pg_catalog.char_length(v_content)<1 or pg_catalog.char_length(v_content)>4000 then
    raise exception '消息长度必须为 1–4000 个字符' using errcode='22023';
  end if;
  if not exists(
    select 1 from public.qy_profiles
    where id=p_recipient_id and coalesce(is_banned,false)=false
  ) then
    raise exception '该玩家不存在或不可接收消息' using errcode='22023';
  end if;
  if exists(
    select 1 from public.qy_dm_blocks
    where (blocker_id=v_uid and blocked_id=p_recipient_id)
       or (blocker_id=p_recipient_id and blocked_id=v_uid)
  ) then
    raise exception '你们之间存在屏蔽关系，暂时无法发送消息' using errcode='42501';
  end if;

  insert into public.qy_dm_messages(sender_id,recipient_id,content)
  values(v_uid,p_recipient_id,v_content)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.qy_dm_send_message(uuid,text) from public,anon;
grant execute on function public.qy_dm_send_message(uuid,text) to authenticated;

-- 2. 管理员“一键新增新区并发布游戏公告”。
-- 游戏 content_data.serverSchedule 与 game announcement 在同一事务中写入；
-- 任意一步失败都会回滚，避免开服表与公告不同步。
create or replace function public.qy_admin_publish_server_open(
  p_game_id text,
  p_server_name text,
  p_open_at timestamptz,
  p_announcement_title text,
  p_announcement_content text,
  p_source_key text,
  p_is_published boolean default true,
  p_pinned boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_game public.qy_games%rowtype;
  v_old_data jsonb;
  v_old_schedule jsonb;
  v_new_schedule jsonb;
  v_schedule_entry jsonb;
  v_announcement_data jsonb;
  v_date text;
  v_publish_time text;
  v_sort_order integer;
  v_source_key text := pg_catalog.btrim(coalesce(p_source_key,''));
  v_server_name text := pg_catalog.btrim(coalesce(p_server_name,''));
  v_title text := pg_catalog.btrim(coalesce(p_announcement_title,''));
  v_content text := pg_catalog.btrim(coalesce(p_announcement_content,''));
begin
  if v_actor is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以发布新区' using errcode='42501';
  end if;
  if pg_catalog.btrim(coalesce(p_game_id,''))='' then
    raise exception '请选择所属游戏' using errcode='22023';
  end if;
  if v_server_name='' or pg_catalog.char_length(v_server_name)>80 then
    raise exception '新区名称不能为空，且不能超过80个字符' using errcode='22023';
  end if;
  if p_open_at is null then
    raise exception '请设置新区开服时间' using errcode='22023';
  end if;
  if v_title='' or pg_catalog.char_length(v_title)>180 then
    raise exception '公告标题不能为空，且不能超过180个字符' using errcode='22023';
  end if;
  if v_content='' or pg_catalog.char_length(v_content)>20000 then
    raise exception '公告正文不能为空，且不能超过20000个字符' using errcode='22023';
  end if;
  if v_source_key='' then
    raise exception '公告来源键不能为空' using errcode='22023';
  end if;

  select * into v_game
  from public.qy_games
  where id=p_game_id
  for update;

  if not found then
    raise exception '游戏不存在' using errcode='P0002';
  end if;

  v_old_data := coalesce(v_game.content_data,'{}'::jsonb);
  if pg_catalog.jsonb_typeof(v_old_data) <> 'object' then
    raise exception '游戏扩展资料格式不正确' using errcode='22023';
  end if;

  if not (v_old_data ? 'serverSchedule')
     or pg_catalog.jsonb_typeof(v_old_data->'serverSchedule')='null' then
    v_old_schedule := '[]'::jsonb;
  else
    v_old_schedule := v_old_data->'serverSchedule';
    if pg_catalog.jsonb_typeof(v_old_schedule) <> 'array' then
      raise exception '当前游戏开服时间表格式不正确，请先修复原始资料' using errcode='22023';
    end if;
  end if;

  v_schedule_entry := pg_catalog.jsonb_build_object(
    'server',v_server_name,
    'time',pg_catalog.to_char(p_open_at at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD HH24:MI'),
    'opensAt',p_open_at
  );
  v_new_schedule := v_old_schedule || pg_catalog.jsonb_build_array(v_schedule_entry);

  update public.qy_games
  set content_data = pg_catalog.jsonb_set(v_old_data,'{serverSchedule}',v_new_schedule,true)
  where id=p_game_id;

  v_date := pg_catalog.to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD');
  v_publish_time := pg_catalog.to_char(now() at time zone 'Asia/Kuala_Lumpur','HH24:MI');
  select coalesce(max(sort_order)+1,0) into v_sort_order
  from public.qy_announcements
  where scope='game' and game_id=p_game_id;

  v_announcement_data := pg_catalog.jsonb_build_object(
    'category','新区',
    'title',v_title,
    'date',v_date,
    'publishTime',v_publish_time,
    'content',v_content,
    'pinned',coalesce(p_pinned,false),
    'bannerImages','[]'::jsonb,
    'serverName',v_server_name,
    'serverOpenAt',p_open_at,
    'serverScheduleEntry',v_schedule_entry
  );

  insert into public.qy_announcements(
    source_key,scope,game_id,category,title,date,publish_time,content,
    pinned,banner_images,sort_order,is_published,content_data
  ) values(
    v_source_key,'game',p_game_id,'新区',v_title,v_date,v_publish_time,v_content,
    coalesce(p_pinned,false),array[]::text[],v_sort_order,coalesce(p_is_published,true),v_announcement_data
  );

  insert into public.qy_admin_audit_logs(actor_id,action,entity_type,entity_id,old_data,new_data)
  values(
    v_actor,
    'publish_server_open',
    'qy_games',
    p_game_id,
    pg_catalog.jsonb_build_object('serverSchedule',v_old_schedule),
    pg_catalog.jsonb_build_object(
      'serverSchedule',v_new_schedule,
      'announcementSourceKey',v_source_key,
      'announcementTitle',v_title,
      'serverName',v_server_name,
      'opensAt',p_open_at,
      'announcementPublished',coalesce(p_is_published,true)
    )
  );

  return pg_catalog.jsonb_build_object(
    'game_id',p_game_id,
    'server',v_schedule_entry,
    'announcement_source_key',v_source_key,
    'announcement_published',coalesce(p_is_published,true)
  );
end;
$$;

revoke all on function public.qy_admin_publish_server_open(text,text,timestamptz,text,text,text,boolean,boolean) from public,anon;
grant execute on function public.qy_admin_publish_server_open(text,text,timestamptz,text,text,text,boolean,boolean) to authenticated;

commit;
