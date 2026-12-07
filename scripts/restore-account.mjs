#!/usr/bin/env node
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { inspectSafeZip, safeArchivePath } from '../core/archives/safe-zip.mjs'

const exists = async file => { try { await fs.lstat(file); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error } }
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const archiveKey = value => value.normalize('NFC').toLowerCase()
const isSecret = file => file === 'secrets.json' || /^backups\/secrets_migration_.*\.json$/.test(file)
const filesystemKey = value => process.platform === 'win32' ? archiveKey(path.resolve(value)) : path.resolve(value)
const within = (file, directory) => {
  const fileKey = filesystemKey(file), directoryKey = filesystemKey(directory)
  return fileKey === directoryKey || fileKey.startsWith(directoryKey.endsWith(path.sep) ? directoryKey : directoryKey + path.sep)
}
export async function assertNoLinks(root) {
  let current = path.resolve(root)
  while (true) {
    if (await exists(current)) { const stat = await fs.lstat(current); if (stat.isSymbolicLink()) throw new Error('恢复路径包含符号链接／junction，请使用真实目录。') }
    const parent = path.dirname(current); if (parent === current) break; current = parent
  }
}
async function treeFiles(root) {
  if (!await exists(root)) return []
  const files = []
  async function scan(directory, prefix) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name, file = path.join(directory, entry.name)
      if (entry.isSymbolicLink()) throw new Error('账户目录含链接，无法保证完整回退，请先人工核对。')
      if (entry.isDirectory()) await scan(file, relative)
      else if (entry.isFile()) files.push({ path: relative, size: (await fs.stat(file)).size })
      else throw new Error('账户目录包含非普通文件。')
    }
  }
  await scan(root, '')
  return files.sort((a, b) => a.path.localeCompare(b.path))
}
function targetPaths(dataDir, user) {
  if (!safeArchivePath(user) || user.includes('/')) throw new Error('--user 必须是一个有效的账户目录名。')
  const parent = path.resolve(dataDir), target = path.resolve(parent, user)
  if (path.dirname(target) !== parent || target === parent) throw new Error('账户目标必须直接位于指定 data 目录内。')
  return { parent, target }
}
/** Default is read-only preview. Account credentials in secrets.json stay local unless explicitly selected. */
export async function restoreAccount(options) {
  const { parent, target } = targetPaths(options.dataDir, options.user)
  await assertNoLinks(parent); await assertNoLinks(target)
  if (!(await fs.stat(parent)).isDirectory()) throw new Error('--data-dir 必须是现有的 SillyTavern data 目录。')
  const archivePath = path.resolve(options.archive)
  if (within(archivePath, target)) throw new Error('请先把 ZIP 移到账户目录外，再执行恢复。')
  if ((await fs.stat(archivePath)).size > 512 * 1024 * 1024) throw new Error('当前离线工具最多处理 512 MB ZIP，请按文档分批恢复或使用原生目录备份。')
  const zipBytes = await fs.readFile(archivePath)
  const entries = await inspectSafeZip(zipBytes, { maxArchive: 512 * 1024 * 1024, maxTotal: 1024 * 1024 * 1024, maxEntry: 256 * 1024 * 1024, maxFiles: 30000 })
  const prefix = entries.length && entries.every(entry => entry.path.startsWith(`${options.user}/`)) ? `${options.user}/` : ''
  const files = entries.map(entry => ({ ...entry, path: entry.path.slice(prefix.length) }))
  const settings = files.find(entry => entry.path === 'settings.json')
  if (!settings) throw new Error('缺少 settings.json，不是完整账户备份。')
  const settingsData = JSON.parse(new TextDecoder().decode(await settings.read()))
  if (!settingsData || typeof settingsData !== 'object' || typeof settingsData.main_api !== 'string' || typeof settingsData.username !== 'string') throw new Error('此 ZIP 只有部分设置。请用手机内按类型导入，不能替换整个账户。')
  const existing = await treeFiles(target)
  const selected = files.filter(file => options.includeSecrets || !isSecret(archiveKey(file.path)))
  const selectedNames = new Set(selected.map(file => archiveKey(file.path)))
  const localSecrets = existing.filter(file => archiveKey(file.path) === 'secrets.json')
  if (!options.includeSecrets && localSecrets.length > 1) throw new Error('账户存在多个大小写不同的 secrets.json，请先核对要保留的本机密钥文件。')
  const plan = {
    format: 'st-stage-account-restore', version: 1, archiveSha256: hash(zipBytes), target,
    files: selected.map(file => ({ path: file.path, bytes: file.size, action: existing.some(old => archiveKey(old.path) === archiveKey(file.path)) ? 'replace' : 'add' })),
    retainedSecrets: !options.includeSecrets && localSecrets.length === 1,
    archiveSecretsSelected: !!options.includeSecrets,
    omittedFromReplacement: existing.filter(file => !selectedNames.has(archiveKey(file.path)) && !(archiveKey(file.path) === 'secrets.json' && !options.includeSecrets)).map(file => file.path),
    note: '替换账户目录；原目录完整保留在旁边的恢复备份中。账户登录名／密码数据库不在账户 ZIP 中，不会修改。',
  }
  // Fully check the archive on preview as well, without retaining all decompressed bytes.
  for (const file of selected) await file.read()
  if (!options.apply) return { ...plan, applied: false }
  if (!options.serverStopped) throw new Error('请停止 SillyTavern 后添加 --server-stopped。运行中的宿主会覆盖恢复结果。')
  const stamp = `${Date.now()}-${randomUUID().slice(0, 8)}`, stage = path.join(parent, `.st-stage-restore-${stamp}`), backup = path.join(parent, `${options.user}.before-restore-${stamp}`)
  await fs.mkdir(stage, { recursive: false })
  let movedOriginal = false, installed = false
  try {
    for (const file of selected) {
      const destination = path.resolve(stage, ...file.path.split('/'))
      if (!destination.startsWith(stage + path.sep)) throw new Error('恢复文件超出目标目录。')
      await fs.mkdir(path.dirname(destination), { recursive: true })
      await fs.writeFile(destination, await file.read(), { flag: 'wx' })
    }
    if (plan.retainedSecrets) await fs.copyFile(path.join(target, localSecrets[0].path), path.join(stage, 'secrets.json'))
    // Write a receipt outside the user directory before swapping; it contains paths/hashes only.
    const receipt = `${backup}.json`
    const rollbackArgs = ['--rollback', backup, '--data-dir', parent, '--user', options.user, '--apply', '--server-stopped']
    const quote = value => "'" + (process.platform === 'win32' ? value.replaceAll("'", "''") : value.replaceAll("'", "'\\''")) + "'"
    const command = path.resolve(options.command ?? 'scripts/restore-account.mjs')
    await fs.writeFile(receipt, JSON.stringify({ ...plan, backup, createdAt: new Date().toISOString(), rollbackArgs,
      rollback: ['node', quote(command), ...rollbackArgs.map(quote)].join(' ') }, null, 2), { flag: 'wx' })
    await assertNoLinks(target)
    if (await exists(target)) { await fs.rename(target, backup); movedOriginal = true }
    await fs.rename(stage, target); installed = true
    return { ...plan, applied: true, backup: movedOriginal ? backup : null, receipt }
  } catch (error) {
    if (movedOriginal && !installed) {
      try { await fs.rename(backup, target) } catch (rollbackError) { console.error('原账户仍在备份目录，自动回退失败：', backup, rollbackError.message) }
    }
    throw error
  } finally {
    // Stage is a fixed direct child created by this function, never an archive-provided path.
    if (!installed && path.dirname(stage) === parent && await exists(stage)) await fs.rm(stage, { recursive: true, force: true })
  }
}
export async function rollbackAccount(options) {
  const { parent, target } = targetPaths(options.dataDir, options.user), backup = path.resolve(options.rollback)
  if (path.dirname(backup) !== parent || !path.basename(backup).startsWith(`${options.user}.before-restore-`)) throw new Error('回退只接受本账户旁的 before-restore 目录。')
  await assertNoLinks(target); await assertNoLinks(backup)
  const receipt = JSON.parse(await fs.readFile(`${backup}.json`, 'utf8'))
  if (receipt.format !== 'st-stage-account-restore' || receipt.target !== target || receipt.backup !== backup) throw new Error('回退记录与账户不匹配。')
  await treeFiles(backup)
  if (!options.apply) return { target, backup, applied: false }
  if (!options.serverStopped) throw new Error('回退前请关闭酒馆，并添加 --server-stopped。')
  const currentBackup = path.join(parent, `${options.user}.after-restore-${Date.now()}-${randomUUID().slice(0, 8)}`)
  let moved = false
  try {
    if (await exists(target)) { await fs.rename(target, currentBackup); moved = true }
    await fs.rename(backup, target)
  } catch (error) { if (moved) await fs.rename(currentBackup, target); throw error }
  return { target, previousRestoredAccount: moved ? currentBackup : null, applied: true }
}
export async function main(args = process.argv.slice(2)) {
  const options = { command: process.argv[1] }
  const values = new Map([['--archive', 'archive'], ['--data-dir', 'dataDir'], ['--user', 'user'], ['--rollback', 'rollback'], ['--report', 'report']])
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    if (values.has(flag)) { if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`缺少 ${flag} 参数。`); options[values.get(flag)] = args[++i] }
    else if (flag === '--apply') options.apply = true
    else if (flag === '--server-stopped') options.serverStopped = true
    else if (flag === '--include-secrets') options.includeSecrets = true
    else throw new Error(`未知参数：${flag}`)
  }
  if (!options.dataDir || !options.user || (!options.archive && !options.rollback)) throw new Error('用法：node scripts/restore-account.mjs --archive backup.zip --data-dir <ST/data> --user default-user [--report preview.json] [--apply --server-stopped] [--include-secrets]；默认仅预览。')
  // Reserve a new report before any account mutation. Never truncate an input or account file.
  let report
  if (options.report) {
    const destination = path.resolve(options.report)
    if (within(destination, options.dataDir) || options.archive && filesystemKey(destination) === filesystemKey(options.archive)
      || options.rollback && within(destination, options.rollback)) throw new Error('--report 必须是 data 目录、输入 ZIP 和回退目录之外的新文件。')
    await assertNoLinks(destination)
    report = await fs.open(destination, 'wx')
  }
  try {
    const result = options.rollback ? await rollbackAccount(options) : await restoreAccount(options)
    if (report) await report.writeFile(JSON.stringify(result, null, 2))
    console.log(JSON.stringify(result, null, 2))
  } finally { await report?.close() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch(error => { console.error(error.message); process.exitCode = 1 })
