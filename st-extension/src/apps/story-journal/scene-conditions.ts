import type { AppointmentBook } from '../appointments/model'
import type { Journal, Scene } from './model'

export interface SceneFacts { date: string; clock: string; messages: string; journal: Journal; appointments: AppointmentBook; validSource: (source: import('../appointments/model').Evidence | undefined) => boolean }

/** Configured fields combine with AND; keywords within one scene combine with OR. */
export function matchesScene(scene: Scene, facts: SceneFacts): boolean {
  const condition = scene.condition
  if (condition?.invalid) return false
  if (!scene.keywords.length && (!condition || !Object.values(condition).some(Boolean))) return false
  if (scene.keywords.length && !scene.keywords.some(word => facts.messages.toLocaleLowerCase().includes(word.toLocaleLowerCase()))) return false
  if (!condition) return true
  if ((condition.from || condition.to) && !facts.date) return false
  if (condition.from && facts.date < condition.from || condition.to && facts.date > condition.to) return false
  if (condition.start || condition.end) {
    if (!facts.clock) return false
    if (condition.start && condition.end && condition.start > condition.end) {
      if (facts.clock < condition.start && facts.clock > condition.end) return false
    } else if (condition.start && facts.clock < condition.start || condition.end && facts.clock > condition.end) return false
  }
  if (condition.event === 'action') return facts.journal.actions.some(row => row.id === condition.target && row.status === 'confirmed' && facts.validSource(row.source))
  if (condition.event === 'appointment') return facts.appointments.items.some(row => row.id === condition.target && row.status === 'completed' && !!row.outcome && facts.validSource(row.source) && facts.validSource(row.outcome.source))
  if (condition.event === 'clue') return facts.journal.clues.some(row => row.id === condition.target && row.status === 'confirmed' && facts.validSource(row.source))
  return true
}
