// P2-3: only SillyTavern regex-script fields survive an import.
const REGEX_FIELDS = new Set(['id', 'scriptName', 'findRegex', 'replaceString', 'trimStrings', 'placement', 'disabled', 'markdownOnly', 'promptOnly', 'runOnEdit', 'substituteRegex', 'minDepth', 'maxDepth'])
export function minimalRestoreSettings(raw: Record<string, unknown>) {
  const ext = raw.extension_settings as { regex?: unknown } | undefined
  const wi = raw.world_info_settings as { world_info?: { globalSelect?: unknown } } | undefined
  const regex = ext?.regex, worlds = wi?.world_info?.globalSelect
  if (regex !== undefined && (!Array.isArray(regex) || regex.length > 1000 || regex.some(rule => !rule || typeof rule !== 'object' || Array.isArray(rule)))) throw new Error('全局正则清单格式无效。')
  if (worlds !== undefined && (!Array.isArray(worlds) || worlds.some(name => typeof name !== 'string'))) throw new Error('全局世界书清单格式无效。')
  if (regex === undefined && worlds === undefined) throw new Error('settings.json 没有可在线恢复的正则／世界书选择。完整设置请用离线账户恢复。')
  const clean = Array.isArray(regex) ? regex.map(rule => Object.fromEntries(Object.entries(rule as Record<string, unknown>).filter(([key]) => REGEX_FIELDS.has(key)))) : undefined
  return { ...(clean !== undefined ? { extension_settings: { regex: clean } } : {}), ...(worlds !== undefined ? { world_info_settings: { world_info: { globalSelect: worlds } } } : {}) }
}
export async function applyMinimalSettings(raw: Record<string, unknown>, readback: () => Promise<Record<string, unknown>>) {
  const data = minimalRestoreSettings(raw)
  const scriptUrl = new URL('/script.js', window.location.origin).href, worldUrl = new URL('/scripts/world-info.js', window.location.origin).href
  const script = await import(/* webpackIgnore: true */ /* @vite-ignore */ scriptUrl)
  const worlds = await import(/* webpackIgnore: true */ /* @vite-ignore */ worldUrl)
  const ctx = getSTContext()
  if (!ctx?.extensionSettings || typeof script.saveSettings !== 'function' || typeof worlds.updateWorldInfoSettings !== 'function') throw new Error('宿主没有提供安全更新设置的接口。')
  const beforeRegex = ctx.extensionSettings.regex, beforeWorlds = [...worlds.selected_world_info]
  try {
    if (data.extension_settings) ctx.extensionSettings.regex = data.extension_settings.regex
    if (data.world_info_settings) worlds.updateWorldInfoSettings({}, data.world_info_settings.world_info.globalSelect)
    await script.saveSettings()
    const saved = minimalRestoreSettings(await readback())
    for (const [key, value] of Object.entries(data)) if (JSON.stringify(saved[key as keyof typeof saved]) !== JSON.stringify(value)) throw new Error('设置回读不一致。')
  } catch (error) {
    ctx.extensionSettings.regex = beforeRegex; worlds.updateWorldInfoSettings({}, beforeWorlds)
    try { await script.saveSettings() } catch (rollbackError) { console.warn('[st-stage:restore] 设置回滚保存失败', rollbackError) }
    throw error
  }
}
import { getSTContext } from './bridge'
