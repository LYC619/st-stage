// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as ai from '../shared/story-ai'
import * as dates from '../shared/story-date'
import { emitStoryEvent } from '../shared/story-events'
import { createAppointmentController } from './controller'
import { readAppointments, sourceOptions, updateAppointments } from './repository'
import { deferred, fixture, item } from './fixtures.test-support'

const cleanups: Array<() => void> = []
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); vi.restoreAllMocks(); vi.unstubAllGlobals() })
function setup() {
  const f = fixture()
  vi.spyOn(dates, 'storyToday').mockResolvedValue(new Date(2026, 11, 5))
  const request = vi.spyOn(ai, 'requestChat').mockResolvedValue('{"text":"还记得今天一起看花的约定吗？"}')
  const start = () => { const controller = createAppointmentController(f.host); cleanups.push(() => controller.destroy()); return controller }
  return { ...f, request, start }
}
describe('appointment delivery', () => {
  it('treats navigation cancellation during date lookup as cancellation, including repeated same-chat events', async () => {
    const f = setup(), gate = deferred<Date | null>(); f.put([], { autoLetters: false })
    vi.mocked(dates.storyToday).mockReturnValueOnce(gate.promise)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const controller = f.start(); f.switched(); gate.resolve(new Date(2026, 11, 5))
    await vi.waitFor(() => expect(dates.storyToday).toHaveBeenCalledTimes(2))
    expect(controller.status().error).toBe(''); expect(warning).not.toHaveBeenCalled(); expect(f.request).not.toHaveBeenCalled()
  })
  it('persists before requesting, delivers once across reload and never auto-completes', async () => {
    const f = setup(); f.put([item()])
    f.request.mockImplementation(async () => {
      expect(f.disk()).toMatchObject({ st_stage_appointments: { items: [{ attempt: { state: 'working' } }] } })
      return '{"text":"约定来信"}'
    })
    const first = f.start()
    await vi.waitFor(() => expect(readAppointments(f.host).items[0].letters).toHaveLength(1))
    expect(readAppointments(f.host).items[0].status).toBe('planned')
    first.destroy(); f.start(); f.message()
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(1))
    await new Promise(resolve => setTimeout(resolve, 15))
    expect(f.request).toHaveBeenCalledTimes(1)
  })
  it('honors daily limits, skips invalid evidence and excludes another person’s secret', async () => {
    const f = setup()
    f.put([item('invalid', { source: { kind: 'message', key: '99', signature: 'x', excerpt: '' } }), item(), item('other', { title: 'BOB_SECRET', contactId: 'avatar:bob.png' }), item('second')], { dailyLimit: 1 })
    f.start()
    await vi.waitFor(() => expect(readAppointments(f.host).items[1].letters).toHaveLength(1))
    await new Promise(resolve => setTimeout(resolve, 15))
    expect(f.request).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(f.request.mock.calls)).not.toContain('BOB_SECRET')
  })
  it.each(['date', 'source', 'reschedule', 'cancel', 'optout', 'chat'] as const)('discards a late response after %s changes', async change => {
    const f = setup(), gate = deferred<string>(); f.request.mockReturnValue(gate.promise)
    f.put([item('one', { source: sourceOptions(f.host)[0] })]); f.start()
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(1))
    if (change === 'date') vi.mocked(dates.storyToday).mockResolvedValue(new Date(2026, 11, 6))
    if (change === 'source') f.native.chat[0].mes = 'rewritten'
    if (change === 'chat') { f.native.chatId = 'two'; f.switched() }
    if (change === 'reschedule') await updateAppointments(f.host, book => { book.items[0].revision++; book.items[0].date = '2026-12-06' })
    if (change === 'cancel') await updateAppointments(f.host, book => { book.items[0].status = 'cancelled'; book.items[0].revision++ })
    if (change === 'optout') await updateAppointments(f.host, book => { book.autoLetters = false })
    gate.resolve('{"text":"stale"}')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(readAppointments(f.host).items[0].letters).toEqual([])
  })
  it('leaves failed work for manual retry without loops or duplicate letters', async () => {
    const f = setup(); f.put([item()]); vi.spyOn(console, 'warn').mockImplementation(() => {})
    f.request.mockRejectedValueOnce(new Error('network unavailable'))
    const controller = f.start()
    await vi.waitFor(() => expect(readAppointments(f.host).items[0].attempt?.state).toBe('failed'))
    f.message(); await controller.trigger(); expect(f.request).toHaveBeenCalledTimes(1)
    await updateAppointments(f.host, book => { book.items[0].revision++; delete book.items[0].attempt })
    await vi.waitFor(() => expect(readAppointments(f.host).items[0].letters).toHaveLength(1))
    expect(f.request).toHaveBeenCalledTimes(2)
  })
  it('does not request without a date, opt-in, or a verified durable start', async () => {
    const f = setup(); f.put([item()], { autoLetters: false }); const controller = f.start()
    await controller.trigger(); expect(f.request).not.toHaveBeenCalled()
    vi.mocked(dates.storyToday).mockResolvedValue(null)
    await updateAppointments(f.host, book => { book.autoLetters = true }); await controller.trigger()
    expect(f.request).not.toHaveBeenCalled()
    vi.mocked(dates.storyToday).mockResolvedValue(new Date(2026, 11, 5)); vi.spyOn(console, 'warn').mockImplementation(() => {})
    f.native.saveMetadata.mockImplementation(async () => {})
    emitStoryEvent({ type: 'story-date-changed', date: '2026-12-05' })
    await vi.waitFor(() => expect(controller.status().error).toContain('未保存到聊天文件'))
    f.message(); await controller.trigger(); expect(f.request).not.toHaveBeenCalled()
  })
  it('keeps interrupted durable attempts paused after reloading', async () => {
    const f = setup(); f.put([item('one', { attempt: { revision: 1, state: 'working' } })])
    const controller = f.start(); await controller.trigger(); f.message()
    await new Promise(resolve => setTimeout(resolve, 15)); expect(f.request).not.toHaveBeenCalled()
  })
})
