import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { withCompany, type Db, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, forbidden, notFound, badRequest, HttpError, type Principal } from '../access.js'
import { me } from '../app.js'
import { sealKey, openKey } from '../ask.js'
import { waConnectorOf, type WaConnector, type WaMsgStatus, type WaTemplateAnswer } from '../waProvider.js'
import {
  waNumber, showNumber, mobileProblem, templateProblems, fillBody, sampleValues, placeholders,
  WA_KINDS, WA_KIND_LABEL, WA_VALUES, WA_VALUE_LABEL, STARTERS, OPT_HOW, STOP_HOW, isStopReply, BODY_MAX, type WaKind,
} from '../waRules.js'

/* WhatsApp PR 1 of 5 (22 Dec, approved by the owner): the connection, templates with the Owner's approval, each customer's
   opt-in and opt-out, and the WhatsApp log, with a test connection that never leaves PROfix (as for e-invoicing).
   - Off by default. One switch stops all sending at once; removing the access token switches sending off with it.
   - The access token is sealed on the server, shown only as its last four characters, and never written to the audit log.
   - A template is used only once the Owner has approved it in PROfix and Meta has approved it; any change sends it back
     to draft with both approvals cleared. Meta's basic rules are checked before it is submitted.
   - Nothing goes to a customer without a valid mobile number and an opt-in. An opt-out can always be recorded; a STOP
     reply records it at once. Every opt-in and opt-out is kept as it happened.
   - waGate() is the one place that decides whether a message may go to a customer, with a plain reason for each "no".
     waSend() sends through it: the message is claimed first (Queued), handed to the provider outside that transaction,
     and the provider's answer saved after. PR 2 (documents) and PR 3 (reminders) call these two.
   - Every setting, template, opt-in, opt-out and message goes in the Audit Log.

   Who may do what (existing rights only, no new ones):
   - See WhatsApp (the log, the templates, who is opted in): CRM, Finance or Settings viewers. Warehouse and HR have none.
   - Set up the connection, write and submit templates, simulate a customer's reply: Settings create (Owner, User
     Administrator). Approve a template in PROfix: the Owner only.
   - Record an opt-in: those who may edit customers (CRM or Sales create). Record an opt-out: anyone who sees WhatsApp,
     because a customer who asks to stop must be stopped whoever takes the call.
   - Send a test message and check its status: Settings create, Sales create or Finance post (those who send documents). */

export const waCanView = (p: Principal) => can(p, 'crm', 'view') || can(p, 'finance', 'view') || can(p, 'settings', 'view')
export const waCanSetup = (p: Principal) => waCanView(p) && can(p, 'settings', 'create')
export const waCanApprove = (p: Principal) => p.roleId === 'owner'
export const waCanOptIn = (p: Principal) => waCanView(p) && (can(p, 'crm', 'create') || can(p, 'sales', 'create'))
export const waCanOptOut = (p: Principal) => waCanView(p)
export const waCanSend = (p: Principal) => waCanView(p) && (can(p, 'settings', 'create') || can(p, 'sales', 'create') || can(p, 'finance', 'post'))
const need = (ok: boolean, what: string) => { if (!ok) throw forbidden(what) }
const NO_VIEW = 'Your role cannot open WhatsApp.'

const iso = (col: string) => `to_char(${col} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')`
const userName = (col: string) => `(SELECT name FROM app_user u WHERE u.company_id=x.company_id AND u.id=x.${col})`

/* ---------------- the connection ---------------- */
export interface WaConnRow { provider: string; sending: boolean; number: string; profileName: string; phoneNumberId: string; wabaId: string; dailyLimit: number
  tokenEnc: string | null; tokenHint: string | null; tokenSetAt: string | null; tokenSetBy: string | null; testedAt: string | null; testOk: boolean | null; testNote: string | null
  updatedAt: string | null; updatedBy: string | null }
const CONN_SQL = `SELECT provider, sending, number, profile_name AS "profileName", phone_number_id AS "phoneNumberId", waba_id AS "wabaId", daily_limit AS "dailyLimit",
  token_enc AS "tokenEnc", token_hint AS "tokenHint", ${iso('token_set_at')} AS "tokenSetAt", ${userName('token_set_by')} AS "tokenSetBy",
  ${iso('tested_at')} AS "testedAt", test_ok AS "testOk", test_note AS "testNote", ${iso('updated_at')} AS "updatedAt", ${userName('updated_by')} AS "updatedBy"
  FROM wa_connection x WHERE company_id=$1`
export const waConnOf = async (tx: Tx, companyId: string, lock = false) => (await tx.query<WaConnRow>(`${CONN_SQL}${lock ? ' FOR UPDATE' : ''}`, [companyId])).rows[0] ?? null
const ensureConn = (tx: Tx, companyId: string) => tx.query('INSERT INTO wa_connection (company_id) VALUES ($1) ON CONFLICT (company_id) DO NOTHING', [companyId])

/** The connection as the browser sees it: never the token, only its last four characters. */
export function waConnectionView(c: WaConnRow | null) {
  const con = waConnectorOf(c?.provider ?? 'test')
  return {
    provider: c?.provider ?? 'test', providerName: con?.name ?? 'Test connection', test: con?.test ?? true, sending: !!c?.sending,
    number: c?.number ?? '', numberShown: c?.number ? showNumber(c.number) : '', profileName: c?.profileName ?? '', phoneNumberId: c?.phoneNumberId ?? '', wabaId: c?.wabaId ?? '',
    dailyLimit: c?.dailyLimit ?? 250, tokenHint: c?.tokenHint ?? null, tokenSetAt: c?.tokenSetAt ?? null, tokenSetBy: c?.tokenSetBy ?? null,
    testedAt: c?.testedAt ?? null, testOk: c?.testOk ?? null, testNote: c?.testNote ?? null, updatedAt: c?.updatedAt ?? null, updatedBy: c?.updatedBy ?? null,
    detailsDone: !!(c?.number && c.phoneNumberId && c.wabaId),
    // what stops all sending, in plain words; empty when messages can go
    blocked: !c?.tokenEnc ? 'Save the access token first.' : !c.sending ? 'Sending is switched off.' : '',
  }
}
const connAudit = (c: WaConnRow | null) => c ? { provider: c.provider, sending: c.sending, number: c.number, profileName: c.profileName, phoneNumberId: c.phoneNumberId, wabaId: c.wabaId, dailyLimit: c.dailyLimit, token: c.tokenHint } : null

