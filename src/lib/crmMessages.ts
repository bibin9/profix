/* CRM stage 3a and 3b: campaigns that really go out, messages with customers and leads, message templates and the company's
   WhatsApp Business number, as the server keeps them. The offline demo sends nothing and keeps its own campaign step. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './server'
import { useOnRefresh } from './useOnRefresh'
import { ss } from './tenants'
import { t, tf } from './i18n'
import type { CampaignChannel, Segment } from './crm'

const CHANGED = 'profix:messages'
/** A message was sent, written down or answered: every open conversation reads itself again. */
export const messagesChanged = () => window.dispatchEvent(new Event(CHANGED))

const OPEN = 'crm.conversation', ASKED = 'profix:conversation'
/** Which conversation the Conversations screen opens with, also when it is already on the screen. */
export const showConversation = (key: string | null) => { if (key) ss.set(OPEN, key); window.dispatchEvent(new Event(ASKED)) }
export const askedConversation = () => ss.get(OPEN)
export function useAskedConversation(open: (key: string) => void) {
  const fn = useRef(open)
  useEffect(() => { fn.current = open })
  useEffect(() => { ss.remove(OPEN); const on = () => { const k = ss.get(OPEN); ss.remove(OPEN); if (k) fn.current(k) }; window.addEventListener(ASKED, on); return () => window.removeEventListener(ASKED, on) }, [])
}

/** What this screen needs from the server: read when it opens, when its question changes, and with the Refresh button. */
export function useServerRead<T>(read: (() => Promise<T>) | null, key: string): { data: T | null; error: string; reload: () => Promise<void> } {
  const [r, setR] = useState<{ key: string; data: T | null; error: string }>({ key: '', data: null, error: '' }), now = useRef(key), fn = useRef(read)
  useEffect(() => { now.current = key; fn.current = read })
  const reload = useCallback(async () => {
    const k = now.current
    if (!fn.current) return
    try { const data = await fn.current(); if (now.current === k) setR({ key: k, data, error: '' }) } catch (e) { if (now.current === k) setR(x => ({ key: k, data: x.key === k ? x.data : null, error: (e as Error).message })) }
  }, [])
  useEffect(() => { now.current = key; void reload() }, [key, reload])
  useOnRefresh(() => void reload())
  useEffect(() => { const on = () => void reload(); window.addEventListener(CHANGED, on); return () => window.removeEventListener(CHANGED, on) }, [reload])
  return { data: r.key === key ? r.data : null, error: r.key === key ? r.error : '', reload }
}

export interface Reach { reach: number; noConsent: number; optedOut: number; noAddress: number; some: { name: string; company: string; kind: 'contact' | 'lead' }[] }
export const reachOnServer = (b: { channel: CampaignChannel; stages: string[]; cities: string[]; segment: Segment }) => api<Reach>('POST', '/campaigns/audience', b)
export interface Sending { state: 'none' | 'before' | 'ready' | 'scheduled' | 'sending' | 'done'; why: string[]; actions: ('send' | 'schedule' | 'stop' | 'retry')[]
  reach?: number; noConsent?: number; optedOut?: number; noAddress?: number; perMinute?: number
  total?: number; waiting?: number; sent?: number; delivered?: number; read?: number; failed?: number; stopped?: number; replied?: number; next?: string | null; wait?: string | null
  failures?: { name: string; address: string; error: string | null; status: string }[] }
export const sendingOnServer = (id: string) => api<Sending>('GET', `/campaigns/${id}/sending`)
export const campaignDoOnServer = (id: string, step: 'send' | 'stop' | 'retry', body: object = {}) => api<object>('POST', `/campaigns/${id}/${step}`, body)

export type MsgChannel = 'Email' | 'WhatsApp'
export interface Msg { id: string; channel: MsgChannel; direction: 'out' | 'in'; status: string; address: string; person: string; subject: string; body: string; error: string | null; marketing?: boolean; at: string; by: string | null; handled?: boolean
  campaign?: string | null; quoteId?: string | null; quoteNo?: string | null; dealId?: string | null; dealNo?: string | null; leadId?: string | null; leadNo?: string | null; docType?: string; docId?: string; docNo?: string }
export interface MsgPerson { kind: 'contact' | 'lead' | 'customer'; id: string; name: string; role: string; email: string; phone: string; optIn: boolean; optedOut: boolean; whatsapp: string; open: boolean }
export interface Thread { name: string; rows: Msg[]; people: MsgPerson[]; email: boolean; whatsapp: boolean; canWrite: boolean }
export interface MsgAbout { kind: 'lead' | 'customer' | 'deal'; id: string }
export const threadOnServer = (a: MsgAbout) => api<Thread>('GET', `/messages?kind=${a.kind}&id=${encodeURIComponent(a.id)}`)
export const numberThreadOnServer = (address: string) => api<Thread>('GET', `/conversations/number/${address}`)
export const linkNumberOnServer = (address: string, a: MsgAbout) => api<{ moved: number }>('POST', `/conversations/number/${address}/link`, a)
export const sendMessageOnServer = (b: { about: MsgAbout; personId: string; channel: MsgChannel; subject?: string; body: string; templateId?: string | null; quoteId?: string | null; how: 'send' | 'opened' | 'noted' | 'received'; on?: string }) => api<Msg>('POST', '/messages', b)
export const retryMessageOnServer = (id: string) => api<Msg>('POST', `/messages/${id}/retry`)
export interface ConvRow { key: string; partyId: string | null; leadId: string | null; channel: MsgChannel; direction: 'out' | 'in'; status: string; person: string; address: string; subject: string; body: string; at: string; waiting: number; name: string }
export const conversationsOnServer = (q: string, show: 'waiting' | 'all') => api<{ rows: ConvRow[]; canWrite: boolean }>('GET', `/conversations?show=${show}&q=${encodeURIComponent(q)}`)
export const handledOnServer = (key: string) => api<{ handled: number }>('POST', '/conversations/handled', { key })
export interface ConsentRow { agreed: boolean; how: string; at: string; by: string | null }
export const consentsOnServer = (kind: 'contact' | 'lead', id: string) => api<ConsentRow[]>('GET', `/consents/${kind}/${id}`)

