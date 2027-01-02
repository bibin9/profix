import { randomUUID } from 'node:crypto'
import { withCompany, withTx, type Db, type Tx } from './db.js'
import { audit } from './audit.js'
import { HttpError, permsCan, type Perms, type Principal } from './access.js'
import { openKey } from './ask.js'
import { configOf, connectorOf, type Answer, type AspConnector, type Conn, type StatusAnswer, type SubmitDoc } from './einvAsp.js'
import { readEInvoice, XmlError, type EInvRead } from './ublRead.js'
import { samples } from './einvSamples.js'

/* The work of the e-invoicing connection (25 Dec): handing a document over, asking where it stands, trying again when the
   provider did not answer, and fetching suppliers' e-invoices. Finance starts it with a button; the server's timer does the
   same by itself. The provider is always called outside a database transaction: a document is claimed first (busy), so it is
   handed over by one at a time, and the answer is saved after.
   - A send without an answer may still have arrived, so before it is sent again the provider is asked for it by its ID.
   - After the last try PROfixs stops, tells Finance once, and "Try again now" stays on the document. */

export interface ConnRow { provider: string; name: string; environment: 'sandbox' | 'live'; config: unknown; sending: boolean; mode: string; receiving: boolean; receivedAt: string | null; receiveNote: string | null
  keyEnc: string | null; keyHint: string | null; keySetAt: string | null; keySetBy: string | null
  testedAt: string | null; testOk: boolean | null; testNote: string | null; updatedAt: string | null; updatedBy: string | null }
const iso = (c: string) => `to_char(${c} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')`
const who = (c: string) => `(SELECT name FROM app_user u WHERE u.company_id=c.company_id AND u.id=c.${c})`
const CONN_SQL = `SELECT provider, name, environment, config, sending, mode, receiving, ${iso('received_at')} AS "receivedAt", receive_note AS "receiveNote", key_enc AS "keyEnc", key_hint AS "keyHint",
  ${iso('key_set_at')} AS "keySetAt", ${who('key_set_by')} AS "keySetBy", ${iso('tested_at')} AS "testedAt", test_ok AS "testOk", test_note AS "testNote",
  ${iso('updated_at')} AS "updatedAt", ${who('updated_by')} AS "updatedBy" FROM einv_connection c WHERE company_id=$1`
export const connOf = async (tx: Tx, companyId: string) => (await tx.query<ConnRow>(CONN_SQL, [companyId])).rows[0] ?? null
/** Nothing sent or received through it counts for the tax authority: the test connection, or a provider's test system. */
export const isTest = (c: Pick<ConnRow, 'provider' | 'environment'> | null) => !c || c.provider === 'test' || c.environment === 'sandbox'

const conflict = (m: string) => new HttpError(409, m, 'conflict')
/** The connection ready to be used, or the reason it is not. */
export function opened(c: ConnRow | null): { con: AspConnector; conn: Conn } | string {
  const con = connectorOf(c?.provider)
  if (!c || !con) return 'This connection is not available.'
  if (!c.keyEnc) return 'The connection key is missing. Save it again in Setup.'
  const key = openKey(c.keyEnc)
  return key ? { con, conn: { key, config: configOf(c.config) } } : 'The saved key cannot be read on this server any more. Save it again.'
}

