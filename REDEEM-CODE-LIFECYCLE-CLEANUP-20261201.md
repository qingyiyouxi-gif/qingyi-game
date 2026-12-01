# 青衣游戏｜兑换码生命周期自动核查与清理（2026-12-01）

## 本次目标

1. 游戏状态从 `beta`（内测）转为 `public`（公测）时，自动删除该游戏中类型明确标记为「内测福利 / 内测兑换码」的兑换码。
2. 对旧数据中用 2099 年日期表示「永久有效」的兑换码，将 `expires_at` 转为 `NULL`，并把 JSON 元数据统一为 `expiryMode=permanent`、`expiryLabel=永久有效`。
3. 核查迁移执行时已经处于 `public` 的游戏，删除其中符合上述类型的内测兑换码。
4. 删除兑换码时，利用既有 037 迁移的触发器同步删除该兑换码自动生成的公告；不会删除人工撰写的公告。

## 上传 ZIP 快照核查结果

本报告基于本次上传 ZIP 内的 `data/data.json` 及 019、020 两份初始兑换码 seed SQL。它们共包含 53 条兑换码，seed SQL 与 JSON 快照条数一致。

### 2099 年永久有效旧标记

发现 39 条兑换码将截止时间设为 2099 年，分布如下：

| 游戏 ID | 兑换码数量 |
|---|---:|
| games01 | 6 |
| games02 | 5 |
| games03 | 2 |
| games04 | 2 |
| games05 | 6 |
| games06 | 2 |
| games07 | 1 |
| games11 | 15 |
| **合计** | **39** |

这 39 条在本地 JSON 快照中已转换为真正的永久有效格式：`expiresAt: null`、`expiryMode: permanent`、`expiryLabel: 永久有效`。

### 内测类型兑换码

快照发现 11 条明确标记为内测福利/内测兑换码的记录：

| 游戏 | 当前快照状态 | 兑换码 | 数量 |
|---|---|---|---:|
| games08 问剑长生3.0 | beta（内测） | wjnc66、wjnc11、wjnc22、wjnc33 | 4 |
| games14 剑灵革命（24职业国际服） | beta（内测） | JL666 | 1 |
| games09 时光杂货店：景德镇 | preparing（准备中） | VIP777 | 1 |
| games12 永恒三国志战略版 | preparing（准备中） | YHSGZ888、YHSGZ999、YHSGZ666 | 3 |
| games13 兵器王者 | preparing（准备中） | BQNB1128、BQJB1129 | 2 |
| **合计** |  |  | **11** |

**上传 ZIP 快照中的 7 款已公测游戏（games01–games07）没有发现明确标记为内测福利/内测兑换码的记录。**

重要限制：这只是上传 ZIP 中的项目/seed 快照核查结果，不等同于当前线上 Supabase 的实时数据。迁移 051 会在真实数据库执行时再按当时的游戏状态和兑换码元数据扫描一次，涵盖线上额外新增、隐藏或未包含在本地 JSON 的记录。

## 自动清理规则

### 从内测转为公测

新迁移创建 `AFTER UPDATE OF status` 触发器。只有 `old.status = 'beta' AND new.status = 'public'` 时才执行清理。

- 删除匹配的已发布及隐藏内测兑换码。
- 其他公测福利、补偿福利、每日兑换码、普通兑换码等不受影响。
- `有效期至内测结束` 这个有效期文字本身不会触发删除；必须有明确的内测福利/内测兑换码类型标记。
- 删除兑换码时，037 迁移的既有触发器会删除其自动生成的兑换码公告。
- 人工撰写的公告不受影响。
- 清理与游戏状态更新处于同一事务；清理失败会使状态转换回滚，避免游戏已公测但内测兑换码仍残留。

### 2099 日期标准化

