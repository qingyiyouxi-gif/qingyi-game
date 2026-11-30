-- QingYi Game: order redeem codes by their actual publication timestamp.
-- Existing published rows are backfilled with created_at to preserve their historical sequence.
-- Hiding a code clears published_at; publishing it again assigns a new timestamp.
begin;

do $$
begin
  if pg_catalog.to_regclass('public.qy_redeem_codes') is null then
    raise exception '缺少 public.qy_redeem_codes。请先确认内容管理基础迁移 010 已在当前数据库执行。';
  end if;
end;
$$;

alter table public.qy_redeem_codes
  add column if not exists published_at timestamptz;

-- Preserve the best available historical ordering for rows that are already published.
update public.qy_redeem_codes
set published_at = created_at
where is_published = true
  and published_at is null;

update public.qy_redeem_codes
set published_at = null
where is_published = false
  and published_at is not null;

create or replace function public.qy_redeem_codes_set_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.is_published then
      new.published_at := coalesce(new.published_at, pg_catalog.now());
    else
      new.published_at := null;
    end if;
    return new;
  end if;

  if new.is_published = false then
    new.published_at := null;
  elsif old.is_published = false and new.is_published = true then
    new.published_at := pg_catalog.now();
  elsif new.published_at is null then
    new.published_at := coalesce(old.published_at, new.created_at, pg_catalog.now());
  end if;

  return new;
end;
$$;

revoke all on function public.qy_redeem_codes_set_published_at() from public, anon, authenticated;

drop trigger if exists qy_redeem_codes_set_published_at on public.qy_redeem_codes;
create trigger qy_redeem_codes_set_published_at
before insert or update of is_published, published_at
on public.qy_redeem_codes
for each row
execute function public.qy_redeem_codes_set_published_at();

create index if not exists qy_redeem_codes_publish_order_idx
  on public.qy_redeem_codes(game_id, published_at asc, id asc)
  where is_published = true;

comment on column public.qy_redeem_codes.published_at is
  '当前一次发布的时间；前台和管理后台按发布时间升序展示。隐藏后清空，重新发布时写入新的发布时间。';

commit;
