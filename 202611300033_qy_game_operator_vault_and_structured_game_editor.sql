-- 青衣游戏优化 2.0：游戏运营后台凭据库 + 结构化游戏资料编辑支持
-- 依赖现有 5A 内容表、管理员函数和审计表；不删除游戏资料、玩家资料或历史业务数据。
-- 安全：运营后台密码只进入 Supabase Vault；普通内容表和公开 JSON 不保存密码。

begin;

-- Supabase Vault 用于加密保存运营后台密码。若当前项目未提供该扩展，迁移会明确失败，不回退为明文存储。
create extension if not exists supabase_vault with schema vault;

do $$
begin
  if to_regprocedure('public.qy_is_admin()') is null then
    raise exception '缺少 public.qy_is_admin()；请先确认现有管理员基础已部署';
  end if;
  if to_regclass('public.qy_games') is null or to_regclass('public.qy_admin_audit_logs') is null then
    raise exception '缺少 qy_games 或 qy_admin_audit_logs；请先确认 5A 内容管理数据库已部署';
  end if;
  -- 当前项目实际 Vault API：create_secret 有 4 个参数（最后一个 key_id 可传 NULL），
  -- update_secret 有 5 个参数；Vault 没有 delete_secret(uuid) 函数，删除通过 vault.secrets 表完成。
  if to_regprocedure('vault.create_secret(text,text,text,uuid)') is null
     or to_regprocedure('vault.update_secret(uuid,text,text,text,uuid)') is null
     or to_regclass('vault.secrets') is null
     or to_regclass('vault.decrypted_secrets') is null then
    raise exception 'Supabase Vault API 不完整。需要 vault.create_secret(text,text,text,uuid)、vault.update_secret(uuid,text,text,text,uuid)、vault.secrets 和 vault.decrypted_secrets；不会使用明文密码作为替代。';
  end if;
end;
$$;

