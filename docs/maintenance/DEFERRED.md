# 暂缓与遗留事项

只列仍未解决的事。解决后直接删除，历史看 Git。

12 月既有修复、全量 A–I 与子代理审查发现已随 `887591b` 合入并推送源码 `main`，详见[审查收尾](history/2026-12-07-backlog-review.md)。无剩余已确认的本轮代码阻断项。

## 待真实环境验证

真实模型、实体手机／IME、音频、读屏、实际数据测试副本及第三方插件时序集中见[外部环境验收](EXTERNAL-ACCEPTANCE.md)。

## 安全加固待作者拍板（2026-12-10）

- 自建图床白名单策略：`safe-image-url` 的白名单是写死的三个域名（ibb / catbox），本地章节快照读写也会经过 `normalizeAttachments`，是否放行本地任意 HTTPS 或允许用户自定义域名待定。见[收口记录](history/2026-12-10-security-hardening-closeout.md)与[复查与发布记录](history/2026-12-10-security-review-followup.md)。
- 真实 ST 1.18 / 1.19 实测：单聊/群聊元数据回读，以及 ZIP 导入“新角色 + 新聊天”的只读复查链路需在真实宿主中确认（`storyIdentity` 非法头像绕过已于 `58f46af` 还原并补齐单测）。
- 远端 GitHub Actions CI（含首次上线的 `e2e-mobile` job）待观察。

## 发布与维护决定

- 源码仓与安装仓 `st-stage-ext` 均已发布至 **0.9.0+202612102137**（`a5308b6` / `394eff0`）。
- 语义版本仍为 `0.9.0`：`manifest.json`。
- 项目许可证与许可证/CI 徽章：用户已确认本轮保持原状；正式指定许可证时再统一调整。