/* ---------------- templates ---------------- */
interface TplRow { id: string; name: string; language: 'en' | 'ar'; kind: WaKind; category: 'UTILITY'; body: string; vars: string[]; approvedBy: string | null; approvedAt: string | null
  metaStatus: 'not_submitted' | 'pending' | 'approved' | 'rejected'; metaRef: string | null; metaReason: string | null; metaTest: boolean; submittedAt: string | null; submittedBy: string | null
  checkedAt: string | null; updatedAt: string; updatedBy: string | null }
const TPL_SQL = `SELECT id, name, language, kind, category, body, vars, ${userName('approved_by')} AS "approvedBy", ${iso('approved_at')} AS "approvedAt",
  meta_status AS "metaStatus", meta_ref AS "metaRef", meta_reason AS "metaReason", meta_test AS "metaTest", ${iso('submitted_at')} AS "submittedAt", ${userName('submitted_by')} AS "submittedBy",
  ${iso('checked_at')} AS "checkedAt", ${iso('updated_at')} AS "updatedAt", ${userName('updated_by')} AS "updatedBy" FROM wa_template x WHERE company_id=$1`
const tplRows = async (tx: Tx, companyId: string, id?: string, lock = false) =>
  (await tx.query<TplRow>(`${TPL_SQL}${id ? ' AND id=$2' : ' ORDER BY kind, language, name'}${lock ? ' FOR UPDATE' : ''}`, id ? [companyId, id] : [companyId])).rows
/** Approved by the Owner in PROfix and by Meta: the only templates a message may use. */
export const tplUsable = (t: Pick<TplRow, 'approvedAt' | 'metaStatus'>) => !!t.approvedAt && t.metaStatus === 'approved'
export function templateView(t: TplRow, p: Principal, hasToken: boolean) {
  const problems = templateProblems(t)
  const setup = waCanSetup(p)
  return {
    ...t, kindLabel: WA_KIND_LABEL[t.kind], usable: tplUsable(t), problems, placeholders: new Set(placeholders(t.body)).size,
    // the one valid next step, for this person
    canEdit: setup,
    canApprove: waCanApprove(p) && !t.approvedAt && !problems.length,
    canSubmit: setup && !!t.approvedAt && t.metaStatus === 'not_submitted' && !problems.length && hasToken,
    canCheck: setup && t.metaStatus === 'pending' && hasToken,
  }
}
const tplAudit = (t: Pick<TplRow, 'name' | 'language' | 'kind' | 'body' | 'vars'> & Partial<Pick<TplRow, 'approvedAt' | 'metaStatus'>>) =>
  ({ name: t.name, language: t.language, kind: t.kind, body: t.body, vars: t.vars, ...(t.approvedAt !== undefined ? { approved: !!t.approvedAt } : {}), ...(t.metaStatus ? { meta: t.metaStatus } : {}) })

/* ---------------- customers' opt-in and opt-out ---------------- */
interface CustomerRow { id: string; name: string; contact: string; phone: string; phoneCode: string }
const customerOf = async (tx: Tx, companyId: string, id: string) =>
  (await tx.query<CustomerRow>(`SELECT id, name, contact, phone, COALESCE(phone_code,'') AS "phoneCode" FROM party WHERE company_id=$1 AND kind='customer' AND id=$2`, [companyId, id])).rows[0] ?? null
/** The customer's own phone, with its calling code, as one number. */
const customerPhone = (c: CustomerRow) => (c.phoneCode && c.phone && !c.phone.startsWith('+') && !c.phone.startsWith('00') ? `${c.phoneCode}${c.phone.replace(/^0(?!0)/, '')}` : c.phone)
interface ContactRow { state: 'in' | 'out'; number: string; how: string; note: string; by: string | null; at: string }
const contactOf = async (tx: Tx, companyId: string, customerId: string, lock = false) =>
  (await tx.query<ContactRow>(`SELECT state, number, how, note, ${userName('by_user')} AS "by", ${iso('at')} AS at FROM wa_contact x WHERE company_id=$1 AND customer_id=$2${lock ? ' FOR UPDATE' : ''}`, [companyId, customerId])).rows[0] ?? null

/* ---------------- the gate ---------------- */
export type WaRefusal = 'no-token' | 'switched-off' | 'opted-out' | 'no-mobile' | 'no-opt-in' | 'template-not-approved' | 'daily-limit'
export const WA_REFUSAL: Record<WaRefusal, string> = {
  'no-token': 'WhatsApp is not connected: save the access token first.',
  'switched-off': 'Sending on WhatsApp is switched off.',
  'opted-out': 'This customer has opted out of WhatsApp messages. Nothing is sent to them unless they opt in again.',
  'no-mobile': 'This customer has no mobile number for WhatsApp (a landline has none). Record their mobile number with their opt-in.',
  'no-opt-in': 'This customer has not agreed to get WhatsApp messages. Record their opt-in first.',
  'template-not-approved': 'This template is not approved by both the Owner and Meta yet, so it cannot be used.',
  'daily-limit': "Today's limit of WhatsApp messages is reached. Sending starts again tomorrow, or an Owner can raise the limit.",
}
export type WaGateOk = { ok: true; conn: WaConnRow; con: WaConnector; token: string; customer: CustomerRow; to: string; template: TplRow | null; sentToday: number }
export type WaGateNo = { ok: false; code: WaRefusal; reason: string }
const no = (code: WaRefusal, reason = WA_REFUSAL[code]): WaGateNo => ({ ok: false, code, reason })
/** Messages counted against today's limit (Dubai time); a failed one never went out, so it does not count. */
const sentToday = async (tx: Tx, companyId: string) => Number((await tx.query<{ n: string }>(`SELECT count(*) n FROM wa_message WHERE company_id=$1 AND status<>'failed'
  AND (at AT TIME ZONE 'Asia/Dubai')::date = (now() AT TIME ZONE 'Asia/Dubai')::date`, [companyId])).rows[0]!.n)

