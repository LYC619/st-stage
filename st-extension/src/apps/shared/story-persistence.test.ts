// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deferred, fixture } from '../appointments/fixtures.test-support'
import { CALENDAR_KEY, readCalendar, saveCalendarNote } from '../chronicle/calendar'
import { createCalendarController } from '../chronicle/calendar-controller'
import * as calendar from '../chronicle/calendar'
import { META_KEY, readStoryState, writeLocalState } from '../story-state/store'
import { createStorySync } from '../story-state/sync'
import * as ai from './story-ai'
import * as dates from './story-date'
import { onStoryEvent } from './story-events'

let clean = () => {}
afterEach(() => { clean(); clean = () => {}; vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('calendar and story state confirmed persistence', () => {
  it('rejects swallowed note failures, preserves old notes and serializes different dates', async () => {
    const f = fixture()
    await saveCalendarNote(f.host, '2026-12-06', 'old')
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    await expect(saveCalendarNote(f.host, '2026-12-06', 'lost')).rejects.toThrow('未保存')
    expect(readCalendar().notes).toEqual({ '2026-12-06': 'old' })
    await Promise.all([saveCalendarNote(f.host, '2026-12-06', 'new'), saveCalendarNote(f.host, '2026-12-07', 'tomorrow')])
    expect(f.disk()[CALENDAR_KEY]).toMatchObject({ notes: { '2026-12-06': 'new', '2026-12-07': 'tomorrow' } })
  })
  it('retains generated calendar days for manual save retry without generating twice', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const f = fixture(), events: string[] = [], off = onStoryEvent(event => events.push(event.type))
    const generate = vi.spyOn(calendar, 'generateCalendar').mockResolvedValue([{ date: '2026-12-06', event: 'Market', festival: '', weather: '晴', status: '', content: 'Open' }])
    vi.spyOn(dates, 'storyToday').mockResolvedValue(new Date(2026, 11, 6))
    const controller = createCalendarController(f.host, () => {}); clean = () => { controller.cancel(true); off() }
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    await controller.trigger(true)
    expect(readCalendar().days).toEqual([])
    expect(controller.status()).toMatchObject({ hasPending: true, saving: false })
    expect(events).not.toContain('calendar-updated')
    await controller.trigger(false); expect(generate).toHaveBeenCalledOnce()
    await controller.trigger(true)
    expect(generate).toHaveBeenCalledOnce(); expect(readCalendar().days[0].event).toBe('Market')
    expect(controller.status().hasPending).toBe(false)
  })
  it('hides prospective story state, rolls back swallowed failure and rejects an older snapshot', async () => {
    const f = fixture(), initial = await readStoryState(f.host)
    await writeLocalState(f.host, initial, { 背包: [{ 名称: '钥匙', 数量: 1 }] })
    const snapshot = await readStoryState(f.host), gate = deferred<void>()
    f.native.saveMetadata.mockImplementationOnce(() => gate.promise)
    const work = writeLocalState(f.host, snapshot, { 背包: [] }), rejected = expect(work).rejects.toThrow('未保存')
    await vi.waitFor(() => expect(f.native.saveMetadata).toHaveBeenCalledTimes(2))
    expect((await readStoryState(f.host)).state.背包).toHaveLength(1)
    gate.resolve(); await rejected
    expect(f.native.chatMetadata[META_KEY]).toEqual(f.disk()[META_KEY])
    await writeLocalState(f.host, snapshot, { HP: 9 })
    await expect(writeLocalState(f.host, snapshot, { HP: 2 })).rejects.toThrow('发生变化')
    expect((await readStoryState(f.host)).raw.HP).toBe(9)
  })
  it('retries generated state exactly once after failed persistence, then rejects stale pending results', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const f = fixture(), sync = createStorySync(f.host); clean = sync.destroy
    const request = vi.spyOn(ai, 'requestChat').mockResolvedValue("_.set('位置.地点', '港口');")
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    await sync.trigger(true)
    expect(sync.status().hasPending).toBe(true); expect((await readStoryState(f.host)).state.位置.地点).toBe('')
    await sync.trigger(true)
    expect(request).toHaveBeenCalledOnce(); expect((await readStoryState(f.host)).state.位置.地点).toBe('港口')
    request.mockResolvedValue("_.set('位置.地点', '钟楼');")
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    await sync.trigger(true)
    f.native.chat[0].mes = '已改写的故事'
    await sync.trigger(true)
    expect(sync.status().error).toContain('原对话已变化')
    expect((await readStoryState(f.host)).state.位置.地点).toBe('港口')
  })
})
