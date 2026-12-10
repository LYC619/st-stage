# 安全加固复查与边界补丁

- 基线：`2768dd4`（代码基线 `1b3a658`，工作区干净）。
- 代码提交：`58f46af` `fix(security): patch audit hardening regressions and boundary gaps`（构建戳 `0.9.0+202612102016`）。
- 目标：逐项复查上一轮安全加固提交（`90838c5`、`1b3a658`）与 CI 改动（`aa40470`、`5dde964`），修补引入的功能回归与边界缺口，补齐单测并同步三端产物。

## 改了什么 / 为什么

1. **局域网非 HTTPS 摘要降级（`gallery/asset-tools.ts`，P2-12）**：`digestHex` 原直接调用 `crypto.subtle.digest`，在局域网 HTTP 移动端会抛 `TypeError` 导致整理全量失败；改为优先 Web Crypto、不可用时降级为纯 JS SHA-256（结果完全一致）。
2. **还原 `storyIdentity` 非法头像兜底（`shared/chat-metadata.ts`，P2-8）**：`stableCharacterKey` 本身即使用合法 `card.avatar`，原补丁新增的裸 `avatar:` 兜底反向放行了 `'none'` 与路径穿越值；已还原为 `stableCharacterKey(card) ?? host.getCharacterName()` 并补齐单测。
3. **封堵未完成恢复缩小范围丢基线（`story-journal/chapter-restore.ts`，P1-1）**：原逻辑只拦扩大范围，缩小范围时会裁剪 `stalePending.previous` 导致上次已改动的基线丢失；改为未完成时要求严格沿用原选项重试。
4. **只读列表复查新聊天（`cloud-export/import-bridge.ts`，P2-1）**：非冲突聊天在调用 `/api/chats/get` 前先用只读 `/api/characters/chats` 复查是否存在，避免对同批新导入角色提前触发建目录副作用或报错。
5. **头像与导入图片 URL 收口（`wechat/bridge.ts`、`shared/safe-image-url.ts`，P2-9/P2-10）**：拒绝协议相对地址、非位图 `data:`、非 `http(s)/blob:` 协议及 ASCII 控制字符时直接返回 `undefined`/空串，不再落入 `/characters/...` 发无效请求。
6. **数组下标上限与手动写入报错（`path-utils.ts`、`newvar/runtime.ts`，P2-11）**：`setNested` 数组下标上限设为 `10000` 防巨型稀疏数组；`setManualValue` 在 `setNested` 返回 `false` 时返回失败且不覆写快照。

## 验证结果（本地，2026-12-10）

- `pnpm typecheck`、`pnpm lint`：退出码 0。
- `pnpm test`：**134 文件 / 1411 单测**全部通过（新增回归覆盖局域网无 `crypto.subtle` SHA-256、非法 avatar 回退、`stalePending` 缩窄拦截、只读列表复查、控制字符与超大下标、`setManualValue` 失败拦截）。
- `node scripts/verify-i18n-completeness.mjs`：通过（**875 键 / 968 引用**）。
- `node scripts/verify-docs-apps.mjs`：通过（13 个内置 App）。
- `pnpm build:all` + `node scripts/verify-runtime-parity.mjs --committed --root . --distribution st-distribution --preview public`：三端 **66 文件**一致（`0.9.0+202612102016`）。
- 审查确认 `aa40470` / `5dde964`（Playwright + CI `e2e-mobile`）配置无问题，未改动壳层样式与触摸交互。

以上均为自动化证据，未在真实 SillyTavern 中做人工验证。

## 双仓正式发布（2026-12-10 21:37）

- 按用户明确授权执行 `node scripts/release-full.mjs --release ../st-stage-ext --output test-results/release-2026-12-10/release-full --publish`，全套门禁（`tsc`、`eslint`、`vitest` 134 文件 / 1411 单测、`verify-i18n-completeness` 875 键 / 968 引用、`verify-docs-apps` 13 App、`test:release` 26/26、`next build`、`buildExtensionPair`）全部通过。
- 正式版 **0.9.0+202612102137**：源码仓 `main` 正式构建提交 `a5308b6f94269bf3ea89dd20c149972b98d11d8a`，安装仓 `../st-stage-ext` `main` 提交 `394eff02bb1039ba3f83bfd55a83b789ebe0a958`，双仓均已快进推送至 `origin/main`；其余历史本地分支均已合并入 `main`。
- 发布后实跑 `verify-runtime-parity.mjs --committed --root . --distribution st-distribution --preview public --release ../st-stage-ext`：四处 **66 文件 SHA-256** 与已提交清单全部一致（主包 `bundle.js` 856,415 bytes，SHA-256 `728d4bd7eb28bebbdaf7072a4aef2708b78c5a223c917770855585465624baa7`）。发布回执与备份位于 `test-results/release-2026-12-10/release-full/`。

## 遗留与边界

- 自建图床外链白名单策略与真实宿主人工验收仍记于 [DEFERRED](../DEFERRED.md) 与[外部验收](../EXTERNAL-ACCEPTANCE.md)。
- 远端 GitHub Actions CI（含首次上线的 `e2e-mobile` job）待观察。
