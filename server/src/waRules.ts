/* WhatsApp PR 1 (22 Dec): the plain rules behind WhatsApp on the server, with no database in them, so the screens' own
   copy (src/lib/waConnection.ts) can be checked against them in a test.
   - Phone numbers: WhatsApp wants the international form (digits, country code first). A UAE landline has no WhatsApp.
   - Meta's basic rules for a message template, checked before it is submitted, each refused with a plain reason.
   - The starter templates an Owner can add in one step (drafts), in English and Arabic, worded as the demo's templates. */

/** A number in the international form WhatsApp wants (digits only, country code first, no + or leading zeros); UAE
 *  numbers may be written the local way (050…). Empty when it cannot be a phone number. The same rule as the demo's. */
export function waNumber(raw?: string | null, cc = '971'): string {
  let s = (raw ?? '').replace(/[^\d+]/g, '')
  if (!s) return ''
  if (s.startsWith('+')) s = s.slice(1)
  else if (s.startsWith('00')) s = s.slice(2)
  else if (s.startsWith('0')) s = cc + s.slice(1)
  else if (s.length <= 9) s = cc + s
  s = s.replace(/\D/g, '')
  return /^[1-9]\d{7,14}$/.test(s) ? s : ''
}
/** A UAE number that is not a mobile (05x): a landline has no WhatsApp. */
export const isUaeLandline = (n: string) => { const d = waNumber(n); return d.startsWith('971') && !/^9715\d{8}$/.test(d) }
/** Why a number cannot take WhatsApp messages, or '' when it can. */
export function mobileProblem(raw?: string | null): string {
  const n = waNumber(raw)
  if (!(raw ?? '').trim()) return 'Enter the mobile number they use for WhatsApp.'
  if (!n) return 'That is not a phone number. Use the country code, for example +971 50 123 4567.'
  if (isUaeLandline(n)) return 'That is a landline, so it has no WhatsApp. Use a mobile number (05…).'
  return ''
}
/** +971 50 123 4567 style, for showing. */
export function showNumber(n: string): string {
  const d = waNumber(n)
  if (!d) return n
  if (d.startsWith('971') && d.length === 12) return `+971 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8)}`
  // a UAE landline: one area digit, then seven
  if (d.startsWith('971') && d.length === 11) return `+971 ${d.slice(3, 4)} ${d.slice(4, 7)} ${d.slice(7)}`
  return `+${d}`
}

export const WA_KINDS = ['invoice', 'quotation', 'receipt', 'statement', 'reminder_before', 'reminder_due', 'reminder_overdue'] as const
export type WaKind = typeof WA_KINDS[number]
export const WA_KIND_LABEL: Record<WaKind, string> = {
  invoice: 'Invoice', quotation: 'Quotation', receipt: 'Payment receipt', statement: 'Statement of account',
  reminder_before: 'Reminder before the due date', reminder_due: 'Reminder on the due date', reminder_overdue: 'Reminder when overdue',
}
/** What a placeholder can be filled with, from the document. */
export const WA_VALUES = ['contact', 'customer', 'company', 'docNo', 'date', 'amount', 'dueDate', 'balance', 'validUntil', 'from', 'to', 'daysOverdue'] as const
export type WaValue = typeof WA_VALUES[number]
export const WA_VALUE_LABEL: Record<WaValue, string> = {
  contact: 'Contact name', customer: 'Customer name', company: 'Your company', docNo: 'Document number', date: 'Document date', amount: 'Amount',
  dueDate: 'Due date', balance: 'Balance due', validUntil: 'Valid until', from: 'Period from', to: 'Period to', daysOverdue: 'Days overdue',
}

/** Meta's limit on a template's body. */
export const BODY_MAX = 1024
export const NAME_MAX = 512

