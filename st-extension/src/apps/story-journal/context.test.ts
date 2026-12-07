// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixture, item } from '../appointments/fixtures.test-support'
import { sourceOptions } from '../appointments/repository'
import { appointmentContext } from '../appointments/context'
import { applyJournalMemory, readStoryMemory, formatStoryMemory } from '../wechat/memory'
import { normalizeProfile } from '../wechat/profile'
import { journalContext } from './context'
import { currentJournal, updateJournal } from './repository'
import { JOURNAL_KEY, normalizeJournal } from './model'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('story knowledge boundaries', () => {
  it('omits completed appointments with changed outcome evidence from direct and group context', () => {
    const f = fixture(), source = sourceOptions(f.host)[0]
    f.put([item('done', { participants: [{ id: 'bob', name: 'Bob' }], status: 'completed', outcome: { text: '一起走过山口', date: '', source } })])
    expect(journalContext(f.host, ['avatar:alice.png', 'bob'])).toContain('一起走过山口')
    f.native.chat[0].mes = '改写为没有赴约'
    expect(journalContext(f.host, ['avatar:alice.png'])).toBe('')
    expect(journalContext(f.host, ['avatar:alice.png', 'bob'])).toBe('')
  })
  it('shares a group appointment outcome with each participant without attributing the sender to everyone', () => {
    const f = fixture(); f.put([item('group', { participants: [{ id: 'bob', name: 'Bob' }], status: 'completed', outcome: { text: '一起走过山口', date: '' }, letters: [{ revision: 1, date: '2026-12-05', text: '记得带外套' }] })])
    expect(appointmentContext(f.host, 'bob')).toContain('一起走过山口')
    expect(appointmentContext(f.host, 'bob')).toContain('Alice曾发出的提醒')
    expect(appointmentContext(f.host, 'stranger')).toBe('')
  })
  it('intersects group knowledge and excludes stale evidence from public and private requests', async () => {
    const f = fixture(); f.put([])
    await updateJournal(f.host, data => {
      data.memories.push({ id: 'm', title: 'Alice 私密经历', text: 'ONLY_ALICE', date: '', participants: ['alice'], tags: [] })
      data.clues.push({ id: 'a', title: '秘密', text: 'SECRET', status: 'rumor', visibility: 'private', knowers: ['alice'] },
        { id: 'both', title: '共同线索', text: 'SHARED', status: 'confirmed', visibility: 'private', knowers: ['alice', 'bob'] },
        { id: 'public', title: '公告', text: 'PUBLIC', status: 'rumor', visibility: 'public', knowers: [], source: sourceOptions(f.host)[0] })
    })
    expect(journalContext(f.host, ['alice'])).toContain('SECRET')
    expect(journalContext(f.host, ['alice', 'bob'])).toContain('SHARED')
    expect(journalContext(f.host, ['alice', 'bob'])).not.toContain('SECRET')
    expect(journalContext(f.host, ['alice', 'bob'])).not.toContain('ONLY_ALICE')
    expect(journalContext(f.host)).toContain('PUBLIC'); expect(journalContext(f.host)).not.toContain('SHARED')
    f.native.chat[0].mes = '原文已改写'
    expect(journalContext(f.host)).not.toContain('PUBLIC')
    f.native.chatId = 'another'; expect(journalContext(f.host, ['alice'])).toBe('')
  })
  it('strict mode omits unassigned history, calendar, card and worldbooks before making any worldbook request', async () => {
    const f = fixture(); f.put([]); f.native.chat[0].mes = 'MAIN_SECRET'
    await updateJournal(f.host, data => {
      data.strictKnowledge = true
      data.clues.push({ id: 'public', title: '公告', text: 'PUBLIC_FACT', status: 'confirmed', visibility: 'public', knowers: [] },
        { id: 'private', title: '秘密', text: 'PRIVATE_FACT', status: 'confirmed', visibility: 'private', knowers: ['avatar:alice.png'] })
    })
    f.fetcher.mockClear()
    const settings = vi.fn().mockResolvedValue({}), profile = normalizeProfile({ profile: { includeWorldbook: true, contextMessageCount: 12 } })
    const scope = await readStoryMemory(f.host, { scopeKey: 'theater', characterName: 'Alice', card: { description: 'CARD_SECRET' }, externalState: { source: 'host', raw: { secret: 'VARIABLE_SECRET' } } }, profile, new AbortController().signal, undefined, '', settings)
    expect(formatStoryMemory(scope)).toContain('PUBLIC_FACT')
    expect(JSON.stringify(scope)).not.toMatch(/MAIN_SECRET|PRIVATE_FACT|CARD_SECRET|VARIABLE_SECRET/)
    expect(settings).not.toHaveBeenCalled(); expect(f.fetcher).not.toHaveBeenCalled()
    const direct = await readStoryMemory(f.host, { scopeKey: 'direct', contactId: 'avatar:alice.png', characterName: 'Alice', externalState: { source: 'none' } }, profile, new AbortController().signal)
    expect(formatStoryMemory(direct)).toContain('PRIVATE_FACT')
    const legacyDirect = await readStoryMemory(f.host, { scopeKey: 'direct:avatar:alice.png', card: { name: 'Alice', avatar: 'alice.png' }, characterName: 'Alice', externalState: { source: 'none' } }, profile, new AbortController().signal)
    applyJournalMemory(f.host, legacyDirect)
    expect(formatStoryMemory(legacyDirect)).toContain('PRIVATE_FACT')
  })
  it('rolls back a failed journal save and rejects stale editor revisions', async () => {
    const f = fixture(); f.put([])
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    await expect(updateJournal(f.host, data => { data.rules = 'unsaved' })).rejects.toThrow('未保存')
    expect(currentJournal(f.host).rules).toBe('')
    await updateJournal(f.host, data => { data.rules = 'saved' }, 0)
    await expect(updateJournal(f.host, data => { data.rules = 'overwrite' }, 0)).rejects.toThrow('发生变化')
    expect(currentJournal(f.host).rules).toBe('saved')
    f.native.chatMetadata[JOURNAL_KEY] = { v: 2 }
    await expect(updateJournal(f.host, () => {})).rejects.toThrow('版本')
  })
  it('does not execute imported images and defaults untrusted clue status to rumor', () => {
    const data = normalizeJournal({ scenes: [{ id: 's', name: 'scene', portrait: 'javascript:alert(1)', background: '//other.invalid/img' }], clues: [{ id: 'a', title: 'a', text: 'text', status: 'made-up', visibility: 'someone' }] }, 'story')
    expect(data.scenes[0]).toMatchObject({ portrait: '', background: '' })
    expect(data.clues[0]).toMatchObject({ status: 'rumor', visibility: 'private' })
  })
})
