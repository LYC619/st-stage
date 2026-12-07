import type { AppHost, PhoneAppContext } from '../../../../core/phone-registry'
import { createComposerBridge } from '../renderer/composer'
import { requestOpenApp, onStoryEvent } from '../shared/story-events'
import { safeRandomId } from '../shared/safe-runtime'
import { storyIdentity } from '../shared/chat-metadata'
import { formatStoryDate, storyToday } from '../shared/story-date'
import { appointmentContacts } from './contacts'
import { evidenceValid, readAppointments, sourceOptions, updateAppointments } from './repository'
import { appointmentPeople, validDate, type AnnualRule, type Appointment, type Evidence } from './model'
import { extractAppointmentCandidates } from './extract'

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag); element.textContent = text; element.className = className; return element
}
function button(text: string, run: () => void) {
  const element = node('button', text); element.type = 'button'; element.onclick = run; return element
}
function input(label: string, value = '', type = 'text') {
  const box = node('label', label), field = node('input'); field.type = type; field.value = value; field.setAttribute('aria-label', label)
  box.append(field); return { box, field }
}
function evidenceSelect(host: AppHost, current?: Evidence) {
  const values = sourceOptions(host)
  if (current && !values.some(value => value.kind === current.kind && value.key === current.key && value.signature === current.signature)) values.unshift(current)
  const field = node('select'); field.setAttribute('aria-label', '记录来源')
  field.append(new Option('由我手动确认', ''))
  values.forEach((source, index) => field.append(new Option(`${source.kind === 'message' ? `第 ${Number(source.key) + 1} 条消息` : source.key} · ${source.excerpt.slice(0, 55)}`, String(index))))
  field.value = current ? String(values.findIndex(value => value.kind === current.kind && value.key === current.key && value.signature === current.signature)) : ''
  const box = node('label', '记录来源'); box.append(field)
  return { box, value: () => field.value === '' ? undefined : values[Number(field.value)] }
}
export function appendSource(box: HTMLElement, host: AppHost, source?: Evidence) {
  if (!source) { box.append(node('small', '来源：玩家手动确认')); return }
  const details = node('details'), summary = node('summary', `来源：${source.kind === 'message' ? `第 ${Number(source.key) + 1} 条消息` : source.key}`)
  details.append(summary, node('p', source.excerpt))
  if (!evidenceValid(host, source)) details.append(node('p', '来源已修改或删除，请重新核对；自动来信已暂停。'))
  else if (source.kind === 'message') details.append(button('回看原消息', () => {
    const message = document.querySelector<HTMLElement>(`.mes[mesid="${Number(source.key)}"]`)
    if (message) message.scrollIntoView({ block: 'center', behavior: 'smooth' })
    else host.toast('info', '原消息不在当前显示窗口中，可按楼层在主聊天中查找。')
  }))
  else if (source.kind === 'forum') details.append(button('查看论坛', () => requestOpenApp({ appId: 'theater', tab: 'forum' })))
  else details.append(button('查看纪要', () => requestOpenApp({ appId: 'chronicle', entryCode: source.key })))
  box.append(details)
}

