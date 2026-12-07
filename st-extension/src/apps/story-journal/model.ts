import { validDate, type Evidence } from '../appointments/model'
import { readContactId } from '../wechat/contact-identity'
import { normalizeAttachments, type ChapterAttachments } from './chapter-attachments'
import type { ChatStateChange } from '../shared/verified-chat-metadata'

export const JOURNAL_KEY = 'st_stage_story_journal'
export interface Memory {
  id: string; title: string; text: string; date: string; participants: string[]; tags: string[]; source?: Evidence
}
export interface Relationship {
  id: string; description: string; concern: string
  source?: Evidence
  history: Array<{ date: string; description: string; concern: string; source?: Evidence }>
}
export interface CluePropagation { id: string; date: string; knowers: string[]; public: boolean; source?: Evidence }
export interface Clue {
  id: string; title: string; text: string; status: 'rumor' | 'confirmed' | 'ruled-out'
  visibility: 'private' | 'public'; knowers: string[]; source?: Evidence
  propagation?: CluePropagation[]
}
export interface StoryAction {
  id: string; kind: 'gift' | 'relationship' | 'reveal' | 'reply'; title: string; text: string; participants: string[]
  status: 'pending' | 'confirmed' | 'cancelled'; clueId: string; public: boolean
  description: string; concern: string; date: string; source?: Evidence; result: string
}
export interface Scene {
  id: string; name: string; keywords: string[]; background: string; portrait: string; weather: string; state: string
  condition?: SceneCondition
}
export interface SceneCondition { from: string; to: string; start: string; end: string; event: '' | 'action' | 'appointment' | 'clue'; target: string; invalid?: boolean }
export interface JournalState {
  people: Array<{ id: string; name: string }>
  appliedPacks: string[]
  strictKnowledge: boolean; memories: Memory[]; relationships: Relationship[]; clues: Clue[]; scenes: Scene[]
  activeScene: string; previousScene: string; rules: string
  actions: StoryAction[]
  sceneAutomation: 'off' | 'suggest' | 'auto'
  sceneAutomationMark: string
}
export interface Chapter {
  id: string; title: string; summary: string; date: string; boundary: number; fingerprint: string; sourceStory: string
  state: JournalState; metadata: Record<string, unknown>
  attachments?: ChapterAttachments
  messageState?: ChatStateChange[]
}
export interface Journal extends JournalState { v: 1; storyKey: string; revision: number; chapters: Chapter[] }

