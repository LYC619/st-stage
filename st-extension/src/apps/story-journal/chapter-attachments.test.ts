// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultSettings } from '../../../../core/types'
import { fixture } from '../appointments/fixtures.test-support'
import { addContactConversation } from '../wechat/conversations'
import { conversationsForStory } from '../wechat/story-conversations'
import type { WeChatAppData } from '../wechat/types'
import { defaultNewvarData } from '../newvar/config'
import { storyIdentity } from '../shared/chat-metadata'
import { captureAttachments } from './chapter-attachments'
import { saveChapter, restoreChapter } from './chapters'
import { readJournal } from './repository'
import { readAttachmentRestore, restoreChapterAttachments, undoChapterAttachments } from './chapter-restore'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
function setup() {
  const f = fixture(); f.put([])
  let settings = createDefaultSettings(), savedSettings = structuredClone(settings)
  f.host.getSettings = () => settings; f.host.updateSettings = next => { settings = next }
  const wechat: WeChatAppData = { config: { apiKey: 'PRIVATE_KEY' } }
  const contact = { id: 'avatar:alice.png', name: 'Alice', kind: 'character' as const, card: f.native.characters[0] }
  const conversation = addContactConversation(wechat, contact)
  conversation.messages = [{ sender: 'contact', type: 'text', content: 'At the chapter', time: { day: 1, hour: 1, minute: 0 } }]
  settings.apps = { 'wechat-sister': wechat, newvar: { ...defaultNewvarData(), enabled: true }, appearance: { theme: 'tavern' } }
  const nativeFetch = f.fetcher.getMockImplementation()!
  vi.stubGlobal('fetch', vi.fn(async (url: string, ...args: unknown[]) => url === '/api/settings/get'
    ? { ok: true, json: async () => ({ settings: JSON.stringify({ extension_settings: { sprite_overlay: savedSettings } }) }) }
    : (nativeFetch as (...args: unknown[]) => unknown)(url, ...args)))
  const saveSettings = vi.fn(async () => { savedSettings = structuredClone(settings) }), load = async () => ({ saveSettings })
  return { ...f, load, saveSettings, get: () => settings, wechat, conversation }
}
const all = { wechat: true, newvar: true, appearance: true }
describe('chapter attachments', () => {
  it('clears inherited unread/retry state but restores both when undoing a replacement', async () => {
    const f = setup(), selected = { wechat: true, newvar: false, appearance: false }
    f.conversation.storyKey = storyIdentity(f.host); f.conversation.inheritedFrom = 'account-original'; f.conversation.unreadCount = 3
    f.conversation.messages.push({ id: 'retry-me', sender: 'player', type: 'text', content: '你好', time: { day: 1, hour: 1, minute: 1 } })
    f.conversation.replyAttempt = { messageId: 'retry-me', status: 'failed', error: 'network' }
    await saveChapter(f.host, 'One', 'Summary', '', captureAttachments(f.host, selected))
    await restoreChapterAttachments(f.host, readJournal(f.host).chapters[0], selected, f.load)
    const inherited = conversationsForStory(f.get().apps['wechat-sister'] as WeChatAppData, storyIdentity(f.host))[0][1]
    expect(inherited.unreadCount).toBe(0); expect(inherited.replyAttempt).toBeUndefined()
    await undoChapterAttachments(f.host, f.load)
    const restored = conversationsForStory(f.get().apps['wechat-sister'] as WeChatAppData, storyIdentity(f.host))[0][1]
    expect(restored.unreadCount).toBe(3); expect(restored.replyAttempt).toEqual(f.conversation.replyAttempt)
  })
  it('copies selected history into one branch without credentials, applies account choices and supports guarded undo', async () => {
    const f = setup(), snapshot = captureAttachments(f.host, all)
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE_KEY')
    await saveChapter(f.host, 'One', 'Summary', '', snapshot)
    const chapter = readJournal(f.host).chapters[0]
    f.conversation.messages[0].content = 'Future account conversation'
    f.get().apps.appearance = { theme: 'aurora' }
    f.native.chatId = 'branch'; await restoreChapter(f.host, chapter)
    await restoreChapterAttachments(f.host, chapter, all, f.load)
    const wx = f.get().apps['wechat-sister'] as WeChatAppData, visible = conversationsForStory(wx, storyIdentity(f.host))
    expect(visible).toHaveLength(1)
    expect(visible[0][1].messages[0].content).toBe('At the chapter')
    expect(wx.conversations?.['direct:avatar:alice.png'].messages[0].content).toBe('Future account conversation')
    expect(conversationsForStory(wx, 'another')[0][1].messages[0].content).toBe('Future account conversation')
    expect(wx.config.apiKey).toBe('PRIVATE_KEY')
    expect(f.get().apps.newvar).toMatchObject({ enabled: false })
    expect(f.get().apps.appearance).toMatchObject({ theme: 'tavern' })
    expect(readAttachmentRestore()?.status).toBe('done')
    await undoChapterAttachments(f.host, f.load)
    expect(f.get().apps.appearance).toMatchObject({ theme: 'aurora' })
    expect(conversationsForStory(f.get().apps['wechat-sister'] as WeChatAppData, storyIdentity(f.host))[0][1].messages[0].content).toBe('Future account conversation')
  })
  it('keeps the pre-restore backup after swallowed account save failure, retries, and refuses undo after newer edits', async () => {
    const f = setup(); await saveChapter(f.host, 'One', 'Summary', '', captureAttachments(f.host, all))
    const chapter = readJournal(f.host).chapters[0]
    f.get().apps.appearance = { theme: 'aurora' }; await f.saveSettings()
    f.saveSettings.mockImplementationOnce(async () => {})
    await expect(restoreChapterAttachments(f.host, chapter, all, f.load)).rejects.toThrow('未保存')
    expect(f.get().apps.appearance).toMatchObject({ theme: 'aurora' })
    expect(readAttachmentRestore()?.status).toBe('pending')
    await restoreChapterAttachments(f.host, chapter, all, f.load)
    f.get().apps.appearance = { theme: 'daylight' }
    await expect(undoChapterAttachments(f.host, f.load)).rejects.toThrow('新变化')
    expect(f.get().apps.appearance).toMatchObject({ theme: 'daylight' })
  })
  it('restores newvar and helper/MVU floor data together with metadata and rolls all of it back if the host loses the save', async () => {
    const f = setup(), message = f.native.chat[0] as typeof f.native.chat[0] & { variables: unknown; extra: Record<string, unknown> }
    message.variables = [{ stat_data: { trust: 1 }, schema: { keep: true } }]
    message.extra = { st_stage_newvar: { stat_data: { coins: 2 }, initialized_paths: ['coins'] }, untouched: 'keep' }
    await saveChapter(f.host, 'One', 'Summary', '')
    const chapter = readJournal(f.host).chapters[0]
    message.variables = [{ stat_data: { trust: 9 } }]; message.extra.st_stage_newvar = { stat_data: { coins: 99 } }
    await f.native.saveMetadata(); const before = structuredClone(message)
    f.native.saveMetadata.mockImplementationOnce(async () => {})
    await expect(restoreChapter(f.host, chapter)).rejects.toThrow('未保存')
    expect(message).toEqual(before)
    await restoreChapter(f.host, chapter)
    expect(message.variables).toEqual([{ stat_data: { trust: 1 }, schema: { keep: true } }])
    expect(message.extra).toMatchObject({ st_stage_newvar: { stat_data: { coins: 2 } }, untouched: 'keep' })
  })
  it('finishes a lost completion marker without applying settings twice, including undo', async () => {
    const f = setup(); await saveChapter(f.host, 'One', 'Summary', '', captureAttachments(f.host, all))
    const chapter = readJournal(f.host).chapters[0]; f.get().apps.appearance = { theme: 'aurora' }
    const save = f.native.saveMetadata.getMockImplementation()!
    f.native.saveMetadata.mockImplementationOnce(save).mockImplementationOnce(async () => {})
    await expect(restoreChapterAttachments(f.host, chapter, all, f.load)).rejects.toThrow('未保存')
    expect(readAttachmentRestore()?.status).toBe('pending'); expect(f.get().apps.appearance).toMatchObject({ theme: 'tavern' })
    const calls = f.saveSettings.mock.calls.length
    await restoreChapterAttachments(f.host, chapter, all, f.load)
    expect(f.saveSettings.mock.calls).toHaveLength(calls); expect(readAttachmentRestore()?.status).toBe('done')
    f.native.saveMetadata.mockImplementationOnce(save).mockImplementationOnce(async () => {})
    await expect(undoChapterAttachments(f.host, f.load)).rejects.toThrow('未保存')
    expect(f.get().apps.appearance).toMatchObject({ theme: 'aurora' }); expect(readAttachmentRestore()?.status).toBe('undoing')
    await undoChapterAttachments(f.host, f.load); expect(readAttachmentRestore()?.status).toBe('undone')
  })
  it('keeps the original baseline when a different restore follows an unfinished one, and blocks widening or narrowing it', async () => {
    const f = setup(); await saveChapter(f.host, 'One', 'Summary', '', captureAttachments(f.host, all))
    const chapter = readJournal(f.host).chapters[0]; f.get().apps.appearance = { theme: 'aurora' }
    const save = f.native.saveMetadata.getMockImplementation()!
    f.native.saveMetadata.mockImplementationOnce(save).mockImplementationOnce(async () => {})
    const appearanceOnly = { wechat: false, newvar: false, appearance: true }
    await expect(restoreChapterAttachments(f.host, chapter, appearanceOnly, f.load)).rejects.toThrow('未保存')
    expect(readAttachmentRestore()?.status).toBe('pending'); expect(f.get().apps.appearance).toMatchObject({ theme: 'tavern' })
    await expect(restoreChapterAttachments(f.host, chapter, all, f.load)).rejects.toThrow('尚未完成')
    expect(readAttachmentRestore()?.previous.appearance).toMatchObject({ theme: 'aurora' })
    await restoreChapterAttachments(f.host, chapter, appearanceOnly, f.load)
    expect(readAttachmentRestore()?.status).toBe('done')

    // Narrowing a pending broader restore must also be blocked so earlier modified baselines stay intact.
    f.get().apps.appearance = { theme: 'daylight' }
    f.native.saveMetadata.mockImplementationOnce(save).mockImplementationOnce(async () => {})
    await expect(restoreChapterAttachments(f.host, chapter, all, f.load)).rejects.toThrow('未保存')
    expect(readAttachmentRestore()?.status).toBe('pending')
    await expect(restoreChapterAttachments(f.host, chapter, appearanceOnly, f.load)).rejects.toThrow('尚未完成')
    expect(readAttachmentRestore()?.previous.wechat).toBeDefined()
    expect(readAttachmentRestore()?.previous.newvar).toBeDefined()
  })
  it('does not report failure when another App advances a field while the save is read back', async () => {
    const f = setup(); await saveChapter(f.host, 'One', 'Summary', '', captureAttachments(f.host, all))
    const chapter = readJournal(f.host).chapters[0]; f.get().apps.appearance = { theme: 'aurora' }
    const impl = f.saveSettings.getMockImplementation()!
    f.saveSettings.mockImplementationOnce(async () => {
      f.host.updateSettings({ ...f.get(), apps: { ...f.get().apps, appearance: { theme: 'daylight' } } })
      await impl()
    })
    const appearanceOnly = { wechat: false, newvar: false, appearance: true }
    await expect(restoreChapterAttachments(f.host, chapter, appearanceOnly, f.load)).resolves.toBeUndefined()
    expect(readAttachmentRestore()?.status).toBe('done')
    expect(f.get().apps.appearance).toMatchObject({ theme: 'daylight' })
  })
})