/** The placeholder numbers in a body, in the order they appear ({{1}} twice counts twice). */
export const placeholders = (body: string) => [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map(m => Number(m[1]))
/** How many values a body needs: the highest placeholder number, when they run 1, 2, 3… */
export const placeholderCount = (body: string) => new Set(placeholders(body)).size

/** Meta's basic rules for a template, each broken one as a plain reason, in the order they are worth fixing. Empty when
 *  the template can be submitted. */
export function templateProblems(t: { name: string; language: string; body: string; vars: readonly string[] }): string[] {
  const out: string[] = []
  const name = t.name ?? ''
  if (!name.trim()) out.push('Give the template a name.')
  else if (!/^[a-z0-9_]+$/.test(name)) out.push('The name can have only small letters (a to z), digits and underscores, for example invoice_issued.')
  else if (name.length > NAME_MAX) out.push(`The name can be at most ${NAME_MAX} characters.`)
  if (t.language !== 'en' && t.language !== 'ar') out.push('Choose English or Arabic.')
  const body = t.body ?? ''
  const trimmed = body.trim()
  if (!trimmed) { out.push('Write the message.'); return out }
  if (body.length > BODY_MAX) out.push(`The message is ${body.length} characters; Meta allows at most ${BODY_MAX}.`)
  // a brace pair that is not exactly {{ and a number }} (such as {{name}} or {1}) is not a placeholder Meta knows
  const stray = trimmed.replace(/\{\{\s*\d+\s*\}\}/g, '')
  if (/\{\{|\}\}/.test(stray)) out.push('A placeholder is written {{1}}, {{2}} and so on: two braces, a number, two braces.')
  else if (/\{\{\s+\d+|\d+\s+\}\}/.test(trimmed)) out.push('Write placeholders with no spaces inside the braces, as {{1}}.')
  const seen = placeholders(trimmed)
  const distinct = [...new Set(seen)]
  if (distinct.length) {
    const gaps = distinct.some((n, i) => n !== i + 1)
    if (gaps) out.push(`Placeholders must run {{1}}, {{2}}, {{3}} in order with none missing. This message has ${distinct.map(n => `{{${n}}}`).join(', ')}.`)
    if (/^\{\{\s*\d+\s*\}\}/.test(trimmed)) out.push('The message cannot start with a placeholder. Put a word first, for example Dear {{1}}.')
    if (/\{\{\s*\d+\s*\}\}$/.test(trimmed)) out.push('The message cannot end with a placeholder. Finish it with a word or a full stop.')
  }
  const need = distinct.length
  const vars = t.vars ?? []
  if (vars.length !== need) out.push(need === 1 ? 'Choose what fills the placeholder.' : `Choose what fills each of the ${need} placeholders.`)
  else if (vars.some(v => !(WA_VALUES as readonly string[]).includes(v))) out.push('Choose what fills each placeholder from the list.')
  return out
}

/** The body with each placeholder filled from the values (a missing value leaves the placeholder as it is). */
export function fillBody(body: string, vars: readonly string[], values: Partial<Record<string, string>>): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (m, n) => values[vars[Number(n) - 1] ?? ''] ?? m)
}

/** Values for a test message: the customer's and the company's real names, sample figures for the rest. */
export function sampleValues(o: { customer: string; contact: string; company: string; today: string }): Record<WaValue, string> {
  return {
    contact: o.contact || o.customer, customer: o.customer, company: o.company, docNo: 'TEST-0001', date: o.today, amount: 'AED 1,050.00',
    dueDate: o.today, balance: 'AED 1,050.00', validUntil: o.today, from: `${o.today.slice(0, 8)}01`, to: o.today, daysOverdue: '7',
  }
}

export interface Starter { name: string; language: 'en' | 'ar'; kind: WaKind; body: string; vars: WaValue[] }
/** The starter set: one template for each kind, in English and Arabic. They are added as drafts: the Owner approves each
 *  before it is submitted to Meta. The wording follows the demo's templates (src/lib/whatsapp.ts) where they fit. */
