import { vi } from 'vitest'
import type { PhoneAppContext } from '../../../../core/phone-registry'
import { storyIdentity } from '../shared/chat-metadata'
import { APPOINTMENTS_KEY, type Appointment, type AppointmentBook } from './model'

export function item(id = 'one', changes: Partial<Appointment> = {}): Appointment {
  return { id, revision: 1, contactId: 'avatar:alice.png', contactName: 'Alice', title: '一起看花', date: '2026-12-05', when: '',
    status: 'planned', reminder: true, letters: [], ...changes }
}
export function fixture() {
  const messages = new Set<() => void>(), chats = new Set<() => void>()
  const card = { name: 'Alice', avatar: 'alice.png', description: 'Alice likes flowers.' }
  const native = { chatId: 'one', characterId: 0, groupId: undefined as string | undefined, characters: [card],
    chat: [{ mes: '约好今天看花', is_user: false, swipe_id: 0 }], chatMetadata: {} as Record<string, unknown>,
    saveMetadata: vi.fn(async () => { disk = structuredClone(native.chatMetadata); diskChat = structuredClone(native.chat) }),
    getRequestHeaders: () => ({ 'Content-Type': 'application/json' }), getCurrentChatId: () => native.chatId }
  let disk: Record<string, unknown> = {}
  let diskChat: unknown[] = []
  const settings = { apps: { 'story-ai': { apiKey: 'synthetic', apiUrl: 'https://example.invalid/v1', model: 'test' },
    'wechat-sister': { config: {}, contacts: {} } } }
  const host = { getSettings: () => settings, getCharacterCard: () => card, getCharacterName: () => card.name,
    getAppData: () => ({}), setAppData: vi.fn(), toast: vi.fn(), injectPrompt: vi.fn(),
    getChatContext: () => ({ chatId: native.chatId, chat: native.chat }),
    onMessageReceived: (fn: () => void) => { messages.add(fn); return () => messages.delete(fn) },
    onCharacterChanged: (fn: () => void) => { chats.add(fn); return () => chats.delete(fn) },
  } as unknown as PhoneAppContext
  vi.stubGlobal('SillyTavern', { getContext: () => native })
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => [{ chat_metadata: disk }, ...diskChat] }))
  vi.stubGlobal('fetch', fetcher)
  const put = (items: Appointment[], extra: Partial<AppointmentBook> = {}) => {
    native.chatMetadata[APPOINTMENTS_KEY] = { v: 1, storyKey: storyIdentity(host), autoLetters: true, dailyLimit: 2, items, ...extra }
    disk = structuredClone(native.chatMetadata)
  }
  return { host, native, settings, put, fetcher, disk: () => disk,
    message: () => messages.forEach(fn => fn()), switched: () => chats.forEach(fn => fn()) }
}

export function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(res => { resolve = res })
  return { promise, resolve }
}
