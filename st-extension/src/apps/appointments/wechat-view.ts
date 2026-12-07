import type { AppHost } from '../../../../core/phone-registry'
import { storyIdentity } from '../shared/chat-metadata'
import { requestOpenApp } from '../shared/story-events'
import { readAppointments } from './repository'
import { appendSource } from './view'
import { appointmentPeople } from './model'
import { currentJournal } from '../story-journal/repository'

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const element = document.createElement(tag); element.textContent = text; return element
}

/** These are views of chat metadata, not duplicate messages in WeChat settings. */
export function appendAppointmentInbox(list: HTMLElement, host: AppHost, open: (id: string) => void) {
  const book = readAppointments(host)
  if (book.storyKey !== storyIdentity(host)) return
  const latest = new Map<string, { name: string; text: string }>()
  for (const item of book.items) {
    const letter = item.letters.at(-1)
    if (letter) latest.set(item.contactId, { name: item.contactName, text: letter.text })
  }
  if (!latest.size) return
  const inbox = node('section'); inbox.className = 'ap-inbox'
  inbox.append(node('strong', '约定来信'))
  for (const [id, letter] of latest) {
    const button = node('button', `${letter.name}：${letter.text.slice(0, 65)}`); button.type = 'button'
    button.onclick = () => open(id); inbox.append(button)
  }
  list.append(inbox)
}

export function renderAppointmentMemories(panel: HTMLDetailsElement, host: AppHost, contactId?: string) {
  const book = readAppointments(host)
  const items = book.storyKey === storyIdentity(host) && contactId ? book.items.filter(item => appointmentPeople(item).some(person => person.id === contactId)) : []
  const journal = currentJournal(host), memories = contactId ? journal.memories.filter(memory => memory.participants.includes(contactId)).slice(-5).reverse() : []
  panel.hidden = !contactId || book.storyKey !== storyIdentity(host)
  panel.replaceChildren(node('summary', '约定来信与共同回忆'))
  const relation = journal.relationships.find(row => row.id === contactId)
  if (relation) panel.append(node('p', `你们的关系：${relation.description}`), node('p', `TA 的牵挂：${relation.concern}`))
  for (const memory of memories) {
    const card = node('article'); card.append(node('strong', memory.title), node('p', memory.text)); appendSource(card, host, memory.source); panel.append(card)
  }
  if (contactId) {
    const people = node('button', '查看人物手帐'); people.type = 'button'
    people.onclick = () => requestOpenApp({ appId: 'chronicle', tab: 'story', role: 'people', contactId }); panel.append(people)
  }
  for (const item of items.slice(-20).reverse()) {
    const card = node('article')
    card.append(node('strong', item.title), node('p', `${item.date || item.when || '日期待定'} · ${item.status === 'completed' ? '已完成' : item.status === 'cancelled' ? '已取消' : '待赴约／待确认'}`))
    for (const letter of item.letters) card.append(node('p', `${letter.date} · ${item.contactName}的来信：${letter.text}`))
    appendSource(card, host, item.source)
    if (item.outcome) {
      card.append(node('p', `共同回忆：${item.outcome.text}`))
      appendSource(card, host, item.outcome.source)
    }
    panel.append(card)
  }
  const manage = node('button', '去日历管理约定'); manage.type = 'button'
  manage.onclick = () => requestOpenApp({ appId: 'chronicle', tab: 'calendar' }); panel.append(manage)
}
