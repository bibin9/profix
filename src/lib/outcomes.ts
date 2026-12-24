/* What may come of a call, meeting, visit or task, and the follow-up each one books (CRM stage 2e, CRM-04.05). The company
   keeps its own list under CRM Settings; until it does, these are used (the server has the same list, crmAccess.ts). */
import { PostingError } from './engine'
import type { ActivityType } from './crm'
import type { Data } from './types'
import { addDays, uid } from './util'

export interface Outcome { id: string; label: string; /** the follow-up it books; none when null */ next: ActivityType | null; days: number; subject: string; active: boolean }
export const DEFAULT_OUTCOMES: Outcome[] = [
  { id: 'interested', label: 'Interested', next: 'Call', days: 3, subject: 'Follow up', active: true },
  { id: 'wants-quote', label: 'Asked for a quotation', next: 'Task', days: 1, subject: 'Send the quotation', active: true },
  { id: 'no-answer', label: 'No answer', next: 'Call', days: 1, subject: 'Call again', active: true },
  { id: 'later', label: 'Asked to call back later', next: 'Call', days: 7, subject: 'Call back', active: true },
  { id: 'not-interested', label: 'Not interested', next: null, days: 0, subject: '', active: true },
]
export const allOutcomes = (d: Data): Outcome[] => d.crmSetup?.outcomes ?? DEFAULT_OUTCOMES
/** Those that can be picked now, in the company's order. */
export const outcomesOf = (d: Data): Outcome[] => allOutcomes(d).filter(o => o.active)
export interface FollowUp { type: ActivityType; subject: string; due: string }
/** The follow-up an outcome books, counted from the day it is noted. */
export const followOf = (o: Outcome | undefined, on: string): FollowUp | null => (o?.next ? { type: o.next, subject: o.subject, due: addDays(on, o.days) } : null)
/** The outcome as it is kept on the activity: the picked one, then the note. */
export const outcomeText = (o: Outcome | undefined, note: string) => [o?.label, note.trim()].filter(Boolean).join(': ')
export function outcomesProblem(list: readonly Outcome[]): string | null {
  const labels = list.map(o => o.label.trim().toLowerCase())
  if (labels.some(l => !l)) return 'Name every outcome.'
  if (new Set(labels).size !== labels.length) return 'Give each outcome its own name.'
  if (list.some(o => o.next && !o.subject.trim())) return 'Say what each follow-up is about.'
  if (list.some(o => !Number.isInteger(o.days) || o.days < 0 || o.days > 365)) return 'Enter 0 to 365 days.'
  return null
}
/** Demo: keep the list. (The server has its own route.) */
export function saveOutcomes(setup: { outcomes?: Outcome[] }, list: Outcome[]) {
  const bad = outcomesProblem(list); if (bad) throw new PostingError(bad)
  setup.outcomes = list.map(o => ({ ...o, id: o.id || uid('out'), label: o.label.trim(), ...(o.next ? { subject: o.subject.trim() } : { days: 0, subject: '' }) }))
}
