// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppHost } from '../../../../core/phone-registry'
import { createChronicleController } from './controller'
import { CHRONICLE_KEY, readChronicleData } from './store'
import type { ChronicleContent, ChronicleData } from './types'
import * as generate from './generate'
import * as dates from '../shared/story-date'
import * as calendar from './calendar'
import { emitStoryEvent, onStoryEvent } from '../shared/story-events'
import { deferred } from '../appointments/fixtures.test-support'

const content: ChronicleContent = { summary: '概要', text: '正文', timeSpan: '2026-01-01', keyDialogue: [] }
let dispose = () => {}
beforeEach(() => {
  vi.spyOn(dates, 'storyToday').mockResolvedValue(new Date(2026, 0, 2))
  vi.spyOn(calendar, 'generateCalendar').mockResolvedValue([])
})
afterEach(() => { dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })
function fixture(initial?: ChronicleData) {
  let chatId = 'one', receive = () => {}, change = () => {}, settings = {}
  const chats: Record<string, Array<{ is_user: boolean; mes: string }>> = { one: [], two: [] }
  const metadata: Record<string, Record<string, unknown>> = { one: initial ? { [CHRONICLE_KEY]: initial } : {}, two: {} }
  const disk = structuredClone(metadata)
  const save = vi.fn(async () => { disk[chatId] = structuredClone(metadata[chatId]) })
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    const { file_name } = JSON.parse(init.body as string)
    return { ok: true, json: async () => [{ chat_metadata: disk[file_name] }] }
  })
  vi.stubGlobal('fetch', fetcher)
  vi.stubGlobal('SillyTavern', { getContext: () => ({ chatId, chat: chats[chatId], chatMetadata: metadata[chatId], saveMetadata: save,
    characterId: 0, characters: [{ name: '角色', avatar: 'character.png' }], getRequestHeaders: () => ({ 'Content-Type': 'application/json' }) }) })
  const host = { getSettings: () => ({ apps: { 'wechat-sister': { config: { apiKey: 'test' } } } }),
    getAppData: () => settings, setAppData: (value: object) => { settings = value }, getCharacterName: () => '角色', injectPrompt: vi.fn(),
    onMessageReceived: (fn: () => void) => { receive = fn; return vi.fn() }, onCharacterChanged: (fn: () => void) => { change = fn; return vi.fn() },
  } as unknown as AppHost
  const controller = createChronicleController(host, { timeoutMs: 100 }); dispose = controller.destroy
  return { host, controller, metadata, chats, save, fetcher, disk,
    receive(user = false) { chats[chatId].push({ is_user: user, mes: '新消息' }); receive() },
    change() { chatId = chatId === 'one' ? 'two' : 'one'; change() },
    data: () => metadata[chatId][CHRONICLE_KEY] as ChronicleData,
  }
}

