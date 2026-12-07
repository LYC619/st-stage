// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { APPOINTMENTS_KEY, dueAppointments, normalizeBook, validDate } from './model'
import { evidenceValid, readAppointments, sourceOptions, updateAppointments } from './repository'
import { appointmentContext } from './context'
import { formatStoryMemory } from '../wechat/memory'
import { deferred, fixture, item } from './fixtures.test-support'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('appointment storage and evidence', () => {
  it('keeps automatic work off for missing/corrupt owners, unknown versions and invalid sources', () => {
    expect(normalizeBook(undefined, 'story').autoLetters).toBe(false)
    expect(normalizeBook({ v: 2, autoLetters: true, storyKey: 's' }, 's').autoLetters).toBe(false)
    expect(normalizeBook({ v: 1, autoLetters: true }, 's').autoLetters).toBe(false)
    const f = fixture(); f.put([item()])
    const raw = f.native.chatMetadata[APPOINTMENTS_KEY] as { items: unknown[] }
    raw.items = [{ ...item(), source: { bad: true } }]
    expect(evidenceValid(f.host, readAppointments(f.host).items[0].source)).toBe(false)
    expect(validDate('2026-02-30')).toBe(false); expect(validDate('2024-02-29')).toBe(true)
    expect(validDate('0000-01-01')).toBe(false)
  })
  it('only schedules the exact story day, never completing or failing an overdue appointment', () => {
    const f = fixture(); f.put([item(), item('later', { date: '2026-12-06' }), item('unknown', { date: '' }), item('old', { date: '2026-12-04' })])
    const book = readAppointments(f.host)
    expect(dueAppointments(book, '2026-12-05').map(row => row.id)).toEqual(['one'])
    expect(book.items.every(row => row.status === 'planned')).toBe(true)
    book.items[0].attempt = { revision: 1, state: 'working' }
    expect(dueAppointments(book, '2026-12-05')).toEqual([])
    delete book.items[0].attempt
    book.items[1].letters = [{ revision: 1, date: '2026-12-05', text: 'reminder' }]; book.dailyLimit = 1
    expect(dueAppointments(book, '2026-12-05')).toEqual([])
  })
  it('serializes overlapping writes and verifies the exact native chat file', async () => {
    const f = fixture(); f.put([])
    await Promise.all([updateAppointments(f.host, book => { book.items.push(item()) }), updateAppointments(f.host, book => { book.items.push(item('two')) })])
    expect(readAppointments(f.host).items).toHaveLength(2)
    expect(f.disk()[APPOINTMENTS_KEY]).toMatchObject({ items: [{ id: 'one' }, { id: 'two' }] })
    expect(JSON.parse((f.fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ ch_name: 'Alice', file_name: 'one', avatar_url: 'alice.png' })
  })
  it('retains the daily allowance after deleting a delivered appointment', async () => {
    const f = fixture()
    f.put([item('sent', { letters: [{ revision: 1, date: '2026-12-05', text: 'delivered' }] }), item('waiting')], { dailyLimit: 1 })
    await updateAppointments(f.host, book => { book.items = book.items.filter(item => item.id !== 'sent') })
    expect(readAppointments(f.host).items).toHaveLength(1)
    expect(dueAppointments(readAppointments(f.host), '2026-12-05')).toEqual([])
  })
  it('rejects a swallowed disk failure and restores only its own metadata field', async () => {
    const f = fixture(); f.put([item()])
    f.native.saveMetadata.mockImplementation(async () => { f.native.chatMetadata.other = 'unrelated update' })
    await expect(updateAppointments(f.host, book => { book.items[0].title = 'not saved' })).rejects.toThrow('未保存到聊天文件')
    expect(readAppointments(f.host).items[0].title).toBe('一起看花')
    expect(f.native.chatMetadata.other).toBe('unrelated update')
  })
  it('rejects read-back failure and supports a subsequent explicit save', async () => {
    const f = fixture(); f.put([])
    f.fetcher.mockResolvedValueOnce({ ok: false, json: async () => [] })
    await expect(updateAppointments(f.host, book => { book.items.push(item()) })).rejects.toThrow('回读')
    expect(readAppointments(f.host).items).toEqual([])
    await updateAppointments(f.host, book => { book.items.push(item()) })
    expect(readAppointments(f.host).items).toHaveLength(1)
  })
  it('rejects copied branches and queued mutations after a chat switch', async () => {
    const f = fixture(); f.put([item()], { storyKey: 'original' })
    await expect(updateAppointments(f.host, book => { book.autoLetters = false })).rejects.toThrow('分支')
    f.put([])
    const gate = deferred<void>(), save = f.native.saveMetadata.getMockImplementation()!
    f.native.saveMetadata.mockImplementationOnce(async () => { await gate.promise; await save() })
    const first = updateAppointments(f.host, book => { book.items.push(item()) })
    await vi.waitFor(() => expect(f.native.saveMetadata).toHaveBeenCalled())
    const queued = updateAppointments(f.host, book => { book.items.push(item('two')) })
    const rejected = Promise.allSettled([first, queued])
    f.native.chatId = 'branch'; gate.resolve()
    expect((await rejected).every(result => result.status === 'rejected')).toBe(true)
  })
  it('invalidates edited/deleted/swiped message and chronicle sources', () => {
    const f = fixture(), original = sourceOptions(f.host)[0]
    expect(evidenceValid(f.host, original)).toBe(true)
    f.native.chat[0].swipe_id = 1; expect(evidenceValid(f.host, original)).toBe(false)
    f.native.chat[0].swipe_id = 0; f.native.chat[0].mes = 'another'; expect(evidenceValid(f.host, original)).toBe(false)
    f.native.chat = []; expect(evidenceValid(f.host, original)).toBe(false)
    f.native.chatMetadata.st_stage_chronicle = { v: 1, entries: [{ code: 'AM0001', summary: 'promise', text: 'detail', timeSpan: '2026-12-05', keyDialogue: [], createdAt: 1 }], lastMessageIndex: 0 }
    const chronicle = sourceOptions(f.host)[0]; expect(evidenceValid(f.host, chronicle)).toBe(true)
    f.native.chatMetadata.st_stage_chronicle = { entries: [] }; expect(evidenceValid(f.host, chronicle)).toBe(false)
  })
  it('supplies only the exact contact and owner, with separate confirmed outcomes', () => {
    const f = fixture(); f.put([item(), item('secret', { contactId: 'avatar:bob.png', title: 'BOB_SECRET' }), item('done', { status: 'completed', outcome: { text: '确实一起看到了花', date: '' } })])
    const text = appointmentContext(f.host, 'avatar:alice.png')
    expect(text).toContain('不能推断已发生'); expect(text).toContain('确实一起看到了花'); expect(text).not.toContain('BOB_SECRET')
    expect(formatStoryMemory({ scopeKey: 'g', characterName: 'G', externalState: { source: 'none' }, group: { title: 'g', members: [] }, appointmentText: text })).not.toContain(text)
    f.native.chatId = 'branch'; expect(appointmentContext(f.host, 'avatar:alice.png')).toBe('')
  })
  it('stops recalling a completed result after its evidence is removed', () => {
    const f = fixture()
    f.put([item('done', { status: 'completed', outcome: { text: 'confirmed result', date: '', source: sourceOptions(f.host)[0] } })])
    expect(appointmentContext(f.host, 'avatar:alice.png')).toContain('confirmed result')
    f.native.chat = []
    expect(appointmentContext(f.host, 'avatar:alice.png')).toBe('')
  })
})
