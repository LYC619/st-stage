import type { PhoneAppContext } from '../../../../core/phone-registry'
import { readAppearance, type AppearanceData } from '../appearance/pack'
import { normalizeNewvarData, type NewvarData } from '../newvar/config'
import { storyIdentity } from '../shared/chat-metadata'
import { updateVerifiedSettingsApps, type SettingsSaver } from '../shared/verified-settings'
import { hasContactIdentity } from '../wechat/contact-identity'
import { conversationsForStory } from '../wechat/story-conversations'
import { conversationScope } from '../wechat/conversations'
import type { Contact, ContactState, Conversation, ChatMessage, WeChatAppData } from '../wechat/types'
import { safeImportedImageUrl } from '../shared/safe-image-url'
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const text = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : ''
const number = (value: unknown, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback
function card(value: unknown): Contact['card'] {
  const raw = record(value)
  return Object.fromEntries(['name', 'avatar', 'description', 'personality', 'scenario', 'mes_example'].filter(key => typeof raw[key] === 'string').map(key => [key, raw[key]]))
}
function contactState(value: unknown): ContactState {
  const raw = record(value)
  return { mood: number(raw.mood, 60), interest: number(raw.interest, 15), money: number(raw.money), updatedAt: number(raw.updatedAt),
    contactLocation: text(raw.contactLocation, 1000), playerLocation: text(raw.playerLocation, 1000),
    ...(typeof raw.currentStatus === 'string' ? { currentStatus: raw.currentStatus } : {}), ...(typeof raw.innerThought === 'string' ? { innerThought: raw.innerThought } : {}) }
}
function messages(value: unknown[]): ChatMessage[] {
  return value.flatMap(value => {
    const raw = record(value), time = record(raw.time), asset = record(raw.asset)
    const assetFile = safeImportedImageUrl(asset.file)
    if (typeof asset.file === 'string' && asset.file && !assetFile) console.warn('[st-stage:journal] 章节快照中的图片地址不受信任，已丢弃附件图片')
    if (!['player', 'contact', 'system'].includes(String(raw.sender)) || !['text', 'emoji', 'image', 'red_packet', 'voice'].includes(String(raw.type)) || typeof raw.content !== 'string') return []
    return [{ sender: raw.sender as ChatMessage['sender'], type: raw.type as ChatMessage['type'], content: raw.content,
      time: { day: number(time.day, 1), hour: number(time.hour), minute: number(time.minute) },
      ...(typeof raw.id === 'string' ? { id: raw.id } : {}), ...(typeof raw.contactId === 'string' ? { contactId: raw.contactId } : {}),
      ...(typeof raw.authorName === 'string' ? { authorName: raw.authorName } : {}), ...(typeof raw.note === 'string' ? { note: raw.note } : {}),
      ...(raw.emojiSource === 'player' || raw.emojiSource === 'contact' ? { emojiSource: raw.emojiSource } : {}),
      ...(assetFile ? { asset: { name: text(asset.name, 1000), description: text(asset.description, 2000), file: assetFile, ...(typeof asset.id === 'string' ? { id: asset.id } : {}) } } : {}) } as ChatMessage]
  })
}

export interface ChapterAttachments {
  wechat?: { contacts: Contact[]; conversations: Array<{ key: string; conversation: Conversation }> }
  newvar?: NewvarData
  appearance?: AppearanceData
}
export interface AttachmentSelection { wechat: boolean; newvar: boolean; appearance: boolean }
export const noAttachments: AttachmentSelection = { wechat: false, newvar: false, appearance: false }

/** Stored snapshots are an external boundary. Never accept an App config/API field. */
export function normalizeAttachments(value: unknown): ChapterAttachments {
  const raw = record(value), result: ChapterAttachments = {}
  if (raw.newvar) result.newvar = normalizeNewvarData(raw.newvar)
  if (raw.appearance) result.appearance = readAppearance(raw.appearance)
  if (raw.wechat) {
    const wx = record(raw.wechat)
    const contacts = (Array.isArray(wx.contacts) ? wx.contacts : []).flatMap(value => {
      const row = record(value), candidate: Contact = { id: text(row.id, 20000), name: text(row.name, 100), card: card(row.card),
        kind: row.kind === 'story' ? 'story' : 'character', ...(typeof row.storyKey === 'string' ? { storyKey: row.storyKey } : {}), ...(typeof row.avatar === 'string' ? { avatar: row.avatar } : {}) }
      return hasContactIdentity(candidate) ? [candidate] : []
    }).slice(0, 200)
    const conversations = (Array.isArray(wx.conversations) ? wx.conversations : []).flatMap(value => {
      const entry = record(value), row = record(entry.conversation), key = text(entry.key, 30000), attempt = record(row.replyAttempt)
      if (!key || !Array.isArray(row.messages) || !row.state || !Number.isFinite(row.currentDay)) return []
      const conv: Conversation = { characterName: text(row.characterName, 100), scopeKey: key, currentDay: Number(row.currentDay),
        state: contactState(row.state), messages: messages(row.messages),
        conversationType: row.conversationType === 'group' ? 'group' : 'direct',
        ...(typeof row.contactId === 'string' ? { contactId: row.contactId } : {}),
        ...(Array.isArray(row.memberIds) ? { memberIds: row.memberIds.filter((id): id is string => typeof id === 'string') } : {}),
        ...(row.memberStates ? { memberStates: Object.fromEntries(Object.entries(record(row.memberStates)).map(([id, state]) => [id, contactState(state)])) } : {}),
        ...(typeof row.title === 'string' ? { title: row.title } : {}),
        ...(typeof row.draft === 'string' ? { draft: row.draft } : {}),
        ...(typeof row.updatedAt === 'number' ? { updatedAt: row.updatedAt } : {}),
        ...(row.card ? { card: card(row.card) } : {}),
        ...(typeof row.inheritedFrom === 'string' ? { inheritedFrom: row.inheritedFrom } : {}),
        ...(typeof row.storyKey === 'string' ? { storyKey: row.storyKey } : {}),
        ...(Number.isInteger(row.unreadCount) && Number(row.unreadCount) >= 0 ? { unreadCount: Number(row.unreadCount) } : {}),
        ...(typeof attempt.messageId === 'string' && ['pending', 'failed', 'canceled'].includes(String(attempt.status)) ? {
          replyAttempt: { messageId: attempt.messageId, status: attempt.status as NonNullable<Conversation['replyAttempt']>['status'],
            ...(typeof attempt.error === 'string' ? { error: attempt.error } : {}) },
        } : {}),
      }
      if (conv.contactId && !contacts.some(contact => contact.id === conv.contactId) || conv.memberIds?.some(id => !contacts.some(contact => contact.id === id))) return []
      return [{ key, conversation: conv }]
    }).slice(0, 100)
    result.wechat = { contacts, conversations }
  }
  return result
}

export function captureAttachments(ctx: PhoneAppContext, selected: AttachmentSelection): ChapterAttachments {
  const apps = ctx.getSettings().apps, result: ChapterAttachments = {}
  if (selected.newvar) result.newvar = normalizeNewvarData(apps.newvar)
  if (selected.appearance) result.appearance = readAppearance(apps.appearance)
  if (selected.wechat) {
    const data = (apps['wechat-sister'] ?? { config: {} }) as WeChatAppData, story = storyIdentity(ctx)
    const conversations = conversationsForStory(data, story).filter(([, conv]) => { const scope = conversationScope(data, conv); return !scope.storyKey || scope.storyKey === story })
      .map(([key, conversation]) => ({ key, conversation }))
    if (conversations.length > 100) throw new Error('当前可见微信会话超过 100 段，请先整理后再纳入章节。')
    const used = new Set(conversations.flatMap(({ conversation }) => [conversation.contactId, ...conversation.memberIds ?? []].filter(Boolean)))
    result.wechat = { contacts: Object.values(data.contacts ?? {}).filter(contact => used.has(contact.id)), conversations }
    if (result.wechat.contacts.length > 200) throw new Error('章节涉及的微信联系人超过 200 位，请先整理后再保存。')
  }
  return normalizeAttachments(result)
}

export function inheritedWechat(data: WeChatAppData, snapshot: NonNullable<ChapterAttachments['wechat']>, story: string, chapterId: string, remap: (id: string) => string): WeChatAppData {
  const contacts = { ...data.contacts }, conversations = { ...data.conversations }
  for (const contact of snapshot.contacts) {
    const id = remap(contact.id)
    if (!contacts[id]) contacts[id] = { ...structuredClone(contact), id, ...(contact.kind === 'story' ? { storyKey: story } : {}) }
  }
  for (const entry of snapshot.conversations) {
    const key = `chapter:${encodeURIComponent(story)}:${chapterId}:${encodeURIComponent(entry.key)}`
    const conv = structuredClone(entry.conversation)
    conv.scopeKey = key; conv.storyKey = story; conv.inheritedFrom = entry.conversation.inheritedFrom || entry.key
    conv.contactId = conv.contactId ? remap(conv.contactId) : undefined; conv.memberIds = conv.memberIds?.map(remap)
    if (conv.memberStates) conv.memberStates = Object.fromEntries(Object.entries(conv.memberStates).map(([id, state]) => [remap(id), state]))
    conv.messages.forEach(message => { if (message.contactId) message.contactId = remap(message.contactId) })
    delete conv.replyAttempt; conv.unreadCount = 0
    // An earlier inherited copy is replaced for this story; account originals and other branches stay intact.
    for (const [existingKey, existing] of Object.entries(conversations)) if (existing.storyKey === story && existing.inheritedFrom === conv.inheritedFrom) delete conversations[existingKey]
    conversations[key] = conv
  }
  return { ...data, contacts, conversations }
}

export async function restoreAttachmentSettings(ctx: PhoneAppContext, snapshot: ChapterAttachments, selected: AttachmentSelection, chapterId: string, remap: (id: string) => string, load?: SettingsSaver, assertReady = () => {}) {
  const story = storyIdentity(ctx)
  if (!Object.keys(snapshot).some(key => selected[key as keyof AttachmentSelection])) return
  await updateVerifiedSettingsApps(ctx, story, () => {
    assertReady()
    return attachmentFields(ctx, snapshot, selected, chapterId, remap)
  }, load)
}

export function attachmentFields(ctx: PhoneAppContext, snapshot: ChapterAttachments, selected: AttachmentSelection, chapterId: string, remap: (id: string) => string) {
  const apps = ctx.getSettings().apps, next: Record<string, unknown> = {}
  if (selected.wechat && snapshot.wechat) next['wechat-sister'] = inheritedWechat((apps['wechat-sister'] ?? { config: {} }) as WeChatAppData, snapshot.wechat, storyIdentity(ctx), chapterId, remap)
  if (selected.newvar && snapshot.newvar) next.newvar = snapshot.newvar
  if (selected.appearance && snapshot.appearance) next.appearance = snapshot.appearance
  return next
}
