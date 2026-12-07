import type { PhoneAppContext } from '../../../../core/phone-registry'
import { createImportBridge, downloadNativeAccount, type ImportInventory, type ImportTarget } from './import-bridge'
import { readImportArchive } from './import-archive'
import { executeImport, planArchive, targetExists, type ImportLog } from './import-plan'
import { downloadSTBackup } from './zip'
let running = false
function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob), anchor = document.createElement('a'); anchor.href = url; anchor.download = name; document.body.append(anchor)
  try { anchor.click() } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000) }
}
function button(text: string, action: () => void) { const node = document.createElement('button'); node.type = 'button'; node.textContent = text; node.onclick = action; return node }
export function mountImportView(body: HTMLElement, ctx: PhoneAppContext) {
  const bridge = createImportBridge(), heading = document.createElement('h3'), description = document.createElement('p'), file = document.createElement('input'), list = document.createElement('div'), status = document.createElement('p')
  heading.textContent = '导入 ZIP 与账户恢复'
  description.textContent = '在线导入角色、聊天、世界书、OpenAI 预设及全局正则／世界书选择。同名项默认跳过；勾选后替换，先下载原数据备份。其他账户文件请用离线工具恢复。执行前请回到酒馆首页。'
  file.type = 'file'; file.accept = '.zip'; file.setAttribute('aria-label', '选择酒馆备份 ZIP（最多 128 MB）'); status.setAttribute('role', 'status')
  let targets: ImportTarget[] = [], inventory: ImportInventory | undefined, task: AbortController | undefined, disposed = false
  let logs: ImportLog[] = []
  const persistLog = () => { if (typeof ctx.setAppData === 'function') ctx.setAppData({ restoreLog: logs.slice(-500), restoredAt: new Date().toISOString() }) }
  const prior = typeof ctx.getAppData === 'function' ? ctx.getAppData<{ restoreLog?: ImportLog[] }>() : undefined
  if (Array.isArray(prior?.restoreLog)) logs = prior.restoreLog.filter(item => item && typeof item.source === 'string' && typeof item.target === 'string').slice(-500)
  const receipt = button('下载恢复记录', () => downloadBlob(new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' }), 'st-stage-restore-log.json'))
  const cancel = button('取消（当前写入核对完成后停止）', () => { task?.abort(); status.textContent = '正在停止；已恢复的项目会保留。' }); cancel.hidden = true
  function draw() {
    list.replaceChildren()
    for (const target of targets) {
      const row = document.createElement('div'), label = document.createElement('label'), check = document.createElement('input'), destination = document.createElement('input')
      row.className = 'so-app-section'; check.type = 'checkbox'; check.checked = target.selected; check.disabled = target.entry.kind === 'unsupported'
      check.onchange = () => { target.selected = check.checked }
      label.append(check, ` ${target.entry.path} · ${target.entry.size} 字节${target.conflict ? ' · 同名，勾选将替换' : ''}${target.entry.kind === 'unsupported' ? ' · 离线恢复' : ''}${target.entry.kind === 'settings' ? ' · 仅正则和全局世界书选择，完整设置走离线恢复' : ''}`)
      row.append(label)
      if (['character', 'chat', 'preset'].includes(target.entry.kind)) {
        destination.value = target.name; destination.setAttribute('aria-label', `${target.entry.path} 的目标名称`)
        destination.onchange = () => {
          const before = target.name; target.name = destination.value.trim(); target.conflict = targetExists(target, inventory!)
          if (target.entry.kind === 'character') for (const chat of targets.filter(item => item.entry.kind === 'chat' && item.owner === before)) { chat.owner = target.name; chat.conflict = targetExists(chat, inventory!) }
          draw()
        }; row.append(destination)
      }
      if (target.entry.kind === 'chat') {
        const owner = document.createElement('select'); owner.setAttribute('aria-label', `${target.entry.path} 的目标角色`)
        for (const name of new Set([target.owner!, ...inventory!.characters, ...targets.filter(item => item.entry.kind === 'character').map(item => item.name)])) owner.append(new Option(name, name))
        owner.value = target.owner!; owner.onchange = () => { target.owner = owner.value; target.conflict = targetExists(target, inventory!); draw() }; row.append(owner)
      }
      list.append(row)
    }
  }
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (running) { status.textContent = '已有备份或恢复正在执行，请等待完成。'; return }
    const controller = new AbortController(); task = controller; running = true; file.disabled = apply.disabled = account.disabled = true; cancel.hidden = false
    for (const input of list.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) input.disabled = true
    try { await work(controller.signal) }
    catch (error) { if (!disposed) status.textContent = controller.signal.aborted ? '已取消；已完成项目见恢复记录，未执行的项目可重新预览。' : error instanceof Error ? error.message : '操作失败，请重试。' }
    finally { running = false; task = undefined; if (!disposed) { file.disabled = apply.disabled = account.disabled = false; cancel.hidden = true; draw() } }
  }
  file.onchange = () => { const selected = file.files?.[0]; if (!selected) return; void run(async signal => {
    targets = []; inventory = undefined; list.replaceChildren(); status.textContent = '正在校验 ZIP 与宿主清单…'
    if (selected.size > 128 * 1024 * 1024) throw new Error('ZIP 超过 128 MB，请使用离线账户恢复工具或拆分备份。')
    const archive = await readImportArchive(new Uint8Array(await selected.arrayBuffer()), signal)
    inventory = await bridge.inventory(); signal.throwIfAborted(); if (disposed) return
    targets = planArchive(archive, inventory); draw(); status.textContent = `识别 ${targets.length} 个文件，请检查选择、同名替换和聊天角色映射。`
  }) }
  const apply = button('按清单恢复（先备份同名项）', () => { if (!inventory) { status.textContent = '请先选择并预览 ZIP。'; return }; void run(async signal => {
    const fresh = await bridge.inventory()
    for (const target of targets.filter(item => item.selected)) if (targetExists(target, fresh) !== target.conflict) throw new Error('宿主清单已变化，请重新选择 ZIP 预览。')
    logs = []; persistLog(); status.textContent = '正在校验所选文件并准备恢复前备份…'
    await executeImport({ targets, inventory: fresh, bridge, signal,
      backup: files => downloadSTBackup(files, `before-restore-${Date.now()}.zip`, () => {}, { signal }),
      log: item => { logs.push(item); persistLog(); if (!disposed) status.textContent = `已核对 ${logs.filter(item => item.status === 'done').length} 项；${item.source}：${item.status}` },
    })
    status.textContent = '恢复完成。请下载记录并刷新酒馆；同名项的原数据在 before-restore 备份中。'; targets = []
  }) })
  const account = button('下载当前账户完整备份', () => { void run(async signal => {
    status.textContent = '正在下载账户备份…'; const blob = await downloadNativeAccount(signal); signal.throwIfAborted()
    downloadBlob(blob, `account-${Date.now()}.zip`); status.textContent = '账户备份已交给浏览器下载。此包可能含私人聊天和服务密钥，请仅自己保管。'
  }) })
  const guide = document.createElement('p'); guide.textContent = '完整账户备份可能含私人聊天和服务密钥，请自己保管。恢复使用试用包 tools/account-restore.cjs 或源码 scripts/restore-account.mjs。先关闭酒馆，按 BACKUP-RESTORE.md 预览并执行；工具保留整个原目录用于回退。在线导入最多 128 MB ZIP、256 MB 解压数据、单文件 64 MB；群聊、附件、主题和全部账户设置由离线工具一并处理。'
  body.append(heading, description, file, list, apply, cancel, status, receipt, account, guide)
  return () => { disposed = true; task?.abort() }
}
