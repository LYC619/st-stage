import type { PhoneAppContext } from '../../../../core/phone-registry'
import { appointmentContacts } from '../appointments/contacts'
import { evidenceValid } from '../appointments/repository'
import { appendSource } from '../appointments/view'
import { createComposerBridge } from '../renderer/composer'
import { safeRandomId } from '../shared/safe-runtime'
import { requestOpenApp } from '../shared/story-events'
import { clueAudience } from './actions'
import type { Clue } from './model'
import { readJournal, updateJournal } from './repository'
import { button, createViewSession, field, node, peoplePicker, select, sourcePicker } from './view-utils'

export function createCluesView(ctx: PhoneAppContext) {
  const view = createViewSession(ctx), composer = createComposerBridge()
  view.tools.append(button('记一条线索', () => edit()))
  function edit(original?: Clue) {
    const before = readJournal(ctx), title = field('线索标题', original?.title), body = field('线索内容', original?.text, true)
    const status = select('可信程度', [['rumor', '仅为传闻'], ['confirmed', '已经确认'], ['ruled-out', '已经排除']], original?.status || 'rumor')
    const visibility = select('传播范围', [['private', '仅指定人物知道'], ['public', '已经公开']], original?.visibility || 'private')
    const knowers = peoplePicker(ctx, '已经知道的人', original?.knowers), source = sourcePicker(ctx, original?.source)
    view.edit(title.box, body.box, status.box, visibility.box, knowers.box, source.box,
      node('p', '勾选的是已经知道这件事的人。准备揭露时先填入草稿，正文实际传播后再更新知情者。'), button('保存线索', () => {
        if (!title.input.value.trim() || !body.input.value.trim()) { view.feedback.textContent = '请填写线索标题和内容。'; return }
        const clue: Clue = { id: original?.id || safeRandomId(), title: title.input.value.trim().slice(0, 200), text: body.input.value.trim().slice(0, 2000),
          status: status.input.value as Clue['status'], visibility: visibility.input.value as Clue['visibility'], knowers: knowers.values(), source: source.value(), propagation: original?.propagation }
        void view.run(() => updateJournal(ctx, data => {
          if (!evidenceValid(ctx, clue.source)) throw new Error('记录依据已变化，请重新选择。')
          data.clues = [...data.clues.filter(row => row.id !== clue.id), clue]
        }, before.revision)).then(ok => { if (ok) { view.close(); render() } })
      }), button('取消编辑', () => view.close()))
  }
  function render() {
    if (!view.valid()) return
    const data = readJournal(ctx), contacts = appointmentContacts(ctx)
    view.list.replaceChildren()
    const strict = node('input'); strict.type = 'checkbox'; strict.checked = data.strictKnowledge
    const label = node('label', '按人物知情范围生成内容'); label.prepend(strict)
    strict.onchange = () => { const enabled = strict.checked; void view.run(() => updateJournal(ctx, next => { next.strictKnowledge = enabled }, data.revision)).then(() => render()) }
    view.list.append(label, node('p', '开启后，微信和小剧场只读取允许该人物／公众知道的手帐事实，停止附带未经分配的主线、纪要、世界书和旧公共帖文。微信当前会话中的发言仍会参与对话。'))
    if (!data.clues.length) view.list.append(node('p', '传闻、秘密、误会都可以从这里开始记录。'))
    for (const clue of [...data.clues].reverse()) {
      const card = node('article', '', 'sj-card')
      const audience = clueAudience(ctx, clue)
      card.append(node('strong', clue.title), node('p', `${clue.status === 'confirmed' ? '已确认' : clue.status === 'ruled-out' ? '已排除' : '传闻'} · ${audience.public ? '已经公开' : '知情者：' + (audience.knowers.map(id => contacts.find(person => person.id === id)?.name || '已离开通讯录的人物').join('、') || '仅玩家')}`), node('p', clue.text))
      appendSource(card, ctx, clue.source)
      if (clue.propagation?.length) {
        const history = node('details'); history.append(node('summary', '传播记录'))
        for (const event of clue.propagation) {
          const entry = node('article'); entry.append(node('p', `${event.date || '日期未记'} · ${event.public ? '公开' : event.knowers.map(id => contacts.find(person => person.id === id)?.name || id).join('、')}`))
          appendSource(entry, ctx, event.source)
          entry.append(button('撤销这次传播记录', () => {
            if (window.confirm('撤销这次记录后，只保留其他已确认的知情来源。')) void view.run(() => updateJournal(ctx, next => {
              const target = next.clues.find(row => row.id === clue.id)!
              target.propagation = target.propagation?.filter(row => row.id !== event.id)
            }, data.revision)).then(ok => { if (ok) render() })
          })); history.append(entry)
        }
        card.append(history)
      }
      card.append(button('准备传播与确认结果', () => requestOpenApp({ appId: 'chronicle', tab: 'story', role: 'actions', clueId: clue.id })))
      card.append(button('修订线索／知情者', () => edit(clue)), button('揭露 · 填入草稿', () => {
        const result = composer.appendDraft(`我准备向眼前的人谈起这条${clue.status === 'rumor' ? '尚未确认的传闻' : '线索'}：${clue.title}。${clue.text}`)
        view.feedback.textContent = result.ok ? '已填入草稿。实际说出后，再更新线索的知情者。' : result.error
      }), button('删除线索', () => {
        if (window.confirm('删除这条线索？')) void view.run(() => updateJournal(ctx, next => { next.clues = next.clues.filter(row => row.id !== clue.id) }, data.revision)).then(ok => { if (ok) render() })
      })); view.list.append(card)
    }
  }
  render(); return { root: view.root, render, destroy() { composer.dispose(); view.destroy() } }
}
