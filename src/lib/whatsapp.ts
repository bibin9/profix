/* WhatsApp for customers: invoices, quotations, statements and payment reminders sent on WhatsApp, with message
   templates and a log of every message.
   Two ways to connect:
   - Manual: no account needed. PROfixs fills in the message and opens WhatsApp (the app or WhatsApp Web) on the user's
     own phone number through a click-to-chat link (wa.me). The user presses Send in WhatsApp; PROfixs logs it.
   - Meta WhatsApp Cloud API: the company's WhatsApp Business number sends approved templates straight from PROfixs,
     with the PDF attached, and Meta's status updates (sent, delivered, read, failed) come back to the log.
   The Cloud API adapter shipped here is a demo sandbox that answers inside the browser the way the Graph API does.
   In production the access token stays on the PROfixs server and status updates arrive through Meta's signed webhook.
   Sources: Meta for Developers, WhatsApp Cloud API: Message API and Message Template API (Graph API v25.0). */
import type { Data } from './types'
import { PostingError, invoiceBalance } from './engine'
import { audit } from './approvals'
import { letterDate, today, uid } from './util'
import { docFile } from './fileName'

const fail = (m: string): never => { throw new PostingError(m) }

export const GRAPH_VERSION = 'v25.0'
export const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`

export type WaMode = 'manual' | 'cloud'
export type WaOpenWith = 'app' | 'web'
export interface WaSettings {
  mode: WaMode
  /** The business's own WhatsApp number (shown to customers) and the name on the profile. */
  number: string; profileName: string
  /** Manual: open messages in the WhatsApp app (wa.me) or in WhatsApp Web. */
  openWith: WaOpenWith
  /** Cloud API: phone number id and WhatsApp Business Account id from Meta's App Dashboard, and the last characters of the token. */
  phoneNumberId?: string; wabaId?: string; tokenHint?: string; env?: 'sandbox' | 'live'
  /** Cloud API: attach the document as a PDF (header of the template). */
  attachPdf: boolean
  /** Line added under every manual message. */
  signature: string
  connectedOn: string; connectedBy: string
}

/** 'document': any other paper (order, delivery note, receipt, purchase order, supplier statement, payslip…), sent as a PDF from the person's own WhatsApp. */
export type WaKind = 'invoice' | 'quotation' | 'statement' | 'reminder' | 'test' | 'document'
export const WA_KIND_LABEL: Record<WaKind, string> = { invoice: 'Invoice', quotation: 'Quotation', statement: 'Statement', reminder: 'Payment reminder', test: 'Test message', document: 'Document' }
export type WaTemplateStatus = 'Approved' | 'In review' | 'Rejected'
export interface WaTemplate {
  id: string
  /** Template name as Meta knows it: lower case and underscores. */
  name: string; label: string; kind: WaKind; language: 'en' | 'ar'; category: 'UTILITY' | 'MARKETING'
  /** Body with {{1}}, {{2}} … filled from `vars` in order. */
  body: string; vars: WaVar[]
  /** Sends the document as a PDF header. */
  pdf: boolean
  status: WaTemplateStatus; submittedAt?: number; reason?: string; custom?: boolean
}
/** Values a template can use, filled from the document. */
export const WA_VARS = ['customer', 'contact', 'company', 'docNo', 'date', 'amount', 'dueDate', 'balance', 'validUntil', 'overdue', 'invoices', 'from', 'to', 'payBy'] as const
export type WaVar = typeof WA_VARS[number]
export const WA_VAR_LABEL: Record<WaVar, string> = {
  customer: 'Customer name', contact: 'Contact name', company: 'Your company', docNo: 'Document number', date: 'Document date', amount: 'Amount',
  dueDate: 'Due date', balance: 'Balance due', validUntil: 'Valid until', overdue: 'Overdue amount', invoices: 'Overdue invoices', from: 'Period from', to: 'Period to', payBy: 'Pay by',
}

export type WaStatus = 'Opened in WhatsApp' | 'Sent' | 'Delivered' | 'Read' | 'Failed'
export interface WaMessage {
  id: string; at: string; kind: WaKind; /** 'document': what the paper is called */ label?: string; docId?: string; docNo?: string; customerId?: string; to: string
  via: WaMode; templateId?: string; text: string; attachment?: string
  status: WaStatus; wamid?: string; error?: string; by: string
  /** Time sent, for the sandbox's status updates. */
  sentAt?: number; events: { at: string; status: WaStatus; note?: string }[]
}
export interface WaContact { number: string; optIn: boolean; optInOn?: string; optInBy?: string }
export interface WaLog { id: string; at: string; method: 'POST' | 'GET' | 'WEBHOOK'; path: string; status: number; request?: unknown; response: unknown }

/* ---------------- phone numbers ---------------- */
/** A number in the international form WhatsApp wants (digits only, country code first, no + or leading zeros). UAE numbers may be written locally. */
export function waNumber(raw?: string, cc = '971'): string {
  let s = (raw ?? '').replace(/[^\d+]/g, '')
  if (!s) return ''
  if (s.startsWith('+')) s = s.slice(1)
  else if (s.startsWith('00')) s = s.slice(2)
  else if (s.startsWith('0')) s = cc + s.slice(1)
  else if (s.length <= 9) s = cc + s
  s = s.replace(/\D/g, '')
  return /^[1-9]\d{7,14}$/.test(s) ? s : ''
}
/** +971 50 123 4567 style, for showing. */
export function showNumber(n: string): string {
  const d = waNumber(n)
  if (!d) return n
  if (d.startsWith('971') && d.length === 12) return `+971 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8)}`
  return '+' + d
}
/** A UAE mobile (05x) can have WhatsApp; a landline (04, 02 …) cannot. */
export const isUaeLandline = (n: string) => { const d = waNumber(n); return d.startsWith('971') && !/^9715\d/.test(d) }

/* ---------------- templates ---------------- */
export function defaultTemplates(): WaTemplate[] {
  const t = (id: string, name: string, label: string, kind: WaKind, body: string, vars: WaVar[], pdf: boolean, language: 'en' | 'ar' = 'en'): WaTemplate =>
    ({ id, name, label, kind, language, category: 'UTILITY', body, vars, pdf, status: 'Approved' })
  return [
    t('wt-inv', 'invoice_issued', 'Tax invoice', 'invoice', 'Dear {{1}}, please find tax invoice {{2}} dated {{3}} for {{4}}, due on {{5}}. Thank you for your business. {{6}}', ['contact', 'docNo', 'date', 'amount', 'dueDate', 'company'], true),
    t('wt-inv-ar', 'invoice_issued_ar', 'Tax invoice (Arabic)', 'invoice', 'عزيزي {{1}}، مرفق الفاتورة الضريبية رقم {{2}} بتاريخ {{3}} بمبلغ {{4}}، تستحق في {{5}}. شكراً لتعاملكم معنا. {{6}}', ['contact', 'docNo', 'date', 'amount', 'dueDate', 'company'], true, 'ar'),
    t('wt-quote', 'quotation_sent', 'Quotation', 'quotation', 'Dear {{1}}, thank you for your enquiry. Please find our quotation {{2}} for {{3}}, valid until {{4}}. Reply here to confirm the order. {{5}}', ['contact', 'docNo', 'amount', 'validUntil', 'company'], true),
    t('wt-soa', 'statement_of_account', 'Statement of account', 'statement', 'Dear {{1}}, please find your statement of account with {{2}} from {{3}} to {{4}}. Balance due: {{5}}. Please let us know if anything does not match your records.', ['contact', 'company', 'from', 'to', 'balance'], true),
    t('wt-rem-1', 'payment_reminder_friendly', 'Friendly reminder', 'reminder', 'Dear {{1}}, a friendly reminder from {{2}}: {{3}} is past due on {{4}}. If you have already paid, please send us the payment advice. Thank you.', ['contact', 'company', 'overdue', 'invoices'], false),
    t('wt-rem-2', 'payment_reminder_firm', 'Firm reminder', 'reminder', 'Dear {{1}}, {{3}} is still unpaid on {{4}}. Please arrange payment by {{5}}, or call us if there is a problem with any invoice. {{2}}', ['contact', 'company', 'overdue', 'invoices', 'payBy'], false),
    t('wt-rem-3', 'payment_final_notice', 'Final notice', 'reminder', 'Dear {{1}}, final notice from {{2}}: {{3}} is overdue on {{4}}. Unless we receive payment by {{5}}, new orders will be held until the balance is cleared.', ['contact', 'company', 'overdue', 'invoices', 'payBy'], false),
    t('wt-test', 'hello_world', 'Test message', 'test', 'Hello from {{1}}. This is a test message to check that WhatsApp is connected.', ['company'], false),
  ]
}
export const templatesOf = (d: Data) => d.waTemplates ?? defaultTemplates()
export const templateById = (d: Data, id?: string) => templatesOf(d).find(t => t.id === id)
/** The template to start with for a kind of document (a reminder uses the one for its step). */
export function templateFor(d: Data, kind: WaKind, level?: 1 | 2 | 3): WaTemplate | undefined {
  const all = templatesOf(d).filter(t => t.kind === kind && t.status === 'Approved')
  if (kind === 'reminder' && level) return all.find(t => t.id === `wt-rem-${level}`) ?? all[0]
  return all.find(t => t.language === 'en') ?? all[0]
}
export const varsIn = (body: string) => Math.max(0, ...[...body.matchAll(/\{\{(\d+)\}\}/g)].map(m => Number(m[1])))
export function fillTemplate(t: Pick<WaTemplate, 'body' | 'vars'>, values: Partial<Record<WaVar, string>>): string {
  return t.body.replace(/\{\{(\d+)\}\}/g, (_, n) => values[t.vars[Number(n) - 1]] ?? '').replace(/\s+([.,])/g, '$1').trim()
}

/** Add a template of your own. With the Cloud API it goes to Meta for review first. */
export function addTemplate(d: Data, x: { label: string; kind: WaKind; body: string; vars: WaVar[]; language: 'en' | 'ar'; pdf: boolean; category?: 'UTILITY' | 'MARKETING' }, by: string, now = Date.now()): WaTemplate {
  const label = x.label.trim() || fail('Give the template a name.')
  const name = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || fail('Use letters or numbers in the name.')
  if (templatesOf(d).some(t => t.name === name && t.language === x.language)) fail(`A template called ${name} already exists in this language.`)
  if (!x.body.trim()) fail('Write the message.')
  const n = varsIn(x.body)
  if (n > x.vars.length) fail(`The message uses {{${n}}}: choose what fills each of the ${n} places.`)
  if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*$/.test(x.body)) fail('Meta does not accept a template that starts or ends with a {{ }} value. Add a word before or after it.')
  const cloud = d.whatsapp?.mode === 'cloud'
  const t: WaTemplate = { id: uid('wt'), name, label, kind: x.kind, language: x.language, category: x.category ?? 'UTILITY', body: x.body.trim(), vars: x.vars.slice(0, n), pdf: x.pdf, status: cloud ? 'In review' : 'Approved', submittedAt: cloud ? now : undefined, custom: true }
  d.waTemplates = [...templatesOf(d), t]
  if (cloud) log(d, 'POST', `/${d.whatsapp!.wabaId}/message_templates`, 200, { name, language: x.language, category: t.category, components: [{ type: 'BODY', text: t.body }] }, { id: t.id, status: 'PENDING', category: t.category }, now)
  audit(d, by, t.id, name, 'WhatsApp template added', cloud ? 'Sent to Meta for review' : 'Ready to use')
  return t
}
export function removeTemplate(d: Data, id: string, by: string) {
  const t = templateById(d, id) ?? fail('Template not found.')
  if (!t.custom) fail('The built-in templates cannot be removed.')
  d.waTemplates = templatesOf(d).filter(x => x.id !== id)
  audit(d, by, t.id, t.name, 'WhatsApp template removed')
}

/* ---------------- connection ---------------- */
export interface ConnectInput {
  mode: WaMode; number: string; profileName: string; openWith?: WaOpenWith; signature?: string
  phoneNumberId?: string; wabaId?: string; token?: string; attachPdf?: boolean
}
export function connectWhatsApp(d: Data, x: ConnectInput, by: string, now = Date.now()): WaSettings {
  const number = waNumber(x.number) || fail('Enter your business WhatsApp number with the country code, for example +971 50 123 4567.')
  const profileName = x.profileName.trim() || d.company.name
  let s: WaSettings = { mode: x.mode, number, profileName, openWith: x.openWith ?? 'app', attachPdf: x.attachPdf ?? true, signature: x.signature ?? `${d.company.name}`, connectedOn: today(), connectedBy: by }
  if (x.mode === 'cloud') {
    const pid = (x.phoneNumberId ?? '').trim(), waba = (x.wabaId ?? '').trim(), token = (x.token ?? '').trim()
    if (!/^\d{10,20}$/.test(pid)) fail('Phone number ID: copy it from Meta App Dashboard › WhatsApp › API Setup. It is a long number, not your phone number.')
    if (!/^\d{10,20}$/.test(waba)) fail('WhatsApp Business Account ID: copy it from the same API Setup page.')
    if (!/^EAA[A-Za-z0-9]{20,}$/.test(token)) fail('Access token: paste the permanent token of a system user (it starts with EAA). A temporary token stops working after 24 hours.')
    const sandbox = /^EAAdemo/.test(token)
    if (!sandbox) fail('Only the demo sandbox token (starting EAAdemo) connects from the browser. A live token is kept on the PROfixs server in production, never in the browser.')
    s = { ...s, phoneNumberId: pid, wabaId: waba, tokenHint: '…' + token.slice(-4), env: 'sandbox' }
    log(d, 'GET', `/${pid}?fields=display_phone_number,verified_name,quality_rating`, 200, undefined, { display_phone_number: showNumber(number), verified_name: profileName, quality_rating: 'GREEN', id: pid }, now)
    log(d, 'GET', `/${waba}/message_templates?fields=name,status,language`, 200, undefined, { data: templatesOf(d).map(t => ({ name: t.name, status: t.status === 'Approved' ? 'APPROVED' : 'PENDING', language: t.language })) }, now)
  }
  d.whatsapp = s
  d.waTemplates ??= defaultTemplates()
  audit(d, by, 'whatsapp', 'WhatsApp', x.mode === 'cloud' ? 'Connected to the WhatsApp Cloud API' : 'WhatsApp set up (manual)', showNumber(number))
  return s
}
export function updateWhatsApp(d: Data, patch: Partial<Pick<WaSettings, 'openWith' | 'attachPdf' | 'signature' | 'profileName'>>, by: string) {
  const s = d.whatsapp ?? fail('Set up WhatsApp first.')
  Object.assign(s, patch)
  audit(d, by, 'whatsapp', 'WhatsApp', 'WhatsApp settings changed', Object.keys(patch).join(', '))
}
export function disconnectWhatsApp(d: Data, by: string) {
  const s = d.whatsapp ?? fail('WhatsApp is not set up.')
  d.whatsapp = undefined
  audit(d, by, 'whatsapp', 'WhatsApp', s.mode === 'cloud' ? 'WhatsApp Cloud API disconnected' : 'WhatsApp switched off', 'The message log is kept')
}

/* ---------------- customers ---------------- */
export function contactOf(d: Data, customerId: string): WaContact {
  const saved = d.waContacts?.[customerId]
  if (saved) return saved
  const c = d.customers.find(x => x.id === customerId)
  return { number: waNumber(c?.phone), optIn: false }
}
/** Save a customer's WhatsApp number and whether they agreed to get messages (Meta needs opt-in before a business sends to them). */
export function setContact(d: Data, customerId: string, x: { number: string; optIn: boolean }, by: string) {
  const c = d.customers.find(y => y.id === customerId) ?? fail('Customer not found.')
  const number = x.number.trim() ? waNumber(x.number) || fail(`"${x.number}" is not a WhatsApp number. Use the country code, for example +971 50 123 4567.`) : ''
  const was = contactOf(d, customerId)
  d.waContacts = { ...(d.waContacts ?? {}), [customerId]: { number, optIn: x.optIn, optInOn: x.optIn ? (was.optIn ? was.optInOn : today()) : undefined, optInBy: x.optIn ? (was.optIn ? was.optInBy : by) : undefined } }
  if (was.number !== number || was.optIn !== x.optIn) audit(d, by, c.id, c.code, 'WhatsApp details changed', `${number ? showNumber(number) : 'No number'}${x.optIn ? ', agreed to WhatsApp messages' : ''}`)
}

/* ---------------- what to send ---------------- */
const money = (n: number) => 'AED ' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export interface WaDraft { kind: WaKind; docId?: string; docNo?: string; customerId?: string; values: Partial<Record<WaVar, string>>; attachment?: string; level?: 1 | 2 | 3
  /** 'document': what the paper is called ("Sales order"), the message to start with, and who it goes to when it is not a customer */
  label?: string; text?: string; party?: { name: string; phone?: string } }
/** What the paper is called in the popup and the log. */
export const waLabel = (x: Pick<WaDraft, 'kind' | 'label'>) => x.label || WA_KIND_LABEL[x.kind]

/** Any other document: a short message naming it, for the person to check, with the PDF. */
export function draftForDocument(d: Data, x: { label: string; no: string; docId?: string; date?: string; amount?: string; customerId?: string; party?: { name: string; contact?: string; phone?: string }; file?: string; /** the type in its file name, where the paper is titled otherwise */ fileType?: string }): WaDraft {
  const c = x.customerId ? d.customers.find(y => y.id === x.customerId) : undefined
  const to = x.party ?? (c ? { name: c.name, contact: c.contact, phone: c.phone } : undefined)
  const what = `${x.label.toLowerCase()}${x.no ? ` ${x.no}` : ''}${x.date ? ` dated ${x.date}` : ''}${x.amount ? ` for ${x.amount}` : ''}`
  return { kind: 'document', label: x.label, docId: x.docId ?? x.no, docNo: x.no, ...(c ? { customerId: c.id } : {}), ...(to ? { party: { name: to.name, phone: to.phone } } : {}), values: {},
    attachment: `${docFile(d.company, { no: x.file ?? (x.no || x.label), party: to?.name, ...(x.file || !x.no ? {} : { type: x.fileType ?? x.label, date: x.date }) })}.pdf`,
    text: `${to ? `Dear ${to.contact || to.name}, please` : 'Please'} find the ${what}. ${d.company.name}` }
}
/** A statement of account: the customer's own template, or a message that a supplier's balance is what we owe. */
export function draftForPartyStatement(d: Data, side: 'customer' | 'supplier', partyId: string, from: string, to: string, closing: number, file?: string): WaDraft {
  if (side === 'customer') return { ...draftForStatement(d, partyId, from, to, closing), ...(file ? { attachment: `${docFile(d.company, { no: file, party: d.customers.find(c => c.id === partyId)?.name })}.pdf` } : {}) }
  const s = d.suppliers.find(x => x.id === partyId) ?? fail('Supplier not found.')
  return { ...draftForDocument(d, { label: 'Statement of account', no: `to ${letterDate(to)}`, docId: `soa-${partyId}-${to}`, party: s, file: file ?? `Statement-${s.code}-${to}` }),
    text: `Dear ${s.contact || s.name}, please find our statement of your account from ${letterDate(from)} to ${letterDate(to)}. Balance owed to you: ${money(closing)}. Please let us know if anything does not match your records. ${d.company.name}` }
}

export function draftForInvoice(d: Data, invoiceId: string): WaDraft {
  const i = d.invoices.find(x => x.id === invoiceId) ?? fail('Invoice not found.')
  const c = d.customers.find(x => x.id === i.customerId)
  return { kind: 'invoice', docId: i.id, docNo: i.no, customerId: i.customerId, attachment: `${docFile(d.company, { no: i.no, party: c?.name, type: 'Tax Invoice', date: i.date })}.pdf`,
    values: { customer: c?.name, contact: c?.contact || c?.name, company: d.company.name, docNo: i.no, date: letterDate(i.date), amount: money(i.total), dueDate: letterDate(i.dueDate), balance: money(invoiceBalance(i)) } }
}
export function draftForQuote(d: Data, quoteId: string, total: number): WaDraft {
  const q = d.quotations.find(x => x.id === quoteId) ?? fail('Quotation not found.')
  const c = d.customers.find(x => x.id === q.customerId)
  return { kind: 'quotation', docId: q.id, docNo: q.no, customerId: q.customerId, attachment: `${docFile(d.company, { no: q.no, party: c?.name, type: 'Quotation', date: q.date })}.pdf`,
    values: { customer: c?.name, contact: c?.contact || c?.name, company: d.company.name, docNo: q.no, date: letterDate(q.date), amount: money(total), validUntil: letterDate(q.validUntil) } }
}
export function draftForStatement(d: Data, customerId: string, from: string, to: string, closing: number): WaDraft {
  const c = d.customers.find(x => x.id === customerId) ?? fail('Customer not found.')
  return { kind: 'statement', docId: `soa-${customerId}-${to}`, docNo: `Statement to ${letterDate(to)}`, customerId, attachment: `${docFile(d.company, { no: `Statement-${c.code}-${to}`, party: c.name })}.pdf`,
    values: { customer: c.name, contact: c.contact || c.name, company: d.company.name, from: letterDate(from), to: letterDate(to), balance: money(closing) } }
}
export function draftForReminder(d: Data, customerId: string, level: 1 | 2 | 3, invoiceNos: string[], overdue: number, payBy: string): WaDraft {
  const c = d.customers.find(x => x.id === customerId) ?? fail('Customer not found.')
  return { kind: 'reminder', docId: `rem-${customerId}`, docNo: invoiceNos.join(', '), customerId, level,
    values: { customer: c.name, contact: c.contact || c.name, company: d.company.name, overdue: money(overdue), invoices: invoiceNos.length === 1 ? `invoice ${invoiceNos[0]}` : `invoices ${invoiceNos.join(', ')}`, payBy: letterDate(payBy) } }
}

/** The click-to-chat link for manual sending: WhatsApp app (wa.me) or WhatsApp Web. */
export function clickToChat(to: string, text: string, openWith: WaOpenWith = 'app') {
  const n = waNumber(to)
  // no number: WhatsApp asks which chat to send to
  if (!n) return openWith === 'web' ? `https://web.whatsapp.com/send?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`
  return openWith === 'web' ? `https://web.whatsapp.com/send?phone=${n}&text=${encodeURIComponent(text)}` : `https://wa.me/${n}?text=${encodeURIComponent(text)}`
}

