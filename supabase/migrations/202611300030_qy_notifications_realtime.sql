-- 青衣游戏 7B：将个人通知表加入 Supabase Realtime publication。
-- 依赖 029 已创建 qy_notifications，并授予 authenticated SELECT + owner-only RLS。
-- 不新增表、不改动通知内容、不改变 7A 的通知触发器和 RPC。

begin;

do $migration$
begin
  if to_regclass('public.qy_notifications') is null then
    raise exception '缺少 public.qy_notifications；请先成功执行 202611300029_qy_notifications_growth_link.sql';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_publication
    where pubname = 'supabase_realtime'
  ) then
    raise exception '找不到 supabase_realtime publication。请先在 Supabase Dashboard 的 Database > Replication 中启用 Realtime，再执行本迁移。';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'qy_notifications'
  ) then
    execute 'alter publication supabase_realtime add table public.qy_notifications';
  end if;
end;
$migration$;

comment on table public.qy_notifications is
  '青衣游戏玩家持久化通知；启用 Supabase Realtime INSERT 订阅，客户端仍受 owner-only RLS 限制。';

commit;
