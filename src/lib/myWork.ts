/* What one salesperson has to do next (the My Work screen). */
import { activities, activityBucket, dealQuietDays, isOwn, leads } from './crm'
import { isOpenStage } from './stages'
import type { Data, Deal } from './types'
import { addDays, today } from './util'

const hasNext = (d: Data, kind: 'lead' | 'deal', id: string) => activities(d).some(a => a.status === 'Open' && a.related.kind === kind && a.related.id === id)
/** Why an open deal needs attention; none when it is on time and has a next step. */
export function chaseWhy(d: Data, deal: Deal, on = today()): { text: string; n?: number }[] {
  if (!isOpenStage(deal.stage)) return []
  const quiet = dealQuietDays(d, deal, on)
  return [...(deal.expectedClose < on ? [{ text: 'Past its close date' }] : []), ...(quiet > 0 ? [{ text: 'Inactive for {n} days', n: quiet }] : []), ...(hasNext(d, 'deal', deal.id) ? [] : [{ text: 'No next step booked' }])]
}
export function myWork(d: Data, u: { id: string; name: string }, on = today()) {
  const acts = activities(d).filter(a => a.status === 'Open' && isOwn(a, u)).sort((a, b) => a.due.localeCompare(b.due) || (a.time ?? '99').localeCompare(b.time ?? '99'))
  const mine = d.deals.filter(x => isOwn(x, u) || !!x.members?.includes(u.id)), quoted = new Set(mine.map(x => x.quoteId).filter(Boolean))
  return {
    overdue: acts.filter(a => activityBucket(a, on) === 'Overdue'), today: acts.filter(a => activityBucket(a, on) === 'Today'),
    week: acts.filter(a => a.due > on && a.due <= addDays(on, 7)),
    leads: leads(d).filter(l => l.status !== 'Converted' && l.status !== 'Unqualified' && isOwn(l, u) && !hasNext(d, 'lead', l.id)).sort((a, b) => a.created.localeCompare(b.created)),
    deals: mine.filter(x => chaseWhy(d, x, on).length > 0).sort((a, b) => a.expectedClose.localeCompare(b.expectedClose)),
    quotes: d.quotations.filter(q => q.status === 'Sent' && (q.madeBy ? q.madeBy === u.id : isOwn(q, u)) || (q.status === 'Sent' && quoted.has(q.id))).sort((a, b) => a.validUntil.localeCompare(b.validUntil)),
  }
}
