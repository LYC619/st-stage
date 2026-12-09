---
status_version: 1
project: st-stage
base_branch: main
verified_code_head: 5dde96433ecddaca28b48c71e4e13790786dcf56
remote_code_head_at_update: 887591bb40ffc2b3e3d453a2a2571bc9b50c5655
release_code_head: b5905e95bab6c93a1fc18b728309a277158869dd
build_version: 0.9.0+202612071328
published_build_version: 0.9.0+202611281322
phase: ci-e2e-mobile-local-committed
updated_at: 2026-12-09
updated_by: Antigravity
verification_source: ci-e2e-mobile-local-lint-typecheck-i18n-docs-unit1392-release26-build66-mobile35-ci-mode
history: docs/maintenance/history/2026-12-09-ci-e2e-mobile.md
previous_history: docs/maintenance/history/2026-12-07-backlog-review.md
---

# 当前项目状态

Playwright 移动端 E2E（`pnpm test:mobile`）已完成 Linux 无头 CI 适配与 GitHub Actions 接入：加固 [playwright.config.ts](../../playwright.config.ts)（`zh-CN` locale、失败留存 trace/截图、CI 并发/超时/重试约束），并在 [.github/workflows/ci.yml](../../.github/workflows/ci.yml) 新增独立 `e2e-mobile` job（Node 22 + pnpm、Playwright 浏览器缓存、失败上传 `test-results/playwright/` artifact），详见[CI 接入记录](history/2026-12-09-ci-e2e-mobile.md)。

扩展功能与构建产物未变更，仍为 **0.9.0+202612071328**（三处 **66 文件**及 `--committed` 清单一致；前轮全量 A–I 与审查收尾见[2026-12-07 记录](history/2026-12-07-backlog-review.md)）。

本轮本地完整门禁通过：`pnpm lint`、`pnpm typecheck`、i18n **874 键／965 引用**、13 App 清单、**133 文件／1392 单测**、发布工具 **26/26**、`pnpm build:all`（沿用已提交时间戳）与三处产物校验、以及 `pnpm test:mobile` **35/35**（常规与 `CI=true` 模式均通过）。

本次改动已按小粒度本地提交至 `main`（`aa40470`、`5dde964`，之后仅维护文档提交），**未推送**；`origin/main` 代码基线仍为 `887591b`，远端 `ubuntu-latest` 实跑待推送后观察。安装仓 `../st-stage-ext` 未修改，正式安装版本仍为 **0.9.0+202611281322**；其余真实环境验收见[外部验收](EXTERNAL-ACCEPTANCE.md)。
