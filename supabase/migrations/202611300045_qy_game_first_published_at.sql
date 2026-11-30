-- 青衣游戏 2026-11-30：记录游戏首次公开上架时间，供游戏大厅近三天“新”标签使用。
-- 历史已发布游戏以 created_at 回填；草稿首次发布时记录真实发布时间。

begin;

do $$
begin
  if to_regclass('public.qy_games') is null then
    raise exception '缺少 public.qy_games；请先确认内容管理基础迁移 010 已部署';
  end if;
end;
$$;

alter table public.qy_games add column if not exists published_at timestamptz;
update public.qy_games
set published_at = created_at
where is_published = true and published_at is null;

create or replace function public.qy_games_set_first_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.is_published is true and new.published_at is null then
      new.published_at := pg_catalog.now();
    end if;
  elsif new.is_published is true and coalesce(old.is_published,false) is false and new.published_at is null then
    new.published_at := pg_catalog.now();
  end if;
  return new;
end;
$$;

drop trigger if exists qy_games_first_published_at on public.qy_games;
create trigger qy_games_first_published_at
before insert or update of is_published on public.qy_games
for each row execute function public.qy_games_set_first_published_at();

create index if not exists qy_games_published_at_recent_idx
  on public.qy_games(published_at desc)
  where is_published = true;

commit;
