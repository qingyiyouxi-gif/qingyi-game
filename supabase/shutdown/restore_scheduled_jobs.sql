-- 仅在决定恢复青衣游戏自动运营任务时执行。
-- 本脚本只重建 cron 任务，不会重新开放网站前端或修改玩家数据。

begin;
do $$
declare
  v_job_id bigint;
begin
  if pg_catalog.to_regclass('cron.job') is null then
    raise exception 'pg_cron is unavailable; enable the extension before restoring scheduled jobs.';
  end if;

  if pg_catalog.to_regprocedure('public.qy_process_due_public_releases()') is not null
     and not exists (select 1 from cron.job where jobname='qy-auto-public-release') then
    v_job_id := cron.schedule(
      'qy-auto-public-release',
      '* * * * *',
      'select public.qy_process_due_public_releases();'
    );
  end if;

  if pg_catalog.to_regprocedure('public.qy_cleanup_expired_announcements()') is not null
     and not exists (select 1 from cron.job where jobname='qy-clean-expired-announcements') then
    v_job_id := cron.schedule(
      'qy-clean-expired-announcements',
      '*/5 * * * *',
      'select public.qy_cleanup_expired_announcements();'
    );
  end if;
end;
$$;
commit;
