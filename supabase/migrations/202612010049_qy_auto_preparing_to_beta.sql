-- QingYi Game: automatic preparing -> beta transition.
-- Extends the existing 041 scheduled processor; it does not create another cron job.
-- Dependencies: 010 (games/announcements) and 041 (public-release parser + pg_cron job).
-- The existing qy-auto-public-release job continues calling qy_process_due_public_releases().

begin;

do $$
begin
  if to_regclass('public.qy_games') is null or to_regclass('public.qy_announcements') is null then
    raise exception 'Missing qy_games/qy_announcements; verify migration 010 has already been applied.';
  end if;
  if to_regprocedure('public.qy_parse_public_release_at(text,text,text,jsonb)') is null
     or to_regprocedure('public.qy_process_due_public_releases()') is null then
    raise exception 'Migration 041 is required before 049. Do not rerun earlier migrations.';
  end if;
  if to_regclass('cron.job') is null then
    raise exception 'cron.job is unavailable. Verify that migration 041 and pg_cron were deployed.';
  end if;
  if not exists (select 1 from cron.job where jobname='qy-auto-public-release') then
    raise exception 'The qy-auto-public-release pg_cron job from migration 041 is missing. Verify 041 deployment before continuing.';
  end if;
end;
$$;

create or replace function public.qy_parse_beta_start_at(
  p_announcement_date text,
  p_title text,
  p_content text,
  p_content_data jsonb
)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
declare
  v_structured text;
  v_text text := pg_catalog.translate(
    coalesce(p_title,'') || E'\n' || coalesce(p_content,''),
    '０１２３４５６７８９',
    '0123456789'
  );
  v_match text[];
  v_year integer;
  v_month integer;
  v_day integer;
  v_hour integer;
  v_minute integer;
  v_announcement_month integer;
  v_date date;
begin
  v_structured := nullif(pg_catalog.btrim(coalesce(
    p_content_data->>'betaStartAt',
    p_content_data->>'beta_start_at',
    p_content_data->>'internalTestAt',
    p_content_data->>'internal_test_at',
    p_content_data->>'betaOpenAt',
    p_content_data->>'beta_open_at'
  )), '');

  if v_structured is not null then
    begin
      if v_structured ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9]{2}:[0-9]{2}(:[0-9]{2})?$' then
        return (pg_catalog.replace(v_structured,' ','T') || '+08:00')::timestamptz;
      end if;
      return v_structured::timestamptz;
    exception when others then
      -- Ignore an invalid structured timestamp and continue to explicit text parsing.
      null;
    end;
  end if;

  -- Full date + time: 2026年12月1日 10:00 or 2026-12-01 10:00.
  v_match := pg_catalog.regexp_match(
    v_text,
    '((?:19|20)[0-9]{2})[年/.-]([0-9]{1,2})[月/.-]([0-9]{1,2})日?[^0-9]{0,20}([0-9]{1,2}):([0-9]{2})'
  );

  if v_match is not null then
    v_year := v_match[1]::integer;
    v_month := v_match[2]::integer;
    v_day := v_match[3]::integer;
    v_hour := v_match[4]::integer;
    v_minute := v_match[5]::integer;
  else
    -- Month/day + time: 12月1日 10:00. The announcement date supplies the year.
    v_match := pg_catalog.regexp_match(
      v_text,
      '([0-9]{1,2})月([0-9]{1,2})日[^0-9]{0,20}([0-9]{1,2}):([0-9]{2})'
    );
    if v_match is null then
      return null;
    end if;

    v_month := v_match[1]::integer;
    v_day := v_match[2]::integer;
    v_hour := v_match[3]::integer;
    v_minute := v_match[4]::integer;

    v_match := pg_catalog.regexp_match(
      coalesce(p_announcement_date,''),
      '((?:19|20)[0-9]{2})[年/.-]([0-9]{1,2})'
    );
    if v_match is not null then
      v_year := v_match[1]::integer;
      v_announcement_month := v_match[2]::integer;
      if v_month < v_announcement_month then
        v_year := v_year + 1;
      end if;
    else
      v_year := extract(year from (pg_catalog.now() at time zone 'Asia/Shanghai'))::integer;
    end if;
  end if;

  if v_month < 1 or v_month > 12
     or v_hour < 0 or v_hour > 23
     or v_minute < 0 or v_minute > 59 then
    return null;
  end if;

  begin
    v_date := pg_catalog.make_date(v_year,v_month,v_day);
  exception when others then
    return null;
  end;

  return pg_catalog.make_timestamptz(
    extract(year from v_date)::integer,
    extract(month from v_date)::integer,
    extract(day from v_date)::integer,
    v_hour,
    v_minute,
    0,
    'Asia/Shanghai'
  );
