# 青衣商城 6C：安全兑换与订单

本阶段依赖 6A 的 `qy_shop_products` / `qy_shop_categories`，并复用 001 的 `qy_player_stats` / `qy_point_transactions`、现有 `qy_profiles.is_banned`、5A 的 `qy_is_admin()` 及 `qy_admin_audit_logs`。

## 新增内容

- `qy_shop_orders`：玩家订单、下单时商品快照、积分金额、数量、状态、买家备注及交付说明。
- `qy_shop_purchase(...)`：玩家安全购买 RPC。
- `qy_shop_cancel_order(...)`：玩家取消待处理订单并原子退款/恢复有限库存。
- `qy_admin_set_shop_order_status(...)`：管理员开始处理、完成交付或取消并退款。

客户端对订单表只有 SELECT 权限，且 RLS 仅允许订单所有者或管理员读取。迁移明确撤销 `PUBLIC`、`anon`、`authenticated` 对订单表的默认权限，再只给 `authenticated` 只读权限；订单号序列也不向客户端开放。客户端没有订单 INSERT / UPDATE / DELETE 权限，也不能直接修改 `qy_player_stats.points` 或 `qy_shop_products.stock_quantity`。

## 购买事务保证

`qy_shop_purchase` 在一个数据库事务内执行：

1. 确认已登录并锁定玩家资料，检查封禁状态。
2. 检查幂等请求编号；同一玩家用相同请求编号重试，只返回原订单，不再次扣分或扣库存。
3. 锁定玩家成长资料，验证当前等级和积分余额。
4. 锁定商品行，验证已发布、未归档、库存及每人累计兑换上限。
5. 创建订单及商品快照。
6. 扣减有限库存。
7. 扣减青衣积分并写入负数 `qy_point_transactions` 流水。
8. 任一步骤失败，整笔事务回滚。

购买数量限制为每笔 1–99 件。商品 `stock_quantity IS NULL` 代表不限库存；0 代表售罄。单人累计上限统计待处理、处理中及已完成订单，取消订单不再计入。

## 订单状态

- `pending`：待处理。玩家可以自行取消；取消时积分退回、有限库存恢复。
- `processing`：管理员处理中。玩家不能自行取消；管理员可以继续完成或取消退款。
- `fulfilled`：管理员已完成交付。终态，不可再次取消。
- `cancelled`：已取消。终态；重复取消请求不会重复退款或恢复库存。

管理员完成订单时填写的交付/领取说明保存在 `fulfillment_message`，订单所有者和管理员可读取，其他玩家不可读取。不要把私密兑换资料放在商品公开 `content_data` 中。

## 部署步骤

1. 先备份 Supabase 数据库。
2. 在 Supabase SQL Editor 单独执行 `supabase/migrations/202611300026_qy_shop_checkout_orders.sql`。
3. SQL 成功后再上传本次变更文件并部署 Cloudflare Pages。
4. 不要重跑 001–025 旧迁移。

## 本次文件变化

- 修改 `src/app.js`
- 修改 `src/styles.css`
- 新增 `supabase/migrations/202611300026_qy_shop_checkout_orders.sql`
- 新增 `SHOP-6C-SETUP.md`
- 修改 `README.md`

本阶段没有执行真实 Supabase SQL，也没有使用 Service Role Key。上线后需要按 6C 测试清单进行真实购买、并发、取消退款和管理员交付验收。

## 线上验收清单

建议先用测试商品和测试账号完成，确认积分余额、积分流水和库存前后值。

1. 积分足够、等级符合、库存充足时，兑换成功并生成唯一订单号。
2. 购买后玩家 `qy_player_stats.points` 减少正确，新增一条负数 `qy_point_transactions`，`balance_after` 与余额一致。
3. 有限库存减少正确；不限库存（`NULL`）保持不变。
4. 积分不足、等级不足、库存不足、商品下架/归档、每人累计上限超出时，操作失败且订单、积分、库存均不发生变化。
5. 同一请求编号重复提交只返回原订单，不重复扣积分、不重复减少库存。
6. 两个玩家并发购买最后一件有限库存商品时，最多一笔成功，不会超卖。
7. 同一玩家并发提交不同商品兑换时，积分余额不会被扣成负数。
8. 玩家取消 `pending` 订单后，积分原额退回、有限库存恢复，新增正数退款流水。
9. 玩家不能自行取消 `processing`、`fulfilled` 或其他玩家的订单。
10. 管理员可将订单设为处理中、完成交付或取消退款；完成信息只对订单所有者和管理员可见。
11. 管理员取消处理中订单时退款和恢复库存正确，并写入管理审计日志。
12. 重复取消请求不会重复退款或恢复库存；已完成订单不能再次取消。
13. 游客、普通玩家不能直接插入/修改/删除订单，也不能直接修改积分余额或商品库存。
14. 订单历史只对订单本人和管理员可见；其他玩家不能读取备注或交付内容。
15. 5A–5D、6A、6B 功能及手机、平板、桌面布局回归正常。

## 本次交付文件

- 修改 `src/app.js`
- 修改 `src/styles.css`
- 修改 `README.md`
- 修改 `SHOP-6A-SETUP.md`
- 新增 `supabase/migrations/202611300026_qy_shop_checkout_orders.sql`
- 新增 `SHOP-6C-SETUP.md`

本轮只完成代码与静态检查；没有连接用户的 Supabase 实例执行迁移，也没有代替用户完成线上购买测试。请不要把本地静态检查视为真实交易验收。
