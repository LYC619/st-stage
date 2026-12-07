import { isArchiveSegment } from './archive-path'
import type { ImportArchive } from './import-archive'
import { chatLines, decode, jsonObject } from './import-archive'
import { minimalRestoreSettings } from './import-settings'
import type { ImportBridge, ImportInventory, ImportTarget } from './import-bridge'
import type { ExportFile } from './types'
export const sameName = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()
export function targetExists(target: ImportTarget, inventory: ImportInventory) {
  const kind = target.entry.kind
  const names = kind === 'character' ? inventory.characters : kind === 'world' ? inventory.worlds : kind === 'preset' ? inventory.presets : kind === 'chat' ? Object.entries(inventory.chats).find(([owner]) => sameName(owner, target.owner ?? ''))?.[1] ?? [] : []
  return kind === 'settings' || names.some(name => sameName(name, target.name))
}
export function planArchive(archive: ImportArchive, inventory: ImportInventory): ImportTarget[] {
  return archive.entries.map(entry => {
    const target: ImportTarget = { entry, name: entry.name, owner: entry.owner, selected: false, conflict: false }
    target.conflict = targetExists(target, inventory)
    target.selected = !target.conflict && !['unsupported', 'settings'].includes(entry.kind)
    return target
  })
}
export function validateImportTargets(targets: ImportTarget[], inventory: ImportInventory) {
  const selected = targets.filter(target => target.selected), seen = new Set<string>()
  if (!selected.length) throw new Error('请至少选择一项。')
  const characters = [...inventory.characters, ...selected.filter(target => target.entry.kind === 'character').map(target => target.name)]
  for (const target of selected) {
    if (target.entry.kind === 'unsupported' || !isArchiveSegment(target.name) || (target.owner !== undefined && !isArchiveSegment(target.owner))) throw new Error('目标文件名无效。')
    if (target.entry.kind === 'chat' && !characters.includes(target.owner!)) throw new Error(`聊天「${target.entry.path}」没有匹配角色，请选择角色映射或同时导入角色卡。`)
    const identity = `${target.entry.kind}/${target.owner ?? ''}/${target.name}`.normalize('NFC').toLowerCase()
    if (seen.has(identity)) throw new Error('所选文件映射到了相同目标，请调整名称。')
    seen.add(identity)
  }
  return selected.sort((a, b) => ['world', 'preset', 'character', 'chat', 'settings'].indexOf(a.entry.kind) - ['world', 'preset', 'character', 'chat', 'settings'].indexOf(b.entry.kind))
}
export interface ImportLog { source: string; target: string; status: 'done' | 'failed' | 'unknown'; error?: string }
/** Validate every byte and prepare replacements before the first host write. Cancel only between writes. */
export async function executeImport(options: {
  targets: ImportTarget[]; inventory: ImportInventory; bridge: ImportBridge; signal: AbortSignal
  backup: (files: ExportFile[]) => Promise<void>; log: (entry: ImportLog) => void
}) {
  const { bridge, signal } = options
  const targets = validateImportTargets(options.targets, options.inventory), bytes = new Map<ImportTarget, Uint8Array>(), backups: ExportFile[] = []
  for (const target of targets) {
    signal.throwIfAborted()
    const data = await target.entry.read(signal); bytes.set(target, data)
    if (target.entry.kind === 'chat') chatLines(decode(data))
    else if (target.entry.kind === 'settings') minimalRestoreSettings(jsonObject(decode(data)))
    else if (target.entry.kind === 'world' || target.entry.kind === 'preset') {
      const value = jsonObject(decode(data)); if (target.entry.kind === 'world' && (!value.entries || typeof value.entries !== 'object')) throw new Error('世界书缺少 entries。')
    } else if (target.entry.kind === 'character' && [137, 80, 78, 71, 13, 10, 26, 10].some((value, i) => data[i] !== value)) throw new Error('角色卡不是 PNG。')
    const backup = await bridge.backup(target, signal); if (backup) backups.push(backup)
  }
  if (backups.length) await options.backup(backups)
  signal.throwIfAborted()
  for (const target of targets) {
    signal.throwIfAborted()
    const item = { source: target.entry.path, target: `${target.owner ? `${target.owner}/` : ''}${target.name}` }
    try {
      // A cancelled HTTP write may still complete on the server. Finish its verification first.
      await bridge.write(target, bytes.get(target)!, AbortSignal.timeout(60000))
      options.log({ ...item, status: 'done' })
    } catch (error) {
      options.log({ ...item, status: 'unknown', error: error instanceof Error ? error.message : '写入或回读失败' })
      throw new Error('恢复已停止。最后一项可能已写入，请刷新清单核对后重试；此前成功项见恢复记录。', { cause: error })
    }
  }
}