/* ---------------- sending ---------------- */
function log(d: Data, method: WaLog['method'], path: string, status: number, request: unknown, response: unknown, now = Date.now()) {
  d.waLog = [...(d.waLog ?? []), { id: uid('wal'), at: new Date(now).toISOString(), method, path, status, request, response }].slice(-200)
}
export interface SendInput { draft: WaDraft; to: string; templateId?: string; text?: string; optIn?: boolean
  /** Manual sending: the document's PDF went with the message (shared from a phone, or downloaded to attach on a computer). */
  pdf?: boolean }

/** Send one message. Manual: logs it as opened in WhatsApp (the user presses Send there). Cloud API: sends an approved template now. */
export function sendWhatsApp(d: Data, x: SendInput, by: string, now = Date.now()): WaMessage {
  const s = d.whatsapp
  // other documents have no approved template at Meta, so they always go from the person's own WhatsApp
  const other = x.draft.kind === 'document', mode: WaMode = other ? 'manual' : s?.mode ?? 'manual'
  const to = other && !x.to.trim() ? '' : waNumber(x.to) || fail(x.to.trim() ? `"${x.to}" is not a WhatsApp number. Use the country code, for example +971 50 123 4567.` : 'Enter the customer\'s WhatsApp number.')
  if (isUaeLandline(to)) fail(`${showNumber(to)} is a landline, so it has no WhatsApp. Use the customer's mobile number (05…).`)
  const tpl = x.templateId ? templateById(d, x.templateId) ?? fail('Template not found.') : undefined
  const { draft } = x
  let text = (x.text ?? (tpl ? fillTemplate(tpl, draft.values) : '')).trim()
  if (!text && mode === 'manual') fail('Write the message.')
  const at = new Date(now).toISOString()
  const m: WaMessage = { id: uid('wam'), at, kind: draft.kind, ...(draft.label ? { label: draft.label } : {}), docId: draft.docId, docNo: draft.docNo, customerId: draft.customerId, to, via: mode, templateId: tpl?.id, text, by, status: 'Opened in WhatsApp', events: [] }
  if (mode === 'cloud') {
    const t = tpl ?? fail('The Cloud API sends approved templates only. Choose a template.')
    if (t.status !== 'Approved') fail(`Template ${t.name} is ${t.status === 'In review' ? 'still in review at Meta' : 'rejected by Meta'}. Choose an approved one.`)
    if (draft.customerId) {
      const c = contactOf(d, draft.customerId)
      if (!c.optIn && !x.optIn) fail('The customer has not agreed to get WhatsApp messages yet. Tick the box once they have (Meta requires it).')
      if (x.optIn && !c.optIn) setContact(d, draft.customerId, { number: to, optIn: true }, by)
    }
    text = fillTemplate(t, draft.values)
    m.text = text
    const pdf = t.pdf && s!.attachPdf && draft.attachment
    if (pdf) m.attachment = draft.attachment
    const body = {
      messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template',
      template: { name: t.name, language: { code: t.language }, components: [
        ...(pdf ? [{ type: 'header', parameters: [{ type: 'document', document: { link: `https://files.profix.example/${draft.attachment}`, filename: draft.attachment } }] }] : []),
        { type: 'body', parameters: t.vars.map(v => ({ type: 'text', text: draft.values[v] ?? '' })) },
      ] },
    }
    // the sandbox treats numbers ending 0000 as "not on WhatsApp", the way the Graph API reports error 131026
    if (to.endsWith('0000')) {
      m.status = 'Failed'; m.error = 'Message undeliverable: this number is not on WhatsApp (131026).'
      m.wamid = `wamid.${uid('x').slice(2)}`
      log(d, 'POST', `/${s!.phoneNumberId}/messages`, 200, body, { messaging_product: 'whatsapp', contacts: [{ input: to, wa_id: to }], messages: [{ id: m.wamid }] }, now)
      log(d, 'WEBHOOK', 'statuses', 200, undefined, { id: m.wamid, status: 'failed', errors: [{ code: 131026, title: 'Message undeliverable' }] }, now + 1000)
      m.events.push({ at, status: 'Sent' }, { at, status: 'Failed', note: m.error })
    } else {
      m.status = 'Sent'; m.sentAt = now; m.wamid = `wamid.${uid('x').slice(2)}`
      log(d, 'POST', `/${s!.phoneNumberId}/messages`, 200, body, { messaging_product: 'whatsapp', contacts: [{ input: to, wa_id: to }], messages: [{ id: m.wamid, message_status: 'accepted' }] }, now)
      m.events.push({ at, status: 'Sent', note: `${t.name} · ${t.language}${pdf ? ` · ${draft.attachment}` : ''}` })
    }
  } else {
    if (s?.signature && !text.includes(s.signature)) text = `${text}\n\n${s.signature}`
    m.text = text
    if (x.pdf && draft.attachment) m.attachment = draft.attachment
    m.events.push({ at, status: 'Opened in WhatsApp', note: `${s?.openWith === 'web' ? 'WhatsApp Web' : 'WhatsApp app'}${m.attachment ? ` · ${m.attachment}` : ''}` })
  }
  d.waMessages = [...(d.waMessages ?? []), m]
  if (draft.customerId && to && to !== contactOf(d, draft.customerId).number && !d.waContacts?.[draft.customerId]) d.waContacts = { ...(d.waContacts ?? {}), [draft.customerId]: { number: to, optIn: false } }
  if (draft.docId && draft.docNo) audit(d, by, draft.docId, draft.docNo, m.status === 'Failed' ? 'WhatsApp failed' : 'Sent on WhatsApp', `${to ? showNumber(to) : 'Chat chosen in WhatsApp'}${m.via === 'cloud' ? ' · Cloud API' : ' · opened in WhatsApp'}${m.attachment ? ` · ${m.attachment}` : ''}`)
  return m
}

