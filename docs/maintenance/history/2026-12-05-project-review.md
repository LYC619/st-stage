# 项目审查（2026-12-05）

- 基线：`main` / 本地 `origin/main` = `0f198803615765a1fb0716abd704f6ecbb10f553`，未 fetch；构建 `fe8c356ccde5e61de574e622ea35bf742cdb5ff2`，版本 `0.9.0+202611281322`。两项维护基线检查通过。
- 并发上限 2 个代理；单测及移动端 worker 均为 2。审查 core、生命周期、变量/渲染、剧情/纪要/日历、微信、API、导出和图片持久化；本轮未修改产品代码、重建、提交、推送或发布。
- 已有未提交的 `BROWSER-ACCEPTANCE.md`、`CURRENT.md`、`EXTERNAL-ACCEPTANCE.md` 和 11 月 29 日验收记录全部保留；仅在 CURRENT 上追加本轮有效状态，并更新 DEFERRED 与本文。

## 已确认问题（2 项 P1、3 项 P2）

### R1205-01 · P1 · 首次配置官方渠道密钥后无法连接

- 位置：[api/bridge.ts:178](../../../st-extension/src/apps/api/bridge.ts#L178)。百工旧连接档案的 `writeSecret` 直接请求后端后清空密钥输入框，没有刷新宿主前端 `secret_state`。
- 触发：ST 当前页面尚无 OpenAI / Claude / OpenRouter 等目标渠道的密钥槽状态，首次从该档案入口启用渠道。ST 1.18 的真实 `onConnectButtonClick` 在输入框为空且 `secret_state` 缺槽时直接返回，根本不发送连接状态请求；已有槽状态或 Custom 渠道不属于此触发条件。
- 复现：真实扩展模块 + 隔离 ST 1.18 连接函数 + 合成 DOM/网络；后端写密钥 1 次、前端写入 0 次、连接请求 0 次，最终超时。未访问实际密钥或商业 API。
- 建议：完成密钥写入后同步宿主前端密钥状态，或走宿主维护状态的写入接口；保留避免重复创建密钥的约束。

### R1205-02 · P1 · 重复的长 emoji 图片标题阻塞页面

- 位置：[core/story-archive.ts:76](../../../core/story-archive.ts#L76)。`uniqueTag` 按 Unicode 码点截取 stem，而 `normalizeTag` 按 UTF-16 单元截断至 20，后缀被反复截掉。
- 触发：同一故事中保存两张不同 URL、相同标题 `😀` 重复 10 次的图片；标题可来自消息图片 alt/title。第二次保存同步循环需达到约十亿量级后缀才可能改变候选名，长时间占用浏览器主线程。
- 复现：同长度 ASCII 对照完成；真实 `upsertStorySprite` 的 emoji 重名调用被 VM 1000 ms 强制限时中断。
- 建议：使用与规范化一致的长度单位预留后缀，避开拆分代理对，并给冲突搜索设有效上限。

### R1205-03 · P2 · 改渠道后旧模型列表仍写入当前档案

- 位置：[api/manager.ts:138](../../../st-extension/src/apps/api/manager.ts#L138)。异步结果只比较 draft 对象身份，来源、URL、Key 等修改保留同一对象。
- 复现：自定义接口获取模型期间将来源切为 Claude，旧请求返回后仍弹出选择框；确认保存后得到 `source=claude`、`model=old-custom-model`，导致后续使用错误模型。
- 建议：结果回写同时校验请求版本和连接参数快照，连接参数变化即使旧请求失效。

### R1205-04 · P2 · 日历部分返回后停止同日自动补全

- 位置：[calendar-controller.ts:49](../../../st-extension/src/apps/chronicle/calendar-controller.ts#L49)。生成器允许只返回部分有效日期，但控制器保存后无条件写 `lastCheck`，下次自动调用在计算缺口前退出。
- 复现：空日历请求七天，受控 AI 只返回今天一条有效记录；连续两次自动触发后仍只有 1 天且 AI 仅调用 1 次，无错误提示。需要手动刷新、剧情日期变化或重载才能继续补齐。
- 建议：仅在七天缺口完全关闭后记为已完成；部分结果应保留并允许后续自动补齐。

### R1205-05 · P2 · 新变量的删除操作实际恢复默认值

- 位置：[newvar/runtime.ts:300](../../../st-extension/src/apps/newvar/runtime.ts#L300)，并见 `getCurrentState` 第 142 行的 `fillDefaults`。
- 复现：定义数字变量默认 50，手动改为 75，再确认“删除变量”；快照删掉该路径后，随即重注入/重绘又从仍存在的 schema 补回 50。AI 的 remove 指令也有同样的状态语义冲突。
- 建议：区分“尚未初始化”与“明确删除”；若定义不允许删除，则收敛删除入口和提示词，明确提供重置语义。

## 验证证据与限制

- 新跑通过：`pnpm test --maxWorkers=2` **112 文件 / 1273 项**；`pnpm test:release` **26/26**；`pnpm test:mobile --workers=2` **33/33**；`pnpm typecheck --incremental false`、`pnpm lint --max-warnings 0`。
- i18n **874 键 / 964 引用**、README **13 App**、根目录/distribution/public 的工作树与 `--committed` **60 文件**一致性全部通过。移动测试生成的 `next-env.d.ts` 改动已还原，3101 测试服务已退出。
- 定向证据：[核心复现脚本](../../../test-results/review-2026-12-05/reproduce.mjs)、[结果 JSON](../../../test-results/review-2026-12-05/results.json)、[API 复现脚本](../../../test-results/review-2026-12-05-api-repro.cjs)。执行命令分别为 `node test-results/review-2026-12-05/reproduce.mjs` 和 `node test-results/review-2026-12-05-api-repro.cjs`；证据在忽略目录，不纳入提交。
- 另有持久化验证缺口：`shared/chat-metadata.ts:39` 先改内存再保存；受控 `saveMetadata` reject 时，纪要游标仍前移且重试不再保存。但隔离 ST 1.18 的 `saveChatConditional` 实际在内部吞掉保存异常并 resolve，不能把该受控 reject 路径当作真实 ST 同等故障证据。本项不计入上面五项，后续需用磁盘/HTTP 保存失败及回读验证真实恢复能力。
- 本轮未重跑真实 ST 浏览器全套、商业模型或实体设备验收，也未重跑 Next 生产构建；已有真实安装仓证据继续见 [11 月 29 日记录](2026-11-29-install-host-acceptance.md)与[外部验收](../EXTERNAL-ACCEPTANCE.md)。新发现均待修复，见 [DEFERRED](../DEFERRED.md)。
