/* Email from PROfix (21 Dec, stationery checklist 8.8): the company's mail account and sending a document with its PDF.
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
export type MailDocType = 'quotation' | 'invoice' | 'statement'
export interface MailLogRow { at: string; by: string; to: string; subject: string; attachment: string; status: 'sent' | 'failed'; error: string | null }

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
export const sendDocMailOnServer = (b: { docType: MailDocType; docId: string; to: string; subject: string; body: string; filename: string; pdf: Uint8Array }) =>
  api<{ sent: boolean; to: string[]; from: string }>('POST', '/mail/send', { docType: b.docType, docId: b.docId, to: b.to, subject: b.subject, body: b.body, filename: b.filename, pdf: toBase64(b.pdf) })