/** A test message to your own phone, to check the connection. */
export function sendTest(d: Data, to: string, by: string, now = Date.now()) {
  const t = templateById(d, 'wt-test') ?? templatesOf(d).find(x => x.kind === 'test')
  return sendWhatsApp(d, { draft: { kind: 'test', values: { company: d.company.name } }, to, templateId: t?.id }, by, now)
}

/** Sandbox status updates (in production: Meta's webhook): sent → delivered after 2 s → read after 6 s. Templates in review are approved after 4 s. */
export function advanceWhatsApp(d: Data, now = Date.now()) {
  let changed = false
  for (const m of d.waMessages ?? []) {
    if (m.via !== 'cloud' || !m.sentAt) continue
    const next: WaStatus | null = m.status === 'Sent' && now - m.sentAt >= 2000 ? 'Delivered' : m.status === 'Delivered' && now - m.sentAt >= 6000 ? 'Read' : null
    if (!next) continue
    m.status = next; changed = true
    const at = new Date(m.sentAt + (next === 'Delivered' ? 2000 : 6000)).toISOString()
    m.events.push({ at, status: next })
    log(d, 'WEBHOOK', 'statuses', 200, undefined, { id: m.wamid, status: next.toLowerCase(), recipient_id: m.to, timestamp: Math.round(Date.parse(at) / 1000) }, Date.parse(at))
    if (next === 'Read') m.sentAt = undefined
  }
  for (const t of d.waTemplates ?? []) {
    if (t.status !== 'In review' || !t.submittedAt || now - t.submittedAt < 4000) continue
    t.status = 'Approved'; t.submittedAt = undefined; changed = true
    log(d, 'WEBHOOK', 'message_template_status_update', 200, undefined, { event: 'APPROVED', message_template_name: t.name, message_template_language: t.language }, now)
  }
  return changed
}
export const waPending = (d: Data) => (d.waMessages ?? []).some(m => m.via === 'cloud' && !!m.sentAt) || (d.waTemplates ?? []).some(t => t.status === 'In review')