export const STARTERS: Starter[] = [
  { name: 'invoice_issued', language: 'en', kind: 'invoice', vars: ['contact', 'docNo', 'date', 'amount', 'dueDate', 'company'],
    body: 'Dear {{1}}, please find tax invoice {{2}} dated {{3}} for {{4}}, due on {{5}}. Thank you for your business with {{6}}.' },
  { name: 'invoice_issued', language: 'ar', kind: 'invoice', vars: ['contact', 'docNo', 'date', 'amount', 'dueDate', 'company'],
    body: 'عزيزي {{1}}، مرفق الفاتورة الضريبية رقم {{2}} بتاريخ {{3}} بمبلغ {{4}}، تستحق في {{5}}. شكراً لتعاملكم مع {{6}}.' },
  { name: 'quotation_sent', language: 'en', kind: 'quotation', vars: ['contact', 'docNo', 'amount', 'validUntil', 'company'],
    body: 'Dear {{1}}, thank you for your enquiry. Please find our quotation {{2}} for {{3}}, valid until {{4}}. Reply here to confirm the order. Regards, {{5}}.' },
  { name: 'quotation_sent', language: 'ar', kind: 'quotation', vars: ['contact', 'docNo', 'amount', 'validUntil', 'company'],
    body: 'عزيزي {{1}}، شكراً لاستفساركم. مرفق عرض السعر رقم {{2}} بمبلغ {{3}}، صالح حتى {{4}}. يرجى الرد هنا لتأكيد الطلب. مع التحية، {{5}}.' },
  { name: 'payment_receipt', language: 'en', kind: 'receipt', vars: ['contact', 'amount', 'date', 'docNo', 'company'],
    body: 'Dear {{1}}, thank you for your payment of {{2}} received on {{3}}. Your receipt number is {{4}}. Regards, {{5}}.' },
  { name: 'payment_receipt', language: 'ar', kind: 'receipt', vars: ['contact', 'amount', 'date', 'docNo', 'company'],
    body: 'عزيزي {{1}}، شكراً لدفعتكم بمبلغ {{2}} المستلمة في {{3}}. رقم الإيصال {{4}}. مع التحية، {{5}}.' },
  { name: 'statement_of_account', language: 'en', kind: 'statement', vars: ['contact', 'company', 'from', 'to', 'balance'],
    body: 'Dear {{1}}, please find your statement of account with {{2}} from {{3}} to {{4}}. Balance due: {{5}}. Please let us know if anything does not match your records.' },
  { name: 'statement_of_account', language: 'ar', kind: 'statement', vars: ['contact', 'company', 'from', 'to', 'balance'],
    body: 'عزيزي {{1}}، مرفق كشف حسابكم لدى {{2}} من {{3}} إلى {{4}}. الرصيد المستحق: {{5}}. يرجى إبلاغنا إذا كان هناك ما لا يطابق سجلاتكم.' },
  { name: 'payment_reminder_before_due', language: 'en', kind: 'reminder_before', vars: ['contact', 'company', 'docNo', 'amount', 'dueDate'],
    body: 'Dear {{1}}, a friendly reminder from {{2}}: invoice {{3}} for {{4}} is due on {{5}}. If you have already paid, please ignore this message.' },
  { name: 'payment_reminder_before_due', language: 'ar', kind: 'reminder_before', vars: ['contact', 'company', 'docNo', 'amount', 'dueDate'],
    body: 'عزيزي {{1}}، تذكير ودي من {{2}}: الفاتورة رقم {{3}} بمبلغ {{4}} تستحق في {{5}}. إذا كنتم قد دفعتم بالفعل، يرجى تجاهل هذه الرسالة.' },
  { name: 'payment_reminder_due_today', language: 'en', kind: 'reminder_due', vars: ['contact', 'docNo', 'amount', 'company', 'dueDate'],
    body: 'Dear {{1}}, invoice {{2}} for {{3}} from {{4}} is due today, {{5}}. If you have already paid, please send us the payment advice. Thank you.' },
  { name: 'payment_reminder_due_today', language: 'ar', kind: 'reminder_due', vars: ['contact', 'docNo', 'amount', 'company', 'dueDate'],
    body: 'عزيزي {{1}}، الفاتورة رقم {{2}} بمبلغ {{3}} من {{4}} تستحق اليوم، {{5}}. إذا كنتم قد دفعتم بالفعل، يرجى إرسال إشعار الدفع إلينا. شكراً لكم.' },
  { name: 'payment_reminder_overdue', language: 'en', kind: 'reminder_overdue', vars: ['contact', 'balance', 'docNo', 'daysOverdue', 'company'],
    body: 'Dear {{1}}, {{2}} on invoice {{3}} is {{4}} days overdue. Please arrange payment, or call {{5}} if there is a problem with the invoice. Thank you.' },
  { name: 'payment_reminder_overdue', language: 'ar', kind: 'reminder_overdue', vars: ['contact', 'balance', 'docNo', 'daysOverdue', 'company'],
    body: 'عزيزي {{1}}، المبلغ {{2}} على الفاتورة رقم {{3}} متأخر {{4}} يوماً. يرجى ترتيب الدفع، أو الاتصال بـ {{5}} إذا كانت هناك مشكلة في الفاتورة. شكراً لكم.' },
]

/** Words that make a utility template read as an advert. Meta moves such a template to marketing or rejects it; the
 *  test connection rejects it with this reason, so the screens can show a rejection without a real provider. */
export const PROMO_WORDS = /\b(offer|offers|discount|discounts|promo|promotion|coupon|free gift)\b|خصم|كوبون/i

/** How a person recorded an opt-in or opt-out. A STOP reply is recorded by PROfix itself. */
export const OPT_HOW = ['In person', 'Phone call', 'Email', 'Signed form', 'WhatsApp message', 'Website form'] as const
export const STOP_HOW = 'Replied STOP on WhatsApp'
/** A reply that means "stop sending me messages", in English or Arabic. */
export const isStopReply = (text: string) => /^(stop|unsubscribe|stop all|cancel|end|quit|إيقاف|توقف|الغاء|إلغاء)$/i.test(text.trim().replace(/[.!\s]+$/, ''))
