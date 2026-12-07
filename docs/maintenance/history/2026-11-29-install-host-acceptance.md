# 当前安装仓真实宿主挂载验收（2026-11-29）

原任务提出时版本为 `0.9.0+202611232112`。恢复任务后，两仓已由后续维护更新为 **0.9.0+202611281322**；11 月 27 日已有的通过记录对应 `202611271439` 与 `st-distribution`。本轮复用已提交套件，直接验收当前安装仓，不回退旧版或重复此前源码修复。

- 源码 `main` / 本地 `origin/main` 基线 `0f198803615765a1fb0716abd704f6ecbb10f553`；构建基线 `fe8c356ccde5e61de574e622ea35bf742cdb5ff2`，祖先与产品差异检查通过，未 fetch。
- 安装仓 `b5905e95bab6c93a1fc18b728309a277158869dd`，前后均干净。真实 junction 的 `mountRealpath` 指向 `../st-stage-ext`。
- 环境：临时 ST **1.18.0**、酒馆助手 **4.11.3**、原始 MVU **74f930e**、Node **22.14.0**、Edge **143.0.3650.80**。只生成合成角色/聊天/设置，不读取日常账户数据。
- 主包 SHA-256：`12b1d9eb91fa4380938b478b162eb6f1c2b33e808204747c29ad5a37e2ae6b4d`，769691 bytes。助手/MVU/CDN 哈希见证据 JSON。

执行 `pnpm test:host --release ../st-stage-ext`：**2/2 项目通过，18 组检查，0 skipped / flaky / failed，Playwright 用时 298 秒**；使用 1 worker，低于并发限制 3。

| 实测项目 | 桌面 1440×1000 / 手机 390×844 |
| --- | --- |
| 原生挂载与资源 | 59 个运行资源 HTTP 成功且哈希匹配，含 JS 分块、样式、语言包和素材 |
| MVU 手动读写 | 真实 API、编辑器、坏 JSON 拒绝/恢复、保存至聊天文件 |
| 消息流与事件 | 发送按钮 → ST 后端 → 本地 SSE；每视口 28 个响应片段、29 次流事件、1 次消息接收、1 次生成结束、2 次 MVU 更新事件 |
| 渲染与寻址 | 卡片渲染/填草稿且不自动发送，角色/服装/标签正确选择图包 |
| 持久化与隔离 | 设置/变量实际落盘，体力 20 → 37 → 61；重载与切换聊天正确 |
| 异常恢复 | 合成图片 HTTP 503 → 点击重试恢复，坏渲染协议回退后下一条正常，坏外观 JSON 后正常切主题 |
| App 与宿主样式 | 13 个内置 App 可打开、滚动、操作；切换主题不改变宿主输入框样式 |
| 手机壳与弹层 | 图库弹层/Escape 返回、开合、320×480 短视口、150% visual viewport 检查 |
| 微应用联动 | 剧情状态读真实 MVU、任务填草稿、日历约定保存/重载、日记深链、微信草稿重开保留 |

两视口均 **0 pageerror、0 `[st-stage]` 控制台警告/错误**。宿主/助手自身弃用提示、更新查询与页面重载取消请求保留在诊断中；不宣称所有上游日志为空。手机缩放先记录 ST 的 `user-scalable=no`，单独模拟浏览器无障碍允许缩放后检查，再恢复原 meta。

## 证据与收尾

- [证据目录](../../../test-results/host-acceptance-2026-11-29T04-45-58-031Z/)：`environment.json`、`playwright-results.json`、两视口 `*-diagnostics.json`、`model-requests.json`、宿主日志与 **16 张截图**。本地证据不纳入 Git。
- 关键截图：[桌面消息渲染](../../../test-results/host-acceptance-2026-11-29T04-45-58-031Z/desktop-stream-render.png)、[手机首页](../../../test-results/host-acceptance-2026-11-29T04-45-58-031Z/mobile-home.png)、[手机图库弹层](../../../test-results/host-acceptance-2026-11-29T04-45-58-031Z/mobile-gallery-dialog.png)。
- 自动复核报告通过状态、两视口 9 组检查和 16 张截图；抽看桌面缩放与手机首页。复核四处 `--committed` **60 文件 SHA-256** 通过（较运行资源多一份 README）。
- 临时目录已移除，两个 junction 已断开；宿主 1788 / SSE 1787 均停止监听。
- 本轮没有暴露新的产品故障，源码/产物无需修改或重建；只更新 `CURRENT.md`、`EXTERNAL-ACCEPTANCE.md`、`BROWSER-ACCEPTANCE.md` 和本文，保留未提交。没有提交、推送或重新发布。
- 实测脚本已在 `3ab47c9` 中入库：`scripts/test-st-host.mjs`、`playwright.host.config.mjs`、`host-e2e/host.spec.mjs`。实体设备、OS 输入法和商业模型内容验收仍在原外部清单，不由本轮关闭。
