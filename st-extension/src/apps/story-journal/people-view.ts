import type { PhoneAppContext } from '../../../../core/phone-registry'
import { appointmentContacts } from '../appointments/contacts'
import { appointmentPeople, validDate } from '../appointments/model'
import { evidenceValid, readAppointments } from '../appointments/repository'
import { appendSource } from '../appointments/view'
import { storyIdentity } from '../shared/chat-metadata'
import { requestOpenApp } from '../shared/story-events'
import { safeRandomId } from '../shared/safe-runtime'
import type { Memory } from './model'
import { readJournal, updateJournal } from './repository'
import { button, createViewSession, field, node, peoplePicker, select, sourcePicker } from './view-utils'

export function createPeopleView(ctx: PhoneAppContext, initialContact = '') {
  const view = createViewSession(ctx), contacts = appointmentContacts(ctx)
  const person = select('查看人物', contacts.map(person => [person.id, person.name]), initialContact || contacts[0]?.id || '')
  person.input.onchange = () => { view.close(); render() }
  view.tools.append(person.box, button('记一段共同经历', () => editMemory()))
  function editMemory(original?: Memory) {
    const before = readJournal(ctx), title = field('回忆标题', original?.title), body = field('共同经历', original?.text, true)
    const date = field('经历日期（可留空）', original?.date), tags = field('礼物或纪念标记（逗号分隔）', original?.tags.join('、'))
    const people = peoplePicker(ctx, '共同经历的人', original?.participants || [person.input.value].filter(Boolean)), source = sourcePicker(ctx, original?.source)
    const save = button('保存共同经历', () => {
      const selected = people.values(), evidence = source.value(), dateValue = date.input.value.trim()
      if (!title.input.value.trim() || !body.input.value.trim() || !selected.length) { view.feedback.textContent = '请填写标题、经历，并选择至少一位参与者。'; return }
      if (dateValue && !validDate(dateValue)) { view.feedback.textContent = '经历日期请写成 YYYY-MM-DD，或留空。'; return }
      const memory: Memory = { id: original?.id || safeRandomId(), title: title.input.value.trim().slice(0, 200), text: body.input.value.trim().slice(0, 2000),
        participants: selected, date: dateValue, tags: tags.input.value.split(/[、,，]/).map(value => value.trim()).filter(Boolean).slice(0, 8), source: evidence }
      void view.run(() => updateJournal(ctx, data => {
        if (!evidenceValid(ctx, evidence)) throw new Error('记录依据已变化，请重新选择。')
        data.memories = [...data.memories.filter(item => item.id !== memory.id), memory]
      }, before.revision)).then(ok => { if (ok) { view.close(); render() } })
    })
    view.edit(node('h4', original ? '修订共同经历' : '留下一段共同经历'), title.box, body.box, date.box, people.box, tags.box, source.box,
      node('p', '只记实际发生的事情。生日或未来计划请在日历里记为约定。'), save, button('取消编辑', () => view.close()))
  }
  function editRelationship() {
    const id = person.input.value, before = readJournal(ctx), old = before.relationships.find(row => row.id === id)
    const description = field('你们现在的关系', old?.description, true), concern = field('TA 最近在意的事情', old?.concern, true), date = field('关系记录日期（可留空）'), source = sourcePicker(ctx, old?.source)
    view.edit(description.box, concern.box, date.box, source.box, button('保存关系', () => {
      const day = date.input.value.trim(), next = { description: description.input.value.trim().slice(0, 500), concern: concern.input.value.trim().slice(0, 500) }
      const evidence = source.value()
      if (day && !validDate(day)) { view.feedback.textContent = '日期请写成 YYYY-MM-DD，或留空。'; return }
      void view.run(() => updateJournal(ctx, data => {
        if (!evidenceValid(ctx, evidence)) throw new Error('记录依据已变化，请重新选择。')
        const history = [...old?.history || [], { date: day, ...next, source: evidence }].slice(-20)
        data.relationships = [...data.relationships.filter(row => row.id !== id), { id, ...next, source: evidence, history }]
      }, before.revision)).then(ok => { if (ok) { view.close(); render() } })
    }), button('取消编辑', () => view.close()))
  }
  function render() {
    if (!view.valid()) return
    const id = person.input.value, data = readJournal(ctx), book = readAppointments(ctx)
    view.list.replaceChildren()
    if (!id) { view.list.append(node('p', '打开角色聊天，或先在微信中添加当前故事的联系人。')); return }
    const relation = data.relationships.find(row => row.id === id)
    const card = node('article', '', 'sj-card')
    card.append(node('h4', person.input.selectedOptions[0]?.text || '人物'), node('p', relation?.description || '还没有写下你们的关系。'), node('p', relation?.concern || '可以记下 TA 最近牵挂的事。'),
      button('编辑关系与牵挂', editRelationship), button('去微信聊天', () => requestOpenApp({ appId: 'wechat-sister', contactId: id })))
    if (relation) appendSource(card, ctx, relation.source)
    card.append(button('准备送礼／关系变化／回复', () => requestOpenApp({ appId: 'chronicle', tab: 'story', role: 'actions', contactId: id })))
    if (relation?.history.length) {
      const history = node('details'); history.append(node('summary', '关系变化'))
      for (const item of [...relation.history].reverse()) { const entry = node('div'); entry.append(node('p', `${item.date || '日期未记'} · ${item.description}；${item.concern}`)); appendSource(entry, ctx, item.source); history.append(entry) }
      card.append(history)
    }
    view.list.append(card, node('h4', '共同经历'))
    const memories = data.memories.filter(row => row.participants.includes(id)).reverse()
    for (const memory of memories.slice(0, 5)) {
      const card = node('article', '', 'sj-card'); card.append(node('strong', memory.title), node('p', `${memory.date || '日期未记'} ${memory.tags.join(' · ')}`), node('p', memory.text))
      appendSource(card, ctx, memory.source)
      card.append(button('修订经历', () => editMemory(memory)), button('删除经历', () => {
        if (window.confirm('删除这段共同经历？')) void view.run(() => updateJournal(ctx, next => { next.memories = next.memories.filter(row => row.id !== memory.id) }, data.revision)).then(ok => { if (ok) render() })
      })); view.list.append(card)
    }
    if (memories.length > 5) view.list.append(button(`查看全部 ${memories.length} 段经历`, () => {
      view.edit(node('h4', '全部共同经历'), ...memories.map(memory => button(`${memory.date || '日期未记'} · ${memory.title}`, () => editMemory(memory))), button('关闭列表', () => view.close()))
    }))
    if (!memories.length) view.list.append(node('p', '一起经历的事，可以从纪要中选一条作为依据。'))
    if (book.storyKey === storyIdentity(ctx)) for (const item of book.items.filter(row => appointmentPeople(row).some(person => person.id === id) && row.status !== 'cancelled').slice(-12).reverse()) {
      const card = node('article', '', 'sj-card')
      card.append(node('strong', `${item.status === 'completed' ? '赴约回忆' : '未完成约定'} · ${item.title}`), node('p', item.outcome?.text || `${item.date || item.when || '日期待定'} · 等你确认结果`),
        button('回到约定', () => requestOpenApp({ appId: 'chronicle', tab: 'calendar' })))
      appendSource(card, ctx, item.outcome?.source || item.source); view.list.append(card)
    }
  }
  render(); return { root: view.root, render, destroy: view.destroy }
}
