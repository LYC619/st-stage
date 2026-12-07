import type { AppHost } from '../../../../core/phone-registry'
import { evidenceValid } from '../appointments/repository'
import { validDate, type Evidence } from '../appointments/model'
import type { Clue, Journal, StoryAction } from './model'
import { updateJournal } from './repository'

export const actionLabels: Record<StoryAction['kind'], string> = { gift: '送礼', relationship: '关系变化', reveal: '传播线索', reply: '待回复' }

export function clueAudience(host: AppHost, clue: Clue) {
  const events = (clue.propagation ?? []).filter(event => evidenceValid(host, event.source))
  return { public: clue.visibility === 'public' || events.some(event => event.public),
    knowers: [...new Set([...clue.knowers, ...events.flatMap(event => event.knowers)])] }
}

export function applyConfirmedAction(journal: Journal, action: StoryAction, result: { text: string; date: string; source?: Evidence }) {
  if (action.status !== 'pending') throw new Error('这件事已经处理，请刷新待办。')
  if (!result.text.trim() || result.date && !validDate(result.date)) throw new Error('请填写实际结果，并检查日期。')
  if (action.kind === 'reveal') {
    const clue = journal.clues.find(row => row.id === action.clueId)
    if (!clue) throw new Error('原线索已删除，请取消这项待办并重新记录。')
    if ((clue.propagation?.length ?? 0) >= 200) throw new Error('这条线索的传播记录已满，请整理后重试。')
    clue.propagation = [...clue.propagation ?? [], { id: action.id, date: result.date, knowers: action.participants, public: action.public, source: result.source }]
  }
  if (action.kind === 'gift' || action.kind === 'relationship') {
    if (!action.participants.length) throw new Error('请选择实际参与的人。')
    journal.memories.push({ id: `action:${action.id}`, title: action.title, text: result.text, date: result.date,
      participants: action.participants, tags: [actionLabels[action.kind]], source: result.source })
    if (action.description || action.concern) for (const id of action.participants) {
      const old = journal.relationships.find(row => row.id === id)
      const next = { description: action.description || old?.description || '', concern: action.concern || old?.concern || '', source: result.source }
      journal.relationships = [...journal.relationships.filter(row => row.id !== id), { id, ...next,
        history: [...old?.history ?? [], { ...next, date: result.date }].slice(-20) }]
    }
  }
  Object.assign(action, { status: 'confirmed', result: result.text.trim().slice(0, 2000), date: result.date, source: result.source })
}

export async function confirmAction(host: AppHost, id: string, expectedRevision: number, result: { text: string; date: string; source?: Evidence }) {
  await updateJournal(host, journal => {
    const action = journal.actions.find(row => row.id === id)
    if (!action) throw new Error('待办已删除，请刷新列表。')
    if (!evidenceValid(host, result.source) || !evidenceValid(host, action.source)) throw new Error('记录依据已变化，请重新核对后编辑这项待办。')
    if (action.kind === 'reveal' && !evidenceValid(host, journal.clues.find(row => row.id === action.clueId)?.source)) throw new Error('原线索依据已变化，请先修订线索。')
    applyConfirmedAction(journal, action, result)
  }, expectedRevision)
}

export function actionDraft(action: StoryAction, names: string[]) {
  return `我准备${actionLabels[action.kind]}${names.length ? `（${names.join('、')}）` : ''}：${action.title}。${action.text}`
}
