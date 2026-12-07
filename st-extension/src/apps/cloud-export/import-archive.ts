import { inspectSafeZip } from '../../../../core/archives/safe-zip.mjs'
export type ImportKind = 'character' | 'chat' | 'world' | 'preset' | 'settings' | 'unsupported'
export interface ImportEntry { path: string; size: number; kind: ImportKind; name: string; owner?: string; read(signal?: AbortSignal): Promise<Uint8Array> }
export interface ImportArchive { entries: ImportEntry[]; prefix: string }
export const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes)
export function jsonObject(text: string): Record<string, unknown> {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { throw new Error('备份中的 JSON 格式有误。') }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('备份中的 JSON 应为对象。')
  return raw as Record<string, unknown>
}
export function chatLines(text: string): Record<string, unknown>[] {
  const lines = text.split(/\r?\n/).filter(line => line.trim()).map(jsonObject)
  if (!lines.length || !lines[0].chat_metadata || lines.slice(1).some(line => typeof line.mes !== 'string')) throw new Error('聊天不是酒馆原生 JSONL（缺少聊天头或消息内容）。')
  return lines
}
export async function readImportArchive(bytes: Uint8Array, signal?: AbortSignal): Promise<ImportArchive> {
  const files = await inspectSafeZip(bytes); signal?.throwIfAborted()
  if (!files.length) throw new Error('ZIP 中没有文件。')
  // Native backups have no wrapper. Also accept a single explicit user-folder wrapper.
  const prefix = files.every(file => file.path.startsWith('default-user/')) ? 'default-user/' : ''
  const entries = files.map(file => {
    const path = file.path.slice(prefix.length), parts = path.split('/'), name = parts.at(-1)!.replace(/\.(?:png|jsonl|json)$/i, '')
    const kind: ImportKind = parts.length === 2 && parts[0] === 'characters' && /\.png$/i.test(path) ? 'character'
      : parts.length === 3 && parts[0] === 'chats' && /\.jsonl$/i.test(path) ? 'chat'
      : parts.length === 2 && parts[0] === 'worlds' && /\.json$/i.test(path) ? 'world'
      : parts.length === 2 && parts[0] === 'OpenAI Settings' && /\.json$/i.test(path) ? 'preset'
      : path === 'settings.json' ? 'settings' : 'unsupported'
    return { ...file, path, kind, name, ...(kind === 'chat' ? { owner: parts[1] } : {}) }
  })
  return { entries, prefix }
}
