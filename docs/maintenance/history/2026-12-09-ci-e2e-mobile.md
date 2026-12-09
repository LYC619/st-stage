# Playwright 移动端 E2E 接入 GitHub Actions CI

- 基线：`dd57597`（代码基线 `887591b`，已通过 `PROTOCOL.md` 陈旧性校验，工作区干净）。
- 目标：审查 `e2e/` 与 `playwright.config.ts` 的 Linux 无头兼容性，并在 `.github/workflows/ci.yml` 新增独立 `e2e-mobile` job。

## 改动摘要

1. **E2E 兼容性审计（`e2e/`）**：逐一核查 `butler.spec.ts`、`mobile.spec.ts`、`phone-gestures.spec.ts` 与 `load-extension.ts`。路径均使用 `path.resolve`、大小写与实际产物完全一致（`style.css`、`bundle.js`、`chunk-*.js`、`locales/zh-CN.json`、`locales/en-US.json`），无 Windows 专属路径或非无头依赖，无需改写测试断言。
2. **Playwright 配置加固（`aa40470` → `playwright.config.ts`）**：
   - 统一 `locale: 'zh-CN'`，避免 GitHub Actions `ubuntu-latest` 默认 `en-US` 影响 Web 模拟器与界面语言匹配。
   - 启用 `trace: 'retain-on-failure'` 与 `screenshot: 'only-on-failure'`，确保全部 3 个测试文件在失败时均在 `test-results/playwright/` 留存 trace 与截图。
   - CI 下设置 `forbidOnly: true`、`retries: 1`、`workers: 2`、`timeout: 60_000`、`reuseExistingServer: false` 与 `[['github'], ['list']]` reporter；对 `PLAYWRIGHT_CHANNEL` 增加空串回退。
3. **CI 独立 Job（`5dde964` → `.github/workflows/ci.yml`）**：
   - 新增与 `check` 并行的 `e2e-mobile` job（`ubuntu-latest`、`timeout-minutes: 15`、`NEXT_TELEMETRY_DISABLED: '1'`）。
   - 复用 `pnpm/action-setup@v4`、Node 22、`pnpm` 缓存与 `pnpm install --frozen-lockfile`。
   - 按 `@playwright/test` 版本缓存 `~/.cache/ms-playwright`；未命中时执行 `playwright install --with-deps chromium`，命中时仍执行 `playwright install-deps chromium`（补齐共享库与 `fonts-wqy-zenhei` / `fonts-noto-color-emoji` 字体）。
   - 执行 `pnpm test:mobile`，失败时通过 `actions/upload-artifact@v4` 上传 `test-results/playwright/`（留存 7 天）。

## 本地验证结果

- `pnpm lint`、`pnpm typecheck`：通过。
- `node scripts/verify-i18n-completeness.mjs`：通过（874 键 / 965 引用）。
- `node scripts/verify-docs-apps.mjs`：通过（13 个内置 App）。
- `pnpm test`：133 文件 / 1392 单测全部通过。
- `pnpm test:release`：26/26 通过。
- `pnpm build:all`（沿用已提交时间戳 `2026-12-07 13:28`）+ `node scripts/verify-runtime-parity.mjs --root . --distribution st-distribution --preview public`（含 `--committed`）：三处 **66 文件**一致，未引入时间戳漂移。
- `pnpm test:mobile`：常规模式（8 workers，48.9s）与 `CI=true` 模式（2 workers，1.1m）均为 **35/35** 通过；YAML 语法经 PyYAML 解析确认无误。

## 遗留与边界

- 所有改动仅在本地 `main` 提交（`aa40470`、`5dde964` 及本维护文档提交），未执行 `git push`；`origin/main` 仍为 `dd57597`（代码基线 `887591b`）。
- 未触碰安装仓 `../st-stage-ext`（仍为 `0.9.0+202611281322`）及日常 SillyTavern 目录。
- GitHub Actions `ubuntu-latest` 上的首次实际运行需待后续推送源码后在远端 CI 观察确认；其余真实模型与实体设备验收见[外部验收](../EXTERNAL-ACCEPTANCE.md)。
