/*
 * Email from PROfixs (21 Dec, stationery wholesaler's checklist 8.8): a quotation, invoice or statement goes to the
 * customer with its PDF attached, through the company's own mail account (SMTP), so it leaves from the company's
 * address and lands in the customer's inbox like any other email. The PDF is the one the Email popup shows (made in the
 * browser from the printed page); the server checks it is a PDF and sends it as it is.
 * The account password is sealed with the same key as the AI Ask key (PROFIX_SECRET_KEY) and never leaves the server.
 */
import nodemailer from 'nodemailer'
import type { Tx } from './db.js'
import { openKey } from './ask.js'
import { isRich, richHtml, toPlain } from '../../src/lib/richText.js'

export interface MailSettingsRow {
  enabled: boolean; host: string; port: number; secure: boolean; username: string; passwordEnc: string | null; passHint: string | null
  fromName: string; fromEmail: string; replyTo: string; bcc: string; updatedAt: string | null; updatedBy: string | null
}
const BLANK: MailSettingsRow = { enabled: false, host: '', port: 587, secure: false, username: '', passwordEnc: null, passHint: null, fromName: '', fromEmail: '', replyTo: '', bcc: '', updatedAt: null, updatedBy: null }

export async function mailSettings(tx: Tx, companyId: string): Promise<MailSettingsRow> {
  const r = (await tx.query<MailSettingsRow>(`SELECT enabled, host, port, secure, username, password_enc AS "passwordEnc", pass_hint AS "passHint", from_name AS "fromName",
      from_email AS "fromEmail", reply_to AS "replyTo", bcc, to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt",
      (SELECT name FROM app_user u WHERE u.company_id=s.company_id AND u.id=s.updated_by) AS "updatedBy"
    FROM mail_settings s WHERE company_id=$1`, [companyId])).rows[0]
  return r ?? BLANK
}

/** Ready to send: switched on, with a server, a sender and (when a user name is set) a password that still opens. */
export const mailReady = (s: MailSettingsRow) => s.enabled && !!s.host && !!s.fromEmail && (!s.username || !!s.passwordEnc)

export const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/

export interface OutMail { to: string[]; cc?: string[]; subject: string; text: string; /** the same message with its bold words and lists, when it has any */ html?: string; attachment?: { filename: string; content: Buffer }; /** a report's files, each with its own type */ files?: { filename: string; content: Buffer; contentType: string }[]
  /** Campaigns: the opt-out headers, and no blind copy of each one to the company's own mailbox. */
  headers?: Record<string, string>; noCopy?: boolean }

/** A message as it was written (lib/richText): its words, and an HTML copy only when something in it is formatted, so a plain email
 *  stays a plain one. `foot`: plain lines under it. */
export function mailBody(body: string, foot = ''): { text: string; html?: string } {
  const arabic = /[\u0600-\u06FF]/.test(body)
  return { text: toPlain(body) + foot, ...(isRich(body) ? { html: `<div${arabic ? ' dir="rtl"' : ''} style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2933">${richHtml(body)}${foot ? `<div style="color:#6b7280;font-size:12px">${richHtml(foot)}</div>` : ''}</div>` } : {}) }
}

/** Send one email through the company's account. Throws with the mail server's own words when it refuses. */
export async function sendMail(s: MailSettingsRow, m: OutMail): Promise<{ messageId: string }> {
  const pass = s.passwordEnc ? openKey(s.passwordEnc) : null
  if (s.username && pass == null) throw new Error('The saved mail password can no longer be read on this server. An administrator should enter it again in Settings › Email Sending.')
  const t = nodemailer.createTransport({
    host: s.host, port: s.port, secure: s.secure,
    ...(s.username ? { auth: { user: s.username, pass: pass ?? '' } } : {}),
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  })
  const from = s.fromName ? { name: s.fromName, address: s.fromEmail } : s.fromEmail
  const info = await t.sendMail({
    from, to: m.to, ...(m.cc?.length ? { cc: m.cc } : {}), subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}),
    ...(s.replyTo ? { replyTo: s.replyTo } : {}), ...(s.bcc && !m.noCopy ? { bcc: s.bcc } : {}), ...(m.headers ? { headers: m.headers } : {}),
    ...(m.attachment ? { attachments: [{ filename: m.attachment.filename, content: m.attachment.content, contentType: 'application/pdf' }] } : m.files?.length ? { attachments: m.files } : {}),
  })
  t.close()
  // a mailbox the server refused while others (the blind copy) were taken: the customer did not get it
  const refused = ((info.rejected ?? []) as (string | { address: string })[]).map(a => typeof a === 'string' ? a : a.address).filter(a => m.to.some(x => x.toLowerCase() === a.toLowerCase()))
  if (refused.length) throw Object.assign(new Error(`The mail server refused ${refused.join(', ')}.`), { responseCode: 550, response: `No such mailbox: ${refused.join(', ')}` })
  return { messageId: String(info.messageId ?? '') }
}

/** The mail server's refusal in words a user can act on (no stack, no password). */
export function mailErrorText(e: unknown): string {
  const err = e as { code?: string; responseCode?: number; response?: string; message?: string }
  if (err?.code === 'EAUTH') return 'The mail server did not accept the user name or password. Check them in Settings › Email Sending.'
  if (err?.code === 'ECONNECTION' || err?.code === 'ETIMEDOUT' || err?.code === 'ESOCKET' || err?.code === 'EDNS')
    return `PROfixs could not reach the mail server (${err.code}). Check the server name and port in Settings › Email Sending.`
  if (err?.responseCode) return `The mail server refused the email: ${String(err.response ?? err.message ?? '').slice(0, 200)}`
  return String(err?.message ?? e).slice(0, 300)
}
