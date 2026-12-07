import { validDate, type Appointment, type AppointmentBook } from './model'

export function annualDate(item: Appointment, year: number): string {
  if (!item.recurrence || !validDate(item.date) || year < Number(item.date.slice(0, 4)) || year > 9999) return ''
  const prefix = String(year).padStart(4, '0'), suffix = item.date.slice(5)
  const candidate = `${prefix}-${suffix}`
  if (validDate(candidate)) return candidate
  if (suffix !== '02-29' || item.recurrence.leapDay === 'skip') return ''
  return `${prefix}-${item.recurrence.leapDay === 'feb28' ? '02-28' : '03-01'}`
}

/** Every annual occurrence is its own persistent record; replaying a date reuses it. */
export function missingAnnualOccurrences(book: AppointmentBook, today: string): Appointment[] {
  if (!validDate(today)) return []
  return book.items.filter(item => !item.seriesId && item.recurrence?.enabled
    && annualDate(item, Number(today.slice(0, 4))) === today
    && !book.items.some(other => other.id === `annual:${item.id}:${today}` || (other.id === item.id || other.seriesId === item.id) && other.date === today))
    .map(item => ({ id: `annual:${item.id}:${today}`, seriesId: item.id, revision: 1, contactId: item.contactId,
      contactName: item.contactName, participants: structuredClone(item.participants), title: item.title, date: today,
      when: item.when, source: structuredClone(item.source), status: 'planned', reminder: item.reminder, letters: [] }))
}

export function ensureAnnualOccurrences(book: AppointmentBook, today: string) {
  const missing = missingAnnualOccurrences(book, today)
  if (book.items.length + missing.length > 200) throw new Error('约定已达 200 条，无法记下今年的纪念日。请先导出并清理旧约定。')
  book.items.push(...missing)
}
