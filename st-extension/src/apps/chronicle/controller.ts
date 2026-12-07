import type { AppHost } from '../../../../core/phone-registry'
import { abortable } from '../wechat/memory'
import { isStorySwitchedError, storyIdentity, StorySwitchedError } from '../shared/chat-metadata'
import { updateVerifiedChatMetadata } from '../shared/verified-chat-metadata'
import { getStoryAiConfig } from '../shared/story-ai'
import { storyToday } from '../shared/story-date'
import { emitStoryEvent, onStoryEvent } from '../shared/story-events'
import { CHRONICLE_KEY, nextCode, readChronicleData, readChronicleSettings } from './store'
import { generateChronicle, pendingStory } from './generate'
import { chronicleInjection } from './inject'
import { readCalendar, readTodayCalendarSummary } from './calendar'
import { createCalendarController } from './calendar-controller'
import type { ChronicleData } from './types'
import { scenePrompt } from '../story-journal/scenes'

export function createChronicleController(host: AppHost, options: { timeoutMs?: number } = {}) {
  let alive = true, job: AbortController | undefined, revision = 0
  const status = { busy: false, saving: false, error: '', today: null as Date | null }
  const listeners = new Set<() => void>()
  const notify = () => { for (const listener of listeners) listener() }
  const calendar = createCalendarController(host, notify, options.timeoutMs)

  function reset() { job?.abort(); job = undefined; status.busy = false; status.saving = false; status.error = ''; notify() }
  // Once the host starts saving, cancellation cannot undo its disk write. Wait for verification.
  function cancel() { if (!status.saving) reset() }
  const valid = (current: AbortController, key: string) => alive && job === current && !current.signal.aborted && key === storyIdentity(host)
  function finish(current: AbortController) {
    if (job === current) { job = undefined; status.busy = false; status.saving = false; notify() }
  }
  function report(error: unknown, current: AbortController, key: string) {
    if (!alive || job !== current || key !== storyIdentity(host) || isStorySwitchedError(error)) return
    console.warn('[st-stage] 纪要操作失败', error)
    status.error = error instanceof Error ? error.message : '纪要保存失败，请重试。'
    notify()
  }
  async function save(current: AbortController, key: string, before: ChronicleData, mutate: (data: ChronicleData) => void, summary?: string): Promise<boolean> {
    status.saving = true; notify()
    await updateVerifiedChatMetadata(host, key, CHRONICLE_KEY, '纪要', () => {
      if (!valid(current, key)) throw new StorySwitchedError()
      const latest = readChronicleData()
      if (JSON.stringify(latest) !== JSON.stringify(before)) throw new Error('纪要刚刚发生变化，请重新检查后再试。')
      mutate(latest)
      return latest
    })
    if (!valid(current, key)) return false
    await refresh()
    if (!valid(current, key)) return false
    emitStoryEvent({ type: 'chronicle-updated', summary })
    return true
  }

  async function refresh(): Promise<boolean> {
    const token = ++revision, key = storyIdentity(host)
    const settings = readChronicleSettings(host)
    const hasEntries = settings.inject && readChronicleData().entries.length > 0
    const cal = readCalendar()
    const hasCal = settings.injectCalendar && (cal.days.length > 0 || Boolean(cal.notes && Object.keys(cal.notes).length > 0))
    if (!hasEntries && !hasCal) {
      host.injectPrompt('', 999)
    }
    try {
      const today = await storyToday(host)
      if (!alive || revision !== token || key !== storyIdentity(host)) return false
      status.today = today
      const latestSettings = readChronicleSettings(host)
      const entries = latestSettings.inject ? readChronicleData().entries : []
      const calendarText = latestSettings.injectCalendar ? readTodayCalendarSummary(today) : ''
      const injected = [chronicleInjection(entries, today, calendarText), scenePrompt(host)].filter(Boolean).join('\n\n')
      host.injectPrompt(injected, 999)
      notify()
      return true
    } catch (error) {
      if (!alive || revision !== token) return false
      if (key !== storyIdentity(host) || isStorySwitchedError(error)) {
        void refresh()
        return false
      }
      console.warn('[st-stage] 纪要刷新失败', error)
      status.error = (error as Error).message
      notify()
      return false
    }
  }

  async function trigger(manual = false) {
    if (!alive || job) return
    const data = readChronicleData(), settings = readChronicleSettings(host), key = storyIdentity(host)
    const cursorBefore = data.lastMessageIndex
    const pending = pendingStory(host, data.lastMessageIndex)
    const generate = !!getStoryAiConfig(host) && pending.messages.length > 0 && (manual || settings.autoGenerate && pending.aiCount >= settings.interval)
    if (!generate && pending.lastMessageIndex === data.lastMessageIndex) {
      if (manual) { status.error = pending.messages.length ? '请先在下方设置或微信里连上幕后 AI。' : '眼下还没有新的对话需要收进纪要。'; notify() }
      return
    }
    const current = new AbortController(); job = current; status.busy = true; status.error = ''; notify()
    const timeout = setTimeout(() => current.abort(new Error('纪要整理超时，请重试。')), options.timeoutMs ?? 60000)
    try {
      let generatedEntry: Awaited<ReturnType<typeof generateChronicle>> | null = null
      if (generate) {
        generatedEntry = await abortable(generateChronicle(host, pending, data.entries, current.signal), current.signal)
      }
      if (!alive || job !== current || current.signal.aborted || key !== storyIdentity(host)) return
      clearTimeout(timeout)
      if (await save(current, key, data, latest => {
        latest.lastMessageIndex = generate ? pending.endIndex : pending.lastMessageIndex
        if (generatedEntry) latest.entries.push({ ...generatedEntry, code: nextCode(latest), createdAt: Date.now(), startIndex: cursorBefore })
      }, generatedEntry?.summary)) {
        if (generate && alive && job === current && !current.signal.aborted && key === storyIdentity(host)) void calendar.trigger()
      }
    } catch (error) {
      report(error, current, key)
    } finally {
      clearTimeout(timeout)
      finish(current)
    }
  }

  async function deleteLatest() {
    if (!alive || job) return
    const key = storyIdentity(host), data = readChronicleData()
    if (!data.entries.length) return
    const current = new AbortController(); job = current; status.busy = true; status.error = ''
    try {
      await save(current, key, data, latest => {
        const removed = latest.entries.pop()
        if (removed && typeof removed.startIndex === 'number') latest.lastMessageIndex = removed.startIndex
      })
    } catch (error) {
      report(error, current, key)
    } finally { finish(current) }
  }

  async function updateEntry(code: string, patch: { summary: string; timeSpan: string; text: string }): Promise<boolean> {
    if (!alive || job) return false
    const key = storyIdentity(host), data = readChronicleData()
    const target = data.entries.find(e => e.code === code)
    if (!target) return false
    const summary = patch.summary.trim()
    const body = patch.text.trim()
    if (!summary || !body) {
      status.error = '纪要概览与正文不能为空。'
      notify()
      return false
    }
    const current = new AbortController(); job = current; status.busy = true; status.error = ''
    try {
      return await save(current, key, data, latest => {
        const target = latest.entries.find(entry => entry.code === code)!
        target.summary = summary; target.timeSpan = patch.timeSpan.trim(); target.text = body
      })
    } catch (error) {
      report(error, current, key)
      return false
    } finally { finish(current) }
  }

  const offMessage = host.onMessageReceived(() => { void trigger() })
  const offChange = host.onCharacterChanged(() => {
    reset()
    calendar.cancel(true)
    status.today = null
    host.injectPrompt('', 999)
    void refresh()
  })
  const offStoryEvent = onStoryEvent((event) => {
    if (!alive) return
    if (event.type === 'story-date-changed') {
      void refresh().then((completed) => {
        if (completed && alive && readChronicleSettings(host).autoCalendar) void calendar.trigger(false)
      })
    } else if (event.type === 'calendar-updated' || event.type === 'journal-updated') {
      void refresh()
    }
  })

  void refresh()
  return {
    trigger,
    cancel,
    refresh,
    deleteLatest,
    updateEntry,
    calendar,
    status: () => status,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    destroy() {
      alive = false
      revision++
      reset()
      calendar.cancel(true)
      offMessage()
      offChange()
      offStoryEvent()
      host.injectPrompt('', 999)
      listeners.clear()
    },
  }
}
