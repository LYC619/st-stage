// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as dates from '../shared/story-date'
import * as ai from '../shared/story-ai'
import { normalizeBook, dueAppointments } from './model'
import { annualDate, ensureAnnualOccurrences } from './recurrence'
import { createAppointmentController } from './controller'
import { readAppointments, updateAppointments } from './repository'
import { fixture, item } from './fixtures.test-support'

const cleanup: Array<() => void> = []
afterEach(() => { cleanup.splice(0).forEach(fn => fn()); vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('annual appointments', () => {
  it.each(['skip', 'feb28', 'mar1'] as const)('uses the selected %s leap-day rule and skips years before the anchor', leapDay => {
    const root = item('birthday', { date: '2024-02-29', recurrence: { kind: 'birthday', leapDay, enabled: true } })
    expect(annualDate(root, 2023)).toBe('')
    expect(annualDate(root, 2025)).toBe(leapDay === 'skip' ? '' : leapDay === 'feb28' ? '2025-02-28' : '2025-03-01')
    expect(annualDate(root, 2028)).toBe('2028-02-29')
  })
  it('retains completed memories, creates only the current occurrence and never repeats its delivered letter after edits', () => {
    const root = item('anniversary', { status: 'completed', outcome: { date: '2026-12-05', text: 'FIRST_MEMORY' }, recurrence: { kind: 'anniversary', leapDay: 'skip', enabled: true } })
    const book = normalizeBook({ v: 1, storyKey: 'story', autoLetters: true, items: [root] }, 'story')
    ensureAnnualOccurrences(book, '2030-12-05'); ensureAnnualOccurrences(book, '2030-12-05')
    expect(book.items).toHaveLength(2)
    expect(book.items[0].outcome?.text).toBe('FIRST_MEMORY')
    const occurrence = book.items[1]
    expect(occurrence).toMatchObject({ date: '2030-12-05', seriesId: root.id, status: 'planned', letters: [] })
    expect(dueAppointments(book, '2030-12-05')).toHaveLength(1)
    occurrence.letters.push({ date: '2030-12-05', revision: 1, text: 'LETTER' }); occurrence.revision++
    expect(dueAppointments(book, '2030-12-05')).toHaveLength(0)
    root.recurrence!.enabled = false; book.items[0].recurrence!.enabled = false
    ensureAnnualOccurrences(book, '2031-12-05'); expect(book.items).toHaveLength(2)
  })
  it('creates annual records without AI and persists separate deduplication across years and reload', async () => {
    const f = fixture(); f.put([item('a', { recurrence: { kind: 'birthday', leapDay: 'skip', enabled: true }, status: 'completed' })], { autoLetters: false })
    vi.spyOn(dates, 'storyToday').mockResolvedValue(new Date(2027, 11, 5))
    const request = vi.spyOn(ai, 'requestChat').mockResolvedValue('{"text":"新一年的提醒"}')
    const first = createAppointmentController(f.host); cleanup.push(first.destroy)
    await vi.waitFor(() => expect(readAppointments(f.host).items).toHaveLength(2))
    expect(request).not.toHaveBeenCalled()
    await updateAppointments(f.host, book => { book.autoLetters = true })
    await vi.waitFor(() => expect(readAppointments(f.host).items[1].letters).toHaveLength(1))
    first.destroy(); f.native.chatMetadata = structuredClone(f.disk())
    const second = createAppointmentController(f.host); cleanup.push(second.destroy)
    await second.trigger(); expect(request).toHaveBeenCalledTimes(1)
    vi.mocked(dates.storyToday).mockResolvedValue(new Date(2028, 11, 5)); await second.trigger()
    await vi.waitFor(() => expect(readAppointments(f.host).items[2]?.letters).toHaveLength(1))
    expect(request).toHaveBeenCalledTimes(2)
  })
})
