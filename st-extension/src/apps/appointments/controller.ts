import type { AppHost } from '../../../../core/phone-registry'
import { getStoryAiConfig, requestChat } from '../shared/story-ai'
import { formatStoryDate, storyToday } from '../shared/story-date'
import { isStorySwitchedError, storyIdentity, StorySwitchedError } from '../shared/chat-metadata'
import { emitStoryEvent, incrementAppBadge, onStoryEvent } from '../shared/story-events'
import { abortable } from '../wechat/memory'
import { deliveredToday, dueAppointments } from './model'
import { evidenceValid, readAppointments, updateAppointments } from './repository'
import { appointmentContacts } from './contacts'
import { ensureAnnualOccurrences, missingAnnualOccurrences } from './recurrence'

export function createAppointmentController(host: AppHost, timeoutMs = 60000) {
  let alive = true, job: AbortController | undefined, queued = false
  const listeners = new Set<() => void>()
  const attempted = new Set<string>()
  const state = { busy: false, error: '' }
  const notify = () => listeners.forEach(listener => listener())
  function cancel() { job?.abort(new StorySwitchedError('当前来信检查已停止。')); state.busy = false; notify() }
  async function trigger() {
    if (!alive) return
    if (job) { queued = true; return }
    const config = getStoryAiConfig(host), story = storyIdentity(host), book = readAppointments(host)
    if (book.storyKey !== story) return
    const current = new AbortController(); job = current
    let targetId = '', targetRevision = 0
    const valid = () => alive && !current.signal.aborted && story === storyIdentity(host)
    const timer = setTimeout(() => current.abort(new Error('约定来信超时，请稍后手动重试。')), timeoutMs)
    try {
      const date = await abortable(storyToday(host), current.signal)
      if (!date || !valid()) return
      const today = formatStoryDate(date)
      if (missingAnnualOccurrences(readAppointments(host), today).length) {
        await updateAppointments(host, next => { if (!valid()) throw new StorySwitchedError(); ensureAnnualOccurrences(next, today) })
      }
      if (!valid() || !config || !readAppointments(host).autoLetters) return
      const contacts = appointmentContacts(host)
      const item = dueAppointments(readAppointments(host), today).find(item => !attempted.has(`${story}:${item.id}:${item.revision}`) && evidenceValid(host, item.source) && contacts.some(contact => contact.id === item.contactId))
      if (!item) return
      targetId = item.id; targetRevision = item.revision
      attempted.add(`${story}:${item.id}:${item.revision}`)
      const contact = contacts.find(contact => contact.id === item.contactId)!
      state.busy = true; state.error = ''; notify()
      await updateAppointments(host, next => {
        const target = next.items.find(target => target.id === item.id)
        if (!valid() || !target || target.revision !== item.revision || !evidenceValid(host, target.source) || !dueAppointments(next, today).includes(target)) throw new StorySwitchedError('约定已变化。')
        target.attempt = { revision: item.revision, state: 'working' }
      })
      if (!valid()) return
      const response = await abortable(requestChat(config, [
        { role: 'system', content: '你是约定中的联系人，给玩家写一条简短自然的到期提醒。只用所给的约定和你自己的人设；约定尚未发生，不宣称玩家已赴约、失约或发生新事件，不推进主线，不编造你已到达等新事实。只输出 JSON：{"text":"来信正文"}。' },
        { role: 'user', content: JSON.stringify({ name: contact.name, personality: contact.card?.personality?.slice(0, 2000),
          description: contact.card?.description?.slice(0, 3000), today, appointment: { title: item.title, date: item.date, when: item.when },
          source: item.source?.excerpt }) },
      ], current.signal), current.signal)
      if (!valid()) return
      let parsed: unknown
      try { parsed = JSON.parse(response) } catch { throw new Error('来信格式有误，可在约定中重试。') }
      const text = parsed && typeof parsed === 'object' && 'text' in parsed && typeof parsed.text === 'string' ? parsed.text.trim().slice(0, 1000) : ''
      if (!text) throw new Error('没有收到有效来信，可在约定中重试。')
      const latestToday = await abortable(storyToday(host), current.signal)
      if (!valid() || !latestToday || formatStoryDate(latestToday) !== today) throw new StorySwitchedError('剧情日期已变化。')
      await updateAppointments(host, next => {
        const target = next.items.find(target => target.id === item.id)
        if (!valid() || !next.autoLetters || !target || target.revision !== item.revision || target.status !== 'planned' || !target.reminder || !evidenceValid(host, target.source)
          || target.recurrence && !target.recurrence.enabled || target.seriesId && !next.items.some(root => root.id === target.seriesId && root.recurrence?.enabled)) throw new StorySwitchedError('约定已变化。')
        if (target.letters.some(letter => letter.revision === target.revision || (target.recurrence || target.seriesId) && letter.date === today)) return
        const delivered = deliveredToday(next, today)
        if (delivered >= next.dailyLimit) throw new StorySwitchedError('今日来信已达上限。')
        target.letters.push({ revision: target.revision, date: today, text })
        next.delivered[today] = delivered + 1
        target.attempt = { revision: target.revision, state: 'sent' }
      })
      if (valid()) {
        incrementAppBadge('wechat-sister', 1)
        emitStoryEvent({ type: 'appointment-letter', contactId: contact.id, summary: `${contact.name} 捎来一封约定来信` })
        queued = true
      }
    } catch (error) {
      if (alive && story === storyIdentity(host) && !isStorySwitchedError(error)) {
        console.warn('[st-stage] 约定来信未完成', error)
        state.error = error instanceof Error ? error.message : '来信未完成，可在约定中重试。'
        if (targetId) {
          attempted.delete(`${story}:${targetId}:${targetRevision}`)
          try {
            await updateAppointments(host, next => {
              const target = next.items.find(item => item.id === targetId)
              if (target?.revision === targetRevision && target.attempt?.state !== 'sent') target.attempt = { revision: targetRevision, state: 'failed', error: state.error }
            })
          } catch (saveError) { console.warn('[st-stage] 约定来信状态保存失败', saveError) }
        }
      }
    } finally {
      clearTimeout(timer)
      if (job === current) job = undefined
      state.busy = false; notify()
      if (queued && alive) { queued = false; void trigger() }
    }
  }
  const offMessage = host.onMessageReceived(() => { void trigger() })
  const offChat = host.onCharacterChanged(() => { cancel(); attempted.clear(); state.error = ''; queued = true; if (!job) { queued = false; void trigger() } })
  const offEvents = onStoryEvent(event => {
    if (event.type === 'appointments-updated') {
      // An edit can invalidate a pending request. Its final write also checks the revision.
      if (!readAppointments(host).autoLetters) cancel()
      void trigger()
    } else if (event.type === 'story-date-changed' || event.type === 'chronicle-updated') void trigger()
  })
  void trigger()
  return { trigger, status: () => state, subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    destroy() { alive = false; queued = false; cancel(); offMessage(); offChat(); offEvents(); listeners.clear() } }
}
