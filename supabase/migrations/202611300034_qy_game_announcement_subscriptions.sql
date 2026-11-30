-- 青衣游戏 7D：玩家订阅单款游戏公告，并在新公告发布/更新时生成个人通知。
-- 依赖 010 内容管理表、029 持久化通知、031 通知偏好以及既有 qy_profiles。
-- 不修改旧通知表结构；通知通过 031 的内部写入器，遵循玩家 system_enabled 偏好。

begin;

do $check$
begin
  if to_regclass('public.qy_profiles') is null
     or to_regclass('public.qy_games') is null
     or to_regclass('public.qy_announcements') is null
     or to_regclass('public.qy_notifications') is null then
    raise exception '缺少玩家、游戏、公告或通知基础表；请先确认 010、029 已成功执行';
  end if;
  if to_regprocedure('public.qy_notifications_insert_internal(uuid,text,text,text,text,uuid,text,text,text,jsonb,text)') is null then
    raise exception '缺少通知内部写入函数；请先确认 031 通知偏好迁移已成功执行';
  end if;
end;
$check$;

create table if not exists public.qy_game_notification_subscriptions (
  user_id uuid not null references public.qy_profiles(id) on delete cascade,
  game_id text not null references public.qy_games(id) on update cascade on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, game_id)
);

create index if not exists qy_game_notification_subscriptions_game_idx
  on public.qy_game_notification_subscriptions(game_id, user_id);

alter table public.qy_game_notification_subscriptions enable row level security;
revoke all on public.qy_game_notification_subscriptions from public, anon, authenticated;

comment on table public.qy_game_notification_subscriptions is
  '玩家订阅的游戏公告列表；客户端只能通过本人身份校验的安全 RPC 读取和修改。';

create or replace function public.qy_game_notification_subscription_status(p_game_id text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_game_id text := pg_catalog.btrim(coalesce(p_game_id, ''));
begin
  if v_uid is null then
    raise exception '请先登录后订阅游戏通知' using errcode = '42501';
  end if;
  if v_game_id = '' then
    raise exception '游戏编号不能为空' using errcode = '22023';
  end if;

  return exists (
    select 1
    from public.qy_game_notification_subscriptions s
    where s.user_id = v_uid and s.game_id = v_game_id
  );
end;
$fn$;

create or replace function public.qy_game_notification_set_subscription(
  p_game_id text,
  p_subscribed boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_uid uuid := auth.uid();
  v_game_id text := pg_catalog.btrim(coalesce(p_game_id, ''));
begin
  if v_uid is null then
    raise exception '请先登录后订阅游戏通知' using errcode = '42501';
  end if;
  if v_game_id = '' then
    raise exception '游戏编号不能为空' using errcode = '22023';
  end if;
  if p_subscribed is null then
    raise exception '订阅状态不能为空' using errcode = '22023';
  end if;

  if p_subscribed then
    if not exists (
      select 1 from public.qy_games g
      where g.id = v_game_id and g.is_published = true
    ) then
      raise exception '该游戏暂不可订阅' using errcode = '22023';
    end if;

    insert into public.qy_game_notification_subscriptions(user_id, game_id)
    values (v_uid, v_game_id)
    on conflict (user_id, game_id) do nothing;
    return true;
  end if;

  delete from public.qy_game_notification_subscriptions s
  where s.user_id = v_uid and s.game_id = v_game_id;
  return false;
end;
$fn$;

revoke all on function public.qy_game_notification_subscription_status(text) from public, anon;
revoke all on function public.qy_game_notification_set_subscription(text, boolean) from public, anon;
grant execute on function public.qy_game_notification_subscription_status(text) to authenticated;
grant execute on function public.qy_game_notification_set_subscription(text, boolean) to authenticated;

-- 已发布的游戏公告首次插入、从未发布转为发布，或公告正文/标题/分类等内容发生更新时，
-- 向订阅该游戏的玩家各生成一条 system 类别通知。非游戏公告、未发布公告不会推送。
create or replace function public.qy_notify_game_announcement_subscribers()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_game_name text;
  v_game_published boolean;
  v_recipient_id uuid;
  v_event_stamp text;
  v_dedupe_key text;
  v_notification_title text;
  v_notification_body text;
begin
  if new.scope <> 'game' or new.game_id is null or new.is_published is not true then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.is_published is true
     and old.scope is not distinct from new.scope
     and old.game_id is not distinct from new.game_id
     and old.category is not distinct from new.category
     and old.title is not distinct from new.title
     and old.date is not distinct from new.date
     and old.publish_time is not distinct from new.publish_time
     and old.content is not distinct from new.content
     and old.banner_images is not distinct from new.banner_images then
    return new;
  end if;

  select g.name, g.is_published
    into v_game_name, v_game_published
  from public.qy_games g
  where g.id = new.game_id;

  if not found or v_game_published is not true then
    return new;
  end if;

  v_event_stamp := coalesce(new.updated_at, new.created_at, pg_catalog.now())::text;
  v_notification_title := v_game_name || '：' || new.title;
  v_notification_body := coalesce(nullif(pg_catalog.btrim(new.category), ''), '游戏公告')
    || ' · ' || pg_catalog.left(coalesce(nullif(pg_catalog.btrim(new.content), ''), '点击查看详情。'), 900);

  for v_recipient_id in
    select s.user_id
    from public.qy_game_notification_subscriptions s
    where s.game_id = new.game_id
  loop
    v_dedupe_key := 'game-announcement:'
      || pg_catalog.md5(new.source_key || ':' || v_event_stamp)
      || ':' || v_recipient_id::text;

    perform public.qy_notifications_insert_internal(
      v_recipient_id,
      'game_announcement',
      'system',
      v_notification_title,
      v_notification_body,
      null,
      '#game/' || new.game_id,
      'game_announcement',
      new.source_key,
      pg_catalog.jsonb_build_object(
        'game_id', new.game_id,
        'game_name', v_game_name,
        'announcement_source_key', new.source_key,
        'announcement_category', new.category
      ),
      v_dedupe_key
    );
  end loop;

  return new;
end;
$fn$;

revoke all on function public.qy_notify_game_announcement_subscribers() from public, anon, authenticated;
drop trigger if exists qy_announcements_notify_game_subscribers on public.qy_announcements;
create trigger qy_announcements_notify_game_subscribers
after insert or update on public.qy_announcements
for each row execute function public.qy_notify_game_announcement_subscribers();

comment on function public.qy_game_notification_subscription_status(text) is
  '返回当前登录玩家是否订阅指定游戏的公告通知。';
comment on function public.qy_game_notification_set_subscription(text, boolean) is
  '由当前登录玩家订阅或取消订阅指定游戏公告通知。';
comment on function public.qy_notify_game_announcement_subscribers() is
  '公告发布或实质内容更新后，向该游戏订阅者生成持久化个人通知；通知写入受系统通知偏好控制。';

commit;
