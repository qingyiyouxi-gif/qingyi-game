# 青衣游戏法律与隐私文件部署说明（2026-12-01）

## 本轮完成
- 新增 `terms.html`：服务条款。
- 新增 `privacy.html`：隐私政策。
- 新增 `reporting.html`：版权投诉与内容举报规则。
- 新增 `TERMS-OF-SERVICE.md`、`PRIVACY-POLICY.md`、`COPYRIGHT-AND-CONTENT-REPORTING.md`：可编辑文稿。
- 新增 `LEGAL-REVIEW-CHECKLIST.md`：上线前需运营者核实的信息。
- 修改 `index.html`：全站法律链接、注册同意勾选框、加载独立同意校验脚本。
- 修改 `src/styles.css`：政策页、全站页脚和注册同意区的响应式样式。
- 新增 `src/legal-consent.js`：注册时要求勾选服务条款和隐私政策；登录不受影响。
- 修改 `version.json`：更新版本号。

## 数据库
无需 SQL、无需迁移，无数据表或 RPC 变化。

## 部署
1. 将补丁内文件覆盖到现有仓库对应路径，保留本地 `.git`。
2. 本轮建议按用户当前工作流提交到 `main`（如果仍直接发布 main）。
3. Cloudflare 部署后检查：全站页脚链接、三份政策页、手机端排版、注册时未勾选不能提交、勾选后正常注册、登录流程不要求勾选。

## 必须在正式商业运营前核实
请先阅读 `LEGAL-REVIEW-CHECKLIST.md`。尤其是运营主体法定名称/地址/所在地、Supabase 实际数据区域与供应商日志/备份配置、账号删除与个人资料请求流程，以及适用法律和争议解决条款。当前项目资料不足以可靠确认这些信息；本轮没有声称文件已获律师审阅或已满足任何特定国家/地区全部法律要求。
