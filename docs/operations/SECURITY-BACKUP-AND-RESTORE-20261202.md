# 青衣游戏｜安全、备份与恢复运行手册

版本：2026-12-02  
适用项目：青衣游戏 Supabase + Cloudflare Pages

## 1. 目标与责任边界

本仓库新增每日加密数据库备份工作流。它为 Supabase 平台备份之外提供独立副本，不替代 Supabase 项目自身可用的自动备份 / PITR 功能。请在 Supabase Dashboard 的项目备份设置中确认当前套餐可用的保留策略，并按业务重要程度启用。

工作流只有在 GitHub 仓库 Secrets 配置完成并手动运行成功后，才算启用。仅把 YAML 文件合入仓库不会自动创建备份。

## 2. GitHub Actions 配置

打开 GitHub 仓库：Settings → Secrets and variables → Actions。

### 必填 Repository Secrets

| 名称 | 内容 | 安全要求 |
|---|---|---|
| `SUPABASE_DB_URL` | Supabase 数据库 PostgreSQL URI | 使用数据库密码；不要写入代码、Issue 或日志 |
| `AGE_RECIPIENT` | `age1...` 公钥 | 可安全放入 Secret；对应私钥必须离线保存 |

连接 URI 请从 Supabase Dashboard → Connect 复制 Direct connection 或 Session pooler 的 PostgreSQL URI。不要使用 Transaction pooler（通常端口 6543）执行 `pg_dump`。若 Direct connection 在 CI 网络不可用，使用 Supabase 提供的 Session pooler URI。

### 可选 R2 Repository Secrets / Variables

如需超过 GitHub Artifact 90 天的独立长期保留，配置 Cloudflare R2：

Secrets：`R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`  
Repository Variable：`R2_BACKUP_BUCKET`（已经创建的私有 Bucket 名称）

工作流会把已经 age 加密的备份写入 `qingyi-game/database/`。请在 R2 Bucket 设置生命周期规则；建议启用版本控制或对象锁定/保留策略，并限制只有备份工作流专用凭证可以写入。不要把 Bucket 设为公开。

可选变量 `POSTGRES_IMAGE` 用于固定 pg_dump 容器版本，默认 `postgres:17-alpine`。该镜像中的客户端版本应与 Supabase PostgreSQL 主版本相同或更新；若数据库主版本升级，记得同步更新。

## 3. 生成 age 加密密钥

在可信任的本地电脑安装 age，然后执行：

```bash
age-keygen -o qingyi-backup-age-key.txt
age-keygen -y qingyi-backup-age-key.txt
```

第二条命令输出 `age1...` 公钥，把它放入 GitHub Secret `AGE_RECIPIENT`。第一份文件含解密私钥，应离线保存到加密密码管理器或离线介质，绝不能提交 GitHub、发给客服或上传到项目目录。

建议制作两份离线恢复副本，并记录负责人和存放位置。没有私钥，备份无法解密。

## 4. 运行与检查

本地脚本 `scripts/backup-supabase.sh` 也会将 `pg_dump` 输出直接通过管道交给 `age`，不会先在磁盘落地明文 dump。GitHub Actions 同样先加密，再保存 Artifact 或上传 R2。

工作流路径：`.github/workflows/supabase-daily-backup.yml`

默认每天 UTC 20:00 执行（马来西亚时间次日 04:00），也可以在 GitHub Actions 页面点击 `Run workflow` 手动运行。

首次启用时：

1. 完成必填 Secrets。
2. 手动运行工作流。
3. 确认 `Create and encrypt full database dump` 成功。
4. 确认 GitHub Artifact 中存在 `.dump.age` 文件。
5. 如果启用 R2，确认 `qingyi-game/database/` 中存在同名对象。
6. 确认工作流无连接错误、磁盘/超时错误或上传失败。

没有配置 R2 时，GitHub Artifact 保留 90 天；这不是长期归档。建议为重要业务配置 R2 或其他独立、加密、受访问控制的对象存储。

## 5. 解密与恢复演练

先从 GitHub Artifact 或私有 R2 下载 `.dump.age` 文件。在离线私钥所在电脑解密：

```bash
age -d -i qingyi-backup-age-key.txt -o qingyi-restore.dump qingyi-2026XXXXT000000Z.dump.age
pg_restore --list qingyi-restore.dump
```

每月至少进行一次恢复演练，优先恢复到独立的 Supabase Staging 项目：

```bash
pg_restore --no-owner --no-acl --clean --if-exists \
  --dbname "$STAGING_DB_URL" qingyi-restore.dump
```

恢复到 Staging 后，检查登录资料、游戏/公告、商城、工单、通知和存储对象引用；不要把 Staging 的 Auth 邮件、支付/第三方 Webhook 或生产密钥误指向正式服务。

**禁止未经审批直接对生产数据库运行 `--clean` 或全库恢复。** 生产恢复应先暂停写入、确认恢复时间点和数据丢失窗口、备份当前状态，并由项目负责人批准。

## 6. 应急与保留策略

- 每日备份失败：GitHub Actions 会显示失败；由仓库负责人在 24 小时内处理并手动补跑。
- R2 上传失败：GitHub Artifact 可能仍成功；单独处理 R2 权限/配额问题，并重新运行工作流。
- 解密失败：检查 AGE_RECIPIENT 是否对应私钥；不要通过创建新密钥覆盖旧密钥，旧备份仍需要原私钥。
- 恢复失败：保留 dump 文件与完整错误日志，先在 Staging 排查扩展、角色和版本差异。
- 建议保留：每日 30 天、每周 12 周、每月 12 个月。通过 R2 生命周期/对象标签实现；最终保留周期按成本及业务要求决定。

## 7. 数据库和 Storage 的其他安全工作

每日 SQL 数据库 dump 不等于 Storage 文件备份。请另行确认 Storage 对象是否已通过 Supabase 备份方案、R2 镜像或定期导出受到保护。对每个 Bucket 检查公开读取、上传 UID 路径、MIME 类型、文件大小和删除策略。

每次发布前运行只读脚本：

- `DATABASE-PERFORMANCE-SECURITY-LIVE-AUDIT-20261202.sql`
- `STORAGE-AND-PROFILE-SECURITY-AUDIT-20261201.sql`

结果应保存到受限的运维位置，不要把用户私密数据或连接 URI 附在公开 Issue。
