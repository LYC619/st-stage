---
status_version: 1
project: st-stage
base_branch: main
verified_code_head: a5308b6f94269bf3ea89dd20c149972b98d11d8a
remote_code_head_at_update: a5308b6f94269bf3ea89dd20c149972b98d11d8a
release_code_head: 394eff02bb1039ba3f83bfd55a83b789ebe0a958
build_version: 0.9.0+202612102137
published_build_version: 0.9.0+202612102137
phase: dual-repo-published
updated_at: 2026-12-10
updated_by: Antigravity
verification_source: release-full-publish-tsc-eslint-unit1411-i18n875-release26-nextbuild-parity4way66
history: docs/maintenance/history/2026-12-10-security-review-followup.md
previous_history: docs/maintenance/history/2026-12-10-security-hardening-closeout.md
---

# 当前项目状态

安全加固两轮提交（`90838c5`、`1b3a658`）、复查补丁（`58f46af`）与 Playwright CI 配置（`aa40470`、`5dde964`）已通过 `scripts/release-full.mjs --publish` 完成双仓正式发布：**0.9.0+202612102137**。详见[复查与发布记录](history/2026-12-10-security-review-followup.md)。

双仓已同步推送：源码仓 `st-stage` `main` 正式构建提交为 `a5308b6`；安装仓 `../st-stage-ext` `main` 发布提交为 `394eff0`。四处已提交产物（根目录、`st-distribution/`、`public/`、`../st-stage-ext`）通过 `verify-runtime-parity.mjs --committed` **66/66 文件 SHA-256** 一致性校验；历史本地分支均已合并入 `main`。

全量门禁通过：`tsc`、`eslint`、**134 文件／1411 单测**、i18n **875 键／968 引用**、docs-apps **13/13**、`pnpm test:release` **26/26**、`next build` 及 `release-full.mjs --publish`；发布回执留存于 `test-results/release-2026-12-10/release-full/release-full.json`。

下一步：观察远端 GitHub Actions（含首次 `e2e-mobile` job）运行结果；后续按需拍板自建图床白名单策略并开展真实宿主／实体设备验收（见 [DEFERRED](DEFERRED.md) 与[外部验收](EXTERNAL-ACCEPTANCE.md)）。