end;
$$;

comment on function public.qy_parse_beta_start_at(text,text,text,jsonb) is
  'Parses explicit internal-test start timestamps for preparing-to-beta transitions; all local text dates use Asia/Shanghai (UTC+8).';
revoke all on function public.qy_parse_beta_start_at(text,text,text,jsonb) from public, anon, authenticated;

-- Keep the original function name so the existing 041 pg_cron job automatically
-- gains the new preparing -> beta stage while preserving beta -> public behavior.
create or replace function public.qy_process_due_public_releases()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_game record;
  v_count integer := 0;
  v_now timestamptz := pg_catalog.now();
  v_local timestamp without time zone;
  v_date text;
  v_time text;
  v_source_key text;
begin
  -- Stage 1: preparing -> beta when a published internal-test announcement is due.
  for v_game in
    select
      g.id,
      g.name,
      a.source_key as announcement_source_key,
      a.title as source_announcement_title,
      a.category as source_announcement_category,
      a.date as source_announcement_date,
      a.content as source_announcement_content,
      a.content_data as source_announcement_data,
      public.qy_parse_beta_start_at(a.date,a.title,a.content,a.content_data) as beta_start_at
    from public.qy_games g
    join lateral (
      select a.*
      from public.qy_announcements a
      where a.scope = 'game'
        and a.game_id = g.id
        and a.is_published = true
        and (
          coalesce(a.category,'') ~* '内测'
          or coalesce(a.title,'') ~* '内测时间|内测日期|开放内测|开始内测|内测开启|内测开服|内测公告'
          or coalesce(a.content,'') ~* '内测时间|内测日期|开放内测|正式开启内测|内测开启|将于.{0,40}内测'
          or coalesce(a.content_data,'{}'::jsonb) ?| array[
            'betaStartAt','beta_start_at','internalTestAt','internal_test_at','betaOpenAt','beta_open_at'
          ]
        )
        and public.qy_parse_beta_start_at(a.date,a.title,a.content,a.content_data) is not null
      order by a.updated_at desc, a.created_at desc, a.source_key desc
      limit 1
    ) a on true
    where g.is_published = true
      and lower(coalesce(g.status,'')) = 'preparing'
  loop
    if v_game.beta_start_at is null or v_game.beta_start_at > v_now then
      continue;
    end if;

    update public.qy_games
    set status = 'beta',
        status_label = '内测中',
        content_data = coalesce(content_data,'{}'::jsonb) || jsonb_build_object(
          'betaStartAutomation', jsonb_build_object(
            'processedAt', v_now,
            'scheduledAt', v_game.beta_start_at,
            'sourceAnnouncementKey', v_game.announcement_source_key
          )
        ),
        updated_at = v_now
    where id = v_game.id
      and lower(coalesce(status,'')) = 'preparing';

    if not found then
      continue;
    end if;

    v_local := v_now at time zone 'Asia/Shanghai';
    v_date := pg_catalog.to_char(v_local,'YYYY-MM-DD');
    v_time := pg_catalog.to_char(v_local,'HH24:MI');
    v_source_key := 'qy-auto-beta-start:' || v_game.id || ':' ||
      pg_catalog.to_char(v_game.beta_start_at at time zone 'Asia/Shanghai','YYYYMMDDHH24MI');

    insert into public.qy_announcements(
      source_key,scope,game_id,category,title,date,publish_time,content,
      pinned,banner_images,sort_order,is_published,content_data
    )
    values(
      v_source_key,
      'game',
      v_game.id,
      '内测',
      '🎮 内测正式开启｜' || v_game.name || '现已开放内测',
      v_date,
      v_time,
      '好消息！' || v_game.name || '已按计划正式开启内测。欢迎各位玩家进入游戏体验，并向我们反馈测试期间的问题与建议。感谢大家的支持！',
      false,
      '{}',
      0,
      true,
      jsonb_build_object(
        'autoType','beta-start',
        'sourceAnnouncementKey',v_game.announcement_source_key,
        'scheduledAt',v_game.beta_start_at,
        'processedAt',v_now
      )
    )
    on conflict (source_key) do nothing;

    v_count := v_count + 1;
  end loop;

  -- Stage 2: preserve the existing beta -> public behavior from migration 041.
  for v_game in
    select
      g.id,
      g.name,
      g.status,
      a.source_key as announcement_source_key,
      a.title as source_announcement_title,
      a.category as source_announcement_category,
      a.date as source_announcement_date,
      a.content as source_announcement_content,
      a.content_data as source_announcement_data,
      public.qy_parse_public_release_at(a.date,a.title,a.content,a.content_data) as public_release_at
    from public.qy_games g
    join lateral (
      select a.*
      from public.qy_announcements a
      where a.scope = 'game'
        and a.game_id = g.id
        and a.is_published = true
        and (
          coalesce(a.category,'') ~* '公测'
          or coalesce(a.title,'') ~* '公测'
          or coalesce(a.content,'') ~* '公测时间|公测日期|正式公测'
          or coalesce(a.content_data,'{}'::jsonb) ?| array[
            'publicReleaseAt','public_release_at','betaPublicAt','beta_public_at','publicTestAt','public_test_at'
          ]
        )
        and public.qy_parse_public_release_at(a.date,a.title,a.content,a.content_data) is not null
      order by a.updated_at desc, a.created_at desc, a.source_key desc
      limit 1
    ) a on true
    where g.is_published = true
      and lower(coalesce(g.status,'')) in ('beta','testing','internal_test')
  loop
    if v_game.public_release_at is null or v_game.public_release_at > v_now then
      continue;
    end if;

    update public.qy_games
    set status = 'public',
        status_label = '已公测',
        content_data = coalesce(content_data,'{}'::jsonb) || jsonb_build_object(
          'publicReleaseAutomation', jsonb_build_object(
            'processedAt', v_now,
            'scheduledAt', v_game.public_release_at,
            'sourceAnnouncementKey', v_game.announcement_source_key
          )
        ),
        updated_at = v_now
    where id = v_game.id
      and lower(coalesce(status,'')) in ('beta','testing','internal_test');

    if not found then
      continue;
    end if;

    v_local := v_now at time zone 'Asia/Shanghai';
    v_date := pg_catalog.to_char(v_local,'YYYY-MM-DD');
    v_time := pg_catalog.to_char(v_local,'HH24:MI');
    v_source_key := 'qy-auto-public-release:' || v_game.id || ':' ||
      pg_catalog.to_char(v_game.public_release_at at time zone 'Asia/Shanghai','YYYYMMDDHH24MI');

    insert into public.qy_announcements(
      source_key,scope,game_id,category,title,date,publish_time,content,
      pinned,banner_images,sort_order,is_published,content_data
    )
    values(
      v_source_key,
      'game',
      v_game.id,
      '公测',
      '🎉 正式公测开启｜' || v_game.name || '现已开放公测',
      v_date,
      v_time,
      '好消息！' || v_game.name || '已按计划正式开启公测。感谢各位玩家一直以来的关注与支持，欢迎进入游戏体验正式公测内容。',
      false,
      '{}',
      0,
      true,
      jsonb_build_object(
        'autoType','public-release',
        'sourceAnnouncementKey',v_game.announcement_source_key,
        'scheduledAt',v_game.public_release_at,
        'processedAt',v_now
      )
    )
    on conflict (source_key) do nothing;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.qy_process_due_public_releases() from public, anon, authenticated;
comment on function public.qy_process_due_public_releases() is
  'Minute cron processor for preparing->beta via internal-test announcements and beta->public via public-release announcements. Each transition is idempotent and writes one game-specific announcement.';

commit;
