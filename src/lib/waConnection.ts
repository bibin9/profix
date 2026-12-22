/* WhatsApp PR 1 (22 Dec), the server version's screens: the words and colours for each status, and the screens' own copy
   of the server's rules (server/src/waRules.ts), so a template's problems show while it is typed and a number is checked
   before it is sent. tests/whatsapp-connection.test.ts checks the two copies give the same answers.
   The browser demo's WhatsApp (src/lib/whatsapp.ts) is a separate thing and is left as it is. */

import { getLang, t } from './i18n'
import { WA_STATUS_AR } from './i18n-waconn'

export type WaMsgStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed'
export type WaMetaStatus = 'not_submitted' | 'pending' | 'approved' | 'rejected'
export type WaOptState = 'none' | 'in' | 'out'
export type Tone = 'neutral' | 'teal' | 'amber' | 'red' | 'blue' | 'green' | 'navy'

export const MSG_LABEL: Record<WaMsgStatus, string> = { queued: 'Queued', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed' }
const MSG_TONE: Record<WaMsgStatus, Tone> = { queued: 'amber', sent: 'blue', delivered: 'teal', read: 'green', failed: 'red' }
export const msgTone = (s: string | null | undefined): Tone => (s && MSG_TONE[s as WaMsgStatus]) || 'neutral'
/** "Delivered (test)": a message the test connection took never left PROfix, and says so. */
export const msgLabel = (m: { status: WaMsgStatus; test: boolean }) => `${MSG_LABEL[m.status]}${m.test ? ' (test)' : ''}`
/** A message can still change while it is queued, sent or delivered; read and failed are final. */
export const msgOpen = (s: string) => s === 'queued' || s === 'sent' || s === 'delivered'

export const META_LABEL: Record<WaMetaStatus, string> = { not_submitted: 'Not submitted to Meta', pending: 'Waiting for Meta', approved: 'Approved by Meta', rejected: 'Rejected by Meta' }
const META_TONE: Record<WaMetaStatus, Tone> = { not_submitted: 'neutral', pending: 'amber', approved: 'green', rejected: 'red' }
export const metaTone = (s: string | null | undefined): Tone => (s && META_TONE[s as WaMetaStatus]) || 'neutral'
/** The PROfix side of a template: a draft until the Owner approves it. */
export const approvalLabel = (t: { approvedAt: string | null }) => (t.approvedAt ? 'Approved by the Owner' : 'Draft')
export const approvalTone = (t: { approvedAt: string | null }): Tone => (t.approvedAt ? 'green' : 'neutral')
/** Where a template stands, in one line, and what comes next. */
export function templateStage(t: { approvedAt: string | null; metaStatus: WaMetaStatus; problems: string[] }): string {
  if (t.metaStatus === 'approved' && t.approvedAt) return 'Ready to use: approved by the Owner and by Meta.'
  if (t.metaStatus === 'rejected') return 'Meta rejected it. Change it, and it goes back to draft for the Owner to approve again.'
  if (t.metaStatus === 'pending') return 'With Meta for review. Check its status to see Meta\'s answer.'
  if (t.approvedAt) return 'Approved by the Owner. Submit it to Meta next.'
  if (t.problems.length) return 'Draft. Fix the problems below before the Owner can approve it.'
  return 'Draft. The Owner approves it before it goes to Meta.'
}

/** A message's status in the screen's language ("Read" alone means a button elsewhere, so it has its own Arabic here). */
export const waStatusText = (label: string) => (getLang() === 'ar' && WA_STATUS_AR[label]) || t(label)

/** How a person recorded an opt-in or opt-out (the server's OPT_HOW). */
export const OPT_HOW = ['In person', 'Phone call', 'Email', 'Signed form', 'WhatsApp message', 'Website form']
export const OPT_LABEL: Record<WaOptState, string> = { none: 'Not asked yet', in: 'Opted in', out: 'Opted out' }
const OPT_TONE: Record<WaOptState, Tone> = { none: 'neutral', in: 'green', out: 'red' }
export const optTone = (s: string | null | undefined): Tone => (s && OPT_TONE[s as WaOptState]) || 'neutral'

/* ---------------- the same rules as the server ---------------- */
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
export const isUaeLandline = (n: string) => { const d = waNumber(n); return d.startsWith('971') && !/^9715\d{8}$/.test(d) }
export function mobileProblem(raw?: string | null): string {
  const n = waNumber(raw)
  if (!(raw ?? '').trim()) return 'Enter the mobile number they use for WhatsApp.'
  if (!n) return 'That is not a phone number. Use the country code, for example +971 50 123 4567.'
  if (isUaeLandline(n)) return 'That is a landline, so it has no WhatsApp. Use a mobile number (05…).'
  return ''
}
export function showNumber(n: string): string {
  const d = waNumber(n)
  if (!d) return n
  if (d.startsWith('971') && d.length === 12) return `+971 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8)}`
  if (d.startsWith('971') && d.length === 11) return `+971 ${d.slice(3, 4)} ${d.slice(4, 7)} ${d.slice(7)}`
  return `+${d}`
}

export const BODY_MAX = 1024
export const NAME_MAX = 512
export const WA_VALUE_IDS = ['contact', 'customer', 'company', 'docNo', 'date', 'amount', 'dueDate', 'balance', 'validUntil', 'from', 'to', 'daysOverdue'] as const
export const placeholders = (body: string) => [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map(m => Number(m[1]))
/** How many values a body needs (one for each different placeholder). */
export const placeholderCount = (body: string) => new Set(placeholders(body)).size
/** Meta's basic rules, each broken one as a plain reason; the same answers as the server's templateProblems(). */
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
  const stray = trimmed.replace(/\{\{\s*\d+\s*\}\}/g, '')
  if (/\{\{|\}\}/.test(stray)) out.push('A placeholder is written {{1}}, {{2}} and so on: two braces, a number, two braces.')
  else if (/\{\{\s+\d+|\d+\s+\}\}/.test(trimmed)) out.push('Write placeholders with no spaces inside the braces, as {{1}}.')
  const distinct = [...new Set(placeholders(trimmed))]
  if (distinct.length) {
    if (distinct.some((n, i) => n !== i + 1)) out.push(`Placeholders must run {{1}}, {{2}}, {{3}} in order with none missing. This message has ${distinct.map(n => `{{${n}}}`).join(', ')}.`)
    if (/^\{\{\s*\d+\s*\}\}/.test(trimmed)) out.push('The message cannot start with a placeholder. Put a word first, for example Dear {{1}}.')
    if (/\{\{\s*\d+\s*\}\}$/.test(trimmed)) out.push('The message cannot end with a placeholder. Finish it with a word or a full stop.')
  }
  const need = distinct.length
  const vars = t.vars ?? []
  if (vars.length !== need) out.push(need === 1 ? 'Choose what fills the placeholder.' : `Choose what fills each of the ${need} placeholders.`)
  else if (vars.some(v => !(WA_VALUE_IDS as readonly string[]).includes(v))) out.push('Choose what fills each placeholder from the list.')
  return out
}
/** The list of what fills each placeholder, kept as long as the body needs: new ones are blank, extra ones dropped. */
export const fitVars = (body: string, vars: readonly string[]) => Array.from({ length: placeholderCount(body) }, (_, i) => vars[i] ?? '')
/** The body with each placeholder shown as what fills it, for a preview: Dear [Contact name], … */
export function previewBody(body: string, vars: readonly string[], label: (v: string) => string): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (m, n) => { const v = vars[Number(n) - 1]; return v ? `[${label(v)}]` : m })
}
