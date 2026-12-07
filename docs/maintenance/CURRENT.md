---
status_version: 1
project: st-stage
base_branch: main
verified_code_head: 887591bb40ffc2b3e3d453a2a2571bc9b50c5655
remote_code_head_at_update: 887591bb40ffc2b3e3d453a2a2571bc9b50c5655
release_code_head: b5905e95bab6c93a1fc18b728309a277158869dd
build_version: 0.9.0+202612071328
published_build_version: 0.9.0+202611281322
phase: backlog-reviewed-merged-source-pushed
updated_at: 2026-12-07
updated_by: Codex
verification_source: 1328-unit1392-mobile35-offline5-release26-host36-with-group-reruns-static-parity66
history: docs/maintenance/history/2026-12-07-backlog-review.md
previous_history: docs/maintenance/history/2026-12-06-complete-backlog-closeout.md
---

# 当前项目状态

用户授权的[全量目标 A–I](../superpowers/plans/2026-12-06-complete-backlog-goal.md)及子代理审查已完成实现：共确认 7 项问题并修复、独立复核通过。涉及恢复报告覆写、密钥大小写、微信撤销／同名 @、完整原文提取、失效事实与章节状态注入，见[审查记录](history/2026-12-07-backlog-review.md)。入口「纪要 → 故事」，操作见[统一试用指南](../COMPLETE-BACKLOG-TESTING.md)。

构建 **0.9.0+202612071328**，三处 **66 文件**及已提交清单一致；[新版试用包与安装说明](../../test-results/review-trial-202612071328/TRIAL.md)附修正后的独立账户恢复工具。旧 `1722` 包仅作追溯，统一测试使用新版。

**133 文件／1392 单测、35 移动测试**、类型／lint、Next 构建、i18n **874 键／965 引用**、13 App 清单通过；离线工具 **5/5**、发布工具 **26/26**。新版 ST **1.18.0 / 1.19.1** 初轮 **17/18、18/18**；修正群聊测试与宿主启动保存的时序冲突后两版补验各 **2/2**，本构建 **36 个不同用例**均有通过证据。

用户确认默认素材／许可方案：本地去重副本与迁移导出、托管地址配置已完成；不绑定新服务、不换许可证。真实模型、实体手机、录音／TTS、读屏及其他插件组合集中见[外部验收](EXTERNAL-ACCEPTANCE.md)，由用户后续统一测试。

全部功能与修复已提交为 **`887591b`**，审查分支已快进合并至 `main` 并推送源码 `origin/main`；之后仅维护文档提交。安装仓未修改，正式安装版本仍为 **0.9.0+202611281322**。