export const messagesFor = (d: Data, kind: WaKind, docId: string) => (d.waMessages ?? []).filter(m => m.kind === kind && m.docId === docId).sort((a, b) => b.at.localeCompare(a.at))
export function waSummary(d: Data, days = 30, now = Date.now()) {
  const since = new Date(now - days * 86400000).toISOString()
  const recent = (d.waMessages ?? []).filter(m => m.at >= since)
  return {
    total: recent.length,
    delivered: recent.filter(m => m.status === 'Delivered' || m.status === 'Read').length,
    read: recent.filter(m => m.status === 'Read').length,
    manual: recent.filter(m => m.via === 'manual').length,
    failed: recent.filter(m => m.status === 'Failed').length,
    optIns: Object.values(d.waContacts ?? {}).filter(c => c.optIn).length,
  }
}

/** Seed: Delmon is connected to the Cloud API sandbox, five customers have WhatsApp numbers and agreed to messages, and a few weeks of messages are in the log. */
export function seedWhatsApp(d: Data, T: string) {
  d.waTemplates = defaultTemplates(); d.waMessages = []; d.waLog = []
  const base = Date.parse(`${T}T00:00:00Z`)
  connectWhatsApp(d, { mode: 'cloud', number: '+971 50 555 0100', profileName: d.company.name, phoneNumberId: '106540352242922', wabaId: '102290129340398', token: 'EAAdemoSandboxToken7Q2mXk91Lz0p', attachPdf: true }, 'u1', base - 20 * 86400000)
  d.whatsapp!.connectedOn = new Date(base - 20 * 86400000).toISOString().slice(0, 10)
  const mobiles = ['+971 50 418 2201', '+971 55 730 1142', '+971 52 266 9087', '+971 56 901 3345', '+971 50 677 2290', '+971 54 388 1170']
  d.customers.filter(c => !c.internal).slice(0, 6).forEach((c, i) => { (d.waContacts ??= {})[c.id] = { number: waNumber(mobiles[i]), optIn: i < 5, optInOn: i < 5 ? new Date(base - 25 * 86400000).toISOString().slice(0, 10) : undefined, optInBy: i < 5 ? 'u1' : undefined } })
  // recent invoices to customers who agreed, sent through the Cloud API and read
  const inv = d.invoices.filter(i => !i.opening && !i.posShiftId && d.waContacts?.[i.customerId]?.optIn).sort((a, b) => a.date.localeCompare(b.date)).slice(-6)
  inv.forEach((i, n) => {
    const at = Math.max(base - 18 * 86400000, Date.parse(`${i.date}T10:15:00Z`)) + n * 60000
    const m = sendWhatsApp(d, { draft: draftForInvoice(d, i.id), to: d.waContacts![i.customerId].number, templateId: 'wt-inv' }, n % 2 ? 'u2' : 'u4', Math.min(at, base - 3600000))
    void m
  })
  advanceWhatsApp(d, base); advanceWhatsApp(d, base)
  // one that failed: the number on file was an old landline-style number not on WhatsApp
  const c6 = d.customers.filter(c => !c.internal)[5]
  if (c6) {
    const i6 = d.invoices.filter(i => i.customerId === c6.id && !i.opening).at(-1)
    if (i6) { d.waContacts![c6.id] = { number: waNumber('+971 50 400 0000'), optIn: true, optInOn: new Date(base - 9 * 86400000).toISOString().slice(0, 10), optInBy: 'u2' }; sendWhatsApp(d, { draft: draftForInvoice(d, i6.id), to: '+971 50 400 0000', templateId: 'wt-inv' }, 'u2', base - 2 * 86400000); d.waContacts![c6.id] = { number: waNumber(mobiles[5]), optIn: false } }
  }
}
