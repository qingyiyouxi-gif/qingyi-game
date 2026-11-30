-- QingYi Game: restore the player game-rating upsert support and query index.
-- Depends on the pre-existing public.game_reviews table used by earlier versions,
-- community moderation, analytics, and growth tasks. No review rows are deleted or rewritten.

begin;

do $$
declare
  v_has_unique boolean;
begin
  if to_regclass('public.game_reviews') is null then
    raise exception 'Missing public.game_reviews. This table is part of the pre-existing site schema; do not create an empty replacement. Restore/verify the original table first.';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='game_reviews' and column_name='game_id'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='game_reviews' and column_name='user_id'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='game_reviews' and column_name='created_at'
  ) then
    raise exception 'public.game_reviews is missing required game_id/user_id/created_at columns. No schema was changed.';
  end if;

  select exists (
    select 1
    from pg_catalog.pg_index i
    where i.indrelid='public.game_reviews'::regclass
      and i.indisunique
      and i.indpred is null
      and i.indnkeyatts=2
      and pg_catalog.pg_get_indexdef(i.indexrelid) like '%(game_id, user_id)%'
  ) into v_has_unique;

  if not v_has_unique then
    if exists (
      select 1
      from public.game_reviews
      where user_id is not null
      group by game_id,user_id
      having count(*)>1
    ) then
      raise exception 'game_reviews contains duplicate non-null (game_id,user_id) rows. No rows were deleted; review duplicates must be inspected and reconciled manually before enabling rating edits.';
    end if;

    create unique index if not exists game_reviews_game_user_unique_idx
      on public.game_reviews(game_id,user_id);
  end if;

  create index if not exists game_reviews_game_created_at_idx
    on public.game_reviews(game_id,created_at desc);
end;
$$;

commit;
