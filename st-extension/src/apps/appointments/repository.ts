import type { AppHost } from '../../../../core/phone-registry'
import { getWeChatHostContext } from '../wechat/bridge'
import { storyIdentity, type MetadataContext } from '../shared/chat-metadata'
import { readVerifiedChatMetadata, updateVerifiedChatMetadata } from '../shared/verified-chat-metadata'
import { emitStoryEvent } from '../shared/story-events'
import { readChronicleData } from '../chronicle/store'
import { forumSources, forumSourceText } from '../shared/forum-evidence'
import { APPOINTMENTS_KEY, normalizeBook, signature, type AppointmentBook, type Evidence } from './model'

interface NativeContext extends MetadataContext {
  groupId?: string | number
  characterId?: string | number
  characters?: Array<{ name?: string; avatar?: string }>
  chat?: Array<{ mes?: string; is_user?: boolean; swipe_id?: number }>
  getRequestHeaders?: () => Record<string, string>
}
const context = () => (getWeChatHostContext() ?? {}) as NativeContext
export function readAppointments(host: AppHost): AppointmentBook { return normalizeBook(readVerifiedChatMetadata(APPOINTMENTS_KEY), storyIdentity(host)) }

export function sourceOptions(host: AppHost): Evidence[] {
  const chat = context().chat ?? host.getChatContext?.()?.chat ?? []
  const messages: Evidence[] = chat.map((message, index) => ({ kind: 'message', key: String(index),
    signature: signature(JSON.stringify([message.mes, message.is_user, 'swipe_id' in message ? message.swipe_id : undefined])),
    excerpt: String(message.mes ?? '').slice(0, 200) }))
  return [...messages.slice(-30).reverse(), ...readChronicleData().entries.slice(-20).reverse().map(entry => ({
    kind: 'chronicle' as const, key: entry.code, signature: signature(JSON.stringify([entry.summary, entry.text, entry.timeSpan])), excerpt: entry.summary.slice(0, 200),
  })), ...forumSources(host).slice(-20)]
}
export function evidenceValid(host: AppHost, source?: Evidence): boolean {
  if (!source) return true
  if (source.kind === 'forum') return forumSources(host).some(item => item.key === source.key && item.signature === source.signature)
  if (source.kind === 'chronicle') {
    const entry = readChronicleData().entries.find(entry => entry.code === source.key)
    return !!entry && signature(JSON.stringify([entry.summary, entry.text, entry.timeSpan])) === source.signature
  }
  const message = (context().chat ?? host.getChatContext?.()?.chat ?? [])[Number(source.key)]
  return !!message && signature(JSON.stringify([message.mes, message.is_user, 'swipe_id' in message ? message.swipe_id : undefined])) === source.signature
}

/** List excerpts are display-only; extraction reads the unchanged source in full. */
export function evidenceText(host: AppHost, source: Evidence): string | undefined {
  if (!evidenceValid(host, source)) return undefined
  if (source.kind === 'forum') return forumSourceText(host, source)
  if (source.kind === 'chronicle') {
    const entry = readChronicleData().entries.find(entry => entry.code === source.key)!
    return [entry.timeSpan, entry.summary, entry.text].filter(Boolean).join('\n')
  }
  return String((context().chat ?? host.getChatContext?.()?.chat ?? [])[Number(source.key)].mes ?? '')
}

/** Save through the host, then read the same chat from disk: ST may swallow write errors. */
export async function updateAppointments(host: AppHost, mutate: (book: AppointmentBook) => void): Promise<void> {
  const expectedStory = storyIdentity(host)
  await updateVerifiedChatMetadata(host, expectedStory, APPOINTMENTS_KEY, '约定', () => {
    const stored = readVerifiedChatMetadata(APPOINTMENTS_KEY)
    if (stored != null && (typeof stored !== 'object' || !('v' in stored) || stored.v !== 1)) throw new Error('约定存档版本无法识别，请更新扩展后再试。')
    const book = readAppointments(host)
    if (book.storyKey !== expectedStory) throw new Error('这些约定来自另一个聊天分支。请在原聊天管理约定，当前分支不会自动来信。')
    mutate(book)
    return book
  })
  emitStoryEvent({ type: 'appointments-updated' })
}