export interface MsgTemplate { id: string; name: string; channel: MsgChannel; subject: string; body: string; waName: string; waLang: string; active: boolean
  /** '' for a message written by hand or a campaign; else the document it goes with */
  kind: TplKind; /** Meta approved it with a document in the heading: the PDF goes with it */ docFile: boolean }
export type TplKind = '' | 'invoice' | 'quotation' | 'statement' | 'reminder_1' | 'reminder_2' | 'reminder_3'
export const TPL_KIND: Record<TplKind, string> = { '': 'Messages and campaigns', invoice: 'Invoice', quotation: 'Quotation', statement: 'Statement of account', reminder_1: 'Friendly reminder', reminder_2: 'Second reminder', reminder_3: 'Final notice' }
/** What a template of each kind can fill in beside {contact}, {party}, {company} and {user} (the same list as the server's). */
export const TPL_FIELDS: Record<TplKind, string[]> = { '': [], invoice: ['docNo', 'date', 'amount', 'dueDate', 'balance'], quotation: ['docNo', 'date', 'amount', 'validUntil'], statement: ['from', 'to', 'balance'], reminder_1: ['overdue', 'invoices', 'payBy'], reminder_2: ['overdue', 'invoices', 'payBy'], reminder_3: ['overdue', 'invoices', 'payBy'] }
export interface TemplateList { rows: MsgTemplate[]; perMinute: number; managersOnly: boolean; canEdit: boolean; whatsapp: boolean }
export const templatesOnServer = () => api<TemplateList>('GET', '/crm-templates')
export const saveMsgTemplateOnServer = (t: Omit<MsgTemplate, 'id'> & { id?: string }) => { const { id, ...b } = t; return api<MsgTemplate>(id ? 'PUT' : 'POST', `/crm-templates${id ? `/${id}` : ''}`, b) }
export const sendingRulesOnServer = (b: { perMinute: number; managersOnly: boolean }) => api<object>('PUT', '/crm-templates/rules/sending', b)
export const templatesFromMetaOnServer = () => api<{ added: number; updated: number; skipped: number }>('POST', '/crm-templates/from-meta')

export interface WaServer { enabled: boolean; number: string; phoneNumberId: string; wabaId: string; hasToken: boolean; tokenHint: string | null; hasSecret: boolean; secretHint: string | null; ready: boolean; heardAt: string | null; updatedAt: string | null; updatedBy: string | null; canManage: boolean; webhook: string; verifyToken: string }
export const waServerOnServer = () => api<WaServer>('GET', '/settings/whatsapp')
export const saveWaServerOnServer = (b: { enabled: boolean; phoneNumberId: string; wabaId: string; token?: string; secret?: string }) => api<WaServer>('PUT', '/settings/whatsapp', b)

/* ---- WhatsApp on a document (server/src/routes/docwhatsapp.ts) ---- */
export type WaDocType = 'invoice' | 'quotation' | 'statement' | 'reminder'
export interface WaSent { id: string; at: string; to: string; person: string; status: string; error: string | null; body: string; file: string | null; docType: string | null; docNo: string; by: string | null }
export interface WaDocState { ready: boolean; number: string; to: string; name: string; /** the customer wrote in the last 24 hours, so own words may go */ open: boolean; templates: { id: string; name: string; body: string; kind: TplKind; docFile: boolean; lang: string }[]; sent: WaSent[] }
export const waDocOnServer = (docType: WaDocType, docId: string, to?: string) => api<WaDocState>('GET', `/documents/whatsapp?docType=${docType}&docId=${encodeURIComponent(docId)}${to !== undefined ? `&to=${encodeURIComponent(to)}` : ''}`)
const base64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s) }
export type WaDocSent = WaSent & { reminder?: { docNo: string; level: number; name: string; amount: string } }
export const sendWaDocOnServer = (b: { docType: WaDocType; docId: string; to: string; how: 'send' | 'opened'; text?: string; templateId?: string; values?: Record<string, string>; filename?: string; pdf?: Uint8Array; record?: { stop: boolean } }) =>
  api<WaDocSent>('POST', '/documents/whatsapp', { ...b, pdf: b.pdf ? base64(b.pdf) : undefined })
export const waSentOnServer = (id: string) => api<WaSent>('GET', `/documents/whatsapp/${encodeURIComponent(id)}`)
export const waTestOnServer = (to: string) => api<WaSent>('POST', '/settings/whatsapp/test', { to })
export const waMessagesOnServer = () => api<WaSent[]>('GET', '/settings/whatsapp/messages')
/** Why a message did not go, in the user's language: the mail server's own words stay as it said them. */
export const whyFailed = (e: string | null | undefined) => { const m = /^The mail server refused the email: ([\s\S]*)$/.exec(e ?? ''); return m ? tf('The mail server refused the email: {why}', { why: m[1]! }) : t(e ?? '') }
