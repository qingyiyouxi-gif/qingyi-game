-- 青衣游戏：补齐玩家头像敏感字段保护触发器
-- 023 已定义 qy_guard_profile_sensitive_fields()，但未绑定到 qy_profiles。
-- 本迁移只补齐触发器，不改写玩家资料或头像申请记录。

begin;

do $preflight$
begin
  if to_regclass('public.qy_profiles') is null then
    raise exception '缺少 public.qy_profiles；请先确认基础账号资料迁移已部署';
  end if;
  if to_regprocedure('public.qy_guard_profile_sensitive_fields()') is null then
    raise exception '缺少 qy_guard_profile_sensitive_fields()；请先确认迁移 023 已成功部署';
  end if;
  if to_regprocedure('public.qy_is_admin()') is null then
    raise exception '缺少 qy_is_admin()；请先确认管理员权限基础已部署';
  end if;
end;
$preflight$;

-- 重建同名触发器使迁移可安全重复核验；不会修改现有资料行。
drop trigger if exists qy_profiles_guard_sensitive_fields on public.qy_profiles;
create trigger qy_profiles_guard_sensitive_fields
before update on public.qy_profiles
for each row
execute function public.qy_guard_profile_sensitive_fields();

commit;
