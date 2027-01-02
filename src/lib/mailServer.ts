/* Email from PROfixs (21 Dec, stationery checklist 8.8): the company's mail account and sending a document with its PDF.
   The password is write-only: the server says only whether one is saved. */
import { api } from './server'

export interface MailSettings {
  enabled: boolean; host: string; port: number; secure: boolean; username: string; hasPassword: boolean; passHint: string | null
  fromName: string; fromEmail: string; replyTo: string; bcc: string; updatedAt: string | null; updatedBy: string | null; ready: boolean; canManage: boolean
}
export interface MailSettingsIn {
  enabled: boolean; host: string; port: number; secure: boolean; username: string; password?: string; clearPassword?: boolean
  fromName: string; fromEmail: string; replyTo: string; bcc: string
}
// BR-108 (20 Dec): every customer and supplier document with a PDF
export type MailDocType = 'quotation' | 'invoice' | 'statement' | 'sales_order' | 'delivery_note' | 'credit_note' | 'purchase_order'
export interface MailLogRow { at: string; by: string; to: string; cc?: string; subject: string; attachment: string; status: 'sent' | 'failed'; error: string | null }

export const mailSettingsOnServer = () => api<MailSettings>('GET', '/settings/mail')
export const saveMailSettingsOnServer = (b: MailSettingsIn) => api<MailSettings>('PUT', '/settings/mail', b)
export const testMailOnServer = (to: string) => api<{ sent: boolean; to: string[] }>('POST', '/settings/mail/test', { to })
export const mailStatusOnServer = () => api<{ ready: boolean; from: string | null }>('GET', '/mail/status')
export const mailLogOnServer = (docType: MailDocType, docId: string) => api<MailLogRow[]>('GET', `/mail/log?docType=${docType}&docId=${encodeURIComponent(docId)}`)

/** The PDF as base64, in pieces so a large file does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
/* BR-108 point 6: the email template of each kind of document, with fields in braces filled from the document */
export interface MailTemplate { docType: MailDocType; subject: string; body: string; updatedBy?: string; updatedAt?: string }
export const TEMPLATE_FIELDS = ['party', 'contact', 'docNo', 'date', 'amount', 'dueDate', 'company', 'user'] as const
export type TemplateVars = Partial<Record<typeof TEMPLATE_FIELDS[number], string>>
export const mailTemplatesOnServer = () => api<MailTemplate[]>('GET', '/mail/templates')
export const saveMailTemplateOnServer = (docType: MailDocType, b: { subject: string; body: string }) => api<MailTemplate>('PUT', `/settings/mail/templates/${docType}`, b)
export const resetMailTemplateOnServer = (docType: MailDocType) => api<{ standard: boolean }>('DELETE', `/settings/mail/templates/${docType}`)
/** A template with its fields filled in; a field the document has no value for is left empty. */
export const fillTemplate = (text: string, v: TemplateVars) => text.replace(/\{(\w+)\}/g, (_m, k: string) => v[k as keyof TemplateVars] ?? '')
export const sendDocMailOnServer = (b: { docType: MailDocType; docId: string; to: string; cc?: string; subject: string; body: string; filename: string; pdf: Uint8Array }) =>
  api<{ sent: boolean; to: string[]; from: string }>('POST', '/mail/send', { docType: b.docType, docId: b.docId, to: b.to, ...(b.cc?.trim() ? { cc: b.cc.trim() } : {}), subject: b.subject, body: b.body, filename: b.filename, pdf: toBase64(b.pdf) })
/** 29 Dec: a report, with its PDF, its Excel file or both. */
export const sendReportMailOnServer = (b: { title: string; to: string; cc?: string; subject: string; body: string; pdf?: { name: string; bytes: Uint8Array } | null; excel?: { name: string; bytes: Uint8Array } | null }) =>
  api<{ sent: boolean; to: string[]; from: string }>('POST', '/mail/report', { title: b.title, to: b.to, ...(b.cc?.trim() ? { cc: b.cc.trim() } : {}), subject: b.subject, body: b.body,
    ...(b.pdf ? { pdf: { filename: b.pdf.name, content: toBase64(b.pdf.bytes) } } : {}), ...(b.excel ? { excel: { filename: b.excel.name, content: toBase64(b.excel.bytes) } } : {}) })
