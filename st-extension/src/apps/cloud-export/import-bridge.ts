import { createSTCloudExportBridge, getSTContext } from './bridge'
import { decode, jsonObject, chatLines, type ImportEntry } from './import-archive'
import type { ExportFile } from './types'
import { applyMinimalSettings } from './import-settings'
export interface ImportInventory { characters: string[]; worlds: string[]; presets: string[]; chats: Record<string, string[]>; settings: Record<string, unknown> }
export interface ImportTarget { entry: ImportEntry; name: string; owner?: string; selected: boolean; conflict: boolean }
export interface ImportBridge {
  inventory(): Promise<ImportInventory>
  backup(target: ImportTarget, signal?: AbortSignal): Promise<ExportFile | undefined>
  write(target: ImportTarget, bytes: Uint8Array, signal?: AbortSignal): Promise<void>
}
function headers(form = false) {
  const native = getSTContext()
  if (!native?.getRequestHeaders) throw new Error('导入需要在 SillyTavern 中进行。')
  const value = new Headers(native.getRequestHeaders())
  if (form) value.delete('Content-Type')
  return value
}
async function request(path: string, body: Record<string, unknown> | FormData, signal?: AbortSignal) {
  const form = body instanceof FormData
  const response = await fetch(path, { method: 'POST', headers: headers(form), body: form ? body : JSON.stringify(body), signal })
  if (!response.ok) throw new Error(`酒馆恢复请求失败（${response.status}）。`)
  const text = await response.text()
  if (!text.trim() || text.trim() === 'OK') return {}
  const result = JSON.parse(text)
  if (result?.error) throw new Error('酒馆拒绝了恢复请求，请查看宿主日志。')
  return result
}
async function settings(signal?: AbortSignal) {
  const payload = await request('/api/settings/get', {}, signal)
  return typeof payload.settings === 'string' ? jsonObject(payload.settings) : payload
}
async function chatExistsOnHost(owner: string, name: string, signal?: AbortSignal): Promise<boolean> {
  const raw = await request('/api/characters/chats', { avatar_url: `${owner}.png`, metadata: true }, signal)
  const rows = Array.isArray(raw) ? raw : Array.isArray(raw?.chats) ? raw.chats : Array.isArray(raw?.data) ? raw.data : []
  const needle = name.normalize('NFC').toLowerCase()
  return rows.some((row: unknown) => {
    if (!row || typeof row !== 'object') return false
    const item = row as Record<string, unknown>
    const file = [item.path, item.file, item.file_name, item.name].find((value): value is string => typeof value === 'string' && value.length > 0)
    return file ? file.replace(/^.*[\\/]/, '').replace(/\.jsonl$/i, '').normalize('NFC').toLowerCase() === needle : false
  })
}
export function createImportBridge(): ImportBridge {
  const source = createSTCloudExportBridge()
  return {
    async inventory() {
      const characters = await source.listCharacters(), worlds = await source.listWorldbooks(), presets = await source.loadSettingsAssets()
      const chats: Record<string, string[]> = Object.create(null)
      for (const character of characters) chats[character.avatar.slice(0, -4)] = (await source.listChats(character)).map(chat => (chat.path || chat.name).replace(/\.jsonl$/i, ''))
      return { characters: characters.map(item => item.avatar.slice(0, -4)), worlds: worlds.map(item => item.name), presets: presets.presets.map(item => item.name), chats, settings: await settings() }
    },
    async backup(target, signal) {
      const { entry, name, owner } = target
      // P2-1: chats are written with force:true; re-check existence via read-only listing before calling /api/chats/get.
      if (!target.conflict && entry.kind !== 'chat') return undefined
      if (entry.kind === 'character') return { path: `characters/${name}.png`, data: await source.readCharacterCard({ id: name, avatar: `${name}.png`, name, chats: [] }, signal) }
      if (entry.kind === 'chat') {
        if (!target.conflict && (!owner || !(await chatExistsOnHost(owner, name, signal)))) return undefined
        const data = await request('/api/chats/get', { avatar_url: `${owner}.png`, file_name: name }, signal)
        if (!target.conflict && (!Array.isArray(data) || data.length === 0)) return undefined
        if (!Array.isArray(data)) throw new Error('无法备份原聊天，已停止恢复。')
        return { path: `chats/${owner}/${name}.jsonl`, data: data.map(line => JSON.stringify(line)).join('\n') }
      }
      if (entry.kind === 'world') return { path: `worlds/${name}.json`, data: JSON.stringify(await request('/api/worldinfo/get', { name }, signal)) }
      if (entry.kind === 'preset') {
        const preset = (await source.loadSettingsAssets()).presets.find(item => item.name === name)
        if (!preset) throw new Error('原预设已变化，请重新预览。')
        return { path: `OpenAI Settings/${name}.json`, data: JSON.stringify(preset.content) }
      }
      if (entry.kind === 'settings') {
        const before = await settings(signal)
        const ext = before.extension_settings as { regex?: unknown } | undefined, wi = before.world_info_settings as { world_info?: { globalSelect?: unknown } } | undefined
        return { path: 'settings.json', data: JSON.stringify({ extension_settings: { regex: ext?.regex ?? [] }, world_info_settings: { world_info: { globalSelect: wi?.world_info?.globalSelect ?? [] } } }) }
      }
      return undefined
    },
    async write({ entry, name, owner }, bytes, signal) {
      const active = getSTContext()
      if ((active?.characterId != null && active.characterId !== '') || (active?.groupId != null && active.groupId !== '')) throw new Error('请先回到酒馆首页，再执行导入，避免打开的聊天覆盖恢复结果。')
      if (entry.kind === 'character') {
        if (bytes.length < 8 || [137, 80, 78, 71, 13, 10, 26, 10].some((value, i) => bytes[i] !== value)) throw new Error('角色卡不是 PNG。')
        const form = new FormData(); form.append('avatar', new Blob([bytes], { type: 'image/png' }), `${name}.png`); form.append('file_type', 'png'); form.append('preserved_name', `${name}.png`)
        const result = await request('/api/characters/import', form, signal)
        if (result.file_name !== name && result.file_name !== `${name}.png`) throw new Error('宿主返回的角色文件名与预览不符，已停止后续导入。')
        const readback = await request('/api/characters/get', { avatar_url: `${name}.png` }, signal)
        if (readback.avatar !== `${name}.png`) throw new Error('角色回读失败。')
      } else if (entry.kind === 'chat') {
        const lines = chatLines(decode(bytes))
        await request('/api/chats/save', { avatar_url: `${owner}.png`, file_name: name, chat: lines, force: true }, signal)
        const saved = await request('/api/chats/get', { avatar_url: `${owner}.png`, file_name: name }, signal)
        if (JSON.stringify(saved) !== JSON.stringify(lines)) throw new Error('聊天回读不一致。')
      } else if (entry.kind === 'world') {
        const data = jsonObject(decode(bytes))
        if (!data.entries || typeof data.entries !== 'object') throw new Error('世界书缺少 entries。')
        await request('/api/worldinfo/edit', { name, data }, signal)
        if (JSON.stringify(await request('/api/worldinfo/get', { name }, signal)) !== JSON.stringify(data)) throw new Error('世界书回读不一致。')
      } else if (entry.kind === 'preset') {
        const data = jsonObject(decode(bytes))
        await request('/api/presets/save', { name, apiId: 'openai', preset: data }, signal)
        const saved = (await source.loadSettingsAssets()).presets.find(item => item.name === name)
        if (JSON.stringify(saved?.content) !== JSON.stringify(data)) throw new Error('预设回读不一致。')
      } else if (entry.kind === 'settings') await applyMinimalSettings(jsonObject(decode(bytes)), () => settings(signal))
      else throw new Error('此文件需用完整账户恢复工具处理。')
    },
  }
}

export async function downloadNativeAccount(signal?: AbortSignal) {
  const response = await fetch('/api/users/me', { headers: headers(), signal })
  if (!response.ok) throw new Error('无法读取当前账户。')
  const me = await response.json()
  if (typeof me?.handle !== 'string' || !me.handle) throw new Error('宿主没有返回当前账户标识。')
  const archive = await fetch('/api/users/backup', { method: 'POST', headers: headers(), body: JSON.stringify({ handle: me.handle }), signal })
  if (!archive.ok) throw new Error(`账户备份失败（${archive.status}），请检查服务器是否允许完整备份。`)
  return archive.blob()
}