/* ---- telling Finance ---- */
async function tellFinance(tx: Tx, companyId: string, branchId: string | null, n: { event: string; type: string; id: string; no: string; title: string; body: string }) {
  const users = (await tx.query<{ id: string; perms: Perms }>(`SELECT u.id, r.perms FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id WHERE u.company_id=$1 AND u.active
      AND ($2::text IS NULL OR u.all_branches OR EXISTS (SELECT 1 FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id AND b.branch_id=$2))`, [companyId, branchId])).rows.filter(u => permsCan(u.perms, 'finance', 'post')).map(u => u.id)
  if (users.length) await tx.query(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, doc_no, title, body) SELECT $1, u, $3, $4, $5, $6, $7, $8 FROM unnest($2::text[]) u`,
    [companyId, users, n.event, n.type, n.id, n.no, n.title.slice(0, 200), n.body.slice(0, 1000)])
}
const branchOf = async (tx: Tx, companyId: string, kind: string, id: string) => (await tx.query<{ b: string | null }>(kind === 'invoice'
  ? 'SELECT branch_id AS b FROM sales_invoice WHERE company_id=$1 AND id=$2'
  : 'SELECT i.branch_id AS b FROM credit_note c JOIN sales_invoice i ON i.company_id=c.company_id AND i.id=c.invoice_id WHERE c.company_id=$1 AND c.id=$2', [companyId, id])).rows[0]?.b ?? null

/* ---- one document ---- */
/** Minutes until a send without an answer is tried again; after the last one PROfixs stops and tells Finance. */
export const RETRY_MIN = [1, 5, 30, 120, 720]
/** Minutes until a sent document is asked about again; the last one repeats. */
const CHECK_MIN = [2, 5, 15, 60, 180, 360, 720]
const MAX_CHECKS = 30
export const BUSY = `now() + interval '5 minutes'`

export interface Step { action: 'send' | 'status'; ans: StatusAnswer | null; failed: string }
interface Taken { kind: 'invoice' | 'credit-note'; id: string; no: string; status: 'queued' | 'sent'; attempts: number; fails: number; checks: number; ref: string | null }

/** Hands one document over, or asks about it, and says what came of it. Never throws for a provider that does not answer. */
export async function talk(o: { con: AspConnector; conn: Conn }, doc: SubmitDoc, t: { ask: boolean; submit: boolean; ref: string }): Promise<Step> {
  const action = t.submit ? 'send' as const : 'status' as const
  try {
    if (t.ask) {
      const ans = await o.con.status(o.conn, { ...doc, ref: t.ref })
      if (ans.status !== 'unknown') return { action: 'status', ans, failed: '' }
      if (!t.submit) return { action, ans, failed: t.ref ? 'The provider does not know this document yet.' : 'The provider does not have this document.' }
    }
    return { action, ans: await o.con.submit(o.conn, doc), failed: '' }
  } catch (e) { return { action, ans: null, failed: (e as Error).message || 'The provider did not answer.' } }
}

/** Saves what came of it, sets when the server looks at it next, and tells Finance what it needs to know. */
export async function record(tx: Tx, companyId: string, t: Taken, s: Step, o: { by: Principal | null; test: boolean; polls: boolean; ip?: string; auditAs?: string }) {
  const ans: Answer | null = s.ans && s.ans.status !== 'unknown' ? s.ans : null
  const status = ans?.status ?? t.status, decided = status === 'accepted' || status === 'rejected'
  const fails = ans ? 0 : t.status === 'queued' ? t.fails + 1 : t.fails, checks = t.status === 'sent' && status === 'sent' ? t.checks + 1 : 0
  const next = decided ? null : status === 'queued' ? RETRY_MIN[fails - 1] ?? null : !o.polls || checks >= MAX_CHECKS ? null : CHECK_MIN[Math.min(checks, CHECK_MIN.length - 1)]!
  const saved = (await tx.query(`UPDATE einv_doc SET status=$4, asp_ref=COALESCE($5, asp_ref), reason=$6, last_error=NULLIF($7,''), fails=$8, checks=$9, busy_until=NULL, next_try_at=now() + $10::int * interval '1 minute',
      sent_at=CASE WHEN $4='queued' THEN sent_at ELSE COALESCE(sent_at, now()) END, decided_at=CASE WHEN $4 IN ('accepted','rejected') THEN now() ELSE NULL END, updated_at=now()
      WHERE company_id=$1 AND kind=$2 AND doc_id=$3 AND status=$11 AND attempts=$12`,
  [companyId, t.kind, t.id, status, ans?.ref ?? null, ans?.status === 'rejected' ? ans.reason : null, s.failed, fails, checks, next, t.status, t.attempts])).rowCount
  // someone else saved an answer meanwhile: theirs stands
  if (!saved) return
  const changed = status !== t.status
  // a background look that found nothing new is not written down each time
  if (o.by || changed || s.action === 'send') await tx.query(`INSERT INTO einv_attempt (company_id, kind, doc_id, user_id, action, result, asp_ref, message) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [companyId, t.kind, t.id, o.by?.userId ?? null, s.action, ans ? ans.status : 'failed', ans?.ref ?? t.ref, ans?.status === 'rejected' ? ans.reason : s.failed || null])
  if (o.by || changed) await audit(tx, o.by ?? { companyId, userId: null }, o.auditAs ?? s.action, 'einvoice', t.id, o.auditAs ? null : { status: t.status },
    { document: t.no, kind: t.kind, status, ref: ans?.ref ?? t.ref, test: o.test, ...(ans?.status === 'rejected' ? { reason: ans.reason } : {}), ...(s.failed ? { error: s.failed } : {}) }, o.ip)
  if (o.by) return
  const type = t.kind === 'invoice' ? 'sales_invoice' : 'credit_note', tag = o.test ? ' (test)' : ''
  const tell = async (event: string, title: string, body: string) => tellFinance(tx, companyId, await branchOf(tx, companyId, t.kind, t.id), { event, type, id: t.id, no: t.no, title: `${title}: ${t.no}${tag}`, body })
  if (ans?.status === 'rejected') await tell('einvoice.rejected', 'E-invoice rejected', ans.reason)
  else if (status === 'queued' && next === null) await tell('einvoice.stuck', 'E-invoice not sent', s.failed)
  else if (status === 'sent' && o.polls && checks === MAX_CHECKS) await tell('einvoice.waiting', 'E-invoice still without an answer', s.failed)
}

