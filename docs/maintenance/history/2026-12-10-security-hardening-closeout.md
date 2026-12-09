# 两轮安全审计加固收口与移动端 E2E 验收

- 基线：`1b3a658`（`main`，领先 `origin/main`（`dd57597`，代码基线 `887591b`）5 个提交，工作区干净）。
- 目标：补齐上一轮交付遗留的两项收尾：P2-12 改动后的 `pnpm test:mobile` 实测，以及维护文档的已验证提交同步。

## 本轮覆盖的代码提交

1. `90838c5` fix(security)：处理审计 P1-1、P1-2 及关键 P2 项，涉及 appointments、cloud-export 导入桥与设置、mvu bridge、newvar runtime、renderer runtime、shared chat-metadata / verified-settings、story-journal 章节恢复，并补充对应单测。
2. `1b3a658` fix(security)：关闭第二轮审计 P2-6/9/10/11/12 边界缺陷，涉及 gallery asset-tools、newvar engine、path-utils、新增 `shared/safe-image-url`（含单测）、story-journal 附件与 packs、wechat bridge，以及中英 locale 文案。P2-12 调整了移动端处理上限。

两次提交都已同步重建三处产物（根目录、`public/`、`st-distribution/`），构建戳为 `0.9.0+202612092335`。

## 验证结果（本地，2026-12-09 23:5x +0800 起）

- `pnpm test:mobile`：**35/35** 通过（desktop-butler / mobile / mobile-small，1.2m，退出码 0）。P2-12 未造成移动端回归。日志中的 `NO_COLOR`/`FORCE_COLOR` 警告是环境变量冲突，与结果无关。
- `pnpm test`：**134 文件 / 1408 单测**全部通过。
- `pnpm typecheck`、`pnpm lint`：退出码 0。
- `node scripts/verify-i18n-completeness.mjs`：通过（**875 键 / 967 引用**）。
- `PROTOCOL.md` 陈旧性校验：`1b3a658` 是 HEAD 的祖先，且其后无产品改动。
- 三端构建与产物一致性沿用加固提交时的全绿结果，本轮未重新构建、未改时间戳。
- 跑 E2E 时 `next dev` 改写了 `next-env.d.ts`（类型引用路径改为 `.next/dev/types`），属工具生成噪音，已还原，不入提交。

以上均为自动化证据，未在真实 SillyTavern 中做人工验证。

## 遗留（需作者拍板）

- 自建图床白名单策略：`safe-image-url` 的外链白名单是写死的常量 `TRUSTED_IMAGE_HOSTS`（`i.ibb.co`、`files.catbox.moe`、`litter.catbox.moe`，仅 HTTPS、不带凭据），另外放行同源/相对路径和 256KB 以内的位图 data 地址。是否允许用户自定义图床域名、以及校验粒度，需作者决定。
- 真实 ST 1.18 / 1.19 群聊元数据回读验证：`90838c5` 对 `chat-metadata` 只改了 `storyIdentity` 的兜底顺序（P2-8：稳定 key → 头像文件 → 角色名），群聊分支 `group:<groupId>::<chatId>` 未改动，且本次改动没有专门单测。需在真实宿主中确认单聊和群聊的身份键与元数据读写回读一致，且旧存档不会因键变化而丢失关联。

## 边界

- 仅本地提交，未执行 `git push`，未发布对外包。
- 未触碰安装仓 `../st-stage-ext`（仍为 `0.9.0+202611281322`）。