describe('chronicle lifecycle', () => {
  it('counts only pending AI replies, runs one job, persists the cursor and refreshes injection', async () => {
    let finish!: (value: ChronicleContent) => void
    const spy = vi.spyOn(generate, 'generateChronicle').mockReturnValue(new Promise(resolve => { finish = resolve }))
    const f = fixture()
    f.receive(true); f.receive(); f.receive(); f.receive(); expect(spy).not.toHaveBeenCalled()
    f.receive(); f.receive(); expect(spy).toHaveBeenCalledOnce()
    finish(content)
    await vi.waitFor(() => expect(f.controller.status().busy).toBe(false))
    expect(f.data()).toMatchObject({ v: 1, lastMessageIndex: 4, entries: [{ code: 'AM0001' }] })
    expect(f.host.injectPrompt).toHaveBeenLastCalledWith(expect.stringContaining('AM0001 | 昨天 | 概要'), 999)
    await vi.waitFor(() => expect(calendar.generateCalendar).toHaveBeenCalledOnce())
    await f.controller.trigger(); expect(spy).toHaveBeenCalledOnce()
  })
  it.each(['switch', 'cancel'] as const)('discards late completion on %s and immediately clears the old injection on switch', async action => {
    let finish!: (value: ChronicleContent) => void
    vi.spyOn(generate, 'generateChronicle').mockReturnValue(new Promise(resolve => { finish = resolve }))
    const f = fixture(); f.receive(); const work = f.controller.trigger(true)
    if (action === 'switch') { f.change(); expect(f.host.injectPrompt).toHaveBeenLastCalledWith('', 999) }
    else f.controller.cancel()
    finish(content); await work
    expect(f.save).not.toHaveBeenCalled(); expect(f.controller.status().busy).toBe(false)
  })
  it('times out and allows a new attempt without advancing the cursor', async () => {
    vi.useFakeTimers(); const spy = vi.spyOn(generate, 'generateChronicle').mockReturnValue(new Promise(() => {}))
    const f = fixture(); f.receive(); const work = f.controller.trigger(true)
    await vi.advanceTimersByTimeAsync(101); await work
    expect(f.controller.status().error).toContain('超时'); expect(f.save).not.toHaveBeenCalled()
    spy.mockResolvedValue(content); await f.controller.trigger(true); expect(f.data().lastMessageIndex).toBe(0)
  })
  it('repairs a cursor after messages are deleted without removing existing entries', async () => {
    const entry = { ...content, code: 'AM0001', createdAt: 1 }, f = fixture({ v: 1, entries: [entry], lastMessageIndex: 30 })
    const spy = vi.spyOn(generate, 'generateChronicle')
    await f.controller.trigger()
    expect(f.data()).toEqual({ v: 1, entries: [entry], lastMessageIndex: -1 }); expect(spy).not.toHaveBeenCalled()
  })
  it('loads existing injection at setup, honors opt-outs and deletes only the latest entry', async () => {
    const entries = [1, 2].map(n => ({ ...content, code: `AM000${n}`, createdAt: n }))
    const f = fixture({ v: 1, entries, lastMessageIndex: -1 })
    await f.controller.refresh(); expect(f.host.injectPrompt).toHaveBeenLastCalledWith(expect.stringContaining('AM0002'), 999)
    f.host.setAppData({ autoGenerate: false, inject: false }); await f.controller.refresh()
    expect(f.host.injectPrompt).toHaveBeenLastCalledWith('', 999)
    const spy = vi.spyOn(generate, 'generateChronicle').mockResolvedValue(content)
    for (let i = 0; i < 5; i++) f.receive()
    expect(spy).not.toHaveBeenCalled()
    await f.controller.deleteLatest(); expect(f.data().entries.map(entry => entry.code)).toEqual(['AM0001'])
    expect(f.data().lastMessageIndex).toBe(-1)
    await f.controller.trigger(true); expect(spy).toHaveBeenCalledOnce()
  })

  it('rolls back lastMessageIndex on deleting a newly generated entry and supports inline editing', async () => {
    const spy = vi.spyOn(generate, 'generateChronicle').mockResolvedValue(content)
    const f = fixture()
    f.receive(); f.receive()
    await f.controller.trigger(true)
    expect(f.data().lastMessageIndex).toBe(1)
    expect(f.data().entries[0].startIndex).toBe(-1)

    await f.controller.updateEntry('AM0001', { summary: '修订概览', timeSpan: '2026-01-02', text: '修订正文' })
    expect(f.data().entries[0].summary).toBe('修订概览')

    await f.controller.deleteLatest()
    expect(f.data().entries).toHaveLength(0)
    expect(f.data().lastMessageIndex).toBe(-1)
    expect(spy).toHaveBeenCalledOnce()
  })

  it.each(['reject', 'swallow', 'readback'] as const)('restores entries/cursor and emits no success after a %s save failure, then retries the same messages', async mode => {
    const generateSpy = vi.spyOn(generate, 'generateChronicle').mockResolvedValue(content)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const f = fixture(), saved = vi.fn()
    const off = onStoryEvent(event => { if (event.type === 'chronicle-updated') saved(event) })
    try {
      if (mode === 'reject') f.save.mockRejectedValueOnce(new Error('offline'))
      if (mode === 'swallow') f.save.mockImplementationOnce(async () => {})
      if (mode === 'readback') f.fetcher.mockResolvedValueOnce({ ok: false, json: async () => [] })
      f.receive(); await f.controller.trigger(true)
      expect(readChronicleData()).toEqual({ v: 1, entries: [], lastMessageIndex: -1 })
      expect(f.controller.status().error).not.toBe('')
      expect(saved).not.toHaveBeenCalled(); expect(calendar.generateCalendar).not.toHaveBeenCalled()
      await f.controller.refresh(); expect(f.controller.status().error).not.toBe('')
      expect(f.host.injectPrompt).toHaveBeenLastCalledWith('', 999)
      await f.controller.trigger(true)
      expect(generateSpy.mock.calls[0][1].messages).toEqual(generateSpy.mock.calls[1][1].messages)
      expect(f.data().entries).toHaveLength(1); expect(f.data().lastMessageIndex).toBe(0)
      expect(f.disk.one[CHRONICLE_KEY]).toEqual(f.data()); expect(saved).toHaveBeenCalledOnce()
    } finally { off() }
  })

  it('keeps unverified records out of injection and retains the save lock until readback completes', async () => {
    vi.spyOn(generate, 'generateChronicle').mockResolvedValue(content)
    const f = fixture(), gate = deferred<void>(), read = f.fetcher.getMockImplementation()!
    f.fetcher.mockImplementationOnce(async (url, init) => { await gate.promise; return read(url, init) })
    f.receive(); const work = f.controller.trigger(true)
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledOnce())
    expect(readChronicleData().entries).toEqual([])
    emitStoryEvent({ type: 'calendar-updated' }); await f.controller.refresh()
    expect(f.host.injectPrompt).toHaveBeenLastCalledWith('', 999)
    f.controller.cancel(); expect(f.controller.status()).toMatchObject({ busy: true, saving: true })
    expect(await f.controller.updateEntry('AM0001', content)).toBe(false)
    gate.resolve(); await work
    expect(readChronicleData().entries).toHaveLength(1)
    expect(f.controller.status()).toMatchObject({ busy: false, saving: false })
  })

  it.each(['edit', 'delete'] as const)('preserves existing content and injection when %s cannot be saved', async action => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const initial: ChronicleData = { v: 1, lastMessageIndex: 3, entries: [{ ...content, code: 'AM0001', createdAt: 1, startIndex: -1 }] }
    const f = fixture(initial); await f.controller.refresh()
    f.save.mockImplementationOnce(async () => {})
    if (action === 'edit') expect(await f.controller.updateEntry('AM0001', { ...content, summary: 'not saved' })).toBe(false)
    else await f.controller.deleteLatest()
    expect(readChronicleData()).toEqual(initial); expect(f.disk.one[CHRONICLE_KEY]).toEqual(initial)
    expect(f.controller.status().error).toContain('未保存到聊天文件')
    expect(f.host.injectPrompt).toHaveBeenLastCalledWith(expect.stringContaining('概要'), 999)
  })

  it('does not notify or inject an old chat after switching during disk verification', async () => {
    vi.spyOn(generate, 'generateChronicle').mockResolvedValue(content)
    const f = fixture(), gate = deferred<void>(), read = f.fetcher.getMockImplementation()!, saved = vi.fn()
    const off = onStoryEvent(event => { if (event.type === 'chronicle-updated') saved(event) })
    try {
      f.fetcher.mockImplementationOnce(async (url, init) => { await gate.promise; return read(url, init) })
      f.receive(); const work = f.controller.trigger(true)
      await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledOnce())
      f.change(); gate.resolve(); await work
      expect(readChronicleData().entries).toEqual([]); expect(f.metadata.two).toEqual({})
      expect(f.host.injectPrompt).toHaveBeenLastCalledWith('', 999); expect(saved).not.toHaveBeenCalled()
      expect(f.disk.one[CHRONICLE_KEY]).toMatchObject({ entries: [{ code: 'AM0001' }], lastMessageIndex: 0 })
    } finally { off() }
  })
})