- 对 `expires_at` 或 `content_data.expiresAt` 使用 2099 年日期的兑换码，统一转换为真正永久有效。
- `expires_at` 设置为 `NULL`。
- `content_data` 设置 `expiresAt: null`、`expiryMode: permanent`、`expiryLabel: 永久有效`。
- 原有自动兑换码公告会通过 037 的更新触发器同步显示「永久有效」。
- 未来新建或编辑兑换码时，如果仍提交 2099 年日期，数据库触发器也会自动标准化；新增兑换码 RPC 也同步处理，避免公告文字与数据库状态不一致。

## 数据库迁移

新增文件：

`supabase/migrations/202612010051_qy_redeem_code_lifecycle_cleanup.sql`

只执行 051。不要重新执行 001–050。

依赖：
- 010：`qy_games`、`qy_redeem_codes`、内容审计及基础权限。
- 037：兑换码自动公告创建/同步/删除触发器。
- 已存在 `qy_is_admin()` 和兑换码管理 RPC 所需基础结构。

迁移会在 SQL Editor 输出 NOTICE，报告：
- 被转换的 2099 旧标记数量。
- 扫描到的已公测内测类型兑换码数量。
- 实际删除的数量。

执行前请先备份 Supabase。若依赖检查失败，迁移会回滚并提示缺少哪项前置对象，不会自动重跑旧迁移。

## 执行前预览线上数据库（只读）

可先执行下列查询，查看线上当前已公测游戏中将被清理的记录：

```sql
SELECT
  g.id AS game_id,
  g.name AS game_name,
  rc.id AS redeem_code_id,
  rc.code,
  rc.source,
  rc.is_published,
  rc.expires_at,
  rc.content_data
FROM public.qy_redeem_codes rc
JOIN public.qy_games g ON g.id = rc.game_id
WHERE g.status = 'public'
  AND lower(concat_ws(
    ' ',
    coalesce(rc.source, ''),
    coalesce(rc.content_data->>'source', ''),
    coalesce(rc.content_data->>'codeType', ''),
    coalesce(rc.content_data->>'code_type', ''),
    coalesce(rc.content_data->>'type', ''),
    coalesce(rc.content_data->>'category', ''),
    coalesce(rc.content_data->>'tag', ''),
    coalesce(rc.content_data->>'expiryLabel', ''),
    coalesce(rc.content_data->>'expiryNote', ''),
    coalesce(rc.reward, '')
  )) ~ '(内测福利|内测兑换码|内测专属兑换码|internal[[:space:]_-]*test[[:space:]_-]*(welfare|redeem|code)|beta[[:space:]_-]*(welfare|redeem|code))'
ORDER BY g.id, rc.created_at;
```

查询 2099 年旧标记：

```sql
SELECT
  g.id AS game_id,
  g.name AS game_name,
  rc.code,
  rc.expires_at,
  rc.content_data->>'expiresAt' AS json_expires_at,
  rc.source
FROM public.qy_redeem_codes rc
JOIN public.qy_games g ON g.id = rc.game_id
WHERE (
    rc.expires_at IS NOT NULL
    AND extract(year FROM (rc.expires_at AT TIME ZONE 'UTC')) = 2099
  )
  OR coalesce(rc.content_data->>'expiresAt', '') ~ '^[[:space:]]*2099([-T/])'
ORDER BY g.id, rc.created_at;
```

## 本轮文件变化

### 修改的文件
- `data/data.json`：39 条 2099 旧有效期改为永久有效。
- `data.json`：与 `data/data.json` 保持一致。
- `version.json`：更新版本标记。

### 新增的文件
- `supabase/migrations/202612010051_qy_redeem_code_lifecycle_cleanup.sql`
- `REDEEM-CODE-LIFECYCLE-CLEANUP-20261201.md`

### 删除的文件
- 无。

## 检查边界

已完成本地快照盘点和迁移代码静态检查；本轮没有连接线上 Supabase，因此没有声称线上数据已被实际删除或标准化。线上实时核查与清理在你备份后执行迁移 051 时完成。
