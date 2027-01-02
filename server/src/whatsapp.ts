/*
 * The company's own WhatsApp Business number through Meta's Cloud API (CRM stage 3). PROfixs sends templates Meta has approved,
 * and plain text only within 24 hours of the customer's last message, which is Meta's rule. What Meta reports back (sent,
 * delivered, read, failed) and what customers write arrives at /api/public/whatsapp, signed with the app's secret.
 * The token and the secret are sealed like the mail password and never leave the server.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Tx } from './db.js'
import { openKey } from './ask.js'

/** The automated tests stand in for Meta on this machine. Never on a hosted server, whatever is set there. */
const hosted = () => !!(process.env.RAILWAY_PUBLIC_DOMAIN || process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME)
const base = () => (!hosted() && /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.PROFIX_WA_LOCAL ?? '') ? process.env.PROFIX_WA_LOCAL! : 'https://graph.facebook.com') + '/v24.0'

export interface WaRow { enabled: boolean; number: string; phoneNumberId: string; wabaId: string; tokenEnc: string | null; tokenHint: string | null; secretEnc: string | null; secretHint: string | null
  verifyToken: string; heardAt: string | null; updatedAt: string | null; updatedBy: string | null }
export async function waSettings(tx: Tx, companyId: string): Promise<WaRow> {
  return (await tx.query<WaRow>(`SELECT enabled, number, phone_number_id AS "phoneNumberId", waba_id AS "wabaId", token_enc AS "tokenEnc", token_hint AS "tokenHint", secret_enc AS "secretEnc", secret_hint AS "secretHint", verify_token AS "verifyToken",
      to_char(heard_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD HH24:MI') AS "heardAt", to_char(updated_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD') AS "updatedAt", (SELECT name FROM app_user u WHERE u.company_id=w.company_id AND u.id=w.updated_by) AS "updatedBy"
    FROM wa_settings w WHERE company_id=$1`, [companyId])).rows[0]
    ?? { enabled: false, number: '', phoneNumberId: '', wabaId: '', tokenEnc: null, tokenHint: null, secretEnc: null, secretHint: null, verifyToken: '', heardAt: null, updatedAt: null, updatedBy: null }
}
export const waReady = (s: WaRow) => s.enabled && !!s.phoneNumberId && !!s.tokenEnc
export const newVerifyToken = () => randomBytes(18).toString('hex')

/** A number as WhatsApp wants it: digits only, country code first. A UAE number may be written locally. '' when it is none. The same rule as src/lib/whatsapp.ts. */
export function waNumber(raw: string | null | undefined): string {
  let s = (raw ?? '').replace(/[^\d+]/g, '')
  if (!s) return ''
  if (s.startsWith('+')) s = s.slice(1)
  else if (s.startsWith('00')) s = s.slice(2)
  else if (s.startsWith('0')) s = '971' + s.slice(1)
  else if (s.length <= 9) s = '971' + s
  s = s.replace(/\D/g, '')
  return /^[1-9]\d{7,14}$/.test(s) ? s : ''
}
/** A UAE landline has no WhatsApp. */
export const waMobile = (raw: string | null | undefined) => { const n = waNumber(raw); return n.startsWith('971') && !/^9715\d{8}$/.test(n) ? '' : n }

export class WaError extends Error { constructor(message: string, readonly code: number, /** trying again later may work */ readonly again: boolean, /** the trouble is with the account, so the others would fail as well */ readonly account = false) { super(message) } }
/** Meta's refusals that pass by themselves: too many messages at once, or a fault on its side. */
const AGAIN = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131048, 131056, 131057, 133004, 135000])
const ACCOUNT = new Set([0, 3, 10, 190, 131005, 131031, 131042, 133010])
/** The person asked WhatsApp itself to stop our offers. */
export const WA_OPTED_OUT = 131050
export function waErrorText(code: number, title: string): string {
  if (code === 190 || code === 0) return 'Meta did not accept the access token. An administrator enters a new one in Settings › WhatsApp.'
  if (code === 131026) return 'WhatsApp could not deliver it: the number may not be on WhatsApp.'
  if (code === WA_OPTED_OUT) return 'This person asked WhatsApp to stop offers from you.'
  if (code === 131047) return 'More than 24 hours have passed since they last wrote, so WhatsApp takes only an approved template.'
  if (code === 131049) return 'WhatsApp did not deliver it, to keep the number of offers this person gets low. Try again another day.'
  if (code === 132001) return 'Meta has no approved template with this name and language.'
  if (code === 132000) return 'The template has a different number of values than Meta approved.'
  if (code === 131042) return 'Meta reports a problem with the payment method of your WhatsApp account.'
  return `WhatsApp refused it: ${title.slice(0, 200)} (${code})`
}

