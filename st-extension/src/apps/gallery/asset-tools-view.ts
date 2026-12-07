import type { PhoneAppContext } from '../../../../core/phone-registry'
import { auditPack, hostingBase, migrationFiles, type AssetAudit } from './asset-tools'
import { downloadSTBackup } from '../cloud-export/zip'
import type { SpritePackFileV3 } from '../../../../core/types'
export function mountAssetTools(body: HTMLElement, ctx: PhoneAppContext) {
  const title = document.createElement('h3'), hint = document.createElement('p'), packs = document.createElement('select'), scan = document.createElement('button'), cancel = document.createElement('button'), results = document.createElement('div'), status = document.createElement('p')
  title.textContent = '素材整理与迁移'; hint.textContent = '扫描当前图包，检查重复图片与透明边缘。结果只写入下载副本；动态图片保留原格式。远程图片需图床允许跨域读取。'
  packs.setAttribute('aria-label', '选择要整理的图包'); for (const pack of ctx.getSettings().packs) packs.append(new Option(`${pack.name}（${pack.sprites.length} 张）`, pack.id))
  scan.type = cancel.type = 'button'; scan.textContent = '扫描图片'; cancel.textContent = '取消'; cancel.hidden = true; status.setAttribute('role', 'status')
  const trim = document.createElement('input'), label = document.createElement('label'); trim.type = 'checkbox'; label.append(trim, ' 导出时裁掉完全透明的边缘（显示比例可能变化）')
  const save = document.createElement('button'); save.type = 'button'; save.textContent = '下载素材包与迁移清单'; save.disabled = true
  const base = document.createElement('input'); base.type = 'url'; base.placeholder = 'https://你的图床/素材目录/'; base.setAttribute('aria-label', '迁移后的图床目录地址')
  const hostPreview = document.createElement('button'); hostPreview.type = 'button'; hostPreview.textContent = '预览图床地址并下载链接版图包'; hostPreview.disabled = true
  let disposed = false, controller: AbortController | undefined, rows: AssetAudit[] = [], snapshot = ctx.getSettings().packs.find(pack => pack.id === packs.value)
  function draw() {
    results.replaceChildren()
    for (const row of rows) {
      const item = document.createElement('p'); item.textContent = `${row.tag}：${row.bytes ?? 0} 字节${row.width ? ` · ${row.width}×${row.height}` : ''}${row.cleaned ? ` → 裁边 ${row.bounds!.width}×${row.bounds!.height}` : ''}${row.duplicateOf ? ` · 与「${row.duplicateOf}」相同` : ''}${row.error ? ` · ${row.error}` : ''}`; results.append(item)
    }
  }
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (controller) return
    const task = new AbortController(); controller = task; scan.disabled = packs.disabled = trim.disabled = true; save.disabled = hostPreview.disabled = true; cancel.hidden = false
    try { await action(task.signal) }
    catch (error) { if (!disposed) status.textContent = task.signal.aborted ? '已取消。' : error instanceof Error ? error.message : '素材整理失败，请重试。' }
    finally { controller = undefined; if (!disposed) { scan.disabled = packs.disabled = trim.disabled = false; save.disabled = hostPreview.disabled = !snapshot || rows.length !== snapshot.sprites.length || rows.some(row => !row.data); cancel.hidden = true } }
  }
  packs.onchange = () => { rows = []; snapshot = undefined; save.disabled = hostPreview.disabled = true; results.replaceChildren(); status.textContent = '' }
  scan.onclick = () => { void run(async signal => {
    const selected = ctx.getSettings().packs.find(pack => pack.id === packs.value); if (!selected) throw new Error('请先创建图包。')
    snapshot = structuredClone(selected); rows = []; status.textContent = '正在逐张读取图片…'
    rows = await auditPack(snapshot, signal, next => { if (!disposed) { rows = next; draw(); status.textContent = `已扫描 ${rows.length} / ${snapshot!.sprites.length}` } })
    status.textContent = `扫描完成：${rows.filter(row => row.duplicateOf).length} 张重复，${rows.filter(row => row.cleaned).length} 张可裁透明边缘，${rows.filter(row => row.error).length} 项提示。`
  }) }
  cancel.onclick = () => controller?.abort()
  save.onclick = () => { void run(async signal => {
    const files = await migrationFiles(snapshot!, rows, trim.checked); signal.throwIfAborted()
    await downloadSTBackup(files, `sprite-assets-${Date.now()}.zip`, progress => { if (!disposed) status.textContent = `正在打包 ${Math.round(progress.percent)}%` }, { signal })
    status.textContent = '素材包已交给浏览器下载；解压后可导入 sprite-pack.json。'
  }) }
  hostPreview.onclick = () => { void run(async signal => {
    const prefix = hostingBase(base.value), files = await migrationFiles(snapshot!, rows, trim.checked)
    const mapping = JSON.parse(String(files.find(file => file.path === 'asset-map.json')!.data)) as { assets: { path: string }[] }
    const pack = JSON.parse(String(files.find(file => file.path === 'sprite-pack.json')!.data)) as SpritePackFileV3
    pack.sprites = pack.sprites.map((sprite, index) => { const { data: _data, ...fields } = sprite; return { ...fields, url: new URL(mapping.assets[index].path, prefix).href } })
    results.replaceChildren()
    for (const sprite of pack.sprites) { const line = document.createElement('p'); line.textContent = `${sprite.tag} → ${sprite.url}`; results.append(line) }
    signal.throwIfAborted()
    await downloadSTBackup([{ path: 'sprite-pack-hosted.json', data: JSON.stringify(pack, null, 2) }, { path: 'hosting.json', data: JSON.stringify({ base: prefix, assets: mapping.assets }, null, 2) }], 'sprite-hosting-config.zip', () => {}, { signal })
    status.textContent = '已列出迁移地址并下载链接版图包。将素材包中的 images 目录上传至对应目录后，再导入链接版图包；此操作未上传图片。'
  }) }
  body.append(title, hint, packs, scan, cancel, status, results, label, save, base, hostPreview)
  return () => { disposed = true; controller?.abort() }
}
