import type { PhoneAppContext } from '../../../../core/phone-registry'
import { signature } from '../appointments/model'
import { storyIdentity } from '../shared/chat-metadata'
import { emitStoryEvent } from '../shared/story-events'
import { readVerifiedChatMetadata, updateVerifiedChatMetadata } from '../shared/verified-chat-metadata'
import { updateVerifiedSettingsApps, type SettingsSaver } from '../shared/verified-settings'
import type { WeChatAppData } from '../wechat/types'
import { attachmentFields, captureAttachments, normalizeAttachments, restoreAttachmentSettings, type AttachmentSelection, type ChapterAttachments } from './chapter-attachments'
import { rehomeState, snapshotMatches } from './chapters'
import { record, type Chapter } from './model'

export const CHAPTER_RESTORE_KEY = 'st_stage_chapter_restore'
interface RestoreRecord { v: 1; story: string; chapterId: string; selected: AttachmentSelection; previous: ChapterAttachments; status: 'pending' | 'done' | 'undoing' | 'undone'; after: string; requestKey?: string; undoneAfter?: string }
export function readAttachmentRestore(): RestoreRecord | undefined {
  const raw = record(readVerifiedChatMetadata(CHAPTER_RESTORE_KEY)), selected = record(raw.selected)
  if (raw.v !== 1 || typeof raw.story !== 'string' || typeof raw.chapterId !== 'string') return
  return { v: 1, story: raw.story, chapterId: raw.chapterId, selected: { wechat: selected.wechat === true, newvar: selected.newvar === true, appearance: selected.appearance === true },
    previous: normalizeAttachments(raw.previous), status: raw.status === 'done' || raw.status === 'undone' || raw.status === 'undoing' ? raw.status : 'pending', after: typeof raw.after === 'string' ? raw.after : '',
    requestKey: typeof raw.requestKey === 'string' ? raw.requestKey : undefined, undoneAfter: typeof raw.undoneAfter === 'string' ? raw.undoneAfter : undefined }
}
function settingsMark(ctx: PhoneAppContext, selected: AttachmentSelection, fields: Record<string, unknown> = {}): string {
  const apps = { ...ctx.getSettings().apps, ...fields }
  return signature(JSON.stringify([selected.wechat ? apps['wechat-sister'] : null, selected.newvar ? apps.newvar : null, selected.appearance ? apps.appearance : null]))
}
export async function finishPendingAttachmentRestore(ctx: PhoneAppContext, requestKey: string) {
  const restore = readAttachmentRestore(), story = storyIdentity(ctx)
  if (!restore || restore.status !== 'pending' || restore.story !== story || restore.requestKey !== requestKey || !restore.after || settingsMark(ctx, restore.selected) !== restore.after) return false
  await updateVerifiedChatMetadata(ctx, story, CHAPTER_RESTORE_KEY, '恢复结果', () => ({ ...restore, status: 'done' }))
  emitStoryEvent({ type: 'story-apps-restored' }); emitStoryEvent({ type: 'journal-updated' }); return true
}
export async function restoreChapterAttachments(ctx: PhoneAppContext, chapter: Chapter, selected: AttachmentSelection, load?: SettingsSaver) {
  const assertReady = () => { if (!snapshotMatches(ctx, chapter)) throw new Error('当前聊天与章节边界不一致，请先从章节创建分支。') }
  const snapshot = { ...chapter, attachments: chapter.attachments ? { ...chapter.attachments, ...(chapter.attachments.newvar ? { newvar: { ...chapter.attachments.newvar, enabled: false } } : {}) } : undefined }
  await applyAttachmentSnapshot(ctx, snapshot, selected, load, assertReady)
}
export async function applyAttachmentSnapshot(ctx: PhoneAppContext, chapter: Pick<Chapter, 'id' | 'attachments' | 'state' | 'sourceStory'>, selected: AttachmentSelection, load?: SettingsSaver, assertReady = () => {}, requestKey = signature(JSON.stringify([chapter.id, chapter.attachments, selected]))) {
  if (!chapter.attachments || !Object.keys(chapter.attachments).some(key => selected[key as keyof AttachmentSelection])) return
  if (await finishPendingAttachmentRestore(ctx, requestKey)) return
  assertReady()
  const story = storyIdentity(ctx), previous = captureAttachments(ctx, selected), existing = readAttachmentRestore()
  if (previous.wechat) previous.wechat.conversations = previous.wechat.conversations.filter(row => row.conversation.storyKey === story)
  const selection = { ...selected }
  const { remap } = rehomeState(chapter.state, chapter.sourceStory, story)
  // P1-1: an unfinished earlier restore keeps the original baseline; never re-capture an already-modified state.
  const stalePending = existing?.story === story && existing.status === 'pending' && existing.requestKey !== requestKey ? existing : undefined
  if (stalePending && (Object.keys(selection) as Array<keyof AttachmentSelection>).some(key => selection[key] && !stalePending.selected[key])) {
    throw new Error('上一次附属设置恢复尚未完成，请先重试原恢复，或选择不超出上次范围的内容。')
  }
  const baseline = stalePending ? { ...stalePending.previous } : previous
  if (stalePending) for (const key of Object.keys(baseline) as Array<keyof ChapterAttachments>) if (!selection[key]) delete baseline[key]
  const restore: RestoreRecord = existing?.story === story && existing.requestKey === requestKey && existing.status === 'pending'
    ? existing : { v: 1, story, chapterId: chapter.id, previous: baseline, selected: selection, status: 'pending', after: settingsMark(ctx, selection, attachmentFields(ctx, chapter.attachments, selection, chapter.id, remap)), requestKey }
  await updateVerifiedChatMetadata(ctx, story, CHAPTER_RESTORE_KEY, '恢复前备份', () => restore)
  await restoreAttachmentSettings(ctx, chapter.attachments, selection, chapter.id, remap, load, assertReady)
  await updateVerifiedChatMetadata(ctx, story, CHAPTER_RESTORE_KEY, '恢复结果', () => ({ ...restore, status: 'done', after: settingsMark(ctx, selection) }))
  emitStoryEvent({ type: 'story-apps-restored' }); emitStoryEvent({ type: 'journal-updated' })
}
export async function undoChapterAttachments(ctx: PhoneAppContext, load?: SettingsSaver) {
  const restore = readAttachmentRestore(), story = storyIdentity(ctx)
  if (!restore || restore.story !== story || !['done', 'undoing'].includes(restore.status)) throw new Error('当前故事没有可撤销的附属设置恢复。')
  if (restore.status === 'undoing' && settingsMark(ctx, restore.selected) === restore.undoneAfter) {
    await updateVerifiedChatMetadata(ctx, story, CHAPTER_RESTORE_KEY, '撤销恢复记录', () => ({ ...restore, status: 'undone' }))
    emitStoryEvent({ type: 'story-apps-restored' }); emitStoryEvent({ type: 'journal-updated' }); return
  }
  if (settingsMark(ctx, restore.selected) !== restore.after) throw new Error('恢复后相关设置或会话已有新变化，为保留这些内容，请先导出备份后手动调整。')
  const undoFields = () => {
    if (settingsMark(ctx, restore.selected) !== restore.after) throw new Error('设置刚刚变化，请重新核对。')
    const apps = ctx.getSettings().apps, next: Record<string, unknown> = {}
    if (restore.selected.newvar) next.newvar = restore.previous.newvar
    if (restore.selected.appearance) next.appearance = restore.previous.appearance
    if (restore.selected.wechat) {
      const data = (apps['wechat-sister'] ?? { config: {} }) as WeChatAppData
      const conversations = Object.fromEntries(Object.entries(data.conversations ?? {}).filter(([, conv]) => conv.storyKey !== story || !conv.inheritedFrom))
      for (const { key, conversation } of restore.previous.wechat?.conversations ?? []) conversations[key] = conversation
      // P2-2: drop story-scoped contacts the restore introduced that no conversation references anymore.
      const used = new Set(Object.values(conversations).flatMap(conv => [conv.contactId, ...conv.memberIds ?? []].filter(Boolean)))
      const kept = new Set((restore.previous.wechat?.contacts ?? []).map(contact => contact.id))
      const contacts = Object.fromEntries(Object.entries(data.contacts ?? {}).filter(([id, contact]) => used.has(id) || kept.has(id) || contact.kind !== 'story' || contact.storyKey !== story))
      next['wechat-sister'] = { ...data, contacts, conversations }
    }
    return next
  }
  const undoing: RestoreRecord = { ...restore, status: 'undoing', undoneAfter: settingsMark(ctx, restore.selected, undoFields()) }
  await updateVerifiedChatMetadata(ctx, story, CHAPTER_RESTORE_KEY, '撤销前记录', () => undoing)
  await updateVerifiedSettingsApps(ctx, story, undoFields, load)
  await updateVerifiedChatMetadata(ctx, story, CHAPTER_RESTORE_KEY, '撤销恢复记录', () => ({ ...restore, status: 'undone' }))
  emitStoryEvent({ type: 'story-apps-restored' }); emitStoryEvent({ type: 'journal-updated' })
}
