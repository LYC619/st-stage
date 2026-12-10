/**
 * 第三方导入内容（玩法包、章节快照）的图片地址边界校验。
 * 只放行：同源路径、扩展内置相对路径、用户图床白名单 HTTPS、限长位图 data 地址。
 * 任意外部域名会泄露 IP / 阅读行为，超大 data 地址会撑大设置文件，因此一律丢弃。
 */
export const IMPORT_DATA_URL_LIMIT = 256 * 1024
export const TRUSTED_IMAGE_HOSTS: ReadonlySet<string> = new Set(['i.ibb.co', 'files.catbox.moe', 'litter.catbox.moe'])
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i
const UNSAFE_CHARS = /[\s<>"'\\]/
// 同步拦截 ASCII 控制字符，避免浏览器解析 URL 时剥离控制字符后执行隐藏协议（如 \x01javascript:）
const hasControlChar = (value: string) => [...value].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)

export function safeImportedImageUrl(value: unknown, maxData = IMPORT_DATA_URL_LIMIT): string {
  if (typeof value !== 'string') return ''
  const url = value.trim()
  if (!url || hasControlChar(url)) return ''
  if (/^data:/i.test(url)) return url.length <= maxData && DATA_IMAGE.test(url) ? url : ''
  if (url.length > 2048 || UNSAFE_CHARS.test(url) || url.startsWith('//')) return ''
  // 同源绝对路径或无协议相对路径（扩展内置素材），不产生跨站请求
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return url
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && TRUSTED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase()) ? url : ''
  } catch {
    return ''
  }
}
