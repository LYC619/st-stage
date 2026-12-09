import type { SpritePack } from '../../../../core/types'
import { exportPack, isSafeSpriteUrl } from '../../../../core/pack-io'
import type { ExportFile } from '../cloud-export/types'
import { isMobile } from '../butler/bridge'
export interface PixelBounds { x: number; y: number; width: number; height: number }
/** Alpha > 0 preserves soft antialiased edges; an empty image has no crop. */
export function opaqueBounds(pixels: Uint8ClampedArray, width: number, height: number): PixelBounds | undefined {
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4 + 3] > 0) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
  }
  return right < 0 ? undefined : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}
export interface AssetAudit { index: number; tag: string; bytes?: number; width?: number; height?: number; bounds?: PixelBounds; duplicateOf?: string; error?: string; data?: string; cleaned?: string }
async function dataUri(blob: Blob) {
  return new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('读取图片失败。')); reader.readAsDataURL(blob) })
}
async function limitedBlob(response: Response, signal: AbortSignal) {
  const limit = 20 * 1024 * 1024
  if (Number(response.headers.get('content-length')) > limit) throw new Error('图片超过 20 MB，跳过处理。')
  const reader = response.body?.getReader()
  if (!reader) { const blob = await response.blob(); if (blob.size > limit) throw new Error('图片超过 20 MB。'); return blob }
  const chunks: Uint8Array[] = []; let size = 0
  try {
    while (true) { signal.throwIfAborted(); const next = await reader.read(); if (next.done) break; size += next.value.length; if (size > limit) throw new Error('图片超过 20 MB。'); chunks.push(next.value) }
  } catch (error) { await reader.cancel().catch(cancelError => console.warn('[st-stage:assets] 取消图片流失败', cancelError)); throw error }
  finally { reader.releaseLock() }
  return new Blob(chunks, { type: response.headers.get('content-type') || '' })
}
function imageElement(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image(), abort = () => { image.src = ''; cleanup(); reject(signal.reason) }
    const cleanup = () => { signal.removeEventListener('abort', abort); image.onload = image.onerror = null }
    image.onload = () => { cleanup(); resolve(image) }; image.onerror = () => { cleanup(); reject(new Error('浏览器无法解码此图片。')) }
    signal.addEventListener('abort', abort, { once: true }); image.src = url
  })
}
/** 移动端标签页内存小：批次与像素上限按设备收紧，防止整理大图包时崩溃。 */
export function auditLimits(mobile: boolean) {
  return mobile ? { batchBytes: 24 * 1024 * 1024, pixels: 4_000_000, label: '24 MB', pixelLabel: '400 万' } : { batchBytes: 96 * 1024 * 1024, pixels: 16_000_000, label: '96 MB', pixelLabel: '1600 万' }
}
/** 只保留摘要做去重，不在内存里囤积每张图的原始字节（旧实现为 O(n²) 逐字节比较）。 */
export async function digestHex(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return `${bytes.length}:${Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')}`
}
export async function auditPack(pack: SpritePack, signal: AbortSignal, progress: (rows: AssetAudit[]) => void, mobile = isMobile()): Promise<AssetAudit[]> {
  const rows: AssetAudit[] = [], originals = new Map<string, string>(), limits = auditLimits(mobile); let total = 0
  if (pack.sprites.length > 200) throw new Error('每次最多整理 200 张，请先拆分图包。')
  for (const [index, sprite] of pack.sprites.entries()) {
    signal.throwIfAborted()
    const row: AssetAudit = { index, tag: sprite.tag }
    try {
      if (!isSafeSpriteUrl(sprite.url)) throw new Error('图源地址不受支持。')
      const task = AbortSignal.any([signal, AbortSignal.timeout(20000)])
      const response = await fetch(sprite.url, { signal: task, credentials: 'same-origin' })
      if (!response.ok) throw new Error(`图片读取失败（${response.status}）。`)
      const blob = await limitedBlob(response, task)
      if (!/^image\/(png|jpe?g|webp|gif|avif|bmp)$/i.test(blob.type)) throw new Error('图源未返回受支持的位图类型。')
      const bytes = new Uint8Array(await blob.arrayBuffer()); total += bytes.length
      if (total > limits.batchBytes) throw new Error(`本批图片超过 ${limits.label}，请拆分图包。`)
      row.bytes = bytes.length
      const digest = await digestHex(bytes), duplicate = originals.get(digest)
      if (duplicate) row.duplicateOf = duplicate
      else originals.set(digest, sprite.tag)
      row.data = await dataUri(blob)
      // Animated GIF/WebP/APNG are kept byte-for-byte; no automatic frame flattening.
      // ANIM (WebP) / acTL (APNG) 位于文件头部，只解码前 64 KB，避免整图再复制一份字符串。
      const marker = new TextDecoder('latin1').decode(bytes.subarray(0, 64 * 1024))
      const animated = blob.type === 'image/gif' || marker.includes('ANIM') || marker.includes('acTL')
      const url = URL.createObjectURL(blob)
      try {
        const image = await imageElement(url, task); row.width = image.naturalWidth; row.height = image.naturalHeight
        if (row.width * row.height > limits.pixels) throw new Error(`像素超过 ${limits.pixelLabel}，保留原图但跳过透明裁边。`)
        if (!animated) {
          const canvas = document.createElement('canvas'); canvas.width = row.width; canvas.height = row.height
          const context = canvas.getContext('2d'); if (!context) throw new Error('浏览器不支持画布处理。')
          context.drawImage(image, 0, 0); row.bounds = opaqueBounds(context.getImageData(0, 0, row.width, row.height).data, row.width, row.height)
          const bounds = row.bounds
          if (bounds && (bounds.width !== row.width || bounds.height !== row.height)) {
            const cropped = document.createElement('canvas'); cropped.width = bounds.width; cropped.height = bounds.height
            cropped.getContext('2d')!.drawImage(canvas, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height)
            row.cleaned = cropped.toDataURL('image/png')
          }
        }
      } finally { URL.revokeObjectURL(url) }
    } catch (error) {
      signal.throwIfAborted(); row.error = error instanceof Error ? error.message : '图片处理失败。'; console.warn('[st-stage:assets] 图片整理失败', sprite.tag, error)
    }
    rows.push(row); progress([...rows])
    if (total > limits.batchBytes) throw new Error(`本批图片超过 ${limits.label}，请拆分后重试。`)
  }
  return rows
}
/** Self-contained pack: one embedded JSON for existing import, separate images and mapping for hosting. */
export async function migrationFiles(pack: SpritePack, rows: AssetAudit[], trim: boolean): Promise<ExportFile[]> {
  if (rows.length !== pack.sprites.length || rows.some(row => !row.data)) throw new Error('存在未读取的图片，无法生成完整素材包。请修复图源后重新扫描。')
  const file = await exportPack({ ...pack, sprites: [] }), files: ExportFile[] = [], sprites: typeof file.sprites = [], map: Array<Record<string, unknown>> = []
  const seen = new Map<string, string>()
  for (const [index, sprite] of pack.sprites.entries()) {
    const row = rows.find(row => row.index === index)!, data = trim && row.cleaned ? row.cleaned : row.data!
    const match = /^data:image\/(png|jpe?g|webp|gif|avif|bmp);base64,(.+)$/i.exec(data)
    if (!match) throw new Error('图片内嵌格式无效。')
    let imagePath = seen.get(data)
    if (!imagePath) {
      imagePath = `images/${String(index + 1).padStart(4, '0')}.${match[1].replace('jpeg', 'jpg')}`; seen.set(data, imagePath)
      files.push({ path: imagePath, data: Uint8Array.from(atob(match[2]), char => char.charCodeAt(0)) })
    }
    sprites.push({ tag: sprite.tag, data, ...(sprite.group ? { group: sprite.group } : {}), ...(sprite.outfit ? { outfit: sprite.outfit } : {}), ...(sprite.labels ? { labels: sprite.labels } : {}) })
    map.push({ tag: sprite.tag, group: sprite.group ?? '', outfit: sprite.outfit ?? '', path: imagePath, trimmed: !!(trim && row.cleaned), duplicateOf: row.duplicateOf ?? null })
  }
  files.unshift({ path: 'sprite-pack.json', data: JSON.stringify({ ...file, sprites }, null, 2) })
  files.push({ path: 'asset-map.json', data: JSON.stringify({ format: 'st-stage-assets@1', pack: pack.name, hostingBase: '', assets: map }, null, 2) })
  files.push({ path: 'README.txt', data: '导入：立绘包管理 → 导入 sprite-pack.json。图片已内嵌，不依赖原电脑。\n托管迁移：把 images 目录放到你自己的静态图床，按 asset-map.json 对照路径；可在图库素材整理中预览新图床并导出链接版图包。\n同字节图片只保存一份文件；图包里的表情名称仍保留。透明裁边按选项导出，不改变当前图包。\n素材授权与原作者声明保持不变；本工具不会授予新的使用许可。\n' })
  return files
}
export function hostingBase(raw: string): string {
  const url = new URL(raw.trim())
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('请填写无账号、参数或片段的 HTTP(S) 图床目录地址。')
  return url.href.endsWith('/') ? url.href : `${url.href}/`
}
