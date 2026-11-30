-- QingYi Game 6A update: pending shop point prices.
-- Dependencies: existing migrations 025 (qy_shop_products) and 026 (qy_shop_orders).
-- This migration never changes historical orders, player balances, or product prices.

begin;

do $$
begin
  if to_regclass('public.qy_shop_products') is null then
    raise exception 'Missing public.qy_shop_products; verify migration 025 has already been applied. Do not rerun earlier migrations.';
  end if;
  if to_regclass('public.qy_shop_orders') is null then
    raise exception 'Missing public.qy_shop_orders; verify migration 026 has already been applied. Do not rerun earlier migrations.';
  end if;
end;
$$;

alter table public.qy_shop_products
  add column if not exists is_price_pending boolean not null default false;

comment on column public.qy_shop_products.is_price_pending is
  'When true, the item is displayed as 敬请期待 and cannot be redeemed until an administrator sets a fixed point price.';

create or replace function public.qy_shop_reject_pending_price_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pending boolean;
begin
  select coalesce(p.is_price_pending,false)
    into v_pending
  from public.qy_shop_products p
  where p.id = new.product_id;

  if coalesce(v_pending,false) then
    raise exception '该商品积分价格尚未确定，敬请期待，暂不可兑换'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke all on function public.qy_shop_reject_pending_price_order() from public, anon, authenticated;

drop trigger if exists qy_shop_reject_pending_price_order on public.qy_shop_orders;
create trigger qy_shop_reject_pending_price_order
before insert on public.qy_shop_orders
for each row
execute function public.qy_shop_reject_pending_price_order();

commit;
