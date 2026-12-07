import type { AppHost } from '../../../../core/phone-registry'
import { abortable } from '../wechat/memory'
import { isStorySwitchedError, storyIdentity, StorySwitchedError } from '../shared/chat-metadata'
import { updateVerifiedChatMetadata } from '../shared/verified-chat-metadata'
import { storyToday } from '../shared/story-date'
import { getStoryAiConfig } from '../shared/story-ai'
import { emitStoryEvent } from '../shared/story-events'
import { readChronicleSettings } from './store'
import { CALENDAR_KEY, NO_STORY_DATE, calendarGap, calendarWindow, generateCalendar, readCalendar, type CalendarDay } from './calendar'

/** The chronicle controller owns lifecycle and calls this after organizing; no separate host subscription. */
export function createCalendarController(host: AppHost, notify: () => void, timeoutMs = 60000) {
  let job: AbortController | undefined
  let pending: { story: string; window: string[]; incoming: CalendarDay[] } | undefined
  const status = { busy: false, saving: false, hasPending: false, error: '', today: null as Date | null }
  function cancel(force = false) {
    if (status.saving && !force) return
    job?.abort(); job = undefined; pending = undefined
    status.busy = false; status.saving = false; status.hasPending = false; status.error = ''; status.today = null; notify()
  }
  async function trigger(manual = false, forceRewrite = false) {
    if (job || (!manual && (!readChronicleSettings(host).autoCalendar || !getStoryAiConfig(host)))) return
    if (pending && !manual) return
    const key = storyIdentity(host), current = new AbortController(); job = current; status.busy = true; status.error = ''; notify()
    const timeout = setTimeout(() => current.abort(new Error('日历生成超时，请重试。')), timeoutMs)
    try {
      const today = await abortable(storyToday(host), current.signal)
      if (job !== current || key !== storyIdentity(host)) return
      status.today = today
      if (!today) { if (manual) status.error = NO_STORY_DATE; return }
      const existing = readCalendar()
      const windowDates = calendarWindow(today)
      if (pending && (pending.story !== key || JSON.stringify(pending.window) !== JSON.stringify(windowDates) || forceRewrite)) pending = undefined
      status.hasPending = !!pending
      const { retained, missing } = forceRewrite
        ? { retained: [], missing: windowDates }
        : calendarGap(today, existing)
      if (!missing.length && !pending) return
      if (!pending && !getStoryAiConfig(host)) {
        if (manual) status.error = '请先在下方设置或微信里连上幕后 AI。'
        return
      }
      const incoming = pending?.incoming ?? await abortable(generateCalendar(host, today, missing, retained, current.signal), current.signal)
      if (job !== current || current.signal.aborted || key !== storyIdentity(host)) return
      clearTimeout(timeout)
      pending = { story: key, window: windowDates, incoming }; status.hasPending = true; status.saving = true; notify()
      const incomingDates = new Set(incoming.map((day) => day.date))
      const windowSet = new Set(windowDates)
      await updateVerifiedChatMetadata(host, key, CALENDAR_KEY, '日历', () => {
        if (job !== current || current.signal.aborted) throw new StorySwitchedError()
        const latest = readCalendar()
        const keptDays = latest.days.filter((day) => windowSet.has(day.date) && !incomingDates.has(day.date))
        return { ...latest, days: [...keptDays, ...incoming].sort((a, b) => a.date.localeCompare(b.date)) }
      })
      if (job === current && key === storyIdentity(host)) {
        pending = undefined; status.hasPending = false
        emitStoryEvent({ type: 'calendar-updated', summary: '七天风物日历已更新' })
      }
    } catch (error) {
      if (job !== current || key !== storyIdentity(host) || isStorySwitchedError(error)) return
      if (!current.signal.aborted) console.warn('[st-stage] 日历生成失败', error)
      status.error = `${(error as Error).message}${pending ? ' 生成结果已保留，点“重试保存日历”即可重试。' : ''}`
    } finally {
      clearTimeout(timeout)
      if (job === current) { job = undefined; status.busy = false; status.saving = false; notify() }
    }
  }
  return { trigger, cancel, status: () => status }
}
