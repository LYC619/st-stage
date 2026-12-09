import type { AppHost } from '../../../../core/phone-registry'
import { appointmentContacts } from '../appointments/contacts'
import { APPOINTMENTS_KEY, appointmentPeople, normalizeBook, signature, validDate } from '../appointments/model'
import { storyIdentity } from '../shared/chat-metadata'
import { readVerifiedChatMetadata, updateVerifiedChatMetadataFields } from '../shared/verified-chat-metadata'
import { emitStoryEvent } from '../shared/story-events'
import { safeRandomId } from '../shared/safe-runtime'
import { createStoryContact } from '../wechat/contact-identity'
import { JOURNAL_KEY, imageUrl, record, strings, text, sceneCondition, type Scene } from './model'
import { readJournal } from './repository'
import { parsePlayExtras, type PlayExtras } from './pack-options'
import { safeImportedImageUrl } from '../shared/safe-image-url'

export interface PlayPack extends PlayExtras {
  format: 'st-stage-play@1'; name: string; description: string; rules: string; strictKnowledge: boolean
  roles: Array<{ id: string; name: string }>
  scenes: Array<Omit<Scene, 'id'>>
  clues: Array<{ title: string; text: string; visibility: 'public' | 'private'; roles: string[] }>
  appointments: Array<{ title: string; when: string; roles: string[]; dayOffset?: number }>
}
export function parsePlayPack(value: unknown): PlayPack {
  const raw = record(value)
  if (raw.format !== 'st-stage-play@1' || !text(raw.name, 100)) throw new Error('这不是支持的百工玩法包。')
  if (JSON.stringify(value).length > 512000) throw new Error('玩法包超过 512 KB。')
  for (const key of ['roles', 'scenes', 'clues', 'appointments']) if (!Array.isArray(raw[key]) || raw[key].length > (key === 'roles' ? 12 : 30)) throw new Error('玩法包条目数量或格式有误。')
  const roles = (raw.roles as unknown[]).map(value => { const row = record(value); return { id: text(row.id, 100), name: text(row.name, 100) } })
  if (roles.some(role => !role.id || !role.name) || new Set(roles.map(role => role.id)).size !== roles.length) throw new Error('玩法包人物槽位缺失或重复。')
  const people = (value: unknown) => {
    const ids = strings(value, 12)
    if (ids.some(id => !roles.some(role => role.id === id))) throw new Error('玩法包引用了未声明的人物。')
    return ids
  }
  const scenes = (raw.scenes as unknown[]).map(value => {
    const row = record(value), background = text(row.background, 512000), portrait = text(row.portrait, 512000)
    if (!text(row.name, 100) || (background && !imageUrl(background)) || (portrait && !imageUrl(portrait))) throw new Error('场景名称或图片地址有误。')
    if ((background && !safeImportedImageUrl(background)) || (portrait && !safeImportedImageUrl(portrait))) throw new Error('场景图片只能使用本地图片、常用图床地址或 256 KB 以内的内嵌图片。')
    const condition = sceneCondition(row.condition)
    if (condition?.invalid || condition?.event) throw new Error('玩法场景的日期或时段有误；事件条件请在导入后关联当前故事记录。')
    return { name: text(row.name, 100), keywords: strings(row.keywords, 12), background, portrait, weather: text(row.weather, 100), state: text(row.state, 500), ...(condition ? { condition } : {}) }
  })
  const clues = (raw.clues as unknown[]).map(value => {
    const row = record(value)
    if (!text(row.title, 200) || !text(row.text) || !['public', 'private'].includes(String(row.visibility))) throw new Error('线索条目不完整。')
    return { title: text(row.title, 200), text: text(row.text), visibility: row.visibility as 'public' | 'private', roles: people(row.roles) }
  })
  const appointments = (raw.appointments as unknown[]).map(value => {
    const row = record(value), ids = people(row.roles)
    if (!text(row.title, 200) || !ids.length || (row.dayOffset !== undefined && (!Number.isInteger(row.dayOffset) || Number(row.dayOffset) < 0 || Number(row.dayOffset) > 365))) throw new Error('约定缺少参与者，或日期偏移不在 0–365 天内。')
    return { title: text(row.title, 200), when: text(row.when, 100), roles: ids, ...(row.dayOffset !== undefined ? { dayOffset: Number(row.dayOffset) } : {}) }
  })
  return { format: 'st-stage-play@1', name: text(raw.name, 100), description: text(raw.description, 1000), rules: text(raw.rules, 4000), strictKnowledge: raw.strictKnowledge === true, roles, scenes, clues, appointments, ...parsePlayExtras(raw) }
}
export interface PackBinding { contactId: string; name: string }
export async function applyPlayPack(host: AppHost, pack: PlayPack, bindings: Record<string, PackBinding>, startDate: string, resumeExisting = false): Promise<string> {
  const story = storyIdentity(host), contacts = appointmentContacts(host)
  if (startDate && !validDate(startDate)) throw new Error('请输入有效的剧情起始日期，或留空。')
  const mapped = new Map(pack.roles.map(role => {
    const chosen = bindings[role.id]
    if (!chosen) throw new Error('请为每个人物槽位选择联系人或填写新人物。')
    const existing = contacts.find(person => person.id === chosen.contactId)
    if (chosen.contactId && !existing) throw new Error('所选联系人已不在当前故事中，请重新选择。')
    const person = existing || createStoryContact(story, chosen.name)
    return [role.id, person] as const
  }))
  const mark = signature(JSON.stringify([pack, [...mapped].map(([role, person]) => [role, person.id]), startDate]))
  await updateVerifiedChatMetadataFields(host, story, '玩法包', () => {
    for (const key of [JOURNAL_KEY, APPOINTMENTS_KEY]) {
      const raw = readVerifiedChatMetadata(key)
      if (raw != null && record(raw).v !== 1) throw new Error('现有记录版本无法识别，请更新扩展后重试。')
    }
    const data = readJournal(host), book = normalizeBook(readVerifiedChatMetadata(APPOINTMENTS_KEY), story)
    if (data.storyKey !== story || book.storyKey !== story) throw new Error('请先在章节页处理分支继承，再应用玩法包。')
    if (data.appliedPacks.includes(mark)) {
      if (resumeExisting) return {}
      throw new Error('这套玩法已经按相同配置应用过，无需重复导入。')
    }
    if (data.appliedPacks.length >= 50 || data.clues.length + pack.clues.length > 200 || data.scenes.length + pack.scenes.length > 50 || book.items.length + pack.appointments.length > 200) throw new Error('记录空间不足，请先清理旧条目。')
    const rules = [data.rules, pack.rules].filter(Boolean).join('\n\n')
    if (rules.length > 4000) throw new Error('玩法规则超过 4000 字，请先整理已有规则。')
    for (const person of mapped.values()) if (person.kind === 'story' && !data.people.some(row => row.id === person.id)) data.people.push({ id: person.id, name: person.name })
    data.rules = rules; data.strictKnowledge ||= pack.strictKnowledge; data.appliedPacks.push(mark); data.revision++
    data.scenes.push(...pack.scenes.map(scene => ({ ...scene, id: safeRandomId() })))
    data.clues.push(...pack.clues.map(clue => ({ id: safeRandomId(), title: clue.title, text: clue.text, visibility: clue.visibility, knowers: clue.roles.map(role => mapped.get(role)!.id), status: 'rumor' as const })))
    for (const item of pack.appointments) {
      const participants = item.roles.map(role => mapped.get(role)!), contact = participants[0]
      let date = ''
      if (startDate && item.dayOffset !== undefined) {
        const parsed = new Date(`${startDate}T12:00:00Z`); parsed.setUTCDate(parsed.getUTCDate() + item.dayOffset); date = parsed.toISOString().slice(0, 10)
      }
      book.items.push({ id: safeRandomId(), revision: 1, title: item.title, contactId: contact.id, contactName: contact.name,
        participants: participants.map(person => ({ id: person.id, name: person.name })), date, when: item.when, reminder: false, status: 'planned', letters: [] })
    }
    return { [JOURNAL_KEY]: data, [APPOINTMENTS_KEY]: book }
  })
  emitStoryEvent({ type: 'journal-updated' }); emitStoryEvent({ type: 'appointments-updated' })
  return mark
}
export function exportPlayPack(host: AppHost, name: string): PlayPack {
  const data = readJournal(host), book = normalizeBook(readVerifiedChatMetadata(APPOINTMENTS_KEY), storyIdentity(host))
  if (data.storyKey !== storyIdentity(host) || book.storyKey !== storyIdentity(host)) throw new Error('请先确认分支继承，再导出玩法。')
  const appointments = book.items.filter(item => item.status === 'planned')
  if (appointments.length > 30 || data.clues.length > 30 || data.scenes.length > 30) throw new Error('单个玩法包每类最多 30 项，请先整理条目后导出。')
  const used = [...new Set([...appointments.flatMap(item => appointmentPeople(item).map(person => person.id)), ...data.clues.slice(0, 30).flatMap(clue => clue.knowers)])]
  if (used.length > 12) throw new Error('涉及人物超过 12 位，请先减少玩法条目后导出。')
  const contacts = appointmentContacts(host), roles = used.map((id, i) => ({ id: `role-${i + 1}`, name: contacts.find(person => person.id === id)?.name || `人物 ${i + 1}` }))
  const role = (id: string) => roles[used.indexOf(id)].id
  return { format: 'st-stage-play@1', name: name.trim().slice(0, 100) || '我的故事玩法', description: '从当前故事配置导出的玩法模板；线索作为待核实传闻，约定等待玩家确认。', rules: data.rules, strictKnowledge: data.strictKnowledge, roles,
    scenes: data.scenes.slice(0, 30).map(({ id: _id, ...scene }) => ({ ...scene, ...(scene.condition ? { condition: { ...scene.condition, event: '' as const, target: '' } } : {}) })),
    clues: data.clues.slice(0, 30).map(clue => ({ title: clue.title, text: clue.text, visibility: clue.visibility, roles: clue.knowers.map(role) })),
    appointments: appointments.map(item => ({ title: item.title, when: item.when || item.date, roles: appointmentPeople(item).map(person => role(person.id)) })),
  }
}
