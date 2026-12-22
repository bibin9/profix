/* WhatsApp PR 1 (22 Dec): the server's WhatsApp, as the screens call it (server/src/routes/whatsapp.ts). Kept in its own
   file beside lib/server.ts so the other open work there is not touched. */
import { api } from './server'
import type { WaMetaStatus, WaMsgStatus, WaOptState } from './waConnection'

export interface SWaConnection { provider: 'test'; providerName: string; test: boolean; sending: boolean; number: string; numberShown: string; profileName: string; phoneNumberId: string; wabaId: string
  dailyLimit: number; tokenHint: string | null; tokenSetAt: string | null; tokenSetBy: string | null; testedAt: string | null; testOk: boolean | null; testNote: string | null
  updatedAt: string | null; updatedBy: string | null; detailsDone: boolean; blocked: string }
export interface SWaTemplate { id: string; name: string; language: 'en' | 'ar'; kind: string; kindLabel: string; category: 'UTILITY'; body: string; vars: string[]
  approvedBy: string | null; approvedAt: string | null; metaStatus: WaMetaStatus; metaRef: string | null; metaReason: string | null; metaTest: boolean
  submittedAt: string | null; submittedBy: string | null; checkedAt: string | null; updatedAt: string; updatedBy: string | null
  usable: boolean; problems: string[]; placeholders: number; canEdit: boolean; canApprove: boolean; canSubmit: boolean; canCheck: boolean }
export interface SWaContact { customerId: string; customer: string; code: string; state: 'in' | 'out'; number: string; numberShown: string; how: string; note: string; by: string | null; at: string; blocked: string }
export interface SWaMessage { id: string; at: string; kind: string; customerId: string; customer: string | null; to: string; toShown: string; templateId: string | null; templateName: string; language: string
  body: string; docType: string | null; docId: string | null; docNo: string | null; by: string | null; provider: string; test: boolean; status: WaMsgStatus
  providerRef: string | null; error: string | null; sentAt: string | null; deliveredAt: string | null; readAt: string | null; canCheck: boolean }
export interface SWaCan { setup: boolean; approve: boolean; optIn: boolean; optOut: boolean; send: boolean; simulate: boolean }
export interface SWhatsApp { connection: SWaConnection; can: SWaCan; templates: SWaTemplate[]; startersMissing: number; contacts: SWaContact[]; messages: SWaMessage[]
  today: { sent: number; limit: number }; kinds: { id: string; label: string }[]; values: { id: string; label: string }[]; how: string[] }
export interface SWaCustomer { customerId: string; customer: string; state: WaOptState; contact: { state: 'in' | 'out'; number: string; numberShown: string; how: string; note: string; by: string | null; at: string } | null
  suggested: string; history: { action: 'opt-in' | 'opt-out'; number: string; numberShown: string; how: string; note: string; by: string | null; at: string }[]
  messages: SWaMessage[]; blocked: string; templates: { id: string; name: string; language: 'en' | 'ar'; kind: string; kindLabel: string; body: string; vars: string[] }[]
  sending: boolean; test: boolean; can: { optIn: boolean; optOut: boolean; send: boolean } }
export interface SWaConnectionIn { number: string; profileName: string; phoneNumberId: string; wabaId: string; dailyLimit: number }
export interface SWaTemplateIn { name: string; language: 'en' | 'ar'; kind: string; body: string; vars: string[] }

const enc = encodeURIComponent
export const whatsAppOnServer = () => api<SWhatsApp>('GET', '/whatsapp')
export const waConnectionOnServer = (b: SWaConnectionIn) => api<SWaConnection>('PUT', '/whatsapp/connection', b)
export const waTokenOnServer = (token: string) => api<SWaConnection>('PUT', '/whatsapp/connection/token', { token })
export const waRemoveTokenOnServer = () => api<SWaConnection>('POST', '/whatsapp/connection/token/remove', {})
export const waTestOnServer = () => api<{ ok: boolean; message: string; connection: SWaConnection }>('POST', '/whatsapp/connection/test', {})
export const waSendingOnServer = (sending: boolean) => api<SWaConnection>('PUT', '/whatsapp/connection/sending', { sending })
export const waNewTemplateOnServer = (b: SWaTemplateIn) => api<SWaTemplate>('POST', '/whatsapp/templates', b)
export const waSaveTemplateOnServer = (id: string, b: SWaTemplateIn) => api<SWaTemplate>('PUT', `/whatsapp/templates/${enc(id)}`, b)
export const waStartersOnServer = () => api<{ added: number }>('POST', '/whatsapp/templates/starters', {})
export const waApproveOnServer = (id: string) => api<SWaTemplate>('POST', `/whatsapp/templates/${enc(id)}/approve`, {})
export const waSubmitOnServer = (id: string) => api<SWaTemplate>('POST', `/whatsapp/templates/${enc(id)}/submit`, {})
export const waCheckTemplateOnServer = (id: string) => api<SWaTemplate>('POST', `/whatsapp/templates/${enc(id)}/check`, {})
export const waCustomerOnServer = (id: string) => api<SWaCustomer>('GET', `/whatsapp/customers/${enc(id)}`)
export const waOptInOnServer = (id: string, b: { number: string; how: string; note: string }) => api<{ ok: true; state: 'in'; number: string }>('POST', `/whatsapp/customers/${enc(id)}/opt-in`, b)
export const waOptOutOnServer = (id: string, b: { how: string; note: string }) => api<{ ok: true; state: 'out' }>('POST', `/whatsapp/customers/${enc(id)}/opt-out`, b)
export const waTestMessageOnServer = (customerId: string, templateId: string) => api<SWaMessage>('POST', '/whatsapp/messages/test', { customerId, templateId })
export const waCheckMessageOnServer = (id: string) => api<SWaMessage>('POST', `/whatsapp/messages/${enc(id)}/check`, {})
export const waReplyOnServer = (number: string, text: string) => api<{ stop: boolean; optedOut: string[] }>('POST', '/whatsapp/test/reply', { number, text })
