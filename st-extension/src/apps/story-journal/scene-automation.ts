import type { AppHost } from '../../../../core/phone-registry'
import { evidenceValid, readAppointments } from '../appointments/repository'
import { signature } from '../appointments/model'
import { isStorySwitchedError, storyIdentity, StorySwitchedError } from '../shared/chat-metadata'
import { onStoryEvent } from '../shared/story-events'
import { storyToday, formatStoryDate } from '../shared/story-date'
import { readStoryState } from '../story-state/store'
import { getWeChatHostContext } from '../wechat/bridge'
import { currentJournal, updateJournal } from './repository'
import { matchesScene, type SceneFacts } from './scene-conditions'

export function sceneMessages(host: AppHost): string {
  const native = getWeChatHostContext() as { chat?: Array<{ mes?: string }> } | undefined
  return (native?.chat || host.getChatContext?.()?.chat || []).slice(-3).map(row => row.mes || '').join('\n')
}
export async function sceneFacts(host: AppHost): Promise<SceneFacts> {
  const scope = storyIdentity(host)
  const state = await readStoryState(host), today = await storyToday(host)
  if (scope !== storyIdentity(host)) throw new StorySwitchedError()
  const raw = state.raw.时间 as Record<string, unknown> | undefined
  const hour = raw?.时, minute = raw?.分
  return { date: today ? formatStoryDate(today) : '', clock: Number.isInteger(hour) && Number(hour) >= 0 && Number(hour) < 24 && Number.isInteger(minute) && Number(minute) >= 0 && Number(minute) < 60
    ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : '', messages: sceneMessages(host), journal: currentJournal(host), appointments: readAppointments(host), validSource: source => evidenceValid(host, source) }
}
export function createSceneAutomation(host: AppHost) {
  let alive = true, running = false, queued = false, epoch = 0, lastFailure = ''
  async function trigger() {
    if (!alive) return
    if (running) { queued = true; return }
    if (currentJournal(host).sceneAutomation !== 'auto') return
    running = true
    const scope = storyIdentity(host), token = epoch
    try {
      const facts = await sceneFacts(host), data = facts.journal
      if (!alive || token !== epoch || scope !== storyIdentity(host) || data.sceneAutomation !== 'auto') return
      const matched = data.scenes.filter(scene => matchesScene(scene, facts))
      // Multiple matches are left for the player to resolve; no hidden ordering policy.
      const mark = signature(JSON.stringify([facts.date, matched.map(scene => scene.id)]))
      if (data.sceneAutomationMark === mark) return
      const chosen = matched.length === 1 ? matched[0] : undefined
      await updateJournal(host, next => {
        if (!alive || token !== epoch || scope !== storyIdentity(host) || sceneMessages(host) !== facts.messages) throw new StorySwitchedError('场景条件已变化。')
        next.sceneAutomationMark = mark
        if (chosen && next.activeScene !== chosen.id) { next.previousScene = next.activeScene; next.activeScene = chosen.id }
      }, data.revision)
      lastFailure = ''
      if (alive && token === epoch && matched.length > 1) host.toast('info', '多个场景同时满足条件，请到「故事 → 场景」选择。')
    } catch (error) {
      if (!isStorySwitchedError(error) && alive && token === epoch && scope === storyIdentity(host)) {
        console.warn('[st-stage] 自动场景切换失败', error)
        const message = (error as Error).message
        if (lastFailure !== message) host.toast('warning', `场景尚未切换：${message}`)
        lastFailure = message
      }
    } finally { running = false; if (queued && alive) { queued = false; void trigger() } }
  }
  const offMessage = host.onMessageReceived(() => { void trigger() })
  const offChat = host.onCharacterChanged(() => { epoch++; lastFailure = ''; void trigger() })
  const off = onStoryEvent(event => { if (['journal-updated', 'appointments-updated', 'story-date-changed', 'story-state-updated', 'chronicle-updated'].includes(event.type)) void trigger() })
  void trigger()
  return { trigger, destroy() { alive = false; epoch++; off(); offChat(); offMessage() } }
}
