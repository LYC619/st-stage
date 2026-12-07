import type { AppHost } from '../../../../core/phone-registry'
import { getStoryAiConfig, requestChat } from '../shared/story-ai'
import { storyIdentity, StorySwitchedError } from '../shared/chat-metadata'
import { abortable } from '../wechat/memory'
import { appointmentContacts } from './contacts'
import { evidenceText, evidenceValid } from './repository'
import { validDate, type Evidence } from './model'

export interface AppointmentCandidate { title: string; date: string; when: string; contactIds: string[] }
export async function extractAppointmentCandidates(host: AppHost, source: Evidence, signal: AbortSignal): Promise<AppointmentCandidate[]> {
  const story = storyIdentity(host), config = getStoryAiConfig(host), contacts = appointmentContacts(host)
  if (!config) throw new Error('请先连接幕后 AI；也可以直接手动填写约定。')
  const original = evidenceText(host, source)
  if (original === undefined) throw new Error('来源已变化，请重新选择。')
  if (original.length > 60000) throw new Error('所选原文超过 6 万字，请选较短的纪要或手动填写约定。')
  const response = await abortable(requestChat(config, [
    { role: 'system', content: '从所选原文提取尚未完成的约定候选。只用原文，不补写事件或日期；相对日期不能换算时 date 留空并保留 when 原话。contactIds 只能取给定联系人 ID；没有明确约定就返回空数组。最多五项。只输出 JSON：{"candidates":[{"title":"","date":"YYYY-MM-DD 或空","when":"","contactIds":[""]}]}' },
    { role: 'user', content: JSON.stringify({ source: original, contacts: contacts.map(person => ({ id: person.id, name: person.name })) }) },
  ], signal), signal)
  signal.throwIfAborted()
  if (story !== storyIdentity(host) || !evidenceValid(host, source)) throw new StorySwitchedError('来源或聊天已变化，请重新提取。')
  let raw: unknown
  try { raw = JSON.parse(response) } catch { throw new Error('约定候选格式有误，请重试或手动填写。') }
  if (!raw || typeof raw !== 'object' || !('candidates' in raw) || !Array.isArray(raw.candidates)) throw new Error('没有收到有效的约定候选。')
  return raw.candidates.slice(0, 5).flatMap(value => {
    if (!value || typeof value !== 'object' || typeof value.title !== 'string' || !value.title.trim()) return []
    return [{ title: value.title.trim().slice(0, 200), date: typeof value.date === 'string' && validDate(value.date) ? value.date : '',
      when: typeof value.when === 'string' ? value.when.trim().slice(0, 100) : '', contactIds: [...new Set<string>((Array.isArray(value.contactIds) ? value.contactIds : []).filter((id: unknown) => typeof id === 'string' && contacts.some(person => person.id === id)))].slice(0, 12) }]
  })
}