async function call<T>(s: WaRow, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const token = s.tokenEnc ? openKey(s.tokenEnc) : null
  if (!token) throw new WaError('The saved access token can no longer be read on this server. An administrator should enter it again in Settings › WhatsApp.', 190, false, true)
  let r: Response
  try {
    r = await fetch(`${base()}/${path}`, { method, signal: AbortSignal.timeout(20_000), redirect: 'error', headers: { authorization: `Bearer ${token}`, ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}) })
  } catch (e) {
    const late = (e as Error).name === 'TimeoutError'
    // a message that was sent off without an answer may have arrived, so it is not sent again by itself
    if (late && method === 'POST') throw new WaError('WhatsApp did not answer in time, so the message may have arrived. Check before you send it again.', -1, false)
    throw new WaError('PROfixs could not reach WhatsApp.', -2, true, true)
  }
  const j = await r.json().catch(() => ({})) as T & { error?: { code?: number; message?: string; error_data?: { details?: string } } }
  if (r.ok && !j.error) return j
  const code = Number(j.error?.code ?? (r.status >= 500 ? 2 : 0)), title = j.error?.error_data?.details || j.error?.message || `answer ${r.status}`
  throw new WaError(waErrorText(code, title), code, AGAIN.has(code) || r.status >= 500, ACCOUNT.has(code))
}

export interface WaTemplate { name: string; lang: string; values: string[] }
/** A PDF that was uploaded to Meta, which keeps it for 30 days. */
export interface WaFile { id: string; name: string }
/** Longest text that fits under a document. */
export const WA_CAPTION = 1024
/** Send one message; gives back WhatsApp's id for it. */
export async function sendWhatsApp(s: WaRow, to: string, m: ({ template: WaTemplate } | { text: string }) & { file?: WaFile | null }): Promise<string> {
  const doc = m.file ? { id: m.file.id, filename: m.file.name } : null
  const what = 'template' in m
    ? { type: 'template', template: { name: m.template.name, language: { code: m.template.lang }, ...(m.template.values.length || doc ? { components: [...(doc ? [{ type: 'header', parameters: [{ type: 'document', document: doc }] }] : []), ...(m.template.values.length ? [{ type: 'body', parameters: m.template.values.map(v => ({ type: 'text', text: v.replace(/\s+/g, ' ').trim() || '-' })) }] : [])] } : {}) } }
    : doc ? { type: 'document', document: { ...doc, caption: m.text } }
    : { type: 'text', text: { body: m.text, preview_url: true } }
  const r = await call<{ messages?: { id: string }[] }>(s, 'POST', `${s.phoneNumberId}/messages`, { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...what })
  const id = r.messages?.[0]?.id
  if (!id) throw new WaError('WhatsApp gave no receipt for the message, so it may have arrived. Check before you send it again.', -1, false)
  return id
}
/** Hand a PDF to Meta, to be sent with a message; gives back what Meta calls it. */
export async function uploadPdf(s: WaRow, pdf: Buffer, name: string): Promise<WaFile> {
  const form = new FormData()
  form.append('messaging_product', 'whatsapp'); form.append('type', 'application/pdf')
  form.append('file', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), name)
  const r = await call<{ id?: string }>(s, 'POST', `${s.phoneNumberId}/media`, form)
  if (!r.id) throw new WaError('WhatsApp did not take the PDF. Try again, or send the message without it.', -1, false)
  return { id: r.id, name }
}
/** Is the number there and does the token open it? Gives back the number as Meta shows it. */
export const checkNumber = (s: WaRow) => call<{ display_phone_number?: string; verified_name?: string }>(s, 'GET', `${s.phoneNumberId}?fields=display_phone_number,verified_name`)

export interface MetaTemplate { name: string; language: string; status: string; category?: string; components?: { type: string; format?: string; text?: string; buttons?: { type: string; url?: string }[] }[] }
export async function metaTemplates(s: WaRow): Promise<MetaTemplate[]> {
  return (await call<{ data?: MetaTemplate[] }>(s, 'GET', `${s.wabaId}/message_templates?fields=name,language,status,category,components&limit=200`)).data ?? []
}

/** Did Meta sign this, with this company's app secret? */
export function signedBy(s: WaRow, raw: Buffer, header: unknown): boolean {
  const secret = s.secretEnc ? openKey(s.secretEnc) : null
  if (!secret || typeof header !== 'string') return false
  const want = Buffer.from('sha256=' + createHmac('sha256', secret).update(raw).digest('hex')), got = Buffer.from(header)
  return want.length === got.length && timingSafeEqual(want, got)
}
