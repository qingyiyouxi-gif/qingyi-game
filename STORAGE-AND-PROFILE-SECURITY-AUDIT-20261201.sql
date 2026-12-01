-- 只读核验脚本：请在 Supabase SQL Editor 单独执行，不会修改任何资料。

-- 1. 核实 qy_profiles 头像/敏感字段保护触发器是否已绑定且启用。
select
  c.relname as table_name,
  t.tgname as trigger_name,
  pg_catalog.pg_get_triggerdef(t.oid) as trigger_definition,
  not t.tgisdisabled as is_enabled,
  p.proname as trigger_function
from pg_catalog.pg_trigger t
join pg_catalog.pg_class c on c.oid=t.tgrelid
join pg_catalog.pg_namespace n on n.oid=c.relnamespace
join pg_catalog.pg_proc p on p.oid=t.tgfoid
where n.nspname='public'
  and c.relname='qy_profiles'
  and not t.tgisinternal
  and p.proname='qy_guard_profile_sensitive_fields';

-- 2. 列出项目中的全部 Storage Bucket（不要只检查已知桶名）。
select id,name,public,file_size_limit,allowed_mime_types
from storage.buckets
order by id;

-- 3. 列出 storage.objects 的全部 RLS Policy。
-- 不按 policy 文本筛选，避免策略通过 helper function 间接引用 bucket 而被漏掉。
select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
from pg_catalog.pg_policies
where schemaname='storage'
  and tablename='objects'
order by policyname;

-- 4. 统计所有 Bucket 的对象数量；只返回计数，不读取文件内容。
select bucket_id,count(*) as object_count
from storage.objects
group by bucket_id
order by bucket_id;
