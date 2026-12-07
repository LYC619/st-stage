import type { AppHost } from '../../../../core/phone-registry'
import { appointmentContacts } from '../appointments/contacts'
import { APPOINTMENTS_KEY, normalizeBook, signature } from '../appointments/model'
import { storyContactId } from '../wechat/contact-identity'
import { getWeChatHostContext } from '../wechat/bridge'
import { metadataContext, storyIdentity, StorySwitchedError } from '../shared/chat-metadata'
import { readVerifiedChatMetadata, updateVerifiedChatMetadataFields } from '../shared/verified-chat-metadata'
import { emitStoryEvent } from '../shared/story-events'
import { safeRandomId } from '../shared/safe-runtime'
import { JOURNAL_KEY, SNAPSHOT_KEYS, normalizeJournal, stateOf, type Chapter, type JournalState } from './model'
import { readJournal, updateJournal } from './repository'
import type { ChapterAttachments } from './chapter-attachments'

function chat(host: AppHost) {
  const native = getWeChatHostContext() as { chat?: Array<{ mes?: string; is_user?: boolean; swipe_id?: number; extra?: Record<string, unknown>; variables?: unknown }> } | undefined
  return native?.chat || host.getChatContext?.()?.chat || []
}
export function messageFingerprint(host: AppHost, boundary: number): string {
  return signature(JSON.stringify(chat(host).slice(0, boundary + 1).map(message => [message.mes, message.is_user])))
}
export function snapshotMatches(host: AppHost, chapter: Chapter): boolean {
  const sourceCharacter = chapter.sourceStory.slice(0, chapter.sourceStory.lastIndexOf('::'))
  const current = storyIdentity(host), currentCharacter = current.slice(0, current.lastIndexOf('::'))
  return sourceCharacter === currentCharacter && chat(host).length === chapter.boundary + 1 && messageFingerprint(host, chapter.boundary) === chapter.fingerprint
}
export async function saveChapter(host: AppHost, title: string, summary: string, date: string, attachments?: ChapterAttachments): Promise<void> {
  const boundary = chat(host).length - 1, fingerprint = messageFingerprint(host, boundary), story = storyIdentity(host)
  if (boundary < 0) throw new Error('主聊天还没有消息，先开始一段故事再保存章节。')
  await updateJournal(host, data => {
    if (chat(host).length !== boundary + 1 || messageFingerprint(host, boundary) !== fingerprint) throw new Error('聊天刚刚变化，请重新保存章节。')
    const state = stateOf(data)
    state.people = appointmentContacts(host).filter(person => person.kind === 'story').map(person => ({ id: person.id, name: person.name }))
    const metadata = Object.fromEntries(SNAPSHOT_KEYS.flatMap(key => { const value = readVerifiedChatMetadata(key); return value === undefined ? [] : [[key, structuredClone(value)]] }))
    const messageState = chat(host).flatMap((message, index) => {
      const row = message as { extra?: Record<string, unknown>; variables?: unknown }
      return row.extra?.st_stage_newvar !== undefined || row.variables !== undefined
        ? [{ index, newvar: structuredClone(row.extra?.st_stage_newvar), variables: structuredClone(row.variables) }] : []
    })
    const chapter: Chapter = { id: safeRandomId(), title, summary, date, boundary, fingerprint, sourceStory: story, state, metadata, messageState, ...(attachments ? { attachments: structuredClone(attachments) } : {}) }
    if (JSON.stringify(chapter).length > 1000000) throw new Error('本章附属数据超过 1 MB，请先清理旧记录再保存章节。')
    data.chapters.push(chapter)
  })
}
export function rehomeState(state: JournalState, oldStory: string, newStory: string): { state: JournalState; remap(id: string): string } {
  const prefix = `story:${encodeURIComponent(oldStory)}:`
  const remap = (id: string) => {
    if (!id.startsWith(prefix)) return id
    try { return storyContactId(newStory, decodeURIComponent(id.slice(prefix.length))) } catch { throw new Error('人物身份损坏，无法继承这份章节。') }
  }
  const next = structuredClone(state)
  next.people = next.people.map(person => ({ ...person, id: remap(person.id) }))
  next.memories.forEach(memory => { memory.participants = memory.participants.map(remap) })
  next.relationships.forEach(relation => { relation.id = remap(relation.id) })
  next.clues.forEach(clue => { clue.knowers = clue.knowers.map(remap); clue.propagation?.forEach(event => { event.knowers = event.knowers.map(remap) }) })
  next.actions.forEach(action => { action.participants = action.participants.map(remap) })
  return { state: next, remap }
}
export async function restoreChapter(host: AppHost, chapter: Chapter): Promise<void> {
  const expected = storyIdentity(host)
  await updateVerifiedChatMetadataFields(host, expected, '章节状态', () => {
    if (!snapshotMatches(host, chapter)) throw new Error('这份章节与当前分支的消息边界不一致，不能恢复。请从该章节创建分支。')
    const { state, remap } = rehomeState(chapter.state, chapter.sourceStory, expected)
    state.sceneAutomation = 'suggest'; state.sceneAutomationMark = ''
    const current = readJournal(host)
    const journal = { ...normalizeJournal(undefined, expected), ...state, revision: current.revision + 1,
      chapters: current.chapters.filter(row => row.boundary <= chapter.boundary && messageFingerprint(host, row.boundary) === row.fingerprint) }
    if (!journal.chapters.some(row => row.id === chapter.id)) journal.chapters.push(chapter)
    const fields: Record<string, unknown> = Object.fromEntries(SNAPSHOT_KEYS.map(key => [key, structuredClone(chapter.metadata[key])]))
    if (fields[APPOINTMENTS_KEY] !== undefined) {
      const book = normalizeBook(fields[APPOINTMENTS_KEY], chapter.sourceStory)
      book.storyKey = expected; book.autoLetters = false
      for (const item of book.items) {
        item.contactId = remap(item.contactId); item.participants = item.participants?.map(person => ({ ...person, id: remap(person.id) }))
        if (item.attempt?.state === 'working') item.attempt = { ...item.attempt, state: 'failed', error: '原分支的来信请求未完成，可手动重试。' }
      }
      fields[APPOINTMENTS_KEY] = book
    }
    fields[JOURNAL_KEY] = journal
    return fields
  }, { messageState: () => chapter.messageState === undefined ? [] : chat(host).map((_, index) => {
    const captured = chapter.messageState!.find(row => row.index === index)
    return { index, newvar: structuredClone(captured?.newvar), variables: structuredClone(captured?.variables) }
  }) })
  emitStoryEvent({ type: 'journal-updated' }); emitStoryEvent({ type: 'appointments-updated' })
  emitStoryEvent({ type: 'chronicle-updated' }); emitStoryEvent({ type: 'calendar-updated' }); emitStoryEvent({ type: 'story-state-updated' })
  emitStoryEvent({ type: 'story-apps-restored' })
}
/** Native branching writes a separate chat; only restore after opening and verifying that file. */
export async function branchFromChapter(host: AppHost, chapter: Chapter, load = async () => {
  const url = new URL('/scripts/bookmarks.js', window.location.origin).href
  return import(/* webpackIgnore: true */ /* @vite-ignore */ url) as Promise<{ createBranch(index: number): Promise<string | undefined> }>
}): Promise<void> {
  const before = storyIdentity(host)
  const native = metadataContext() as ReturnType<typeof metadataContext> & { openCharacterChat?: (name: string) => Promise<void>; openGroupChat?: (id: string | number, name: string) => Promise<void> }
  const group = native.groupId != null && native.groupId !== ''
  if (group ? typeof native.openGroupChat !== 'function' : typeof native.openCharacterChat !== 'function') throw new Error('当前宿主没有提供打开聊天分支的接口，请在酒馆中使用；网页版可查看章节摘要。')
  const data = readJournal(host)
  if (data.storyKey !== before || !data.chapters.some(row => row.id === chapter.id) || messageFingerprint(host, chapter.boundary) !== chapter.fingerprint || chat(host).length <= chapter.boundary) throw new Error('原聊天消息已变化，请重新记录章节。')
  const module = await load()
  if (storyIdentity(host) !== before) throw new StorySwitchedError()
  const name = await module.createBranch(chapter.boundary)
  if (!name) throw new Error('酒馆未能建立分支，请检查连接后重试。')
  if (storyIdentity(host) !== before) throw new StorySwitchedError('分支已创建，但聊天已切换；请在酒馆中手动打开该分支。')
  if (group) await native.openGroupChat!(native.groupId!, name)
  else await native.openCharacterChat!(name)
  if (group && metadataContext().groupId !== native.groupId) throw new StorySwitchedError('分支已创建，但当前群聊已变化；请手动打开原群的分支。')
  if (String(metadataContext().getCurrentChatId?.() ?? metadataContext().chatId ?? host.getChatContext?.()?.chatId) !== name) throw new Error('分支未能打开，请从酒馆聊天列表进入后重试。')
  await restoreChapter(host, chapter)
}
