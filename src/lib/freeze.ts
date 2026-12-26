/* Customers frozen for not paying (client, 26 Dec). A customer with an invoice still unpaid a set number of days after its
   due date is frozen by itself: no new sale until an administrator or Finance unlocks them, or they pay. The days are a
   company setting (Settings › Sales & Stock Controls), and a customer can have a number of their own. Finance can also
   freeze one by hand. On the server the answer comes with the customer (server/src/freeze.ts), worked out over every
   branch; the demo works it out here from its own invoices, by the same rules. */
import type { Data, Party } from './types'
import { PostingError, invoiceBalance } from './engine'
import { controlsOf } from './trade'
import { audit } from './approvals'
import { addDays, daysBetween, fmtAED, fmtDate, round2, today } from './util'
import { tf } from './i18n'

export interface Freeze {
  /** days past due after which they are frozen; 0 = never */ after: number
  manual?: { reason: string; by?: string; on: string }
  late?: { days: number; count: number; amount: number; docNo: string }
  /** unlocked up to and including this day */ until?: string; unlockedBy?: string; unlockReason?: string
  ask?: { byId: string; by?: string; on: string; reason: string }
}
const fail = (m: string): never => { throw new PostingError(m) }

/** Days past due before a customer is frozen, until the company chooses its own number (client, 26 Dec). */
export const FREEZE_DEFAULT = 60
export const companyFreezeDays = (d: Data) => controlsOf(d).freezeAfter ?? FREEZE_DEFAULT

/** The company's days, then the customer's own where they have any. */
export const freezeDaysOf = (d: Data, c: Party) => c.freezeDays ?? companyFreezeDays(d)

export function freezeOf(d: Data, id: string): Freeze {
  const c = d.customers.find(x => x.id === id)
  if (!c) return { after: 0 }
  if (c.freeze) return c.freeze
  const now = today(), after = freezeDaysOf(d, c), name = (u: string) => d.users.find(x => x.id === u)?.name
  const old = after > 0 ? d.invoices.filter(i => i.customerId === id && invoiceBalance(i) > 0.005 && daysBetween(i.dueDate, now) >= after).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.no.localeCompare(b.no)) : []
  const free = c.unlocked && c.unlocked.until >= now ? c.unlocked : undefined
  return { after,
    ...(c.frozen ? { manual: { reason: c.frozen.reason, by: name(c.frozen.by), on: c.frozen.on } } : {}),
    ...(old.length ? { late: { days: daysBetween(old[0]!.dueDate, now), count: old.length, amount: round2(old.reduce((s, i) => s + invoiceBalance(i), 0)), docNo: old[0]!.no } } : {}),
    ...(free ? { until: free.until, unlockedBy: name(free.by), unlockReason: free.reason } : {}),
    ...(c.unlockAsk ? { ask: { byId: c.unlockAsk.by, by: name(c.unlockAsk.by), on: c.unlockAsk.on, reason: c.unlockAsk.reason } } : {}) }
}
export const isFrozen = (f: Freeze) => !!f.manual || (!!f.late && !f.until)
export const frozen = (d: Data, id: string) => isFrozen(freezeOf(d, id))

/** Why they are frozen, in one sentence. */
export const frozenWhy = (f: Freeze) => f.manual ? tf('Frozen by {name} on {date}: {reason}', { name: f.manual.by ?? 'Finance', date: fmtDate(f.manual.on), reason: f.manual.reason })
  : f.late ? tf('{no} is {days} days past its due date. {amt} has been unpaid for {n} days or more.', { no: f.late.docNo, days: f.late.days, amt: fmtAED(f.late.amount), n: f.after }) : ''

/* ---- the demo's own records; the server keeps its own ---- */
export function refuseFrozen(d: Data, c: Party) {
  const f = freezeOf(d, c.id)
  if (isFrozen(f)) fail(`${c.name} is frozen. ${frozenWhy(f)} No new sale can be saved until an administrator or Finance unlocks them.`)
}
const cust = (d: Data, id: string) => d.customers.find(c => c.id === id) ?? fail('Customer not found.')
const why = (reason: string) => (reason.trim().length < 5 ? fail('Give a reason of at least 5 characters.') : reason.trim())
export function freezeCustomer(d: Data, id: string, reason: string, by: string) {
  const c = cust(d, id)
  if (frozen(d, id)) fail(`${c.name} is already frozen.`)
  c.frozen = { reason: why(reason), by, on: today() }; c.unlocked = undefined
  audit(d, by, c.id, c.code, 'Customer frozen', c.frozen.reason)
}
export function unlockCustomer(d: Data, id: string, reason: string, until: string, by: string) {
  const c = cust(d, id)
  if (!frozen(d, id)) fail(`${c.name} is not frozen.`)
  if (until < today() || until > addDays(today(), 365)) fail('Unlock until a day between today and one year from now.')
  c.unlocked = { reason: why(reason), by, until }; c.frozen = undefined; c.unlockAsk = undefined
  audit(d, by, c.id, c.code, 'Customer unlocked', `Until ${until}: ${c.unlocked.reason}`)
}
export function askUnlock(d: Data, id: string, reason: string, by: string) {
  const c = cust(d, id)
  if (!frozen(d, id)) fail(`${c.name} is not frozen.`)
  if (c.unlockAsk) fail('This was already asked for. It is waiting for an administrator or Finance.')
  c.unlockAsk = { reason: why(reason), by, on: today() }
  audit(d, by, c.id, c.code, 'Asked to unlock', c.unlockAsk.reason)
}
export function declineUnlock(d: Data, id: string, reason: string, by: string) {
  const c = cust(d, id)
  if (!c.unlockAsk) fail('This request was already answered.')
  c.unlockAsk = undefined
  audit(d, by, c.id, c.code, 'Unlock declined', why(reason))
}