create table if not exists public.qy_game_operator_accounts (
  game_id text primary key references public.qy_games(id) on update cascade on delete cascade,
  login_url text not null default '',
  username text not null default '',
  notes text not null default '',
  password_secret_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

comment on table public.qy_game_operator_accounts is '仅青衣网站管理员可通过受保护 RPC 管理的游戏运营后台地址、账号、备注及 Vault 密码引用；绝不公开读取';
comment on column public.qy_game_operator_accounts.password_secret_id is '仅保存 Supabase Vault secret UUID，不保存密码明文';

create index if not exists qy_game_operator_accounts_updated_idx
  on public.qy_game_operator_accounts(updated_at desc);

alter table public.qy_game_operator_accounts enable row level security;
-- 不向 anon/authenticated 授予表级权限；前端只能调用下方管理员 RPC。
revoke all on table public.qy_game_operator_accounts from public, anon, authenticated;

-- 把原游戏 content_data.adminUrl 转移至专用管理员模板。冲突时保留已有管理员填写的 URL、账号、备注和密码引用。
insert into public.qy_game_operator_accounts(game_id, login_url)
select g.id, coalesce(nullif(pg_catalog.btrim(g.content_data->>'adminUrl'), ''), '')
from public.qy_games g
on conflict (game_id) do update
set login_url = case
  when coalesce(public.qy_game_operator_accounts.login_url, '') = ''
    then excluded.login_url
  else public.qy_game_operator_accounts.login_url
end;

-- 新增游戏时自动建立空的运营账号模板，保证模板始终列出全部游戏。
create or replace function public.qy_game_operator_sync_new_game()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.qy_game_operator_accounts(game_id, login_url)
  values(new.id, '')
  on conflict (game_id) do nothing;
  return new;
end;
$$;
revoke all on function public.qy_game_operator_sync_new_game() from public, anon, authenticated;
drop trigger if exists qy_game_operator_sync_new_game on public.qy_games;
create trigger qy_game_operator_sync_new_game
after insert on public.qy_games
for each row execute function public.qy_game_operator_sync_new_game();

-- 删除游戏时一并清除 Vault 中对应密码；不会把 secret 留成孤儿记录。
create or replace function public.qy_game_operator_cleanup_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.password_secret_id is not null then
    delete from vault.secrets where id = old.password_secret_id;
  end if;
  return old;
end;
$$;
revoke all on function public.qy_game_operator_cleanup_secret() from public, anon, authenticated;
drop trigger if exists qy_game_operator_cleanup_secret on public.qy_game_operator_accounts;
create trigger qy_game_operator_cleanup_secret
before delete on public.qy_game_operator_accounts
for each row execute function public.qy_game_operator_cleanup_secret();

-- 更新时间触发器复用 5A 已有函数。
drop trigger if exists qy_game_operator_touch_updated_at on public.qy_game_operator_accounts;
create trigger qy_game_operator_touch_updated_at
before update on public.qy_game_operator_accounts
for each row execute function public.qy_content_touch_updated_at();

-- 公开游戏 JSON 中不再保留运营后台 URL；该 URL 已转移到管理员专用模板。
update public.qy_games
set content_data = coalesce(content_data, '{}'::jsonb) - 'adminUrl'
where coalesce(content_data, '{}'::jsonb) ? 'adminUrl';

-- 管理员列表 RPC：只返回是否已有密码，不返回密码明文。
create or replace function public.qy_admin_list_game_operator_accounts()
returns table (
  game_id text,
  game_name text,
  avatar text,
  login_url text,
  username text,
  notes text,
  has_password boolean,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以查看游戏运营后台模板' using errcode = '42501';
  end if;
  return query
  select g.id,
         g.name,
         coalesce(g.content_data->>'avatar', ''),
         coalesce(a.login_url, ''),
         coalesce(a.username, ''),
         coalesce(a.notes, ''),
         a.password_secret_id is not null,
         coalesce(a.updated_at, g.updated_at)
  from public.qy_games g
  left join public.qy_game_operator_accounts a on a.game_id = g.id
  order by g.sort_order asc, g.name asc;
end;
$$;

-- 单款游戏详情 RPC：仅管理员主动打开单款账号编辑器时返回 Vault 解密密码。
create or replace function public.qy_admin_get_game_operator_account(p_game_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_game public.qy_games%rowtype;
  v_account public.qy_game_operator_accounts%rowtype;
  v_password text := '';
begin
  if auth.uid() is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以查看运营账号密码' using errcode = '42501';
  end if;
  select * into v_game from public.qy_games where id = p_game_id;
  if not found then raise exception '游戏不存在' using errcode = 'P0002'; end if;
  select * into v_account from public.qy_game_operator_accounts where game_id = p_game_id;
  if not found then
    insert into public.qy_game_operator_accounts(game_id, login_url)
    values(p_game_id, '')
    on conflict (game_id) do nothing;
    select * into v_account from public.qy_game_operator_accounts where game_id = p_game_id;
  end if;
  if v_account.password_secret_id is not null then
    select ds.decrypted_secret into v_password
    from vault.decrypted_secrets ds
    where ds.id = v_account.password_secret_id;
  end if;
  return pg_catalog.jsonb_build_object(
    'game_id', v_game.id,
    'game_name', v_game.name,
    'avatar', coalesce(v_game.content_data->>'avatar', ''),
    'login_url', coalesce(v_account.login_url, ''),
    'username', coalesce(v_account.username, ''),
    'notes', coalesce(v_account.notes, ''),
    'has_password', v_account.password_secret_id is not null,
    'password', coalesce(v_password, ''),
    'updated_at', v_account.updated_at
  );
end;
$$;

-- 保存账号资料。密码为空表示不修改；p_clear_password=true 才会清除密码。
-- 审计日志只记录 URL、账号、备注及 has_password，不记录密码或 Vault secret UUID。
create or replace function public.qy_admin_save_game_operator_account(
  p_game_id text,
  p_login_url text default '',
  p_username text default '',
  p_password text default null,
  p_notes text default '',
  p_clear_password boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_old public.qy_game_operator_accounts%rowtype;
  v_secret_id uuid;
  v_login_url text := pg_catalog.btrim(coalesce(p_login_url, ''));
  v_username text := pg_catalog.btrim(coalesce(p_username, ''));
  v_notes text := pg_catalog.btrim(coalesce(p_notes, ''));
  v_password text := coalesce(p_password, '');
begin
  if v_actor is null or not public.qy_is_admin() then
    raise exception '仅青衣网站管理员可以修改运营账号资料' using errcode = '42501';
  end if;
  if not exists(select 1 from public.qy_games where id = p_game_id) then
    raise exception '游戏不存在' using errcode = 'P0002';
  end if;
  if v_login_url <> '' and v_login_url !~* '^https?://' then
    raise exception '后台登录地址必须以 http:// 或 https:// 开头' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_username) > 180 then
    raise exception '后台账号不能超过180个字符' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_notes) > 4000 then
    raise exception '运营备注不能超过4000个字符' using errcode = '22023';
  end if;
  if pg_catalog.char_length(v_password) > 2048 then
    raise exception '后台密码不能超过2048个字符' using errcode = '22023';
  end if;
  if coalesce(p_clear_password, false) and v_password <> '' then
    raise exception '清除密码与设置新密码不能同时进行' using errcode = '22023';
  end if;

  select * into v_old
  from public.qy_game_operator_accounts
  where game_id = p_game_id
  for update;
  if not found then
    insert into public.qy_game_operator_accounts(game_id, login_url)
    values(p_game_id, '')
    on conflict (game_id) do nothing;
    select * into v_old from public.qy_game_operator_accounts where game_id = p_game_id for update;
  end if;

  v_secret_id := v_old.password_secret_id;
  if coalesce(p_clear_password, false) then
    -- Vault 当前没有 delete_secret(uuid) 函数；从受保护的 vault.secrets 表删除密文。
    if v_secret_id is not null then
      delete from vault.secrets where id = v_secret_id;
    end if;
    v_secret_id := null;
  elsif v_password <> '' then
    if v_secret_id is not null then
      -- 已有密钥时原位更新，避免先删后建产生孤儿引用或重复 secret。
      perform vault.update_secret(
        v_secret_id,
        v_password,
        'qy-game-operator-' || p_game_id,
        '青衣游戏管理员专用：' || p_game_id || ' 运营后台登录密码',
        null
      );
    else
      v_secret_id := vault.create_secret(
        v_password,
        'qy-game-operator-' || p_game_id,
        '青衣游戏管理员专用：' || p_game_id || ' 运营后台登录密码',
        null
      );
    end if;
    if v_secret_id is null then
      raise exception 'Supabase Vault 未能创建运营后台密码密钥' using errcode = 'P0001';
    end if;
  end if;

  update public.qy_game_operator_accounts
  set login_url = v_login_url,
      username = v_username,
      notes = v_notes,
      password_secret_id = v_secret_id,
      updated_by = v_actor
  where game_id = p_game_id;

  insert into public.qy_admin_audit_logs(actor_id, action, entity_type, entity_id, old_data, new_data)
  values(
    v_actor,
    'game_operator_credentials_update',
    'qy_game_operator_accounts',
    p_game_id,
    pg_catalog.jsonb_build_object(
      'login_url', v_old.login_url,
      'username', v_old.username,
      'notes', v_old.notes,
      'has_password', v_old.password_secret_id is not null
    ),
    pg_catalog.jsonb_build_object(
      'login_url', v_login_url,
      'username', v_username,
      'notes', v_notes,
      'has_password', v_secret_id is not null
    )
  );

  return pg_catalog.jsonb_build_object(
    'game_id', p_game_id,
    'saved', true,
    'has_password', v_secret_id is not null
  );
end;
$$;

revoke all on function public.qy_admin_list_game_operator_accounts() from public, anon;
revoke all on function public.qy_admin_get_game_operator_account(text) from public, anon;
revoke all on function public.qy_admin_save_game_operator_account(text,text,text,text,text,boolean) from public, anon;
grant execute on function public.qy_admin_list_game_operator_accounts() to authenticated;
grant execute on function public.qy_admin_get_game_operator_account(text) to authenticated;
grant execute on function public.qy_admin_save_game_operator_account(text,text,text,text,text,boolean) to authenticated;

commit;
