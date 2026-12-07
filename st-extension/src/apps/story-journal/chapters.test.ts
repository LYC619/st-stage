// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deferred, fixture, item } from '../appointments/fixtures.test-support'
import { readAppointments } from '../appointments/repository'
import { APPOINTMENTS_KEY } from '../appointments/model'
import { storyIdentity } from '../shared/chat-metadata'
import { readVerifiedChatMetadata } from '../shared/verified-chat-metadata'
import { createStoryContact } from '../wechat/contact-identity'
import { appointmentContacts } from '../appointments/contacts'
import { JOURNAL_KEY } from './model'
import { readJournal, updateJournal } from './repository'
import { branchFromChapter, restoreChapter, saveChapter, snapshotMatches } from './chapters'
import { journalContext } from './context'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
describe('chapter branching', () => {
  it('keeps group story identity stable across speakers and opens/restores a native group branch', async () => {
    const f = fixture(); f.native.groupId = 'group-one'; f.put([])
    Object.assign(f.native, { groups: [{ id: 'group-one', members: ['alice.png', 'bob.png'] }] })
    f.native.characters.push({ name: 'Bob', avatar: 'bob.png', description: '' })
    const story = storyIdentity(f.host)
    expect(appointmentContacts(f.host).map(person => person.name)).toContain('Bob')
    f.native.characterId = 1
    expect(storyIdentity(f.host)).toBe(story)
    await saveChapter(f.host, 'Group chapter', 'At the gate', '')
    const chapter = readJournal(f.host).chapters[0], createBranch = vi.fn().mockResolvedValue('group-branch')
    const openGroupChat = vi.fn(async (_id: string, name: string) => { f.native.chatId = name })
    Object.assign(f.native, { openGroupChat })
    await branchFromChapter(f.host, chapter, async () => ({ createBranch }))
    expect(openGroupChat).toHaveBeenCalledWith('group-one', 'group-branch')
    expect(f.fetcher.mock.calls.length).toBeGreaterThan(0)
    expect(readJournal(f.host).storyKey).toBe('group:group-one::group-branch')
    f.native.groupId = 'other-group'
    expect(snapshotMatches(f.host, chapter)).toBe(false)
  })
  it('restores exact-boundary state in one verified write and rehomes NPC identities', async () => {
    const f = fixture(), npc = createStoryContact(storyIdentity(f.host), '旅伴')
    f.settings.apps['wechat-sister'].contacts = { [npc.id]: npc }
    f.put([item('meeting', { participants: [{ id: npc.id, name: npc.name }] })])
    f.native.chatMetadata.st_stage_chronicle = { v: 1, entries: [], lastMessageIndex: -1 }
    await updateJournal(f.host, data => { data.clues.push({ id: 'clue', title: '地图', text: 'old clue', status: 'rumor', visibility: 'private', knowers: [npc.id] }) })
    await saveChapter(f.host, '第一章', '走到山口', '')
    const chapter = readJournal(f.host).chapters[0]
    await updateJournal(f.host, data => { data.clues[0].text = 'future clue' })
    f.native.chatId = 'branch'
    expect(snapshotMatches(f.host, chapter)).toBe(true)
    const saves = f.native.saveMetadata.mock.calls.length
    await restoreChapter(f.host, chapter)
    expect(f.native.saveMetadata).toHaveBeenCalledTimes(saves + 1)
    expect(readJournal(f.host).clues[0].text).toBe('old clue')
    expect(readJournal(f.host).storyKey).toBe(storyIdentity(f.host))
    const inherited = appointmentContacts(f.host).find(person => person.name === '旅伴')!
    expect(inherited.id).not.toBe(npc.id)
    expect(readJournal(f.host).clues[0].knowers).toEqual([inherited.id])
    expect(readAppointments(f.host)).toMatchObject({ autoLetters: false, storyKey: storyIdentity(f.host) })
    expect(readAppointments(f.host).items[0].participants).toEqual([{ id: inherited.id, name: npc.name }])
    expect(f.disk()[JOURNAL_KEY]).toMatchObject({ storyKey: storyIdentity(f.host) })
  })
  it('rejects extra messages and edits before restoring snapshots', async () => {
    const f = fixture(); f.put([]); await saveChapter(f.host, 'one', 'summary', '')
    const chapter = readJournal(f.host).chapters[0]
    f.native.chat.push({ mes: 'future', is_user: true, swipe_id: 0 })
    await expect(restoreChapter(f.host, chapter)).rejects.toThrow('消息边界')
    f.native.chat.pop(); f.native.chat[0].mes = 'changed'
    await expect(restoreChapter(f.host, chapter)).rejects.toThrow('消息边界')
  })
  it('hides all staged fields and rolls back all fields together on swallowed failure', async () => {
    const f = fixture(); f.put([item()]); await saveChapter(f.host, 'one', 'summary', '')
    const chapter = readJournal(f.host).chapters[0]
    await updateJournal(f.host, data => { data.rules = 'keep current' })
    const before = structuredClone(f.native.chatMetadata), gate = deferred<void>()
    f.native.saveMetadata.mockImplementationOnce(() => gate.promise)
    const work = restoreChapter(f.host, chapter), rejected = expect(work).rejects.toThrow('未保存')
    await vi.waitFor(() => expect(f.native.chatMetadata[JOURNAL_KEY]).not.toEqual(before[JOURNAL_KEY]))
    expect(readVerifiedChatMetadata(JOURNAL_KEY)).toEqual(before[JOURNAL_KEY])
    expect(readVerifiedChatMetadata(APPOINTMENTS_KEY)).toEqual(before[APPOINTMENTS_KEY])
    gate.resolve(); await rejected
    expect(f.native.chatMetadata).toEqual(before)
  })
  it('uses the native branch entry point and verifies the opened chat before restoring', async () => {
    const f = fixture(); f.put([]); await saveChapter(f.host, 'one', 'summary', '')
    const chapter = readJournal(f.host).chapters[0], createBranch = vi.fn().mockResolvedValue('native-branch')
    Object.assign(f.native, { openCharacterChat: async (name: string) => { f.native.chatId = name } })
    await branchFromChapter(f.host, chapter, async () => ({ createBranch }))
    expect(createBranch).toHaveBeenCalledWith(0)
    expect(readJournal(f.host).storyKey).toBe(storyIdentity(f.host))
  })
  it('preserves distinct long Chinese NPC identities through saves, context and branch inheritance', async () => {
    const f = fixture(); f.native.chatId = '在旧城寻找失散旅伴的漫长旅程'.repeat(6)
    const alice = createStoryContact(storyIdentity(f.host), '同行的旅伴甲'), bob = createStoryContact(storyIdentity(f.host), '同行的旅伴乙')
    expect(alice.id.length).toBeGreaterThan(500)
    f.settings.apps['wechat-sister'].contacts = { [alice.id]: alice, [bob.id]: bob }
    f.put([item('long', { contactId: alice.id, contactName: alice.name, participants: [{ id: bob.id, name: bob.name }] })])
    await updateJournal(f.host, data => {
      data.memories.push({ id: 'm', title: '相遇', text: '旧城重逢', date: '', participants: [alice.id, bob.id], tags: [] })
      data.relationships.push({ id: alice.id, description: '同行旅伴', concern: '', history: [] })
      data.clues.push({ id: 'c', title: '地图', text: '秘密地点', status: 'confirmed', visibility: 'private', knowers: [alice.id] })
    })
    expect(journalContext(f.host, [alice.id])).toContain('秘密地点')
    expect(journalContext(f.host, [bob.id])).not.toContain('秘密地点')
    await saveChapter(f.host, '旧城', '重逢', '')
    const chapter = readJournal(f.host).chapters[0]
    expect(chapter.state.people).toHaveLength(2)
    f.native.chatId += ' - 分支一'
    await restoreChapter(f.host, chapter)
    const a = appointmentContacts(f.host).find(person => person.name === alice.name)!
    const b = appointmentContacts(f.host).find(person => person.name === bob.name)!
    expect(a.id).not.toBe(alice.id)
    expect(a.id).not.toBe(b.id)
    expect(readJournal(f.host).memories[0].participants).toEqual([a.id, b.id])
    expect(readJournal(f.host).relationships[0].id).toBe(a.id)
    expect(readAppointments(f.host).items[0]).toMatchObject({ contactId: a.id, participants: [{ id: b.id, name: bob.name }] })
    expect(journalContext(f.host, [a.id])).toContain('秘密地点')
    expect(journalContext(f.host, [b.id])).not.toContain('秘密地点')
  })
})
