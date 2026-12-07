# ZIP 导入与完整账户恢复

手机「导出 → 导入 ZIP / 账户恢复」可以读取按需备份或原生账户 ZIP，先显示清单，再恢复角色 PNG、角色聊天 JSONL、世界书、OpenAI 预设和设置中的全局正则／世界书选择。其他文件会明确标为离线恢复。

在线恢复前回到酒馆首页，关闭正在打开的聊天。不要同时在其他标签页修改同一账户。角色和预设可调整目标名称，聊天可选对应角色；世界书保留原名以维持角色卡引用。同名项默认不选，勾选代表替换。替换前会下载 `before-restore-*.zip`，请保管好。导入顺序为世界书、预设、角色、聊天、设置，每项写入后回读。取消会等当前写入核对后停止；已完成项保留。失败时下载恢复记录，重新预览后再选择剩余项目，不把“响应失败”直接当成“未写入”。完成后刷新酒馆。

在线限制：ZIP 128 MB，解压总量 256 MB，单文件 64 MB，最多 10,000 条目。不接受路径穿越、同名／大小写冲突、符号链接、加密 ZIP、分卷和 ZIP64。设置恢复只覆盖明确选择的正则和全局世界书选择，不恢复服务密钥。导入的角色或聊天可携带自己的扩展内容，只导入你信任的备份。

## 完整账户

「下载当前账户完整备份」调用酒馆自己的账户导出；ZIP 可能包含私人聊天和密钥，请自己保管。ST 1.18.0 / 1.19.1 没有整包恢复 HTTP 接口，群组／群聊、Persona、附件、主题、其他后端预设、扩展数据、完整 `settings.json` 等由本项目离线工具一并恢复。

1. 停止 SillyTavern，关闭使用此账户的浏览器标签页。将 ZIP 放在待恢复账户目录之外。
2. 预览：源码仓库先执行 `pnpm install`，运行下面命令。试用包可直接用 Node 运行 `tools/account-restore.cjs`，其参数相同，不需要安装项目依赖。

```powershell
node scripts/restore-account.mjs --archive D:\backup\account.zip --data-dir D:\SillyTavern\data --user default-user --report D:\backup\restore-preview.json
```

在完整试用包目录中，使用独立工具的命令为：

```powershell
node tools/account-restore.cjs --archive D:\backup\account.zip --data-dir D:\SillyTavern\data --user default-user --report D:\backup\restore-preview.json
```

3. 核对输出里的目标路径、新增／替换文件、只保留在原目录备份中的文件。确认后加 `--apply --server-stopped` 执行。`--report` 必须指定 data 目录、输入 ZIP 和回退目录之外的新文件；执行时换一个报告名或去掉此参数，不能覆盖预览报告。报告路径含链接也会拒绝；操作失败时已预留的报告可能为空。该标志是操作者确认，工具无法证明别处没有运行中的酒馆进程。
4. 工具先校验并解压到新的相邻目录，然后将原账户完整移到 `default-user.before-restore-时间标识`，把恢复目录放回。旁边的 `.json` 记录目标、ZIP 哈希、文件清单及回退命令，不含文件正文。
5. 启动酒馆测试。需要回退时再次停止酒馆，使用记录中的 `rollback` 命令（Windows 按 PowerShell 格式生成，指向本次实际运行的工具）；恢复后的目录也会保留为 `after-restore`，不删除用户数据。移动了工具目录时改用新路径，`rollbackArgs` 保留相同参数。

默认保留目标账户现有 `secrets.json`，忽略 ZIP 中的 `secrets.json` 和 `backups/secrets_migration_*.json`（均按大小写不敏感识别）；明确需要迁移服务密钥时加 `--include-secrets`。其他插件可能把密钥放在自己的设置中，所以完整账户 ZIP 仍视为私密文件。账户登录名、密码与管理员状态属于酒馆的账户数据库，不在用户目录 ZIP 中；请先在目标酒馆创建账户，再恢复其数据目录。

离线限制：ZIP 512 MB，解压总量 1 GB，单文件 256 MB，最多 30,000 条目。更大的库请使用酒馆停止后的原生目录备份，或先按类型拆分；工具不会半恢复超限账户。含链接／junction 的账户目录需要先人工处理。ZIP 必须包含完整 `settings.json`，按需导出的最小设置包不能替换整个账户。

## 素材整理

「图库 → 素材整理 / 导出迁移包」逐张扫描选中图包（最多 200 张、单图 20 MB、总计 96 MB），报告像素、重复图和可裁透明边缘。默认导出原图；选择裁边只修改下载副本，可能改变立绘的显示比例。动态图不裁剪。加载失败的图片会列出错误，缺图时禁止声称已导出完整素材包。

素材 ZIP 包含可直接导入的 `sprite-pack.json`、按字节去重的 `images/`、保留全部表情名称的 `asset-map.json`。不包含原图 URL 上的查询参数或图床密钥。填写自己的图床目录地址，可以预览对应链接并下载链接版图包；上传仍由用户完成，未绑定新服务。

仓库素材审计：`python scripts/audit-assets.py --root assets --report test-results/asset-audit.json`（需要 Pillow）。加 `--export-cleaned <新目录>` 导出可对照的裁边副本和清单，原目录不变。仓库素材目录见 [ASSETS](ASSETS.md)。许可证保持原状，工具不会授予素材再分发权利。
