import type { AppHost } from '../../../../core/phone-registry'
import { metadataContext, storyIdentity, StorySwitchedError, type MetadataContext } from './chat-metadata'

interface NativeContext extends MetadataContext {
  chat?: Array<Record<string, unknown>>
  groupId?: string | number
  characterId?: string | number
  characters?: Array<{ name?: string; avatar?: string }>
  getRequestHeaders?: () => Record<string, string>
}
export interface ChatStateChange { index: number; variables?: unknown; newvar?: unknown }
interface TransactionOptions { singleCharacterOnly?: boolean; messageState?: () => ChatStateChange[] }

let queue: Promise<void> = Promise.resolve()
const pending = new WeakMap<Record<string, unknown>, Map<string, unknown>>()

/** Readers see the last confirmed value while the host is saving a prospective value. */
export function readVerifiedChatMetadata(key: string): unknown {
  const meta = metadataContext().chatMetadata
  if (!meta) return undefined
  const staged = pending.get(meta)
  return staged?.has(key) ? staged.get(key) : meta[key]
}

/** Serialize participating writers; ST's saveMetadata can resolve after an HTTP failure. */
export function updateVerifiedChatMetadata(host: AppHost, expectedStory: string, key: string, label: string,
  build: () => unknown, options: { singleCharacterOnly?: boolean } = {}): Promise<void> {
  return updateVerifiedChatMetadataFields(host, expectedStory, label, async () => ({ [key]: await build() }), options)
}

/** Snapshot restoration changes participating fields together in one host save/readback. */
export function updateVerifiedChatMetadataFields(host: AppHost, expectedStory: string, label: string,
  build: () => Record<string, unknown> | Promise<Record<string, unknown>>, options: TransactionOptions = {}): Promise<void> {
  const work = queue.then(async () => {
    if (storyIdentity(host) !== expectedStory) throw new StorySwitchedError()
    const native = metadataContext() as NativeContext, meta = native.chatMetadata
    const chatId = native.getCurrentChatId?.() ?? native.chatId ?? host.getChatContext?.()?.chatId
    if (chatId === undefined || chatId === '' || !meta || typeof native.saveMetadata !== 'function') throw new Error(`请先打开一个主聊天，再保存${label}。`)
    const group = native.groupId != null && native.groupId !== ''
    if (group && options.singleCharacterOnly) throw new Error(`${label}目前支持单角色主聊天，请在角色聊天中使用。`)
    const card = native.characters?.[Number(native.characterId)] ?? host.getCharacterCard?.()
    const preview = typeof window !== 'undefined' && typeof window.__stStageMockStoryAi === 'function' && !native.getRequestHeaders
    if (!preview && (typeof native.getRequestHeaders !== 'function' || (!group && !card?.avatar))) throw new Error(`当前宿主无法核对${label}是否保存，请在酒馆聊天中重试。`)
    // Capture the file identity before awaiting the host, which reads its active chat at call time.
    const endpoint = group ? '/api/chats/group/get' : '/api/chats/get'
    const body = JSON.stringify(group ? { id: String(chatId) } : { ch_name: card?.name, file_name: String(chatId), avatar_url: card?.avatar })
    const values = await build(), entries = Object.entries(values)
    if (storyIdentity(host) !== expectedStory || metadataContext().chatMetadata !== meta) throw new StorySwitchedError()
    const messageChanges = (options.messageState?.() ?? []).map(change => {
      const message = native.chat?.[change.index]
      if (!message) throw new Error('章节消息位置已变化，请重新核对。')
      const previousExtra = message.extra as Record<string, unknown> | undefined
      return { change, message, previousVariables: message.variables, previousExtra,
        extra: { ...previousExtra, st_stage_newvar: change.newvar } }
    })
    const expected = new Map(entries.map(([key, value]) => [key, JSON.stringify(value)]))
    const staged = new Map(entries.map(([key]) => [key, meta[key]]))
    pending.set(meta, staged)
    for (const [key, value] of entries) {
      if (value === undefined) delete meta[key]
      else meta[key] = value
    }
    for (const { change, message, extra } of messageChanges) {
      if (change.variables === undefined) delete message.variables
      else message.variables = change.variables
      if (change.newvar === undefined) delete extra.st_stage_newvar
      message.extra = extra
    }
    try {
      await native.saveMetadata()
      if (!preview) {
        const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', headers: native.getRequestHeaders!(), body, signal: AbortSignal.timeout(15000) })
        if (!response.ok) throw new Error('无法回读聊天文件，请检查连接后重试。')
        const disk: unknown = await response.json()
        for (const [key] of entries) {
          const saved = Array.isArray(disk) ? disk[0]?.chat_metadata?.[key] : undefined
          if (JSON.stringify(saved) !== expected.get(key)) throw new Error(`${label}未保存到聊天文件，请检查酒馆连接后重试。`)
        }
        for (const { change } of messageChanges) {
          const saved = Array.isArray(disk) ? disk[change.index + 1] : undefined
          if (!saved || JSON.stringify(saved.variables) !== JSON.stringify(change.variables) || JSON.stringify(saved.extra?.st_stage_newvar) !== JSON.stringify(change.newvar)) throw new Error('章节楼层变量未保存到聊天文件，请重试。')
        }
      }
    } catch (error) {
      for (const [key, value] of entries) if (meta[key] === value) {
        const previous = staged.get(key)
        if (previous === undefined) delete meta[key]
        else meta[key] = previous
      }
      for (const { change, message, previousVariables, previousExtra, extra } of messageChanges) {
        if (message.variables === change.variables) {
          if (previousVariables === undefined) delete message.variables
          else message.variables = previousVariables
        }
        if (message.extra === extra) {
          if (previousExtra === undefined) delete message.extra
          else message.extra = previousExtra
        }
      }
      throw error
    } finally {
      if (pending.get(meta) === staged) pending.delete(meta)
    }
    if (storyIdentity(host) !== expectedStory || metadataContext().chatMetadata !== meta) throw new StorySwitchedError()
  })
  // Each caller receives the rejection. The queue only releases the next writer after rollback.
  queue = work.then(() => undefined, () => undefined)
  return work
}
