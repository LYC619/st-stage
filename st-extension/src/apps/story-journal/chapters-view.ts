import type { PhoneAppContext } from '../../../../core/phone-registry'
import { appointmentPeople, validDate } from '../appointments/model'
import { readAppointments } from '../appointments/repository'
import { readChronicleData } from '../chronicle/store'
import { storyIdentity } from '../shared/chat-metadata'
import { requestOpenApp } from '../shared/story-events'
import { readJournal, updateJournal } from './repository'
import { branchFromChapter, restoreChapter, saveChapter, snapshotMatches } from './chapters'
import { button, createViewSession, field, node } from './view-utils'
import { captureAttachments, noAttachments, type AttachmentSelection } from './chapter-attachments'
import { readAttachmentRestore, restoreChapterAttachments, undoChapterAttachments } from './chapter-restore'
import type { Chapter } from './model'

export function createChaptersView(ctx: PhoneAppContext) {
  const view = createViewSession(ctx)
  function attachmentPicker(available: AttachmentSelection) {
    const box = node('fieldset'); box.append(node('legend', '附属状态（按需勾选）'))
    const choices = (Object.keys(noAttachments) as Array<keyof AttachmentSelection>).map(key => {
      const input = node('input'); input.type = 'checkbox'; input.disabled = !available[key]
      const label = node('label', key === 'wechat' ? '微信当前可见会话，含账户私聊与当前分支历史' : key === 'newvar' ? '新变量方案与自定义模板（账户范围）' : '手机外观（账户范围）')
      label.prepend(input); box.append(label); return { key, input }
    })
    return { box, selected: (): AttachmentSelection => Object.fromEntries(choices.map(({ key, input }) => [key, input.checked])) as unknown as AttachmentSelection }
  }
  view.tools.append(button('记下当前章节', () => {
    const title = field('章节标题'), summary = field('章节回顾', readChronicleData().entries.slice(-3).map(row => `${row.code} · ${row.summary}`).join('\n'), true), date = field('章节日期（可留空）')
    const extra = attachmentPicker({ wechat: true, newvar: true, appearance: true })
    view.edit(title.box, summary.box, date.box, extra.box, node('p', '记录当前消息位置、手帐、约定、纪要、日历、本地剧情状态与楼层变量。最多保留 12 章，每章最多 1 MB。勾选微信会将当前可见私聊内容保存进本章；账户密钥不进入快照。'), button('保存章节快照', () => {
      const name = title.input.value.trim().slice(0, 200), day = date.input.value.trim(), text = summary.input.value.trim()
      if (!name || !text || (day && !validDate(day))) { view.feedback.textContent = '请填写标题和回顾；日期使用 YYYY-MM-DD，或留空。'; return }
      void view.run(() => saveChapter(ctx, name, text, day, captureAttachments(ctx, extra.selected()))).then(ok => { if (ok) { view.close(); render() } })
    }), button('取消编辑', () => view.close()))
  }))
  function previewAttachments(chapter: Chapter) {
    const attachments = chapter.attachments!, picker = attachmentPicker({ wechat: !!attachments.wechat, newvar: !!attachments.newvar, appearance: !!attachments.appearance })
    const details = node('div')
    if (attachments.wechat) {
      details.append(node('p', `微信：${attachments.wechat.conversations.length} 段会话，${attachments.wechat.conversations.reduce((sum, entry) => sum + entry.conversation.messages.length, 0)} 条消息。`))
      for (const { conversation } of attachments.wechat.conversations) details.append(node('p', `会话：${conversation.title || conversation.characterName}`))
    }
    if (attachments.newvar) details.append(node('p', `变量方案：${attachments.newvar.schema.name}，${attachments.newvar.schema.variables.length} 个定义。恢复后先关闭自动解析，可在新变量 App 中启用。`))
    if (attachments.appearance) details.append(node('p', `外观主题：${attachments.appearance.theme || 'midnight'}；壁纸：${attachments.appearance.wallpaper || '无'}。`))
    view.edit(node('h4', `附属状态：${chapter.title}`), details, picker.box,
      node('p', '微信会复制成当前分支独立会话；再次恢复会替换本分支上次继承的同一会话。变量方案与外观会替换账户当前配置，影响其他聊天。恢复前会保留备份；若之后尚未继续修改，可撤销本次附属恢复。'),
      button('按所选范围恢复', () => {
        const selected = picker.selected()
        if (!Object.values(selected).some(Boolean)) { view.feedback.textContent = '请先选择要恢复的附属状态。'; return }
        void view.run(() => restoreChapterAttachments(ctx, chapter, selected), '附属状态已恢复并核对保存。').then(ok => { if (ok) { view.close(); render() } })
      }), button('取消恢复', () => view.close()))
  }
  function render() {
    if (!view.valid()) return
    const data = readJournal(ctx), book = readAppointments(ctx)
    view.list.replaceChildren(node('p', '从章节创建酒馆原生单聊／群聊分支，保留原聊天。聊天状态与已存楼层变量一起恢复；微信历史、账户变量方案和外观可再按预览选择。自动来信与自动场景切换默认暂停。'))
    const restored = readAttachmentRestore()
    if (restored?.story === storyIdentity(ctx) && restored.status === 'pending') view.list.append(node('p', '上次附属恢复尚未确认完成。可打开对应章节，按原选择重试；已保存的章节聊天状态仍保留。'))
    if (restored?.story === storyIdentity(ctx) && ['done', 'undoing'].includes(restored.status)) view.list.append(button('撤销上次附属状态恢复', () => {
      if (window.confirm('恢复到上次操作前的账户方案、外观与本分支微信历史？若这些内容已有新变化，会停止撤销并提示。')) void view.run(() => undoChapterAttachments(ctx), '已撤销上次附属恢复。').then(ok => { if (ok) render() })
    }))
    if (data.storyKey !== storyIdentity(ctx)) view.list.append(node('p', '当前记录来自原聊天。请选择与本分支消息末尾匹配的章节，确认继承后继续使用。'))
    view.list.append(node('h4', '还有哪些事没完成'))
    for (const action of data.actions.filter(row => row.status === 'pending')) view.list.append(button(`待办：${action.title}`, () => requestOpenApp({ appId: 'chronicle', tab: 'story', role: 'actions' })))
    for (const item of book.items.filter(row => row.status === 'planned')) view.list.append(button(`${appointmentPeople(item).map(person => person.name).join('、')} · ${item.title} · ${item.date || item.when || '日期待定'}`, () => requestOpenApp({ appId: 'chronicle', tab: 'calendar' })))
    for (const clue of data.clues.filter(row => row.status === 'rumor')) view.list.append(node('p', `待核实：${clue.title}`))
    if (!data.chapters.length) view.list.append(node('p', '走完一段故事后，在这里留下回顾；下次回来就能接着玩。'))
    for (const chapter of [...data.chapters].reverse()) {
      const card = node('article', '', 'sj-card')
      card.append(node('strong', chapter.title), node('p', `${chapter.date || '日期未记'} · 到第 ${chapter.boundary + 1} 条消息`), node('p', chapter.summary), button('回看章节末尾', () => {
        const message = document.querySelector<HTMLElement>(`.mes[mesid="${chapter.boundary}"]`)
        if (message) message.scrollIntoView({ block: 'center', behavior: 'smooth' })
        else ctx.toast('info', '该消息不在当前窗口中，可按楼层在主聊天中查找。')
      }))
      if (data.storyKey === storyIdentity(ctx)) card.append(button('从这里创建分支', () => {
        if (!window.confirm('从本章末尾创建新的酒馆聊天，并继承本章附属状态？')) return
        // A successful native branch changes the view scope. Report through the host as well.
        void view.run(async () => {
          try { await branchFromChapter(ctx, chapter); ctx.toast('success', '分支已创建并继承章节状态；自动来信默认关闭。') }
          catch (error) { ctx.toast('error', `分支操作未完成：${(error as Error).message}`); throw error }
        }, '分支已创建。')
      }))
      if (snapshotMatches(ctx, chapter)) card.append(button('恢复／继承这份章节状态', () => {
        if (window.confirm('用这份章节替换当前分支的手帐、约定、纪要、日历、本地剧情状态和已记录的楼层变量？聊天正文保留。')) void view.run(() => restoreChapter(ctx, chapter), '章节状态已恢复，自动来信默认关闭。').then(ok => { if (ok) render() })
      }))
      if (snapshotMatches(ctx, chapter) && Object.keys(chapter.attachments ?? {}).length) card.append(button('预览微信／变量方案／外观恢复', () => previewAttachments(chapter)))
      if (data.storyKey === storyIdentity(ctx)) card.append(button('删除章节快照', () => {
        if (window.confirm('删除这份章节快照？已经建立的聊天分支保留。')) void view.run(() => updateJournal(ctx, next => { next.chapters = next.chapters.filter(row => row.id !== chapter.id) }, data.revision)).then(ok => { if (ok) render() })
      }))
      view.list.append(card)
    }
  }
  render(); return { root: view.root, render, destroy: view.destroy }
}