/** May a message go to this customer now (with this template, when one is named)? The one gate for every WhatsApp
 *  message to a customer: the test message here, documents in PR 2 and the automatic reminders in PR 3. With lock, the
 *  connection row is held for the rest of the transaction, so two sends at once cannot both take the day's last place. */
export async function waGate(tx: Tx, companyId: string, q: { customerId: string; templateId?: string }, o: { lock?: boolean } = {}): Promise<WaGateOk | WaGateNo> {
  const conn = await waConnOf(tx, companyId, !!o.lock)
  if (!conn?.tokenEnc) return no('no-token')
  const token = openKey(conn.tokenEnc)
  const con = waConnectorOf(conn.provider)
  if (!token || !con) return no('no-token', 'The saved access token cannot be read on this server any more. Save it again.')
  if (!conn.sending) return no('switched-off')
  const customer = await customerOf(tx, companyId, q.customerId)
  if (!customer) throw notFound('Customer')
  const contact = await contactOf(tx, companyId, q.customerId)
  if (contact?.state === 'out') return no('opted-out')
  const to = contact?.state === 'in' ? contact.number : waNumber(customerPhone(customer))
  if (mobileProblem(to)) return no('no-mobile')
  if (contact?.state !== 'in') return no('no-opt-in')
  let template: TplRow | null = null
  if (q.templateId !== undefined) {
    template = (await tplRows(tx, companyId, q.templateId))[0] ?? null
    if (!template) throw notFound('Template')
    if (!tplUsable(template)) return no('template-not-approved')
  }
  const n = await sentToday(tx, companyId)
  if (n >= conn.dailyLimit) return no('daily-limit')
  return { ok: true, conn, con, token, customer, to, template, sentToday: n }
}

/* ---------------- the log ---------------- */
interface MsgRow { id: string; at: string; kind: string; customerId: string; customer: string | null; to: string; templateId: string | null; templateName: string; language: string; body: string
  docType: string | null; docId: string | null; docNo: string | null; by: string | null; provider: string; test: boolean; status: 'queued' | 'sent' | 'delivered' | 'read' | 'failed'
  providerRef: string | null; error: string | null; sentAt: string | null; deliveredAt: string | null; readAt: string | null }
const MSG_SQL = `SELECT x.id, ${iso('x.at')} AS at, x.kind, x.customer_id AS "customerId", (SELECT name FROM party c WHERE c.company_id=x.company_id AND c.id=x.customer_id) AS customer,
  x.to_number AS "to", x.template_id AS "templateId", x.template_name AS "templateName", x.language, x.body, x.doc_type AS "docType", x.doc_id AS "docId", x.doc_no AS "docNo",
  ${userName('user_id')} AS "by", x.provider, x.test, x.status, x.provider_ref AS "providerRef", x.error, ${iso('x.sent_at')} AS "sentAt", ${iso('x.delivered_at')} AS "deliveredAt", ${iso('x.read_at')} AS "readAt"
  FROM wa_message x WHERE x.company_id=$1`
const msgRows = async (tx: Tx, companyId: string, w: { id?: string; customerId?: string; limit?: number } = {}) => {
  const args: unknown[] = [companyId]
  let sql = MSG_SQL
  if (w.id) { args.push(w.id); sql += ` AND x.id=$${args.length}` }
  if (w.customerId) { args.push(w.customerId); sql += ` AND x.customer_id=$${args.length}` }
  args.push(w.limit ?? 100)
  return (await tx.query<MsgRow>(`${sql} ORDER BY x.at DESC, x.id LIMIT $${args.length}`, args)).rows
}
/** A message can still change while it is queued, sent or delivered; read and failed are final. */
export const msgOpen = (s: string) => s === 'queued' || s === 'sent' || s === 'delivered'
const msgView = (m: MsgRow, p: Principal) => ({ ...m, toShown: showNumber(m.to), canCheck: waCanSend(p) && msgOpen(m.status) })

/** Sends one template message to one customer, through the gate. The message is claimed first (Queued), so a slow
 *  provider never holds the connection; it is handed over after that claim is saved, and the answer saved after. */
export async function waSend(db: Db, p: Principal, q: { customerId: string; templateId: string; kind: 'test' | 'invoice' | 'quotation' | 'receipt' | 'statement' | 'reminder'
  values: (g: WaGateOk) => Record<string, string>; doc?: { type: string; id: string; no: string } }, ip?: string) {
  const claim = await withCompany(db, p.companyId, async tx => {
    const g = await waGate(tx, p.companyId, { customerId: q.customerId, templateId: q.templateId }, { lock: true })
    if (!g.ok) throw new HttpError(409, g.reason, 'refused')
    const t = g.template!
    const values = q.values(g)
    const params = t.vars.map(v => values[v] ?? '')
    const body = fillBody(t.body, t.vars, values)
    const id = randomUUID()
    await tx.query(`INSERT INTO wa_message (company_id, id, kind, customer_id, to_number, template_id, template_name, language, body, doc_type, doc_id, doc_no, user_id, provider, test, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'queued')`,
      [p.companyId, id, q.kind, q.customerId, g.to, t.id, t.name, t.language, body, q.doc?.type ?? null, q.doc?.id ?? null, q.doc?.no ?? null, p.userId, g.con.id, g.con.test])
    return { id, g, t, params, body }
  })
  let ans: Awaited<ReturnType<WaConnector['send']>> | null = null, failed = ''
  try { ans = await claim.g.con.send(claim.g.token, { to: claim.g.to, templateName: claim.t.name, language: claim.t.language, params: claim.params, phoneNumberId: claim.g.conn.phoneNumberId }) }
  catch (e) { failed = (e as Error).message || 'The provider did not answer.' }
  return withCompany(db, p.companyId, async tx => {
    if (ans) await tx.query(`UPDATE wa_message SET status=$3, provider_ref=$4, error=$5, sent_at=CASE WHEN $3='sent' THEN now() ELSE NULL END, updated_at=now() WHERE company_id=$1 AND id=$2`,
      [p.companyId, claim.id, ans.status, ans.status === 'sent' ? ans.ref : null, ans.status === 'failed' ? ans.error : null])
    else await tx.query('UPDATE wa_message SET error=$3, updated_at=now() WHERE company_id=$1 AND id=$2', [p.companyId, claim.id, failed])
    await audit(tx, p, 'send', 'whatsapp_message', claim.id, null, { kind: q.kind, customer: claim.g.customer.name, to: claim.g.to, template: claim.t.name, language: claim.t.language,
      status: ans?.status ?? 'queued', ref: ans?.status === 'sent' ? ans.ref : null, test: claim.g.con.test, ...(q.doc ? { document: q.doc.no } : {}), ...(ans?.status === 'failed' ? { error: ans.error } : failed ? { error: failed } : {}) }, ip)
    return msgView((await msgRows(tx, p.companyId, { id: claim.id }))[0]!, p)
  })
}

