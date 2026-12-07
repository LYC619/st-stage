# 全量规划 A–I：本地交付

- 用户授权完成既有规划并写好统一测试文档；长期图床／许可证按用户确认的默认方案处理。未提交、推送、发布或修改安装仓。
- `main` / 本地 `origin/main`：`0f198803615765a1fb0716abd704f6ecbb10f553`；`verified_code_head` 为已提交构建 `fe8c356ccde5e61de574e622ea35bf742cdb5ff2`。最终构建 **0.9.0+202612061722**，根目录、`st-distribution/`、`public/` 的 **66 文件**同批一致。

## 交付范围

- [A–I 清单](../../superpowers/plans/2026-12-06-complete-backlog-goal.md)全部完成工作区实现、可用环境验证与文档；各批实现依据见[持续记录](2026-12-06-complete-backlog-progress.md)。
- A–C：日历／剧情状态串行保存与回读、失败草稿和结果重试；年度约定／闰日规则；送礼、关系、传播线索的明确确认；论坛传闻和待回复事项；日期／时刻／事件场景。
- D–E：原生单聊／群聊章节，楼层变量快照，可选微信分支副本、变量方案与外观恢复／撤销；玩法包变量冲突预览与外观整合。聊天与账户设置分步保存，未声称跨文件原子性。
- F–H：图库瀑布流、微信 @、触摸／键盘调宽、Renderer 推演与持久选择；在线分类 ZIP 恢复、离线完整账户替换／回退；50 张既有素材审计、去重副本、迁移包和托管配置。
- I：最终构建单测、移动、静态检查、双版本宿主证据、统一指南、试用 ZIP 和维护交接。

## 验证证据

| 范围 | 结果与证据（均在 `test-results/`） |
| --- | --- |
| 最终构建单测／移动 | **132 文件／1384 项**、**35/35**；`backlog-all-closeout.log`、`backlog-mobile-closeout.log` |
| 静态与清单 | typecheck、lint、i18n **874 键／965 引用**、13 App 文档检查通过 |
| 恢复／发布工具 | **3/3**、**26/26**；`backlog-offline-final.log`、`backlog-release-final.log` |
| 完整宿主初轮 `1648` | ST 1.18 **17/18**、1.19.1 **16/18**；`backlog-st118-1648/`、`backlog-st1191-1648/`，原失败保留 |
| 最终构建专项 | 两版本 `backlog-st118-closeout/`、`backlog-st1191-closeout/`；Renderer、综合 App／MVU 及手机视口证据均有通过记录 |
| 最终构建补验 | ST 1.18 `backlog-st118-fixtures-final/` 与 `backlog-st118-mobile-final/`，ST 1.19.1 `backlog-st1191-fixtures-final/`；设置夹具覆盖竞态、MVU 磁盘核对、localStorage 及后台 AI 残留均已修正并复测 |

- 所有 **36 个不同宿主用例**最终均有通过证据，其中 12 个在 `1722` 重验；其余来自 `1648` 完整回归。没有将重叠次数相加，也没有声称 `1722` 两套全跑通过。
- 各轮 `environment.json` 均确认服务停止流程完成、`junctionsDetached: true`。失败日志／截图保留，便于追溯。

## 试用与后续

- [交付目录](../../../test-results/complete-backlog-trial-202612061722/)含 66 文件安装 ZIP、完整试用 ZIP、`TRIAL.md`、`verification-summary.json`、文件清单及 `SHA256SUMS.txt`。
- 完整包附[统一指南](../../COMPLETE-BACKLOG-TESTING.md)、[账户恢复](../../BACKUP-RESTORE.md)、[素材说明](../../ASSETS.md)、独立 Node.js 20+ 恢复工具与去重素材副本。
- 未配置新图床、未采购新素材、未改许可证；真实模型、实体手机／输入法、音频、读屏和其他插件组合见[外部验收](../EXTERNAL-ACCEPTANCE.md)，留给用户统一实测。
- 源码、测试、文档和三处构建仍在工作区；未来提交需一并处理旧 chunk 删除和新 chunk 新增。提交／发布需另行授权。

## 2026-12-07 最终交接核对

- 上次中断时打包进程已自行完成；两个 ZIP 均存在，未重启或覆盖运行中的任务。本轮补齐计划的 A–I 完成状态及实现／验证索引，历史进度页注明已交付。
- 重新核对 36 个不同宿主用例的最终结果、12 个最终构建用例及七轮清理记录；核对 50 个源素材哈希和去重副本。静态类型、语言／App 清单和三处 66 文件校验通过；清除移动测试生成的 `next-env.d.ts` 路径改动。
- 仅刷新完整交付包中的文档和清单，产品仍为 `1722`；两个 ZIP 均校验 CRC 与逐文件 SHA256，最终总哈希以同目录 `SHA256SUMS.txt` 为准。保留原有未提交修复，未操作安装仓。
