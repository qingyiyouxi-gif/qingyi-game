-- 青衣游戏 2026-12-02：修正批量导入游戏被统一误标为“新”的问题。
-- qy_games.created_at 是记录写入时间；批量导入时不能代表每款游戏真实首次上架时间。
-- 首次公开发布时间只使用 published_at；新建/草稿首次发布仍由迁移 045 的触发器记录。

begin;

do $preflight$
begin
  if to_regclass('public.qy_games') is null then
    raise exception '缺少 public.qy_games；请先部署内容管理基础迁移';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='qy_games' and column_name='published_at'
  ) then
    raise exception '缺少 qy_games.published_at；请先部署迁移 045';
  end if;
end;
$preflight$;

-- 仅修复网站初始资料种子迁移 012–015 写入的 games01–games15。
-- 这些历史行在迁移 045 增加 published_at 时由 created_at 回填；created_at
-- 只是种子导入时间，并非每款游戏真实上架时间。只清理 published_at=created_at
-- 的行，避免覆盖此后由管理员重新发布时记录的真实首次公开时间。
update public.qy_games g
set published_at = null
where g.id::text = any(array[
  'games01','games02','games03','games04','games05',
  'games06','games07','games08','games09','games10',
  'games11','games12','games13','games14','games15'
]::text[])
  and g.is_published = true
  and g.published_at is not null
  and g.created_at is not null
  and g.published_at = g.created_at;

comment on column public.qy_games.published_at is
  '首次公开发布时间；历史批量导入但无法确认真实上架日期的记录可为空。前台“新”标签仅依据此字段近72小时判断，禁止回退 created_at。';

commit;
