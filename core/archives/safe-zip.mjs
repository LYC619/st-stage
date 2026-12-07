/* global TextDecoder */
/** ZIP inspection shared by the browser importer and offline account recovery. */
import JSZip from 'jszip'

export function safeArchivePath(path) {
  return typeof path === 'string' && path.length <= 1024 && path.split('/').every(part => part && part.trim() === part
    && !/^\.+$/.test(part) && !/[\\/:*?"<>|]/.test(part) && ![...part].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) && !/[. ]$/.test(part)
    && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))
}
const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

/** @param {Uint8Array} bytes @param {{maxArchive?:number,maxTotal?:number,maxEntry?:number,maxFiles?:number}} limits */
export async function inspectSafeZip(bytes, limits = {}) {
  const maxArchive = limits.maxArchive ?? 128 * 1024 * 1024, maxTotal = limits.maxTotal ?? 256 * 1024 * 1024
  const maxEntry = limits.maxEntry ?? 64 * 1024 * 1024, maxFiles = limits.maxFiles ?? 10000
  if (bytes.length > maxArchive) throw new Error('ZIP 超过当前导入的大小限制，请拆分后重试。')
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--) {
    if (data.getUint32(at, true) === 0x06054b50 && at + 22 + data.getUint16(at + 20, true) === bytes.length) { end = at; break }
  }
  if (end < 0) throw new Error('ZIP 目录损坏或格式不受支持。')
  const count = data.getUint16(end + 10, true), directorySize = data.getUint32(end + 12, true), offset = data.getUint32(end + 16, true)
  if (data.getUint16(end + 4, true) || data.getUint16(end + 6, true) || count !== data.getUint16(end + 8, true)
    || count === 65535 || offset === 0xffffffff || offset + directorySize !== end || count > maxFiles) throw new Error('不支持分卷、ZIP64 或超量条目的 ZIP。')
  const decoder = new TextDecoder('utf-8', { fatal: true }), paths = new Map(), canonical = new Map()
  let at = offset, total = 0
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || data.getUint32(at, true) !== 0x02014b50) throw new Error('ZIP 目录不完整。')
    const flags = data.getUint16(at + 8, true), method = data.getUint16(at + 10, true), crc = data.getUint32(at + 16, true)
    const compressed = data.getUint32(at + 20, true), size = data.getUint32(at + 24, true), nameLength = data.getUint16(at + 28, true)
    const extraLength = data.getUint16(at + 30, true), commentLength = data.getUint16(at + 32, true), disk = data.getUint16(at + 34, true)
    const attrs = data.getUint32(at + 38, true), local = data.getUint32(at + 42, true), next = at + 46 + nameLength + extraLength + commentLength
    if (next > end || flags & 1 || ![0, 8].includes(method) || disk || ((attrs >>> 16) & 0xf000) === 0xa000) throw new Error('ZIP 含加密、链接或不支持的条目。')
    const rawName = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)), directory = rawName.endsWith('/'), name = directory ? rawName.slice(0, -1) : rawName
    if (!safeArchivePath(name)) throw new Error('ZIP 含不安全的路径。')
    const key = name.normalize('NFC').toLowerCase()
    if (canonical.has(key)) throw new Error('ZIP 含重复或大小写冲突的路径。')
    canonical.set(key, { name, directory })
    total += size
    if (size > maxEntry || total > maxTotal || compressed === 0xffffffff || local + 30 > offset || data.getUint32(local, true) !== 0x04034b50) throw new Error('ZIP 条目大小超限或索引损坏。')
    const localNameLength = data.getUint16(local + 26, true), localExtraLength = data.getUint16(local + 28, true)
    if (local + 30 + localNameLength + localExtraLength + compressed > offset
      || decoder.decode(bytes.subarray(local + 30, local + 30 + localNameLength)) !== rawName) throw new Error('ZIP 本地条目与目录不一致。')
    if (!directory) paths.set(name, { size, crc })
    at = next
  }
  if (at !== end) throw new Error('ZIP 目录长度不一致。')
  for (const [key] of canonical) {
    const parts = key.split('/')
    for (let n = 1; n < parts.length; n++) if (canonical.get(parts.slice(0, n).join('/'))?.directory === false) throw new Error('ZIP 文件与目录路径冲突。')
  }
  const zip = await JSZip.loadAsync(bytes)
  return [...paths].map(([path, meta]) => ({
    path, size: meta.size,
    /** @param {AbortSignal} [signal] @returns {Promise<Uint8Array>} */
    read(signal) {
      signal?.throwIfAborted()
      const entry = zip.file(path)
      if (!entry) return Promise.reject(new Error('ZIP 条目名称无法识别。'))
      return new Promise((resolve, reject) => {
        const stream = entry.internalStream('uint8array')
        let length = 0, crc = 0xffffffff, settled = false, chunks = []
        const cleanup = () => { chunks = []; signal?.removeEventListener('abort', abort) }
        const fail = error => { if (settled) return; settled = true; stream.pause(); cleanup(); reject(error) }
        const abort = () => fail(signal?.reason)
        signal?.addEventListener('abort', abort, { once: true })
        stream.on('data', chunk => {
          if (settled) return
          length += chunk.length
          if (length > meta.size) { fail(new Error('ZIP 解压大小与目录不一致。')); return }
          for (const byte of chunk) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
          chunks.push(chunk)
        }).on('error', fail).on('end', () => {
          if (settled) return
          if (length !== meta.size || ((crc ^ 0xffffffff) >>> 0) !== meta.crc) { fail(new Error('ZIP 文件校验失败。')); return }
          const result = new Uint8Array(length); let offset = 0
          for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
          settled = true; cleanup(); resolve(result)
        }).resume()
      })
    },
  }))
}
