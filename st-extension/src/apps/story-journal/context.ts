import type { AppHost } from '../../../../core/phone-registry'
import { evidenceValid, readAppointments } from '../appointments/repository'
import { appointmentPeople } from '../appointments/model'
import { storyIdentity } from '../shared/chat-metadata'
import { currentJournal, readJournal } from './repository'
import { clueAudience } from './actions'

export const strictKnowledge = (host: AppHost): boolean => readJournal(host).strictKnowledge

/** Group context uses the intersection of all members' knowledge, never their union. */
export function journalContext(host: AppHost, viewers: string[] = []): string {
  const data = currentJournal(host), lines: string[] = []
  const shared = (ids: string[]) => viewers.length > 0 && viewers.every(id => ids.includes(id))
  if (data.rules) lines.push(`玩法约束（不是已经发生的事实）：${data.rules}`)
  for (const memory of data.memories.filter(row => shared(row.participants) && evidenceValid(host, row.source)).slice(-5)) {
    lines.push(`已确认共同经历 · ${memory.date || '日期未记'} · ${memory.title}：${memory.text}${memory.tags.length ? `；标记：${memory.tags.join('、')}` : ''}`)
  }
  if (viewers.length === 1) {
    const relation = data.relationships.find(row => row.id === viewers[0])
    if (relation && evidenceValid(host, relation.source)) lines.push(`玩家确认的关系描述：${relation.description}\n在意的事情：${relation.concern}`)
  }
  for (const clue of data.clues.filter(row => { const audience = clueAudience(host, row); return (audience.public || shared(audience.knowers)) && evidenceValid(host, row.source) }).slice(-20)) {
    lines.push(`线索 · ${clue.status === 'confirmed' ? '已确认' : clue.status === 'ruled-out' ? '已排除，不可再当作事实' : '仅为传闻，不可当作事实'} · ${clue.title}：${clue.text}`)
  }
  const book = readAppointments(host)
  if (book.storyKey === storyIdentity(host)) for (const item of book.items.filter(row => shared(appointmentPeople(row).map(person => person.id)) && evidenceValid(host, row.source)
    && (row.status !== 'completed' || (row.outcome && evidenceValid(host, row.outcome.source)))).slice(-8)) {
    lines.push(`参与的约定：${item.title}；${item.date || item.when || '日期待定'}；${item.status === 'planned' ? '待确认，不能推断已赴约或失约' : item.status === 'cancelled' ? '已取消' : '已完成'}`)
    if (item.status === 'completed' && item.outcome && evidenceValid(host, item.outcome.source)) lines.push(`玩家确认的结果：${item.outcome.text}`)
  }
  return lines.join('\n\n').slice(0, 10000)
}
