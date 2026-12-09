import type { AppHost, PhoneAppContext } from '../../../../core/phone-registry'
import { metadataContext, storyIdentity, StorySwitchedError } from './chat-metadata'

let queue: Promise<void> = Promise.resolve()
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
export type SettingsSaver = () => Promise<{ saveSettings(): Promise<unknown> }>
const nativeSaver: SettingsSaver = async () => {
  const url = new URL('/script.js', window.location.origin).href
  return import(/* webpackIgnore: true */ /* @vite-ignore */ url) as ReturnType<SettingsSaver>
}

/** Targeted app settings only. Other Apps and host credentials never enter the snapshot. */
export function updateVerifiedSettingsApps(ctx: AppHost & Pick<PhoneAppContext, 'updateSettings'>, expectedStory: string, build: () => Record<string, unknown>, load: SettingsSaver = nativeSaver): Promise<void> {
  const work = queue.then(async () => {
    const valid = () => expectedStory === storyIdentity(ctx)
    if (!valid()) throw new StorySwitchedError()
    const native = metadataContext() as ReturnType<typeof metadataContext> & { getRequestHeaders?: () => Record<string, string> }
    const preview = typeof window.__stStageMockStoryAi === 'function' && !native.getRequestHeaders
    if (!preview && !native.getRequestHeaders) throw new Error('当前宿主无法核对账户设置，请在酒馆中恢复。')
    const saver = preview ? undefined : await load()
    if (!preview && typeof saver?.saveSettings !== 'function') throw new Error('当前酒馆没有提供立即保存设置的接口，请更新宿主后重试。')
    if (!valid()) throw new StorySwitchedError()
    const fields = build(), before = ctx.getSettings(), previous = Object.fromEntries(Object.keys(fields).map(key => [key, before.apps[key]]))
    ctx.updateSettings({ ...before, apps: { ...before.apps, ...fields } }, { refreshApp: false })
    try {
      if (saver) {
        await saver.saveSettings()
        const response = await fetch('/api/settings/get', { method: 'POST', headers: native.getRequestHeaders!(), body: '{}', cache: 'no-store', signal: AbortSignal.timeout(15000) })
        if (!response.ok) throw new Error('无法回读账户设置，请检查连接。')
        const payload = record(await response.json())
        let settings = payload
        if (typeof payload.settings === 'string') {
          try { settings = record(JSON.parse(payload.settings)) } catch { throw new Error('酒馆返回的账户设置格式有误，无法核对保存。') }
        }
        const savedApps = record(record(record(settings.extension_settings).sprite_overlay).apps)
        // P1-2: another App may legitimately advance a field while we await; accept the newer in-memory value.
        const current = ctx.getSettings().apps
        for (const [key, value] of Object.entries(fields)) {
          const saved = JSON.stringify(savedApps[key])
          if (saved === JSON.stringify(value)) continue
          const live = JSON.stringify(current[key])
          if (live !== JSON.stringify(value) && saved === live) continue
          throw new Error(`「${key}」设置未保存到酒馆，请重试。`)
        }
      }
    } catch (error) {
      const latest = ctx.getSettings(), apps = { ...latest.apps }
      for (const [key, value] of Object.entries(fields)) if (JSON.stringify(apps[key]) === JSON.stringify(value)) {
        if (previous[key] === undefined) delete apps[key]
        else apps[key] = previous[key]
      }
      ctx.updateSettings({ ...latest, apps }, { refreshApp: false })
      // The host's ordinary debounced save will persist the restored values once available.
      throw error
    }
    if (!valid()) throw new StorySwitchedError('设置已保存，但聊天已切换。请在原故事查看恢复结果。')
  })
  queue = work.then(() => undefined, () => undefined)
  return work
}
