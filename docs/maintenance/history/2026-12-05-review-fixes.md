# 12 月 5 日审查修复

## 基线与边界

- 源码分支 `main`，HEAD / 本地 `origin/main` 为 `0f198803615765a1fb0716abd704f6ecbb10f553`；未 fetch、提交或推送。
- `verified_code_head` 继续记录已提交基线 `fe8c356ccde5e61de574e622ea35bf742cdb5ff2`，本轮修复和构建保留在工作区；不把未提交改动归到旧提交。
- 根目录、`st-distribution/`、`public/` 已通过 `pnpm build:all` 同步构建 **0.9.0+202612052014**；已发布版本仍为 **0.9.0+202611281322**。未操作 `../st-stage-ext`。
- 两个代理协作；原有 11 月 29 日验收文档和本轮审查记录保留。问题来源见[审查报告](2026-12-05-project-review.md)。

## 修复内容

1. **R1205-01 / 首次配置 API**：新增 `api/native-secrets.ts`，在正式应用档案时调用宿主真实 `readSecretState()`，从 live export 核对本次写入 ID 为活动密钥，再执行连接。刷新失败明确阻止连接；保留旧单密钥布尔状态兼容，不重复写入密钥，临时模型探测不触发前端刷新。
2. **R1205-02 / 图片归档重名**：`core/story-archive.ts` 按与标签规范化一致的 UTF-16 长度预留后缀，避开截断代理对；冲突搜索有与已有标签数量对应的上限。覆盖纯 emoji、混合标题、中文及两位数后缀。
3. **R1205-03 / 模型请求过期**：API 编辑器为每次请求分配序号；输入、切来源、导入当前连接和后续请求都会使旧请求失效，旧结果或错误不再覆盖草稿，包括输入尚未失焦的情况。
4. **R1205-04 / 部分日历补全**：移除按日期缓存的 `lastCheck`，每次根据实际缺失日期判断是否生成。保留已有日期，下一次自动触发只补剩余部分；七天齐全后不再请求 AI。
5. **R1205-05 / 变量删除**：逐楼快照增加 `initialized_paths`，明确区分已初始化后被删除的变量与后来新增的定义；前者不补默认值，后者仍正常初始化。删除在跨楼、重载和切聊天后保持，合法 add/手动写入可恢复；注入状态中省略缺失值，保留定义规则。旧快照继续兼容读取，无法反推旧版本已丢失的删除意图。

## 验证

- 全量 `pnpm test --maxWorkers=2`：**113 文件 / 1291 项通过**，较审查基线新增 18 项回归测试。
- `pnpm typecheck --incremental false`、`pnpm lint --max-warnings 0` 通过。
- i18n **874 键 / 964 引用**，App 文档 **13 项**通过。
- `pnpm build:all` 通过；根目录 / distribution / preview 工作树 **60 文件一致**，分块名称没有变化。
- 新增 `host-e2e/review-fixes.spec.mjs`；`pnpm test:host --grep 'review fixes'` 在临时 **ST 1.18.0** 上桌面／手机 **2/2 通过**。每个视口首次连接仅写密钥 1 次、发起状态请求 1 次，宿主活动密钥正确且输入框已清空；变量由 50 改为 75 再删除，保存、重载并重开同一聊天后仍缺失，快照保留 `initialized_paths`。页面异常／扩展告警均为 0。
- 宿主挂载本仓 `st-distribution/`，使用合成账户、角色和密钥；真实密钥读写／聊天保存，模型列表受控返回，关闭无关的小剧场自动生成。证据在 `test-results/host-acceptance-2026-12-05T12-24-58-471Z/`：环境清单、Playwright JSON、两视口结果与截图。bundle SHA-256：`40c66de5ad65dd755dce84985c2bb956713c3ebbfecfdeef12a29f1fead02b96`；服务已停止、挂载已解除、临时数据已清理。
- 未重新运行与本轮改动无关的发布工具、移动壳层全套及 Next 生产构建；同日审查的 **26 发布测试 / 33 移动测试**通过记录不冒充本轮新构建证据。

## 遗留与交接

- 五项修复尚未提交；按 PROTOCOL 在 DEFERRED 保留“工作区已修复、待提交”的追踪状态。
- 改动范围：`core/story-archive*`、`st-extension/src/apps/api/{bridge*,manager*,native-secrets*}`、`chronicle/calendar*`、`newvar/{engine*,runtime*}`、新增宿主用例、三处 bundle/version 及维护文档；原有 11 月 29 日验收文档与审查记录未覆盖。后续提交需一并纳入新增文件并核对已提交产物一致性。
- 纪要保存失败恢复仍需真实 HTTP/磁盘故障与回读证据，未将受控 reject 测试等同于 ST 1.18 实际错误语义。
- 商业模型、实体设备及其他宿主版本不在本次验证范围，继续见[外部验收](../EXTERNAL-ACCEPTANCE.md)。
