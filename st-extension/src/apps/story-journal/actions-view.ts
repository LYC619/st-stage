import type { PhoneAppContext } from '../../../../core/phone-registry'
import { appointmentContacts } from '../appointments/contacts'
import { evidenceValid } from '../appointments/repository'
import { appendSource } from '../appointments/view'
import { createComposerBridge } from '../renderer/composer'
import { safeRandomId } from '../shared/safe-runtime'
import { actionDraft, actionLabels, confirmAction } from './actions'
import type { StoryAction } from './model'
import { readJournal, updateJournal } from './repository'
import { button, createViewSession, field, node, peoplePicker, select, sourcePicker } from './view-utils'

export function createActionsView(ctx: PhoneAppContext, initialContact = '', initialClue = '') {
  const view = createViewSession(ctx), composer = createComposerBridge()
  view.tools.append(button('准备一件事', () => edit()))
  const names = (ids: string[]) => ids.map(id => appointmentContacts(ctx).find(person => person.id === id)?.name || '已离开通讯录的人物')
  function edit(original?: StoryAction) {
    const before = readJournal(ctx), clue = before.clues.find(row => row.id === initialClue)
    const kind = select('事情类型', Object.entries(actionLabels), original?.kind || (clue ? 'reveal' : 'gift'))
    const title = field('待办标题', original?.title || clue?.title), body = field('准备说的话或做的事', original?.text || clue?.text, true)
    const people = peoplePicker(ctx, '涉及的人', original?.participants || (initialContact ? [initialContact] : []))
    const source = sourcePicker(ctx, original?.source)
    const cluePicker = select('要传播的线索', [['', '请选择线索'], ...before.clues.map(row => [row.id, row.title] as [string, string])], original?.clueId || initialClue)
    const visibility = select('传播给谁', [['private', '仅所选人物'], ['public', '公开说出']], original?.public ? 'public' : 'private')
    const description = field('确认后记录的关系（可留空）', original?.description), concern = field('确认后记录的牵挂（可留空）', original?.concern)
    const updateFields = () => {
      cluePicker.box.hidden = visibility.box.hidden = kind.input.value !== 'reveal'
      description.box.hidden = concern.box.hidden = !['gift', 'relationship'].includes(kind.input.value)
    }
    kind.input.onchange = updateFields; updateFields()
    view.edit(kind.box, title.box, body.box, people.box, cluePicker.box, visibility.box, description.box, concern.box, source.box,
      node('p', '这里先记准备事项。填入聊天草稿不会改变关系或知情范围；正文实际发生后，再回来核对结果。礼物只记入共同经历，不自动扣减背包。'),
      button('保存准备事项', () => {
        const action: StoryAction = { id: original?.id || safeRandomId(), kind: kind.input.value as StoryAction['kind'], title: title.input.value.trim().slice(0, 200),
          text: body.input.value.trim().slice(0, 2000), participants: people.values(), status: 'pending', clueId: kind.input.value === 'reveal' ? cluePicker.input.value : '',
          public: kind.input.value === 'reveal' && visibility.input.value === 'public', description: description.box.hidden ? '' : description.input.value.trim().slice(0, 500),
          concern: concern.box.hidden ? '' : concern.input.value.trim().slice(0, 500), source: source.value(), date: '', result: '' }
        if (!action.title || (!action.participants.length && !action.public) || action.kind === 'reveal' && !action.clueId) {
          view.feedback.textContent = '请填写标题、选择涉及的人；传播线索还需要选择原线索。'; return
        }
        void view.run(() => updateJournal(ctx, next => {
          if (!evidenceValid(ctx, action.source)) throw new Error('记录依据已变化，请重新选择。')
          next.actions = [...next.actions.filter(row => row.id !== action.id), action]
        }, before.revision)).then(ok => { if (ok) { view.close(); render() } })
      }), button('取消编辑', () => view.close()))
  }
  function confirm(original: StoryAction) {
    const before = readJournal(ctx), result = field('实际发生的结果', '', true), date = field('结果日期（可留空）'), source = sourcePicker(ctx)
    const effect = original.kind === 'reveal' ? `将让${original.public ? '公众' : names(original.participants).join('、')}知道这条线索；可信程度保留原状。`
      : original.kind === 'reply' ? '将此事标为已回复。' : `将为${names(original.participants).join('、')}保存共同经历。${original.description ? `关系：${original.description}。` : ''}${original.concern ? `牵挂：${original.concern}。` : ''}`
    view.edit(node('h4', `确认：${original.title}`), node('p', effect), result.box, date.box, source.box,
      node('p', '只确认实际发生的内容。若人物、关系或传播范围与准备时不同，请先返回修改。'),
      button('确认结果并更新手帐', () => {
        const confirmed = { text: result.input.value.trim(), date: date.input.value.trim(), source: source.value() }
        void view.run(() => confirmAction(ctx, original.id, before.revision, confirmed)).then(ok => { if (ok) { view.close(); render() } })
      }), button('返回待办', () => view.close()))
  }
  function render() {
    if (!view.valid()) return
    const data = readJournal(ctx)
    view.list.replaceChildren(node('p', '从准备到发生，留下一条有依据的记录。待办也会出现在章节回顾里。'))
    if (!data.actions.length) view.list.append(node('p', '还没有待办，可以记下要送的礼物、要告诉某人的线索，或尚未回复的事情。'))
    for (const action of [...data.actions].reverse()) {
      const card = node('article', '', 'sj-card')
      card.append(node('strong', `${actionLabels[action.kind]} · ${action.title}`), node('p', `${names(action.participants).join('、')}${action.public ? ' · 公开传播' : ''} · ${action.status === 'pending' ? '待确认结果' : action.status === 'confirmed' ? '已确认' : '已取消'}`), node('p', action.result || action.text))
      appendSource(card, ctx, action.source)
      if (action.status === 'pending') card.append(button('填入聊天草稿', () => {
        const result = composer.appendDraft(actionDraft(action, names(action.participants)))
        view.feedback.textContent = result.ok ? '已填入草稿。实际发生后再确认结果。' : result.error
      }), button('核对并确认结果', () => confirm(action)), button('修改准备事项', () => edit(action)), button('取消这件事', () => {
        void view.run(() => updateJournal(ctx, next => { next.actions.find(row => row.id === action.id)!.status = 'cancelled' }, data.revision)).then(ok => { if (ok) render() })
      }))
      card.append(button('移除待办记录', () => {
        if (window.confirm('移除这条待办？已确认的共同经历、关系和线索传播记录仍保留，可在各自页面修订。')) {
          void view.run(() => updateJournal(ctx, next => { next.actions = next.actions.filter(row => row.id !== action.id) }, data.revision)).then(ok => { if (ok) render() })
        }
      })); view.list.append(card)
    }
  }
  render(); if (initialClue) edit()
  return { root: view.root, render, destroy() { composer.dispose(); view.destroy() } }
}
