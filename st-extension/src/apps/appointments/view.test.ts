// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as dates from '../shared/story-date'
import { emitStoryEvent, resetStoryEvents } from '../shared/story-events'
import { createAppointmentsView } from './view'
import { appendAppointmentInbox, renderAppointmentMemories } from './wechat-view'
import { readAppointments } from './repository'
import { fixture, item } from './fixtures.test-support'
import { createReplyController } from '../wechat/replies'
import { WeChatPipeline } from '../wechat/pipeline'
import { addContactConversation } from '../wechat/conversations'
import type { WeChatAppData } from '../wechat/types'

const cleanups: Array<() => void> = []
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); vi.restoreAllMocks(); vi.unstubAllGlobals(); resetStoryEvents(); document.body.replaceChildren() })
function mount() {
  const f = fixture(); f.put([], { autoLetters: false })
  const view = createAppointmentsView(f.host); document.body.append(view.root); cleanups.push(() => view.destroy())
  const click = (text: string) => [...view.root.querySelectorAll('button')].find(button => button.textContent === text)!.click()
  const field = (label: string) => view.root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!
  return { ...f, view, click, field }
}
describe('appointment UI and WeChat', () => {
  it('preserves an unsaved form across background updates, creates undated promises and explicitly completes them', async () => {
    const f = mount(); vi.spyOn(dates, 'storyToday').mockResolvedValue(null)
    f.click('记个约定'); f.field('约定内容').value = '去看花'; f.field('时间原话（可留空）').value = '下次有空'
    emitStoryEvent({ type: 'appointments-updated' })
    expect(f.field('约定内容').value).toBe('去看花')
    f.click('保存约定')
    await vi.waitFor(() => expect(readAppointments(f.host).items).toHaveLength(1))
    expect(readAppointments(f.host)).toMatchObject({ autoLetters: false, items: [{ date: '', when: '下次有空', status: 'planned' }] })
    f.click('修改／改期'); f.field('剧情日期（可留空）').value = '2026-12-06'; f.click('保存约定')
    await vi.waitFor(() => expect(readAppointments(f.host).items[0].revision).toBe(2))
    f.click('确认已完成'); f.field('实际发生了什么').value = '看到了第一朵梅花'; f.click('确认完成并留下回忆')
    await vi.waitFor(() => expect(readAppointments(f.host).items[0].outcome?.text).toBe('看到了第一朵梅花'))
    expect(readAppointments(f.host).items[0].status).toBe('completed')
  })
  it('retains the form with clear feedback when the host silently loses a save', async () => {
    const f = mount(); vi.spyOn(console, 'warn').mockImplementation(() => {})
    f.native.saveMetadata.mockImplementation(async () => {})
    f.click('记个约定'); f.field('约定内容').value = '不能丢掉的输入'; f.click('保存约定')
    await vi.waitFor(() => expect(f.view.root.textContent).toContain('未保存到聊天文件'))
    expect(f.field('约定内容').value).toBe('不能丢掉的输入'); expect(readAppointments(f.host).items).toEqual([])
  })
  it('projects letters and memories by exact ID, renders unsafe content as text, and clears on another story', () => {
    const f = fixture(); f.put([item('a', { letters: [{ date: '2026-12-05', revision: 1, text: '<img src=x onerror=alert(1)>' }], outcome: { text: '一起看花', date: '' }, status: 'completed' }), item('b', { contactName: 'Alice', contactId: 'avatar:other.png', title: 'PRIVATE_B' })])
    const list = document.createElement('div'), panel = document.createElement('details'), open = vi.fn()
    appendAppointmentInbox(list, f.host, open); list.querySelector('button')!.click(); expect(open).toHaveBeenCalledWith('avatar:alice.png')
    renderAppointmentMemories(panel, f.host, 'avatar:alice.png')
    expect(panel.textContent).toContain('一起看花'); expect(panel.textContent).not.toContain('PRIVATE_B'); expect(panel.querySelector('img')).toBeNull()
    f.native.chatId = 'another'; renderAppointmentMemories(panel, f.host, 'avatar:alice.png'); expect(panel.hidden).toBe(true)
  })
  it('passes direct shared memories even with main-chat history and worldbooks disabled', async () => {
    const f = fixture(); f.put([item('a', { status: 'completed', outcome: { text: 'SHARED_FLOWER', date: '' } }), item('b', { contactId: 'avatar:other.png', title: 'PRIVATE_OTHER' })])
    const data: WeChatAppData = { config: { profile: { contextMessageCount: 0, includeWorldbook: false } } }
    const conv = addContactConversation(data, { id: 'avatar:alice.png', name: 'Alice', kind: 'character', card: f.host.getCharacterCard!() })
    const request = vi.spyOn(WeChatPipeline.prototype, 'requestContactReply').mockResolvedValue({ messages: [{ type: 'text', content: 'I remember.' }] })
    const controller = createReplyController(data, { host: f.host, persist: vi.fn(), changed: vi.fn(), activeKey: () => conv.scopeKey!, report: vi.fn() })
    cleanups.push(() => controller.destroy())
    const player = { id: 'player', sender: 'player' as const, type: 'text' as const, content: '记得吗', time: { day: 1, hour: 1, minute: 0 } }
    conv.messages.push(player); await controller.send(conv, player)
    const scope = request.mock.calls[0][4]
    if (!scope || typeof scope === 'string') throw new Error('Expected a structured conversation scope')
    expect(scope?.appointmentText).toContain('SHARED_FLOWER'); expect(scope?.appointmentText).not.toContain('PRIVATE_OTHER')
  })
})