/** Takes one sent or queued document further: asks about it, and hands it over again if it never arrived. By a user, or by the server. */
export async function advance(db: Db, companyId: string, q: { kind: 'invoice' | 'credit-note'; id: string }, o: { by: Principal | null; again: boolean; ip?: string }): Promise<Step | null> {
  const t = await withCompany(db, companyId, async tx => {
    const row = (await tx.query<Taken & { provider: string; test: boolean; uuid: string; xml: string; busy: boolean }>(`SELECT kind, doc_id AS id, doc_no AS no, status, attempts, fails, checks, asp_ref AS ref, provider, test, einv_uuid::text AS uuid, xml, COALESCE(busy_until > now(), false) AS busy
      FROM einv_doc WHERE company_id=$1 AND kind=$2 AND doc_id=$3${o.by ? ' FOR UPDATE' : ` AND status IN ('queued','sent') AND next_try_at <= now() FOR UPDATE SKIP LOCKED`}`, [companyId, q.kind, q.id])).rows[0]
    if (!row) { if (o.by) throw conflict('This document has not been sent.'); return null }
    if (o.by && row.status !== 'queued' && row.status !== 'sent') throw conflict(`${row.no} is ${row.status as string} already.`)
    if (row.busy) { if (o.by) throw conflict(`${row.no} is being sent right now. Look again in a minute.`); return null }
    const c = await connOf(tx, companyId), use = opened(c)
    const later = (min: number | null) => tx.query(`UPDATE einv_doc SET next_try_at=now() + $4::int * interval '1 minute' WHERE company_id=$1 AND kind=$2 AND doc_id=$3`, [companyId, q.kind, q.id, min])
    if (row.provider !== c?.provider || row.test !== isTest(c)) { if (o.by) throw conflict(`${row.no} was sent through another connection, so this one cannot ask about it.`); await later(null); return null }
    if (typeof use === 'string') { if (o.by) throw conflict(use); await later(60); return null }
    const submit = row.status === 'queued' && c.sending && (!o.by || o.again)
    if (o.by && o.again && !submit) throw conflict(row.status === 'queued' ? 'Sending is switched off.' : `${row.no} is with the ASP already. Check its status instead.`)
    await tx.query(`UPDATE einv_doc SET busy_until=${BUSY}, next_try_at=${BUSY} WHERE company_id=$1 AND kind=$2 AND doc_id=$3`, [companyId, q.kind, q.id])
    return { row, use, submit, sending: c.sending }
  })
  if (!t) return null
  const { row, use, submit } = t
  const step = await talk(use, { kind: row.kind, number: row.no, uuid: row.uuid, xml: row.xml }, { ask: true, submit, ref: row.ref ?? '' })
  await withCompany(db, companyId, async tx => {
    // not sent because sending is off: that is not a failed try, and it goes on when sending is switched on again
    if (row.status === 'queued' && !submit && step.ans?.status === 'unknown') { await tx.query(`UPDATE einv_doc SET busy_until=NULL, last_error=$4, next_try_at=now() + interval '1 hour' WHERE company_id=$1 AND kind=$2 AND doc_id=$3`, [companyId, q.kind, q.id, step.failed]); if (!o.by) return
      await tx.query(`INSERT INTO einv_attempt (company_id, kind, doc_id, user_id, action, result, message) VALUES ($1,$2,$3,$4,'status','failed',$5)`, [companyId, q.kind, q.id, o.by.userId, step.failed]); return }
    await record(tx, companyId, row, step, { by: o.by, test: row.test, polls: use.con.id !== 'test', ip: o.ip })
  })
  return step
}

