import { readContactId } from '../wechat/contact-identity'

export const APPOINTMENTS_KEY = 'st_stage_appointments'

export interface Evidence { kind: 'message' | 'chronicle' | 'forum'; key: string; signature: string; excerpt: string }
export interface AnnualRule { kind: 'birthday' | 'anniversary' | 'yearly'; leapDay: 'skip' | 'feb28' | 'mar1'; enabled: boolean }
export interface Appointment {
  id: string
  revision: number
  contactId: string
  contactName: string
  participants?: Array<{ id: string; name: string }>
  title: string
  date: string
  when: string
  recurrence?: AnnualRule
  seriesId?: string
  source?: Evidence
  status: 'planned' | 'cancelled' | 'completed'
  reminder: boolean
  attempt?: { revision: number; state: 'working' | 'failed' | 'sent'; error?: string }
  letters: Array<{ revision: number; date: string; text: string }>
  outcome?: { text: string; date: string; source?: Evidence }
}
export interface AppointmentBook {
  v: 1
  storyKey: string
  autoLetters: boolean
  dailyLimit: number
  delivered: Record<string, number>
  items: Appointment[]
}

/** The primary contact sends the reminder; every participant shares the confirmed outcome. */
export function appointmentPeople(item: Appointment): Array<{ id: string; name: string }> {
  return [...new Map([{ id: item.contactId, name: item.contactName }, ...(item.participants ?? [])].map(person => [person.id, person])).values()]
}

export function signature(text: string): string {
  let a = 2166136261, b = 5381
  for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ text.charCodeAt(i) }
  return `${text.length}:${a >>> 0}:${b >>> 0}`
}
export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number), date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return year > 0 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const str = (value: unknown, max = 500) => typeof value === 'string' ? value.trim().slice(0, max) : ''
function evidence(value: unknown): Evidence | undefined {
  if (value === undefined) return undefined
  const raw = record(value)
  return (raw.kind === 'message' || raw.kind === 'chronicle' || raw.kind === 'forum') && str(raw.key) && str(raw.signature)
    ? { kind: raw.kind, key: str(raw.key), signature: str(raw.signature), excerpt: str(raw.excerpt, 200) }
    : { kind: 'chronicle', key: '', signature: '', excerpt: '来源记录损坏，请重新核对。' }
}

/** Persistence boundary. Unknown or malformed rows never schedule work. */
export function normalizeBook(value: unknown, storyKey: string): AppointmentBook {
  const raw = record(value), items: Appointment[] = [], seen = new Set<string>()
  for (const value of Array.isArray(raw.items) ? raw.items.slice(0, 200) : []) {
    const row = record(value), id = str(row.id), contactId = readContactId(row.contactId), title = str(row.title, 200)
    if (!id || seen.has(id) || !contactId || !title || !str(row.contactName, 100)) continue
    if (!Number.isSafeInteger(row.revision) || Number(row.revision) < 1) continue
    if (!['planned', 'cancelled', 'completed'].includes(String(row.status))) continue
    seen.add(id)
    const attempt = record(row.attempt), outcome = record(row.outcome), recurrence = record(row.recurrence)
    const letters = (Array.isArray(row.letters) ? row.letters : []).flatMap(value => {
      const letter = record(value), date = str(letter.date)
      return Number.isSafeInteger(letter.revision) && validDate(date) && str(letter.text, 1000)
        ? [{ revision: Number(letter.revision), date, text: str(letter.text, 1000) }] : []
    }).slice(-20)
    items.push({ id, revision: Number(row.revision), contactId, contactName: str(row.contactName, 100), title,
      participants: (Array.isArray(row.participants) ? row.participants.slice(0, 12) : []).flatMap(value => {
        const person = record(value)
        const id = readContactId(person.id)
        return id && str(person.name, 100) ? [{ id, name: str(person.name, 100) }] : []
      }),
      date: validDate(str(row.date)) ? str(row.date) : '', when: str(row.when, 100), source: evidence(row.source),
      ...(str(row.seriesId) ? { seriesId: str(row.seriesId) } : {}),
      ...(['birthday', 'anniversary', 'yearly'].includes(String(recurrence.kind)) && ['skip', 'feb28', 'mar1'].includes(String(recurrence.leapDay)) && validDate(str(row.date))
        ? { recurrence: { kind: recurrence.kind as AnnualRule['kind'], leapDay: recurrence.leapDay as AnnualRule['leapDay'], enabled: recurrence.enabled === true } } : {}),
      status: row.status as Appointment['status'], reminder: row.reminder === true, letters,
      ...(Number.isSafeInteger(attempt.revision) && ['working', 'failed', 'sent'].includes(String(attempt.state))
        ? { attempt: { revision: Number(attempt.revision), state: attempt.state as 'working' | 'failed' | 'sent', error: str(attempt.error) } } : {}),
      ...(str(outcome.text) ? { outcome: { text: str(outcome.text), date: validDate(str(outcome.date)) ? str(outcome.date) : '', source: evidence(outcome.source) } } : {}),
    })
  }
  const delivered: Record<string, number> = {}
  for (const [date, count] of Object.entries(record(raw.delivered))) {
    if (validDate(date) && Number.isSafeInteger(count) && Number(count) > 0) delivered[date] = Math.min(5, Number(count))
  }
  const retained: Record<string, number> = {}
  for (const letter of items.flatMap(item => item.letters)) retained[letter.date] = (retained[letter.date] || 0) + 1
  for (const [date, count] of Object.entries(retained)) delivered[date] = Math.max(delivered[date] || 0, Math.min(5, count))
  return { v: 1, storyKey: str(raw.storyKey, 2000) || storyKey, autoLetters: raw.v === 1 && !!str(raw.storyKey, 2000) && raw.autoLetters === true,
    dailyLimit: Math.max(1, Math.min(5, Number.isFinite(raw.dailyLimit) ? Math.floor(Number(raw.dailyLimit)) : 2)), delivered, items }
}

export function deliveredToday(book: AppointmentBook, today: string): number {
  return Math.max(book.delivered[today] || 0, book.items.flatMap(item => item.letters).filter(letter => letter.date === today).length)
}
export function dueAppointments(book: AppointmentBook, today: string): Appointment[] {
  if (!book.autoLetters || !validDate(today)) return []
  const used = deliveredToday(book, today)
  if (used >= book.dailyLimit) return []
  return book.items.filter(item => item.status === 'planned' && item.reminder && item.date === today
    && (!item.recurrence || item.recurrence.enabled)
    && (!item.seriesId || book.items.some(root => root.id === item.seriesId && root.recurrence?.enabled))
    && (!(item.recurrence || item.seriesId) || !item.letters.some(letter => letter.date === today))
    && item.attempt?.revision !== item.revision && !item.letters.some(letter => letter.revision === item.revision))
}