export const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
export const text = (value: unknown, max = 2000): string => typeof value === 'string' ? value.trim().slice(0, max) : ''
export const strings = (value: unknown, max = 24): string[] => [...new Set((Array.isArray(value) ? value : []).map(value => text(value, 200)).filter(Boolean))].slice(0, max)
const peopleIds = (value: unknown): string[] => [...new Set((Array.isArray(value) ? value : []).map(readContactId).filter(Boolean))].slice(0, 24)
const date = (value: unknown) => validDate(text(value)) ? text(value) : ''
export function source(value: unknown): Evidence | undefined {
  if (value === undefined) return undefined
  const raw = record(value)
  return { kind: raw.kind === 'message' ? 'message' : raw.kind === 'forum' ? 'forum' : 'chronicle', key: text(raw.key, 100), signature: text(raw.signature, 100), excerpt: text(raw.excerpt, 200) }
}
export function imageUrl(value: unknown): string {
  const url = text(value, 4000000)
  if (!url) return ''
  // Images only. No executable schemes or protocol-relative URLs from imported packs.
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(url)) return url
  return url.length <= 2048 && /^(https?:\/\/|\/(?!\/))[^\s<>"']+$/i.test(url) ? url : ''
}
export function sceneCondition(value: unknown): SceneCondition | undefined {
  if (value === undefined) return undefined
  const raw = record(value), clock = (v: unknown) => /^([01]\d|2[0-3]):[0-5]\d$/.test(text(v)) ? text(v) : ''
  return { from: date(raw.from), to: date(raw.to), start: clock(raw.start), end: clock(raw.end),
    event: ['action', 'appointment', 'clue'].includes(String(raw.event)) ? raw.event as SceneCondition['event'] : '', target: text(raw.target, 200),
    ...([raw.from, raw.to].some(value => value !== undefined && value !== '' && !date(value)) || [raw.start, raw.end].some(value => value !== undefined && value !== '' && !clock(value))
      || raw.from && raw.to && text(raw.from) > text(raw.to) || raw.event && (!['action', 'appointment', 'clue'].includes(String(raw.event)) || !text(raw.target, 200)) || raw.invalid === true ? { invalid: true } : {}) }
}
function rows<T>(value: unknown, parse: (raw: Record<string, unknown>) => T & { id: string }, max = 200): T[] {
  const seen = new Set<string>()
  return (Array.isArray(value) ? value.slice(0, max) : []).flatMap(value => {
    const parsed = parse(record(value)), id = parsed.id
    if (!id || seen.has(id)) return []
    seen.add(id); return [parsed]
  })
}
export function normalizeState(value: unknown): JournalState {
  const raw = record(value)
  return {
    people: rows(raw.people, row => ({ id: readContactId(row.id), name: text(row.name, 100) })).filter(person => person.name),
    appliedPacks: strings(raw.appliedPacks, 50),
    strictKnowledge: raw.strictKnowledge === true,
    sceneAutomation: raw.sceneAutomation === 'auto' || raw.sceneAutomation === 'off' ? raw.sceneAutomation : 'suggest', sceneAutomationMark: text(raw.sceneAutomationMark, 200),
    actions: rows<StoryAction>(raw.actions, row => ({ id: text(row.id, 200), kind: ['gift', 'relationship', 'reveal'].includes(String(row.kind)) ? row.kind as StoryAction['kind'] : 'reply',
      title: text(row.title, 200), text: text(row.text), participants: peopleIds(row.participants), status: row.status === 'confirmed' || row.status === 'cancelled' ? row.status : 'pending',
      clueId: text(row.clueId, 200), public: row.public === true, description: text(row.description, 500), concern: text(row.concern, 500), date: date(row.date), source: source(row.source), result: text(row.result),
    })).filter(row => row.title),
    memories: rows(raw.memories, row => ({ id: text(row.id, 200), title: text(row.title, 200), text: text(row.text), date: date(row.date),
      participants: peopleIds(row.participants), tags: strings(row.tags, 8), source: source(row.source) })).filter(row => row.title && row.text && row.participants.length),
    relationships: rows(raw.relationships, row => ({ id: readContactId(row.id), description: text(row.description, 500), concern: text(row.concern, 500), source: source(row.source),
      history: (Array.isArray(row.history) ? row.history.slice(-20) : []).map(value => { const past = record(value); return { date: date(past.date), description: text(past.description, 500), concern: text(past.concern, 500), source: source(past.source) } }) })),
    clues: rows<Clue>(raw.clues, row => ({ id: text(row.id, 200), title: text(row.title, 200), text: text(row.text),
      status: row.status === 'confirmed' || row.status === 'ruled-out' ? row.status : 'rumor', visibility: row.visibility === 'public' ? 'public' : 'private',
      knowers: peopleIds(row.knowers), source: source(row.source), propagation: rows<CluePropagation>(row.propagation, value => ({ id: text(value.id, 200), date: date(value.date), knowers: peopleIds(value.knowers), public: value.public === true, source: source(value.source) })) })).filter(row => row.title && row.text),
    scenes: rows(raw.scenes, row => ({ id: text(row.id, 200), name: text(row.name, 100), keywords: strings(row.keywords, 12),
      background: imageUrl(row.background), portrait: imageUrl(row.portrait), weather: text(row.weather, 100), state: text(row.state, 500), condition: sceneCondition(row.condition) }), 50).filter(row => row.name),
    activeScene: text(raw.activeScene, 200), previousScene: text(raw.previousScene, 200), rules: text(raw.rules, 4000),
  }
}
export const SNAPSHOT_KEYS = ['st_stage_appointments', 'st_stage_chronicle', 'st_stage_calendar', 'st_stage_story_state'] as const
export function normalizeJournal(value: unknown, storyKey: string): Journal {
  const raw = record(value)
  return { ...normalizeState(raw), v: 1, storyKey: text(raw.storyKey, 2000) || storyKey, revision: Number.isSafeInteger(raw.revision) ? Number(raw.revision) : 0,
    chapters: rows(raw.chapters, row => ({ id: text(row.id, 200), title: text(row.title, 200), summary: text(row.summary, 4000), date: date(row.date),
      boundary: Number.isSafeInteger(row.boundary) ? Number(row.boundary) : -1, fingerprint: text(row.fingerprint, 100), sourceStory: text(row.sourceStory, 2000),
      state: normalizeState(row.state), metadata: Object.fromEntries(SNAPSHOT_KEYS.filter(key => key in record(row.metadata)).map(key => [key, structuredClone(record(row.metadata)[key])])),
      ...(row.attachments ? { attachments: normalizeAttachments(row.attachments) } : {}),
      ...(Array.isArray(row.messageState) ? { messageState: row.messageState.flatMap(value => {
        const item = record(value)
        if (!Number.isInteger(item.index) || Number(item.index) < 0 || Number(item.index) > Number(row.boundary)) return []
        return [{ index: Number(item.index), ...(item.newvar && typeof item.newvar === 'object' ? { newvar: structuredClone(item.newvar) } : {}),
          ...(item.variables && typeof item.variables === 'object' ? { variables: structuredClone(item.variables) } : {}) }]
      }) } : {}),
    }), 12).filter(row => row.boundary >= 0 && row.fingerprint && row.sourceStory),
  }
}
export function stateOf(journal: Journal): JournalState {
  const { chapters: _chapters, storyKey: _story, v: _v, revision: _revision, ...state } = journal
  return structuredClone(state)
}