/** Sending is on again, or there is a new key: what waited goes on now. */
export const resume = (tx: Tx, companyId: string, c: ConnRow) => tx.query(`UPDATE einv_doc SET next_try_at=now(), fails=LEAST(fails, $4) WHERE company_id=$1 AND provider=$2 AND test=$3 AND (status='queued' OR (status='sent' AND $2 <> 'test'))`, [companyId, c.provider, isTest(c), RETRY_MIN.length - 1])

/* ---- receiving ---- */
export const EVERY_MIN = 10
const AT_ONCE = 100
const money = (s: string) => /^-?\d{1,14}(\.\d+)?$/.test(s) ? s : null
/** Fetches the suppliers' e-invoices waiting at the provider. Each is saved first and confirmed after, so none is lost. */
export async function receive(db: Db, companyId: string, by: Principal | null, ip?: string): Promise<{ count: number; error: string }> {
  const t = await withCompany(db, companyId, async tx => {
    const c = await connOf(tx, companyId), use = opened(c)
    if (typeof use === 'string') { if (by) throw conflict(use); await tx.query(`UPDATE einv_connection SET next_receive_at=now() + interval '1 hour' WHERE company_id=$1`, [companyId]); return null }
    if (!c!.receiving) { if (by) throw conflict('Receiving is switched off.'); return null }
    await tx.query(`UPDATE einv_connection SET next_receive_at=now() + $2::int * interval '1 minute' WHERE company_id=$1`, [companyId, EVERY_MIN])
    return { use, provider: c!.provider, test: isTest(c) }
  })
  if (!t) return { count: 0, error: '' }
  const { use: { con, conn }, provider, test } = t
  let count = 0, error = ''
  const got: { id: string; no: string; from: string }[] = []
  try {
    const list = await con.inbox(conn, () => withCompany(db, companyId, tx => samples(tx, companyId)))
    const had = new Set((await withCompany(db, companyId, tx => tx.query<{ r: string }>('SELECT remote_id AS r FROM einv_inbox WHERE company_id=$1 AND provider=$2 AND test=$3 AND remote_id = ANY($4)', [companyId, provider, test, list.map(x => x.id)]))).rows.map(r => r.r))
    // one that was saved but whose confirmation did not get through is confirmed again
    for (const x of list.filter(x => had.has(x.id)).slice(0, 20)) await con.taken(conn, x.id).catch(() => { /* next time */ })
    let failed = 0
    for (const x of list.filter(x => !had.has(x.id)).slice(0, AT_ONCE)) {
      let xml: string
      try { xml = x.xml ?? await con.fetchOne(conn, x.id) } catch (e) { error = (e as Error).message; if (++failed >= 3) break; continue }
      const saved = await withCompany(db, companyId, tx => keep(tx, companyId, { provider, test, remoteId: x.id, xml }))
      if (saved) { count++; got.push(saved) }
      await con.taken(conn, x.id).catch(() => { /* saved here; the provider is told the next time it lists it */ })
    }
  } catch (e) { error = (e as Error).message || 'The provider did not answer.' }
  await withCompany(db, companyId, async tx => {
    await tx.query('UPDATE einv_connection SET received_at=CASE WHEN $2 OR $4 > 0 THEN now() ELSE received_at END, receive_note=NULLIF($3,\'\') WHERE company_id=$1', [companyId, !error, error, count])
    if (count || by) await audit(tx, by ?? { companyId, userId: null }, 'receive', 'einvoice_inbox', companyId, null, { received: count, test, ...(error ? { error } : {}) }, ip)
    if (count && !by) await tellFinance(tx, companyId, null, { event: 'einvoice.received', type: 'einv_inbox', id: got[0]!.id, no: got[0]!.no,
      title: count === 1 ? `Supplier e-invoice received: ${got[0]!.no}${test ? ' (test)' : ''}` : `${count} supplier e-invoices received${test ? ' (test)' : ''}`, body: [...new Set(got.map(g => g.from).filter(Boolean))].slice(0, 5).join(', ') })
  })
  return { count, error }
}

