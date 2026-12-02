-- 青衣游戏停运：停止数据库自动运营任务。
-- 建议在完成最终数据库备份后执行。不会删除任何业务数据。
-- 停止：自动开放新区/公测处理器、过期公告清理器。

begin;
do $$
declare
  v_job record;
begin
  if pg_catalog.to_regclass('cron.job') is null then
    raise notice 'pg_cron is unavailable; there are no accessible scheduled jobs to stop.';
    return;
  end if;

  for v_job in
    select jobid
    from cron.job
    where jobname in ('qy-auto-public-release', 'qy-clean-expired-announcements')
  loop
    perform cron.unschedule(v_job.jobid);
  end loop;
end;
$$;
commit;

-- 核验：应当返回 0 行。
select jobid, jobname, schedule, command
from cron.job
where jobname in ('qy-auto-public-release', 'qy-clean-expired-announcements');
