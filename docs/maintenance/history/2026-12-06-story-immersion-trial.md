# 12 月 6 日：剧情联动本地试用包

用户在六条主线交付后要求继续。本轮先完成本地试用包，方便随后测试；未新增产品范围。

## 基线与范围

- `main` / 本地 `origin/main` 仍为 `0f198803615765a1fb0716abd704f6ecbb10f553`；`fe8c356ccde5e61de574e622ea35bf742cdb5ff2` 的祖先及产品差异检查通过。
- 沿用已验收构建 **0.9.0+202612060033**；产品源码与三处构建未改动。六条主线及验证边界见[前轮记录](2026-12-06-story-immersion.md)。
- 保留全部已有未提交修改，未提交、推送、发布或写入安装仓。

## 产物

- 运行 `pnpm release:prepare --output test-results/story-immersion-trial-202612060033 --release ../st-stage-ext`，生成 60 文件候选目录与 `release-report.json`；对安装仓仅读取构建文件做比较。
- 相对安装仓：3 个文件变化（`bundle.js`、`style.css`、`version.json`），57 个不变，无新增／移除。
- [试用目录](../../../test-results/story-immersion-trial-202612060033/) 内含 [ZIP](../../../test-results/story-immersion-trial-202612060033/st-stage-ext-0.9.0+202612060033.zip)、未压缩 `package/`、[安装说明](../../../test-results/story-immersion-trial-202612060033/TRIAL.md)、故事指南、验收摘要和 SHA256 清单。目录受 `.gitignore` 忽略，仅为本机交付产物。
- ZIP 为 16,125,192 字节，顶层目录为 `st-stage-ext/`，只包含 60 个扩展文件。SHA256：`d8cdc01f6714f19d15a798c73f814b75552975c586db3d2c50ae32193b22da4c`。

## 验证与交接

- `pnpm test:release` **26/26**，日志 `test-results/story-immersion-release-check.log`。
- 三处运行产物 **60 文件一致性**通过；候选复制与 ZIP 内每个文件的 SHA256 均匹配报告，ZIP CRC 检查通过。
- 复用本构建 **1343 单测、双宿主桌面／模拟手机 12/12** 的已有证据；本轮仅打包与文档，不重复产品测试或改变构建号。
- 可按安装说明在专用测试酒馆试用。真实模型、实体设备等未完成项继续由[外部验收表](../EXTERNAL-ACCEPTANCE.md)跟踪；正式版仍为 `0.9.0+202611281322`。