async function keep(tx: Tx, companyId: string, x: { provider: string; test: boolean; remoteId: string; xml: string }) {
  let e: EInvRead | null = null, problem = ''
  // text the database cannot hold is taken out; it is never part of an XML document
  const xml = x.xml.replaceAll('\u0000', '')
  try { e = readEInvoice(xml) } catch (err) { problem = `It could not be read: ${err instanceof XmlError ? err.message : 'it is not an e-invoice'}.` }
  const id = randomUUID()
  const r = await tx.query(`INSERT INTO einv_inbox (company_id, id, provider, test, remote_id, kind, doc_no, doc_date, due_date, supplier_name, supplier_trn, order_ref, billing_ref, currency, net, vat, total, problem, xml)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) ON CONFLICT (company_id, provider, test, remote_id) DO NOTHING`,
  [companyId, id, x.provider, x.test, x.remoteId, e?.kind ?? 'unreadable', e?.no ?? '', e?.date || null, e?.dueDate || null, e?.supplier.name ?? '', e?.supplier.trn ?? '', e?.orderRef ?? '', e?.billingRef ?? '', e?.currency || 'AED',
    money(e?.net ?? ''), money(e?.vat ?? ''), money(e?.total ?? ''), problem, xml])
  return r.rowCount ? { id, no: e?.no || x.remoteId.slice(0, 40), from: e?.supplier.name ?? '' } : null
}

/* ---- the server's timer ---- */
async function sweepOne(db: Db, companyId: string) {
  const t = await withCompany(db, companyId, async tx => ({
    docs: (await tx.query<{ kind: 'invoice' | 'credit-note'; id: string }>(`SELECT kind, doc_id AS id FROM einv_doc WHERE company_id=$1 AND status IN ('queued','sent') AND next_try_at <= now() ORDER BY next_try_at LIMIT 50`, [companyId])).rows,
    inbox: !!(await tx.query(`SELECT 1 FROM einv_connection WHERE company_id=$1 AND receiving AND provider <> 'test' AND next_receive_at <= now()`, [companyId])).rowCount }))
  let silent = 0
  // a provider that does not answer three times in a row is left alone until the next look
  for (const d of t.docs) { const s = await advance(db, companyId, d, { by: null, again: true }); silent = s && !s.ans ? silent + 1 : 0; if (silent >= 3) break }
  if (t.inbox) await receive(db, companyId, null)
}
/** Everything that is due, in every company, a few companies at a time. */
export async function sweepEInvoices(db: Db) {
  const ids = await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT einv_companies_due() AS id')).rows.map(r => r.id))
  for (let i = 0; i < ids.length; i += 5) await Promise.all(ids.slice(i, i + 5).map(id => sweepOne(db, id).catch(e => console.error(`e-invoicing failed for ${id}:`, (e as Error).message))))
}
