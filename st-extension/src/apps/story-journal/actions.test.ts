// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixture } from '../appointments/fixtures.test-support'
import { sourceOptions } from '../appointments/repository'
import { storyIdentity } from '../shared/chat-metadata'
import { confirmAction } from './actions'
import { journalContext } from './context'
import type { StoryAction } from './model'
import { readJournal, updateJournal } from './repository'
import { importForumRumor } from './forum'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
const action = (kind: StoryAction['kind'], overrides: Partial<StoryAction> = {}): StoryAction => ({ id: 'action', kind, title: 'A flower', text: 'Give a flower',
  participants: ['avatar:alice.png'], status: 'pending', clueId: '', public: false, description: 'A closer friend', concern: '', date: '', result: '', ...overrides })

describe('confirmed story actions', () => {
  it('keeps planned gifts out of facts and atomically confirms memory and relationship only after a verified save', async () => {
    const f = fixture(); f.put([])
    await updateJournal(f.host, journal => { journal.actions.push(action('gift')) })
    expect(journalContext(f.host, ['avatar:alice.png'])).not.toContain('flower')
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    await expect(confirmAction(f.host, 'action', 1, { text: 'Alice accepted the flower', date: '2026-12-06', source: sourceOptions(f.host)[0] })).rejects.toThrow('未保存')
    expect(readJournal(f.host)).toMatchObject({ actions: [{ status: 'pending' }], memories: [], relationships: [] })
    await confirmAction(f.host, 'action', 1, { text: 'Alice accepted the flower', date: '2026-12-06', source: sourceOptions(f.host)[0] })
    expect(journalContext(f.host, ['avatar:alice.png'])).toContain('Alice accepted the flower')
    expect(journalContext(f.host, ['avatar:alice.png'])).toContain('A closer friend')
    await expect(confirmAction(f.host, 'action', 2, { text: 'again', date: '' })).rejects.toThrow('已经处理')
    f.native.chat[0].mes = 'changed'
    expect(journalContext(f.host, ['avatar:alice.png'])).not.toContain('A closer friend')
  })
  it('adds only confirmed knowers and withdraws evidence-based knowledge after source edits', async () => {
    const f = fixture(); f.put([])
    await updateJournal(f.host, journal => {
      journal.clues.push({ id: 'secret', title: 'Secret', text: 'ONLY_ALLOWED', status: 'rumor', visibility: 'private', knowers: [] })
      journal.actions.push(action('reveal', { clueId: 'secret' }))
    })
    expect(journalContext(f.host, ['avatar:alice.png'])).not.toContain('ONLY_ALLOWED')
    await confirmAction(f.host, 'action', 1, { text: 'I told Alice', date: '', source: sourceOptions(f.host)[0] })
    expect(journalContext(f.host, ['avatar:alice.png'])).toContain('仅为传闻')
    expect(journalContext(f.host, ['avatar:alice.png', 'bob'])).not.toContain('ONLY_ALLOWED')
    expect(journalContext(f.host)).not.toContain('ONLY_ALLOWED')
    f.native.chat[0].mes = 'rewritten'
    expect(journalContext(f.host, ['avatar:alice.png'])).not.toContain('ONLY_ALLOWED')
  })
  it('imports a forum post only as a private rumor, rejects duplicate/stale posts, and isolates chats', async () => {
    const f = fixture(); f.put([])
    const post = { board: 'Local', title: 'Lost key', text: 'Someone saw a key', user: 'Anon', tags: [], heat: '', comments: [] }
    Object.assign(f.settings.apps, { theater: { stories: { [storyIdentity(f.host)]: { forum: [post] } } } })
    await importForumRumor(f.host, post)
    expect(readJournal(f.host).clues[0]).toMatchObject({ status: 'rumor', visibility: 'private', knowers: [], source: { kind: 'forum' } })
    await expect(importForumRumor(f.host, post)).rejects.toThrow('已经记入')
    const original = structuredClone(post); post.text = 'Changed'
    await expect(importForumRumor(f.host, original)).rejects.toThrow('已经刷新')
    f.native.chatId = 'another'
    await expect(importForumRumor(f.host, post)).rejects.toThrow()
  })
})