/** Owns its editor separately from the live list so background notifications cannot discard drafts. */
export function createAppointmentsView(ctx: PhoneAppContext) {
  const root = node('section', '', 'ap-root'), feedback = node('p', '', 'ap-feedback'), editor = node('div'), list = node('div', '', 'ap-list')
  const tools = node('div', '', 'ap-tools'), composer = createComposerBridge()
  let alive = true, editing = false, scope = storyIdentity(ctx), busy = false
  let extraction: AbortController | undefined
  feedback.setAttribute('role', 'status')
  const enabled = input('允许约定到期时来信', '', 'checkbox'), cap = input('每个剧情日最多几封', '2', 'number')
  cap.field.min = '1'; cap.field.max = '5'
  const save = async (mutation: Parameters<typeof updateAppointments>[1], success = '已保存。') => {
    if (busy || !alive || scope !== storyIdentity(ctx)) return false
    const savedScope = scope
    busy = true; root.setAttribute('aria-busy', 'true')
    try {
      await updateAppointments(ctx, mutation)
      if (!alive || savedScope !== storyIdentity(ctx)) return false
      feedback.textContent = success; render(); return true
    }
    catch (error) {
      console.warn('[st-stage] 保存约定失败', error)
      if (alive && savedScope === storyIdentity(ctx)) feedback.textContent = error instanceof Error ? error.message : '保存失败，请重试。'
      return false
    } finally { busy = false; root.removeAttribute('aria-busy') }
  }
  enabled.field.onchange = () => { const checked = enabled.field.checked; void save(book => { book.autoLetters = checked }).then(render) }
  cap.field.onchange = () => { const limit = Math.max(1, Math.min(5, Number(cap.field.value) || 2)); void save(book => { book.dailyLimit = limit }).then(render) }
  function target(book: ReturnType<typeof readAppointments>, original: Appointment) {
    const item = book.items.find(item => item.id === original.id)
    if (!item || item.revision !== original.revision) throw new Error('约定刚刚发生变化，请关闭编辑后重新打开。')
    return item
  }
  function edit(original?: Appointment) {
    extraction?.abort()
    editing = true; editor.replaceChildren(); feedback.textContent = ''
    const contacts = appointmentContacts(ctx), form = node('form', '', 'ap-form')
    const contact = node('select'); contact.setAttribute('aria-label', '约定对象')
    contacts.forEach(value => contact.append(new Option(value.name, value.id)))
    if (original) { contact.value = original.contactId; contact.disabled = true }
    const contactBox = node('label', '约定对象'); contactBox.append(contact)
    const title = input('约定内容', original?.title), date = input('剧情日期（可留空）', original?.date, 'date'), when = input('时间原话（可留空）', original?.when)
    title.field.required = true; title.field.maxLength = 200; when.field.maxLength = 100
    const repeat = node('select'), leap = node('select'), repeatBox = node('label', '重复规则'), leapBox = node('label', '2 月 29 日在平年的安排')
    repeat.setAttribute('aria-label', '重复规则'); leap.setAttribute('aria-label', '闰日规则')
    repeat.append(new Option('仅这一次', ''), new Option('每年生日', 'birthday'), new Option('每年纪念日', 'anniversary'), new Option('每年同日', 'yearly'))
    leap.append(new Option('仅闰年提醒', 'skip'), new Option('提前到 2 月 28 日', 'feb28'), new Option('顺延到 3 月 1 日', 'mar1'))
    repeat.value = original?.recurrence?.kind || ''; leap.value = original?.recurrence?.leapDay || 'skip'
    repeat.disabled = !!original?.seriesId || !!original?.recurrence
    if (original?.recurrence || original?.seriesId) date.field.disabled = true
    repeatBox.append(repeat); leapBox.append(leap); leapBox.hidden = !repeat.value
    repeat.onchange = () => { leapBox.hidden = !repeat.value }
    const source = evidenceSelect(ctx, original?.source), reminder = input('允许这件事提醒我', '', 'checkbox')
    const participants = node('fieldset'), people = contacts.map(person => {
      const field = input(person.name, '', 'checkbox'); field.field.checked = !!original && appointmentPeople(original).some(value => value.id === person.id)
      participants.append(field.box); return { ...person, field: field.field }
    })
    participants.prepend(node('legend', '共同参与的人（可多选）'))
    const candidates = node('div'), extract = button('从来源提取约定', () => {
      const selectedSource = source.value()
      if (!selectedSource) { feedback.textContent = '请先选择一条消息或纪要作为来源。'; return }
      extraction?.abort(); const job = new AbortController(); extraction = job; extract.disabled = true
      const captured = scope
      void extractAppointmentCandidates(ctx, selectedSource, AbortSignal.any([job.signal, AbortSignal.timeout(60000)])).then(values => {
        if (!alive || job.signal.aborted || captured !== storyIdentity(ctx)) return
        candidates.replaceChildren(node('p', values.length ? '选择一项填入表单，核对后再保存。' : '这段原文没有提取出明确约定，可以手动填写。'))
        for (const candidate of values) candidates.append(button(candidate.title, () => {
          title.field.value = candidate.title; if (!original?.recurrence && !original?.seriesId) date.field.value = candidate.date; when.field.value = candidate.when
          if (candidate.contactIds.length) contact.value = candidate.contactIds[0]
          for (const person of people) person.field.checked = candidate.contactIds.includes(person.id)
        }))
      }).catch(error => {
        if (!job.signal.aborted) console.warn('[st-stage] 提取约定失败', error)
        if (alive && captured === storyIdentity(ctx) && !job.signal.aborted) feedback.textContent = (error as Error).message
      }).finally(() => { extract.disabled = false })
    })
    reminder.field.checked = original?.reminder ?? true
    const submit = node('button', '保存约定'); submit.type = 'submit'
    submit.disabled = !contacts.length
    form.append(contactBox, node('small', '约定对象负责来信；其他参与者也会记得你确认的结果。'), participants, title.box, date.box, when.box, repeatBox, leapBox,
      node('small', original?.seriesId ? '这是某一年的记录，修改只影响本次。' : '每年按剧情日期建立独立记录；不会补发跳过的年份，也不会自动确认赴约。已建立的年度规则可暂停；若要换纪念日期，请暂停原规则后新建。'), source.box, extract, candidates, reminder.box,
      node('small', '只使用剧情日期。没有明确日期时保留原话，之后再补日期；不会自动判定失约。'), submit,
      button('取消编辑', () => { extraction?.abort(); editing = false; editor.replaceChildren() }))
    if (!contacts.length) form.append(node('p', '请先打开角色聊天，或在微信中添加当前故事的联系人。'))
    form.onsubmit = async event => {
      event.preventDefault()
      const selected = contacts.find(value => value.id === contact.value), evidence = source.value()
      const nextTitle = title.field.value.trim(), nextDate = date.field.value, nextWhen = when.field.value.trim(), wantsReminder = reminder.field.checked
      const members = people.filter(person => person.field.checked).map(person => ({ id: person.id, name: person.name }))
      if (!selected || !nextTitle) { feedback.textContent = '请填写约定内容，并确认联系人仍在微信通讯录中。'; return }
      if (nextDate && !validDate(nextDate)) { feedback.textContent = '请填写有效的剧情日期。'; return }
      if (repeat.value && !nextDate) { feedback.textContent = '逐年约定需要一个明确日期，作为开始年份和纪念日。'; return }
      const recurrence: AnnualRule | undefined = repeat.value ? { kind: repeat.value as AnnualRule['kind'], leapDay: leap.value as AnnualRule['leapDay'], enabled: original?.recurrence?.enabled ?? true } : undefined
      if (!evidenceValid(ctx, evidence)) { feedback.textContent = '来源已变化，请重新选择来源。'; return }
      submit.disabled = true
      const ok = await save(book => {
        if (!evidenceValid(ctx, evidence)) throw new Error('来源已变化，请重新选择来源。')
        if (original) {
          const item = target(book, original)
          Object.assign(item, { title: nextTitle, date: nextDate, when: nextWhen, source: evidence, reminder: wantsReminder,
            contactId: selected.id, contactName: selected.name, participants: members, recurrence, revision: item.revision + 1 })
          delete item.attempt
        } else {
          if (book.items.length >= 200) throw new Error('当前聊天已有 200 条约定，请删除不再需要的记录后添加。')
          book.items.push({ id: safeRandomId(), revision: 1, contactId: selected.id, contactName: selected.name, title: nextTitle,
            date: nextDate, when: nextWhen, source: evidence, reminder: wantsReminder, status: 'planned', letters: [], participants: members, recurrence })
        }
      }, original ? '约定已更新，将按新的剧情日期提醒。' : '约定已记下。')
      submit.disabled = false
      if (ok && alive) { editing = false; editor.replaceChildren() }
    }
    editor.append(form); title.field.focus()
  }
  function complete(original: Appointment) {
    editing = true; editor.replaceChildren()
    const form = node('form', '', 'ap-form'), result = node('textarea'), source = evidenceSelect(ctx)
    result.required = true; result.maxLength = 500; result.setAttribute('aria-label', '实际发生了什么'); result.placeholder = '记下你们实际经历的事…'
    const label = node('label', '实际发生了什么'); label.append(result)
    const submit = node('button', '确认完成并留下回忆'); submit.type = 'submit'
    form.append(node('strong', original.title), label, source.box, node('small', '只有你确认发生的结果才会成为共同回忆；日期到期和收到来信都不代表已经完成。'), submit,
      button('取消编辑', () => { editing = false; editor.replaceChildren() }))
    form.onsubmit = async event => {
      event.preventDefault(); const text = result.value.trim(), evidence = source.value(), capturedScope = scope
      if (!text || !evidenceValid(ctx, evidence)) { feedback.textContent = '请填写结果，并核对记录来源。'; return }
      submit.disabled = true
      try {
        const today = await storyToday(ctx)
        if (!alive || capturedScope !== storyIdentity(ctx)) return
        const ok = await save(book => {
          if (!evidenceValid(ctx, evidence)) throw new Error('来源已变化，请重新核对。')
          const item = target(book, original)
          item.status = 'completed'; item.revision++; item.outcome = { text, date: today ? formatStoryDate(today) : '', source: evidence }
        }, '已确认结果，微信中的共同回忆也已更新。')
        if (ok && alive) { editing = false; editor.replaceChildren() }
      } catch (error) { console.warn('[st-stage] 记录约定结果失败', error); if (alive) feedback.textContent = (error as Error).message }
      finally { submit.disabled = false }
    }
    editor.append(form); result.focus()
  }
  tools.append(button('记个约定', () => edit()), enabled.box, cap.box)
  root.append(node('h3', '约定与共同回忆'), node('p', '记得说好的事，也留住一起经历过的事。来信只在剧情日期到达当天触发。'), tools, feedback, editor, list)
  function render() {
    if (!alive) return
    const book = readAppointments(ctx)
    enabled.field.checked = book.autoLetters; cap.field.value = String(book.dailyLimit)
    list.replaceChildren()
    if (book.storyKey !== storyIdentity(ctx)) {
      tools.hidden = true; editor.replaceChildren(); list.append(node('p', '这些约定来自原聊天。当前分支不会自动来信，请回原聊天查看。')); return
    }
    tools.hidden = false
    if (!book.items.length) list.append(node('p', '还没有约定。可以先记下一件想和 TA 一起做的事。'))
    for (const item of [...book.items].reverse()) {
      const card = node('article', '', 'ap-card'); card.dataset.appointmentId = item.id
      card.append(node('strong', `${appointmentPeople(item).map(person => person.name).join('、')} · ${item.title}`), node('p', `${item.date || item.when || '日期待定'} · ${item.status === 'planned' ? '待赴约／待确认' : item.status === 'completed' ? '已完成' : '已取消'}`))
      appendSource(card, ctx, item.source)
      const letter = item.letters.at(-1)
      if (letter) card.append(node('blockquote', `${letter.date} 来信：${letter.text}`))
      if (item.outcome) { card.append(node('p', `共同回忆：${item.outcome.text}`)); appendSource(card, ctx, item.outcome.source) }
      const actions = node('div', '', 'ap-actions')
      if (item.recurrence) {
        card.append(node('p', `${item.recurrence.kind === 'birthday' ? '每年生日' : item.recurrence.kind === 'anniversary' ? '每年纪念日' : '每年同日'} · ${item.recurrence.enabled ? '规则已启用' : '规则已暂停'} · 闰日：${item.recurrence.leapDay === 'skip' ? '仅闰年' : item.recurrence.leapDay === 'feb28' ? '平年 2 月 28 日' : '平年 3 月 1 日'}`))
        actions.append(button(item.recurrence.enabled ? '暂停逐年约定' : '恢复逐年约定', () => {
          void save(book => { const value = target(book, item); value.recurrence!.enabled = !value.recurrence!.enabled; value.revision++ }, '年度规则已更新，已存在的记录仍保留。')
        }))
        if (item.status !== 'planned') actions.append(button('修改年度规则', () => edit(item)))
      } else if (item.seriesId) card.append(node('small', '年度约定的独立记录；完成和来信只记在本次。'))
      actions.append(button('去微信', () => requestOpenApp({ appId: 'wechat-sister', contactId: item.contactId })))
      if (item.status === 'planned') {
        actions.append(button('赴约 · 填入草稿', () => {
          const result = composer.appendDraft(`我准备去赴与${item.contactName}的约定：${item.title}。`)
          feedback.textContent = result.ok ? '已填入主聊天草稿，请按你的想法修改后发送。' : result.error
        }), button('修改／改期', () => edit(item)), button('确认已完成', () => complete(item)), button('取消约定', () => {
          void save(book => { const value = target(book, item); value.status = 'cancelled'; value.revision++ }, '约定已取消。')
        }))
        if (item.reminder) actions.append(button('不再提醒', () => { void save(book => { const value = target(book, item); value.reminder = false; value.revision++ }, '这件事不会再主动来信。') }))
        if (item.reminder && !item.letters.some(letter => letter.revision === item.revision || (item.recurrence || item.seriesId) && letter.date === item.date)) {
          if (item.attempt && item.attempt.state !== 'sent') card.append(node('p', item.attempt.error || '上次来信尚未完成。若已中断，可手动重试。'))
          actions.append(button('重试来信', () => { void save(book => { const value = target(book, item); value.revision++; delete value.attempt }, '已允许重新尝试；只在约定当天且未达上限时生成。') }))
        }
      }
      actions.append(button('删除记录', () => {
        if (window.confirm('删除这条约定及关联的来信、共同回忆？')) void save(book => { target(book, item); book.items = book.items.filter(value => value.id !== item.id) })
      }))
      card.append(actions); list.append(card)
    }
  }
  const off = onStoryEvent(event => { if (event.type === 'appointments-updated') render() })
  const offChat = ctx.onCharacterChanged(() => { extraction?.abort(); scope = storyIdentity(ctx); editing = false; editor.replaceChildren(); feedback.textContent = ''; render() })
  render()
  return { root, render, isEditing: () => editing, destroy() { alive = false; extraction?.abort(); off(); offChat(); composer.dispose(); root.remove() } }
}
