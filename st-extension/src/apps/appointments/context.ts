import type { AppHost } from '../../../../core/phone-registry'
import { storyIdentity } from '../shared/chat-metadata'
import { evidenceValid, readAppointments } from './repository'
import { appointmentPeople } from './model'

/** Private event state is only supplied to this exact participant, never to public feeds/groups. */
export function appointmentContext(host: AppHost, contactId: string): string {
  const book = readAppointments(host)
  if (!contactId || book.storyKey !== storyIdentity(host)) return ''
  const items = book.items.filter(item => appointmentPeople(item).some(person => person.id === contactId) && evidenceValid(host, item.source)
    && (item.status !== 'completed' || (item.outcome && evidenceValid(host, item.outcome.source)))).slice(-8)
  return items.map(item => {
    const lines = [`约定：${item.title}；时间：${item.date || item.when || '尚未确定'}；状态：${item.status === 'completed' ? '玩家已确认完成' : item.status === 'cancelled' ? '已取消' : '仍待确认，不能推断已发生或失约'}`]
    const letter = item.letters.at(-1)
    if (letter) lines.push(`${item.contactId === contactId ? '你' : item.contactName}曾发出的提醒：${letter.text}`)
    if (item.status === 'completed' && item.outcome && evidenceValid(host, item.outcome.source)) lines.push(`玩家确认的共同回忆：${item.outcome.text}`)
    return lines.join('\n')
  }).join('\n\n').slice(0, 5000)
}
