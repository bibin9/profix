/* Payment reminders (dunning): overdue invoices are chased in three steps that get firmer each time, a friendly
   reminder, a firm reminder and a final notice. A final notice can put the account on stop, so new orders wait for
   Finance. Ideas follow the dunning levels of ERPNext and Business Central; the code is our own. */
import type { Data, Invoice, Party } from './types'
import { PostingError, invoiceBalance, nextNo } from './engine'
import { audit } from './approvals'
import { addDays, daysBetween, letterDate, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

export type ReminderLevel = 1 | 2 | 3
export type ReminderChannel = 'Email' | 'WhatsApp' | 'Letter'
export const REMINDER_CHANNELS: ReminderChannel[] = ['Email', 'WhatsApp', 'Letter']
/** Each step starts when the oldest unpaid invoice is this many days past due. A step is also reached by the one before it going unanswered. */
export const REMINDER_LEVELS: { level: ReminderLevel; name: string; from: number; tone: string }[] = [
  { level: 1, name: 'Friendly reminder', from: 1, tone: 'A polite nudge: it may simply have been missed.' },
  { level: 2, name: 'Firm reminder', from: 30, tone: 'Asks for payment within 7 days and a call if there is a problem.' },
  { level: 3, name: 'Final notice', from: 60, tone: 'Last letter before the account is put on stop and new orders are held.' },
]
/** Days to wait after one reminder before the next. */
export const REMINDER_GAP = 7
export const levelName = (l: ReminderLevel) => REMINDER_LEVELS[l - 1].name

export interface Reminder {
  id: string; no: string; date: string; customerId: string; level: ReminderLevel; channel: ReminderChannel
  invoiceIds: string[]; amount: number; by: string; stop?: boolean
}

export interface DunningRow {
  customer: Party; invoices: { inv: Invoice; days: number; balance: number }[]; amount: number; oldest: number
  last?: Reminder; sent: number; next: ReminderLevel | null; from: string; due: boolean
}

const levelForDays = (days: number): ReminderLevel => (days >= REMINDER_LEVELS[2].from ? 3 : days >= REMINDER_LEVELS[1].from ? 2 : 1)

/** Every customer with overdue invoices, where they are in the reminder steps, and whether the next reminder can go today. */
export function dunning(d: Data, on = today()): DunningRow[] {
  return d.customers.filter(c => !c.internal).map(c => {
    const invoices = d.invoices.filter(i => i.customerId === c.id && i.dueDate < on && invoiceBalance(i) > 0.005)
      .map(inv => ({ inv, days: daysBetween(inv.dueDate, on), balance: invoiceBalance(inv) })).sort((a, b) => b.days - a.days)
    const ids = new Set(invoices.map(x => x.inv.id))
    // only reminders about invoices still unpaid count: once those are paid, the steps start again
    const mine = (d.reminders ?? []).filter(r => r.customerId === c.id && r.invoiceIds.some(id => ids.has(id))).sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
    const last = mine[mine.length - 1]
    const oldest = invoices[0]?.days ?? 0
    const next: ReminderLevel | null = !invoices.length || (last && last.level >= 3) ? null : Math.min(3, Math.max(levelForDays(oldest), (last?.level ?? 0) + 1)) as ReminderLevel
    const from = last ? addDays(last.date, REMINDER_GAP) : on
    return { customer: c, invoices, amount: round2(invoices.reduce((s, x) => s + x.balance, 0)), oldest, last, sent: mine.length, next, from, due: next !== null && from <= on }
  }).filter(r => r.invoices.length || r.customer.onStop).sort((a, b) => Number(b.due) - Number(a.due) || b.oldest - a.oldest)
}

const money = (n: number) => 'AED ' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** The reminder as the customer will read it. */
export function reminderText(d: Data, customerId: string, level: ReminderLevel, invoices: { inv: Invoice; days: number; balance: number }[], on = today()) {
  const c = d.customers.find(x => x.id === customerId)
  const total = round2(invoices.reduce((s, x) => s + x.balance, 0))
  const list = invoices.map(x => `  ${x.inv.no}, due ${letterDate(x.inv.dueDate)}, ${x.days} ${x.days === 1 ? 'day' : 'days'} late: ${money(x.balance)}`)
  const payBy = letterDate(addDays(on, 7))
  const subject = level === 1 ? `Friendly reminder: ${money(total)} past due · ${d.company.name}`
    : level === 2 ? `Second reminder: ${money(total)} overdue · please pay by ${payBy}`
    : `Final notice: ${money(total)} overdue · ${d.company.name}`
  const open = level === 1
    ? ['We hope all is well. Our records show the invoices below are now past their due date. It may simply have been missed, so this is a friendly reminder.']
    : level === 2
    ? ['We wrote to you earlier about the invoices below, which are still unpaid.', `Please arrange payment by ${payBy}. If there is a problem with any invoice, call us so we can sort it out.`]
    : ['Despite our earlier reminders, the invoices below are still unpaid.', `Unless we receive payment by ${payBy}, we will put your account on stop: new orders will be held until the balance is cleared.`]
  const body = [`Dear ${c?.contact || 'Sir or Madam'},`, '', ...open, '', ...list, `  Total due: ${money(total)}`, '',
    'Bank transfer details are on each invoice. If you have already paid, please send us the payment advice and accept our thanks.', '',
    `Accounts team, ${d.company.name}`, d.company.phone].join('\n')
  const phone = (c?.phone ?? '').replace(/\D/g, '')
  return {
    subject, body, total,
    mailto: `mailto:${encodeURIComponent(c?.email ?? '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
    whatsapp: `https://wa.me/${phone}?text=${encodeURIComponent(subject + '\n\n' + body)}`,
  }
}

/** Record that the next reminder went to a customer. A final notice can also put the account on stop. */
export function sendReminder(d: Data, customerId: string, o: { channel: ReminderChannel; stop?: boolean; on?: string }, by: string): Reminder {
  const on = o.on ?? today()
  const row = dunning(d, on).find(r => r.customer.id === customerId) ?? fail('Nothing is overdue for this customer.')
  if (!row.invoices.length) fail(`Nothing is overdue for ${row.customer.name}.`)
  if (!row.next) return fail(`The final notice has already gone to ${row.customer.name}. Call them, or pass the account to collections.`)
  if (!row.due) fail(`The last reminder went on ${row.last!.date}. Wait until ${row.from} before sending the next one.`)
  if (o.stop && row.next !== 3) fail('Only a final notice can put an account on stop.')
  const r: Reminder = { id: uid('rem'), no: nextNo(d, 'REM'), date: on, customerId, level: row.next, channel: o.channel, invoiceIds: row.invoices.map(x => x.inv.id), amount: row.amount, by, stop: o.stop || undefined }
  ;(d.reminders ??= []).push(r)
  audit(d, by, customerId, row.customer.code, `${levelName(r.level)} sent`, `${r.no} by ${o.channel}, ${money(r.amount)} overdue`)
  if (o.stop) {
    const c = d.customers.find(x => x.id === customerId)!
    c.onStop = true
    audit(d, by, customerId, c.code, 'Account put on stop', `Final notice ${r.no}: new orders wait for Finance`)
  }
  return r
}

/** Send every reminder that is due today by one channel. Accounts are never put on stop in bulk. */
export function sendAllDue(d: Data, channel: ReminderChannel, by: string, on = today()) {
  return dunning(d, on).filter(r => r.due).map(r => sendReminder(d, r.customer.id, { channel, on }, by))
}

export function liftStop(d: Data, customerId: string, by: string) {
  const c = d.customers.find(x => x.id === customerId) ?? fail('Customer not found.')
  if (!c.onStop) fail(`${c.name} is not on stop.`)
  c.onStop = undefined
  audit(d, by, c.id, c.code, 'Stop lifted', 'New orders go through as normal')
}

/** Seed: the longest-overdue customer had a friendly and a firm reminder and is due a final notice; the next one had a
    friendly reminder four days ago and must wait; anyone else overdue is due a friendly reminder. */
export function seedReminders(d: Data, T: string) {
  const at = (customerId: string, level: ReminderLevel, days: number, channel: ReminderChannel, by: string) => {
    const on = addDays(T, -days)
    const inv = d.invoices.filter(i => i.customerId === customerId && i.dueDate < on && invoiceBalance(i) > 0.005)
    if (!inv.length) return
    ;(d.reminders ??= []).push({ id: uid('rem'), no: nextNo(d, 'REM'), date: on, customerId, level, channel, invoiceIds: inv.map(i => i.id), amount: round2(inv.reduce((s, i) => s + invoiceBalance(i), 0)), by })
  }
  const rows = dunning(d, T).filter(r => r.invoices.length).sort((a, b) => b.oldest - a.oldest)
  const first = rows.find(r => r.oldest >= 40), second = rows.find(r => r !== first && r.oldest >= 10)
  if (first) { at(first.customer.id, 1, 25, 'Email', 'u2'); at(first.customer.id, 2, 9, 'Email', 'u2') }
  if (second) at(second.customer.id, 1, 4, 'WhatsApp', 'u2')
}