/* ---------------- the routes ---------------- */
const digits = (what: string) => z.string().trim().max(30).refine(v => v === '' || /^\d+$/.test(v), `${what} has digits only.`)
const ConnIn = z.object({ number: z.string().trim().max(30).default(''), profileName: z.string().trim().max(120).default(''), phoneNumberId: digits('The phone number ID').default(''),
  wabaId: digits('The WhatsApp Business Account ID').default(''), dailyLimit: z.coerce.number().int().min(1).max(100000).default(250) })
const TplIn = z.object({ name: z.string().trim().max(600), language: z.enum(['en', 'ar']), kind: z.enum(WA_KINDS), body: z.string().max(BODY_MAX * 4), vars: z.array(z.string().max(40)).max(40).default([]) })
const Id = z.object({ id: z.string().min(1).max(80) })
const conflict = (m: string) => new HttpError(409, m, 'conflict')

export async function whatsAppRoutes(app: FastifyInstance) {
  const db = app.db

  /** Everything Settings › WhatsApp shows, for this person: the connection, templates, who is opted in or out, the log. */
  app.get('/whatsapp', async req => {
    const p = me(req)
    need(waCanView(p), NO_VIEW)
    return withCompany(db, p.companyId, async tx => {
      const c = await waConnOf(tx, p.companyId)
      const tpls = await tplRows(tx, p.companyId)
      const contacts = (await tx.query<{ customerId: string; customer: string; code: string; state: 'in' | 'out'; number: string; how: string; note: string; by: string | null; at: string }>(
        `SELECT x.customer_id AS "customerId", c.name AS customer, c.code, x.state, x.number, x.how, x.note, ${userName('by_user')} AS "by", ${iso('x.at')} AS at
          FROM wa_contact x JOIN party c ON c.company_id=x.company_id AND c.id=x.customer_id WHERE x.company_id=$1 ORDER BY c.name`, [p.companyId])).rows
      // for each opted-in customer, what (if anything) stops a message to them now
      const ready = new Map<string, string>()
      for (const k of contacts.filter(x => x.state === 'in')) { const g = await waGate(tx, p.companyId, { customerId: k.customerId }); ready.set(k.customerId, g.ok ? '' : g.reason) }
      const have = new Set(tpls.map(t => `${t.name}:${t.language}`))
      return {
        connection: waConnectionView(c),
        can: { setup: waCanSetup(p), approve: waCanApprove(p), optIn: waCanOptIn(p), optOut: waCanOptOut(p), send: waCanSend(p), simulate: waCanSetup(p) && (c?.provider ?? 'test') === 'test' },
        templates: tpls.map(t => templateView(t, p, !!c?.tokenEnc)),
        startersMissing: STARTERS.filter(s => !have.has(`${s.name}:${s.language}`)).length,
        contacts: contacts.map(k => ({ ...k, numberShown: k.number ? showNumber(k.number) : '', blocked: k.state === 'in' ? ready.get(k.customerId) ?? '' : WA_REFUSAL['opted-out'] })),
        messages: (await msgRows(tx, p.companyId)).map(m => msgView(m, p)),
        today: { sent: await sentToday(tx, p.companyId), limit: c?.dailyLimit ?? 250 },
        kinds: WA_KINDS.map(k => ({ id: k, label: WA_KIND_LABEL[k] })), values: WA_VALUES.map(v => ({ id: v, label: WA_VALUE_LABEL[v] })), how: OPT_HOW,
      }
    })
  })

  /** The connection's details: the provider (only the test connection for now), the number, Meta's ids and the daily limit. */
  app.put('/whatsapp/connection', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can set up WhatsApp.')
    const b = ConnIn.parse(req.body)
    const number = b.number ? waNumber(b.number) : ''
    if (b.number && !number) throw badRequest('The WhatsApp number is not a phone number. Use the country code, for example +971 4 555 0100.')
    return withCompany(db, p.companyId, async tx => {
      await ensureConn(tx, p.companyId)
      const before = await waConnOf(tx, p.companyId, true)
      // new ids or number: the last test was of the old ones
      const moved = before!.number !== number || before!.phoneNumberId !== b.phoneNumberId || before!.wabaId !== b.wabaId
      await tx.query(`UPDATE wa_connection SET number=$2, profile_name=$3, phone_number_id=$4, waba_id=$5, daily_limit=$6, updated_by=$7, updated_at=now()
        ${moved ? ', tested_at=NULL, test_ok=NULL, test_note=NULL' : ''} WHERE company_id=$1`, [p.companyId, number, b.profileName, b.phoneNumberId, b.wabaId, b.dailyLimit, p.userId])
      const after = await waConnOf(tx, p.companyId)
      await audit(tx, p, 'edit', 'whatsapp_connection', p.companyId, connAudit(before), connAudit(after), req.ip)
      return waConnectionView(after)
    })
  })

  /** The access token: sealed on the server, and only its last four characters ever shown. A new token clears the test. */
  app.put('/whatsapp/connection/token', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can set up WhatsApp.')
    const { token } = z.object({ token: z.string().trim().min(1).max(4000) }).parse(req.body)
    if (/\s/.test(token)) throw badRequest('An access token has no spaces in it. Copy it again from Meta or your provider.')
    return withCompany(db, p.companyId, async tx => {
      await ensureConn(tx, p.companyId)
      const before = await waConnOf(tx, p.companyId, true)
      const hint = `…${token.slice(-4)}`
      await tx.query(`UPDATE wa_connection SET token_enc=$2, token_hint=$3, token_set_at=now(), token_set_by=$4, tested_at=NULL, test_ok=NULL, test_note=NULL, updated_by=$4, updated_at=now()
        WHERE company_id=$1`, [p.companyId, sealKey(token), hint, p.userId])
      // the audit log keeps the last four characters only, never the token
      await audit(tx, p, before?.tokenEnc ? 'replace-token' : 'save-token', 'whatsapp_connection', p.companyId, before?.tokenHint ? { token: before.tokenHint } : null, { token: hint }, req.ip)
      return waConnectionView(await waConnOf(tx, p.companyId))
    })
  })

  /** Removes the token; sending switches off with it. */
  app.post('/whatsapp/connection/token/remove', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can set up WhatsApp.')
    return withCompany(db, p.companyId, async tx => {
      const before = await waConnOf(tx, p.companyId, true)
      if (!before?.tokenEnc) throw notFound('Access token')
      await tx.query(`UPDATE wa_connection SET token_enc=NULL, token_hint=NULL, token_set_at=NULL, token_set_by=NULL, sending=false, tested_at=NULL, test_ok=NULL, test_note=NULL, updated_by=$2, updated_at=now()
        WHERE company_id=$1`, [p.companyId, p.userId])
      await audit(tx, p, 'remove-token', 'whatsapp_connection', p.companyId, { token: before.tokenHint, sending: before.sending }, { token: null, sending: false }, req.ip)
      return waConnectionView(await waConnOf(tx, p.companyId))
    })
  })

  /** Tries the saved token and ids against the connection. */
  app.post('/whatsapp/connection/test', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can set up WhatsApp.')
    return withCompany(db, p.companyId, async tx => {
      const c = await waConnOf(tx, p.companyId, true)
      if (!c?.tokenEnc) throw badRequest('Save the access token first.')
      const token = openKey(c.tokenEnc), con = waConnectorOf(c.provider)
      const r = !token ? { ok: false, message: 'The saved access token cannot be read on this server any more. Save it again.' }
        : !con ? { ok: false, message: 'This connection is not available.' } : await con.check(token, c)
      await tx.query('UPDATE wa_connection SET tested_at=now(), test_ok=$2, test_note=$3 WHERE company_id=$1', [p.companyId, r.ok, r.message])
      await audit(tx, p, 'test', 'whatsapp_connection', p.companyId, null, { ok: r.ok, message: r.message }, req.ip)
      return { ...r, connection: waConnectionView(await waConnOf(tx, p.companyId)) }
    })
  })

  /** The switch that starts or stops all sending at once. On needs the token, the details and a passed test. */
  app.put('/whatsapp/connection/sending', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can set up WhatsApp.')
    const { sending } = z.object({ sending: z.boolean() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await ensureConn(tx, p.companyId)
      const before = (await waConnOf(tx, p.companyId, true))!
      if (sending) {
        if (!before.tokenEnc) throw badRequest('Save the access token before switching sending on.')
        if (!before.number || !before.phoneNumberId || !before.wabaId) throw badRequest('Fill in the WhatsApp number, the phone number ID and the WhatsApp Business Account ID first.')
        if (!before.testOk) throw badRequest('Test the connection before switching sending on.')
      }
      await tx.query('UPDATE wa_connection SET sending=$2, updated_by=$3, updated_at=now() WHERE company_id=$1', [p.companyId, sending, p.userId])
      await audit(tx, p, sending ? 'sending-on' : 'sending-off', 'whatsapp_connection', p.companyId, { sending: before.sending }, { sending }, req.ip)
      return waConnectionView(await waConnOf(tx, p.companyId))
    })
  })

  /** A new template, as a draft. */
  app.post('/whatsapp/templates', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can write WhatsApp templates.')
    const b = TplIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if ((await tx.query('SELECT 1 FROM wa_template WHERE company_id=$1 AND name=$2 AND language=$3', [p.companyId, b.name, b.language])).rowCount)
        throw conflict(`There is a ${b.language === 'ar' ? 'Arabic' : 'English'} template named ${b.name} already. Give this one another name.`)
      const id = randomUUID()
      await tx.query(`INSERT INTO wa_template (company_id, id, name, language, kind, body, vars, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)`,
        [p.companyId, id, b.name, b.language, b.kind, b.body, b.vars, p.userId])
      await audit(tx, p, 'create', 'whatsapp_template', id, null, tplAudit(b), req.ip)
      const c = await waConnOf(tx, p.companyId)
      return templateView((await tplRows(tx, p.companyId, id))[0]!, p, !!c?.tokenEnc)
    })
  })

  /** The starter set (English and Arabic, one for each kind), added as drafts; any already there are left as they are. */
  app.post('/whatsapp/templates/starters', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can write WhatsApp templates.')
    return withCompany(db, p.companyId, async tx => {
      let added = 0
      for (const s of STARTERS) {
        const id = randomUUID()
        const r = await tx.query(`INSERT INTO wa_template (company_id, id, name, language, kind, body, vars, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)
          ON CONFLICT (company_id, name, language) DO NOTHING`, [p.companyId, id, s.name, s.language, s.kind, s.body, s.vars, p.userId])
        if (r.rowCount) { added++; await audit(tx, p, 'create', 'whatsapp_template', id, null, { ...tplAudit(s), starter: true }, req.ip) }
      }
      return { added }
    })
  })

  /** A change to a template. Any change sends it back to draft: the Owner's approval and Meta's are both cleared. */
  app.put('/whatsapp/templates/:id', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can write WhatsApp templates.')
    const { id } = Id.parse(req.params)
    const b = TplIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tplRows(tx, p.companyId, id, true))[0]
      if (!before) throw notFound('Template')
      if ((await tx.query('SELECT 1 FROM wa_template WHERE company_id=$1 AND name=$2 AND language=$3 AND id<>$4', [p.companyId, b.name, b.language, id])).rowCount)
        throw conflict(`There is a ${b.language === 'ar' ? 'Arabic' : 'English'} template named ${b.name} already. Give this one another name.`)
      const same = before.name === b.name && before.language === b.language && before.kind === b.kind && before.body === b.body && JSON.stringify(before.vars) === JSON.stringify(b.vars)
      if (!same) {
        await tx.query(`UPDATE wa_template SET name=$3, language=$4, kind=$5, body=$6, vars=$7, approved_by=NULL, approved_at=NULL, meta_status='not_submitted', meta_ref=NULL, meta_reason=NULL,
          meta_test=false, submitted_by=NULL, submitted_at=NULL, checked_at=NULL, updated_by=$8, updated_at=now() WHERE company_id=$1 AND id=$2`,
          [p.companyId, id, b.name, b.language, b.kind, b.body, b.vars, p.userId])
        await audit(tx, p, 'edit', 'whatsapp_template', id, tplAudit(before), { ...tplAudit(b), approved: false, meta: 'not_submitted' }, req.ip)
      }
      const c = await waConnOf(tx, p.companyId)
      return templateView((await tplRows(tx, p.companyId, id))[0]!, p, !!c?.tokenEnc)
    })
  })

  /** The Owner's approval in PROfix: needed before a template is submitted to Meta. */
  app.post('/whatsapp/templates/:id/approve', async req => {
    const p = me(req)
    need(waCanSetup(p) || waCanApprove(p), 'Only an Owner or administrator can work on WhatsApp templates.')
    need(waCanApprove(p), 'Only the Owner can approve a WhatsApp template.')
    const { id } = Id.parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const t = (await tplRows(tx, p.companyId, id, true))[0]
      if (!t) throw notFound('Template')
      if (t.approvedAt) throw conflict('This template is approved already.')
      const problems = templateProblems(t)
      if (problems.length) throw badRequest(problems[0]!)
      await tx.query('UPDATE wa_template SET approved_by=$3, approved_at=now() WHERE company_id=$1 AND id=$2', [p.companyId, id, p.userId])
      await audit(tx, p, 'approve', 'whatsapp_template', id, { approved: false }, { name: t.name, language: t.language, approved: true }, req.ip)
      const c = await waConnOf(tx, p.companyId)
      return templateView((await tplRows(tx, p.companyId, id))[0]!, p, !!c?.tokenEnc)
    })
  })

  /** Submits an Owner-approved template to Meta for review, after Meta's basic rules are checked. */
  app.post('/whatsapp/templates/:id/submit', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can submit WhatsApp templates.')
    const { id } = Id.parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const t = (await tplRows(tx, p.companyId, id, true))[0]
      if (!t) throw notFound('Template')
      if (!t.approvedAt) throw conflict('The Owner approves a template in PROfix before it goes to Meta.')
      if (t.metaStatus !== 'not_submitted') throw conflict(t.metaStatus === 'pending' ? 'This template is with Meta already. Check its status instead.' : t.metaStatus === 'approved' ? 'Meta has approved this template already.' : 'Meta rejected this template. Change it first; it then goes back to draft.')
      const problems = templateProblems(t)
      if (problems.length) throw badRequest(problems[0]!)
      const c = await waConnOf(tx, p.companyId)
      const token = c?.tokenEnc ? openKey(c.tokenEnc) : null, con = waConnectorOf(c?.provider)
      if (!c?.tokenEnc || !token || !con) throw conflict('Save the access token before submitting templates to Meta.')
      let ans: WaTemplateAnswer
      try { ans = await con.submitTemplate(token, { name: t.name, language: t.language, category: t.category, body: t.body, wabaId: c.wabaId }) }
      catch (e) { throw new HttpError(502, `Meta did not answer: ${(e as Error).message || 'no reply'}. Nothing changed; try again.`, 'provider') }
      await tx.query(`UPDATE wa_template SET meta_status=$3, meta_ref=$4, meta_reason=$5, meta_test=$6, submitted_by=$7, submitted_at=now() WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, ans.status, ans.ref ?? null, ans.status === 'rejected' ? ans.reason : null, con.test, p.userId])
      await audit(tx, p, 'submit', 'whatsapp_template', id, { meta: t.metaStatus }, { name: t.name, language: t.language, meta: ans.status, ref: ans.ref ?? null, test: con.test, ...(ans.status === 'rejected' ? { reason: ans.reason } : {}) }, req.ip)
      return templateView((await tplRows(tx, p.companyId, id))[0]!, p, true)
    })
  })

  /** Asks Meta where a submitted template stands. Approved and Rejected come only from here. */
  app.post('/whatsapp/templates/:id/check', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can check WhatsApp templates.')
    const { id } = Id.parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const t = (await tplRows(tx, p.companyId, id, true))[0]
      if (!t) throw notFound('Template')
      if (t.metaStatus !== 'pending') throw conflict(t.metaStatus === 'not_submitted' ? 'This template has not been submitted to Meta.' : `Meta has ${t.metaStatus} this template already.`)
      const c = await waConnOf(tx, p.companyId)
      const token = c?.tokenEnc ? openKey(c.tokenEnc) : null, con = waConnectorOf(c?.provider)
      if (!token || !con) throw conflict('Save the access token to check templates with Meta.')
      let ans: WaTemplateAnswer
      try { ans = await con.templateStatus(token, { name: t.name, language: t.language, category: t.category, body: t.body, wabaId: c!.wabaId, ref: t.metaRef ?? '' }) }
      catch (e) { throw new HttpError(502, `Meta did not answer: ${(e as Error).message || 'no reply'}. Try again later.`, 'provider') }
      await tx.query('UPDATE wa_template SET meta_status=$3, meta_ref=COALESCE($4, meta_ref), meta_reason=$5, checked_at=now() WHERE company_id=$1 AND id=$2',
        [p.companyId, id, ans.status, ans.ref ?? null, ans.status === 'rejected' ? ans.reason : null])
      await audit(tx, p, 'check', 'whatsapp_template', id, { meta: t.metaStatus }, { name: t.name, language: t.language, meta: ans.status, ...(ans.status === 'rejected' ? { reason: ans.reason } : {}) }, req.ip)
      return templateView((await tplRows(tx, p.companyId, id))[0]!, p, true)
    })
  })

  /** One customer on WhatsApp, for the customer's panel: where they stand, their history, their messages, and what
   *  this person may do next. */
  app.get('/whatsapp/customers/:id', async req => {
    const p = me(req)
    need(waCanView(p), NO_VIEW)
    const { id } = Id.parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const cu = await customerOf(tx, p.companyId, id)
      if (!cu) throw notFound('Customer')
      const k = await contactOf(tx, p.companyId, id)
      const history = (await tx.query(`SELECT x.action, x.number, x.how, x.note, ${userName('by_user')} AS "by", ${iso('x.at')} AS at FROM wa_contact_event x
        WHERE x.company_id=$1 AND x.customer_id=$2 ORDER BY x.id DESC LIMIT 50`, [p.companyId, id])).rows as { action: string; number: string; how: string; note: string; by: string | null; at: string }[]
      const g = await waGate(tx, p.companyId, { customerId: id })
      const c = await waConnOf(tx, p.companyId)
      const own = waNumber(customerPhone(cu))
      return {
        customerId: id, customer: cu.name, state: k?.state ?? 'none', contact: k ? { ...k, numberShown: k.number ? showNumber(k.number) : '' } : null,
        // the customer's own phone, offered as the WhatsApp number when it is a mobile
        suggested: own && !mobileProblem(own) ? showNumber(own) : '',
        history: history.map(h => ({ ...h, numberShown: h.number ? showNumber(h.number) : '' })),
        messages: (await msgRows(tx, p.companyId, { customerId: id, limit: 20 })).map(m => msgView(m, p)),
        blocked: g.ok ? '' : g.reason,
        templates: (await tplRows(tx, p.companyId)).filter(tplUsable).map(t => ({ id: t.id, name: t.name, language: t.language, kind: t.kind, kindLabel: WA_KIND_LABEL[t.kind], body: t.body, vars: t.vars })),
        sending: !!c?.sending, test: waConnectorOf(c?.provider ?? 'test')?.test ?? true,
        can: { optIn: waCanOptIn(p) && k?.state !== 'in', optOut: waCanOptOut(p) && k?.state !== 'out', send: waCanSend(p) },
      }
    })
  })

  /** Records that the customer agreed to WhatsApp messages on this mobile number: who, when, how, and a note. */
  app.post('/whatsapp/customers/:id/opt-in', async req => {
    const p = me(req)
    need(waCanView(p), NO_VIEW)
    need(waCanOptIn(p), 'Your role cannot record an opt-in. Those who edit customers can.')
    const { id } = Id.parse(req.params)
    const b = z.object({ number: z.string().max(40).default(''), how: z.string().max(60), note: z.string().trim().max(300).default('') }).parse(req.body)
    const bad = mobileProblem(b.number)
    if (bad) throw badRequest(bad)
    if (!(OPT_HOW as readonly string[]).includes(b.how)) throw badRequest('Choose how they agreed.')
    const number = waNumber(b.number)
    return withCompany(db, p.companyId, async tx => {
      if (!(await customerOf(tx, p.companyId, id))) throw notFound('Customer')
      const before = await contactOf(tx, p.companyId, id, true)
      if (before?.state === 'in') throw conflict('This customer is opted in already.')
      await tx.query(`INSERT INTO wa_contact (company_id, customer_id, state, number, how, note, by_user, at) VALUES ($1,$2,'in',$3,$4,$5,$6,now())
        ON CONFLICT (company_id, customer_id) DO UPDATE SET state='in', number=EXCLUDED.number, how=EXCLUDED.how, note=EXCLUDED.note, by_user=EXCLUDED.by_user, at=now()`, [p.companyId, id, number, b.how, b.note, p.userId])
      await tx.query(`INSERT INTO wa_contact_event (company_id, customer_id, action, number, how, note, by_user) VALUES ($1,$2,'opt-in',$3,$4,$5,$6)`, [p.companyId, id, number, b.how, b.note, p.userId])
      await audit(tx, p, 'opt-in', 'whatsapp_optin', id, before ? { state: before.state, number: before.number } : null, { state: 'in', number, how: b.how, note: b.note }, req.ip)
      return { ok: true, state: 'in', number: showNumber(number) }
    })
  })

  /** Records that the customer does not want WhatsApp messages. Always allowed, with or without an opt-in before it. */
  app.post('/whatsapp/customers/:id/opt-out', async req => {
    const p = me(req)
    need(waCanOptOut(p), NO_VIEW)
    const { id } = Id.parse(req.params)
    const b = z.object({ how: z.string().max(60), note: z.string().trim().max(300).default('') }).parse(req.body)
    if (!(OPT_HOW as readonly string[]).includes(b.how)) throw badRequest('Choose how they asked to stop.')
    return withCompany(db, p.companyId, async tx => {
      if (!(await customerOf(tx, p.companyId, id))) throw notFound('Customer')
      const before = await contactOf(tx, p.companyId, id, true)
      if (before?.state === 'out') throw conflict('This customer has opted out already.')
      await optOut(tx, p, id, before, b.how, b.note, p.userId, req.ip)
      return { ok: true, state: 'out' }
    })
  })

  /** Send a test message: an approved template to one opted-in customer, through the gate, with sample values. */
  app.post('/whatsapp/messages/test', async req => {
    const p = me(req)
    need(waCanView(p), NO_VIEW)
    need(waCanSend(p), 'Your role cannot send WhatsApp messages.')
    const b = z.object({ customerId: z.string().min(1).max(80), templateId: z.string().min(1).max(80) }).parse(req.body)
    const company = await withCompany(db, p.companyId, async tx => (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId])).rows[0]?.name ?? '')
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
    return waSend(db, p, { customerId: b.customerId, templateId: b.templateId, kind: 'test',
      values: g => sampleValues({ customer: g.customer.name, contact: g.customer.contact, company, today }) }, req.ip)
  })

  /** Asks the provider where a message stands: Sent, then Delivered, then Read (or Failed), on its word only. */
  app.post('/whatsapp/messages/:id/check', async req => {
    const p = me(req)
    need(waCanView(p), NO_VIEW)
    need(waCanSend(p), 'Your role cannot check WhatsApp messages.')
    const { id } = Id.parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const m = (await tx.query<{ status: WaMsgStatus | 'queued'; ref: string | null; to: string; provider: string }>(`SELECT status, provider_ref AS ref, to_number AS "to", provider FROM wa_message
        WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
      if (!m) throw notFound('Message')
      if (!msgOpen(m.status)) throw conflict(`This message is ${m.status} already; its status does not change any more.`)
      let next: { status: WaMsgStatus; error?: string }
      if (!m.ref) next = { status: 'failed', error: 'It never reached WhatsApp. Send it again.' }
      else {
        const c = await waConnOf(tx, p.companyId)
        const token = c?.tokenEnc ? openKey(c.tokenEnc) : null, con = waConnectorOf(m.provider)
        if (!token || !con) throw conflict('Save the access token to check the status.')
        try { next = await con.status(token, { ref: m.ref, to: m.to, current: m.status as WaMsgStatus }) }
        catch (e) { throw new HttpError(502, `The provider did not answer: ${(e as Error).message || 'no reply'}. Try again later.`, 'provider') }
      }
      await tx.query(`UPDATE wa_message SET status=$3, error=COALESCE($4, error), sent_at=COALESCE(sent_at, CASE WHEN $3 IN ('sent','delivered','read') THEN now() END),
        delivered_at=COALESCE(delivered_at, CASE WHEN $3 IN ('delivered','read') THEN now() END), read_at=COALESCE(read_at, CASE WHEN $3='read' THEN now() END), updated_at=now()
        WHERE company_id=$1 AND id=$2`, [p.companyId, id, next.status, next.error ?? null])
      await audit(tx, p, 'status', 'whatsapp_message', id, { status: m.status }, { status: next.status, ...(next.error ? { error: next.error } : {}) }, req.ip)
      return msgView((await msgRows(tx, p.companyId, { id }))[0]!, p)
    })
  })

  /** The test connection only: a customer's reply, as the real provider's signed webhook will bring it in PR 5. A STOP
   *  records their opt-out at once; any other reply is noted in the Audit Log only. */
  app.post('/whatsapp/test/reply', async req => {
    const p = me(req)
    need(waCanSetup(p), 'Only an Owner or administrator can simulate a customer reply.')
    const b = z.object({ number: z.string().max(40), text: z.string().trim().min(1).max(1000) }).parse(req.body)
    const from = waNumber(b.number)
    if (!from) throw badRequest('That is not a phone number. Use the country code, for example +971 50 123 4567.')
    return withCompany(db, p.companyId, async tx => {
      const c = await waConnOf(tx, p.companyId)
      if ((c?.provider ?? 'test') !== 'test') throw conflict('A customer reply can be simulated only on the test connection.')
      const who = (await tx.query<{ customerId: string; name: string }>(`SELECT x.customer_id AS "customerId", c.name FROM wa_contact x JOIN party c ON c.company_id=x.company_id AND c.id=x.customer_id
        WHERE x.company_id=$1 AND x.number=$2 ORDER BY c.name`, [p.companyId, from])).rows
      if (!who.length) throw notFound('Customer with this WhatsApp number')
      if (!isStopReply(b.text)) {
        for (const w of who) await audit(tx, p, 'reply', 'whatsapp_optin', w.customerId, null, { from, text: b.text, test: true }, req.ip)
        return { stop: false, optedOut: [] as string[] }
      }
      const out: string[] = []
      for (const w of who) {
        const before = await contactOf(tx, p.companyId, w.customerId, true)
        if (before?.state === 'out') continue
        await optOut(tx, p, w.customerId, before, STOP_HOW, `Replied "${b.text.slice(0, 40)}" (test connection)`, null, req.ip)
        out.push(w.name)
      }
      return { stop: true, optedOut: out }
    })
  })
}

/** Records an opt-out: the customer's state, the history, and the Audit Log. by is null when the customer did it. */
async function optOut(tx: Tx, p: Principal, customerId: string, before: ContactRow | null, how: string, note: string, by: string | null, ip?: string) {
  const number = before?.number ?? ''
  await tx.query(`INSERT INTO wa_contact (company_id, customer_id, state, number, how, note, by_user, at) VALUES ($1,$2,'out',$3,$4,$5,$6,now())
    ON CONFLICT (company_id, customer_id) DO UPDATE SET state='out', how=EXCLUDED.how, note=EXCLUDED.note, by_user=EXCLUDED.by_user, at=now()`, [p.companyId, customerId, number, how, note, by])
  await tx.query(`INSERT INTO wa_contact_event (company_id, customer_id, action, number, how, note, by_user) VALUES ($1,$2,'opt-out',$3,$4,$5,$6)`, [p.companyId, customerId, number, how, note, by])
  await audit(tx, p, 'opt-out', 'whatsapp_optin', customerId, before ? { state: before.state, number: before.number } : null, { state: 'out', how, note, ...(by ? {} : { by: 'the customer' }) }, ip)
}
