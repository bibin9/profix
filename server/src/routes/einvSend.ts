import type { FastifyInstance } from 'fastify'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, requirePerm, notFound, badRequest, HttpError, type Principal } from '../access.js'
import { me } from '../app.js'
import { sealKey } from '../ask.js'
import { checkAddress } from '../process/links.js'
import { configOf, connectorOf, ProviderConfigZ, type ProviderConfig, type SubmitDoc } from '../einvAsp.js'
import { advance, BUSY, connOf, isTest, opened, receive, record, resume, talk, type ConnRow } from '../einvWork.js'
import { docs, payloads, settingsOf, pintAeXml, type Settings } from './einvoice.js'

/* Report step 3B (21 Dec, e-invoicing design PR 2): the connection layer, a status for every document, and Send.
   - The connection is off until Finance switches sending on, and only the test connection exists so far: it never leaves
     PROfixs, and every status it gives is marked as a test.
   - The ASP key is sealed on the server, shown only as its last four characters, and never written to the audit log.
   - A document is Queued while it is being handed over, Sent once the ASP has taken it, and Accepted or Rejected only on
     the ASP's own answer to a status check. Nothing is marked Accepted by PROfixs itself.
   - Each document's e-invoice ID is fixed (the UUID the XML download already carries), so a retry is the same document.
   - Send shows only for a ready document dated from go-live that has not been sent; Send again only after a rejection,
     once the document has changed; Check status only while it waits for the ASP's answer.
   - Every send, status check, key and setting change goes in the Audit Log.
   25 Dec: a provider's own web API can be set up beside the test connection (einvAsp.ts), a send without an answer is tried
   again and a sent document is asked about by the server itself (einvWork.ts), and suppliers' e-invoices are received
   (einvReceive.ts). A test status is never carried over: once another connection is used, a document only sent as a test
   counts as not sent, and one sent for real is left as it is. */

export const einvUuid = (companyId: string, docId: string) => {
  const h = createHash('md5').update(`${companyId}:${docId}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export { connOf }

/** The connection as the browser sees it: never the key, only its last four characters. */
export function connectionView(c: ConnRow | null, s: Settings | null) {
  const con = connectorOf(c?.provider ?? 'test')
  return {
    provider: c?.provider ?? 'test', providerName: (c?.provider !== 'test' && c?.name) || (con?.name ?? 'Test connection'), test: isTest(c),
    name: c?.name ?? '', environment: c?.environment ?? 'sandbox', config: configOf(c?.config),
    receiving: !!c?.receiving, receivedAt: c?.receivedAt ?? null, receiveNote: c?.receiveNote ?? null,
    sending: !!c?.sending, mode: c?.mode ?? 'manual', keyHint: c?.keyHint ?? null, keySetAt: c?.keySetAt ?? null, keySetBy: c?.keySetBy ?? null,
    testedAt: c?.testedAt ?? null, testOk: c?.testOk ?? null, testNote: c?.testNote ?? null, updatedAt: c?.updatedAt ?? null, updatedBy: c?.updatedBy ?? null,
    // Tally's own e-invoicing sends for a company that chose TallyPrime, so PROfixs itself never sends there
    tally: s?.asp === 'tally',
    // what stops a Send, in plain words; empty when documents can be sent
    blocked: !s ? 'Set up e-invoicing first.' : s.asp === 'tally' ? 'TallyPrime sends your e-invoices, not PROfixs.' : !s.goLive ? 'Set the go-live date in Setup first.'
      : !c?.keyEnc ? 'Save the connection key first.' : !c.sending ? 'Sending is switched off.' : '',
  }
}

export interface SendRow { kind: string; docId: string; status: 'queued' | 'sent' | 'accepted' | 'rejected'; test: boolean; provider: string; uuid: string; busy: boolean; fails: number; lastError: string | null; nextTryAt: string | null; aspRef: string | null; reason: string | null; xmlHash: string; attempts: number
  sentAt: string | null; decidedAt: string | null; updatedAt: string }
const SEND_SQL = `SELECT kind, doc_id AS "docId", status, test, provider, einv_uuid::text AS uuid, COALESCE(busy_until > now(), false) AS busy, fails, last_error AS "lastError",
  CASE WHEN status='queued' AND fails > 0 THEN to_char(next_try_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') END AS "nextTryAt", asp_ref AS "aspRef", reason, xml_hash AS "xmlHash", attempts,
  to_char(sent_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "sentAt", to_char(decided_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "decidedAt",
  to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt" FROM einv_doc WHERE company_id=$1`
export async function sendRows(tx: Tx, companyId: string, one?: { kind: string; id: string }) {
  const r = (await tx.query<SendRow>(`${SEND_SQL}${one ? ' AND kind=$2 AND doc_id=$3' : ''}`, one ? [companyId, one.kind, one.id] : [companyId])).rows
  return new Map(r.map(x => [`${x.kind}:${x.docId}`, x]))
}

export const STATUS_LABEL = { queued: 'Queued', sent: 'Sent', accepted: 'Accepted', rejected: 'Rejected' } as const
/** Sent through the connection used now. */
const mine = (row: Pick<SendRow, 'provider' | 'test'>, c: { provider: string; test: boolean }) => row.provider === c.provider && row.test === c.test
/** A test send through a connection no longer used never counted: the document is as good as not sent. */
export const counts = (row: SendRow, c: { provider: string; test: boolean }) => !row.test || mine(row, c)
/** Where one document stands and which one step is valid next. */
export function sendState(any: SendRow | undefined, o: { ready: boolean; beforeGoLive: boolean; xmlHash: string; connection: { blocked: string; provider: string; test: boolean; sending: boolean }; canPost: boolean }) {
  const row = any && counts(any, o.connection) ? any : undefined
  const changed = !!row && row.status === 'rejected' && row.xmlHash !== o.xmlHash
  const free = !o.connection.blocked && o.canPost && o.ready && !o.beforeGoLive
  const own = !!row && mine(row, o.connection)
  return {
    status: row?.status ?? null, label: row ? `${STATUS_LABEL[row.status]}${row.test ? ' (test)' : ''}` : 'Not sent', test: row?.test ?? false,
    aspRef: row?.aspRef ?? null, reason: row?.reason ?? null, attempts: row?.attempts ?? 0, sentAt: row?.sentAt ?? null, decidedAt: row?.decidedAt ?? null,
    changedSinceRejection: changed,
    // a send that got no answer: why, how often, and when PROfixs tries by itself again (empty once it has stopped)
    fails: row?.fails ?? 0, lastError: row?.lastError ?? null, nextTryAt: o.connection.sending ? row?.nextTryAt ?? null : null,
    canSend: free && !row,
    // a real provider may have refused for a reason outside PROfixs (the buyer was not registered yet), so the same document can go again
    canSendAgain: free && own && row.status === 'rejected' && (changed || row.provider !== 'test'),
    canRetry: !o.connection.blocked && o.canPost && own && row.status === 'queued' && !row.busy,
    canCheck: o.canPost && own && (row.status === 'sent' || (row.status === 'queued' && !!o.connection.blocked && !row.busy)),
  }
}
export type SendState = ReturnType<typeof sendState>

/** The XML of one document as it would go out now, with its fixed e-invoice ID. */
export async function currentXml(tx: Tx, p: Principal, s: Settings | null, kind: 'invoice' | 'credit-note', id: string) {
  const list = await docs(tx, p, '0001-01-01', { kind, id })
  if (!list.length) throw notFound(kind === 'invoice' ? 'Invoice' : 'Credit note')
  const [c] = await payloads(tx, p, s, list)
  const uuid = einvUuid(p.companyId, id), xml = pintAeXml(c!.payload, uuid)
  return { c: c!, uuid, xml, hash: sha(xml) }
}

const Kind = z.object({ kind: z.enum(['invoice', 'credit-note']), id: z.string().min(1).max(80) })
const conflict = (m: string) => new HttpError(409, m, 'conflict')

export async function eInvSendRoutes(app: FastifyInstance) {
  const db = app.db

  /** The connection: which one, and whether sending is on. Off by default; switching it off stops every Send at once. */
  app.put('/einvoicing/connection', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ sending: z.boolean() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const s = await settingsOf(tx, p.companyId)
      const before = await connOf(tx, p.companyId)
      if (b.sending) {
        if (!s) throw badRequest('Set up e-invoicing first.')
        if (s.asp === 'tally') throw badRequest('TallyPrime sends your e-invoices, so sending from PROfixs stays off.')
        if (!s.goLive) throw badRequest('Set the go-live date in Setup before switching sending on.')
        if (!before?.keyEnc) throw badRequest('Save the connection key before switching sending on.')
        mustWork(before, s)
      }
      await tx.query(`INSERT INTO einv_connection (company_id, sending, updated_by) VALUES ($1,$2,$3)
        ON CONFLICT (company_id) DO UPDATE SET sending=EXCLUDED.sending, updated_by=EXCLUDED.updated_by, updated_at=now()`, [p.companyId, b.sending, p.userId])
      const after = (await connOf(tx, p.companyId))!
      if (b.sending) await resume(tx, p.companyId, after)
      await audit(tx, p, b.sending ? 'sending-on' : 'sending-off', 'einvoice_connection', p.companyId,
        before ? { provider: before.provider, sending: before.sending } : null, { provider: after.provider, sending: b.sending, ...(after.provider === 'test' ? {} : { environment: after.environment }) }, req.ip)
      return connectionView(after, s)
    })
  })

  /** Which connection: the test one, or the provider's own web API and how to reach it. Whatever changes, sending and
      receiving go off until it is tested again. The saved key belongs to one address, so it is removed when that changes. */
  app.put('/einvoicing/connection/provider', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ provider: z.enum(['test', 'http']), name: z.string().trim().max(80).default(''), environment: z.enum(['sandbox', 'live']).default('sandbox'), config: ProviderConfigZ.default(() => ProviderConfigZ.parse({})) }).parse(req.body)
    const http = b.provider === 'http', environment = http ? b.environment : 'sandbox'
    const config = http ? checked(b.config) : ProviderConfigZ.parse({})
    if (http && !b.name) throw badRequest('Enter the provider\'s name.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('INSERT INTO einv_connection (company_id, updated_by) VALUES ($1,$2) ON CONFLICT (company_id) DO NOTHING', [p.companyId, p.userId])
      await tx.query('SELECT 1 FROM einv_connection WHERE company_id=$1 FOR UPDATE', [p.companyId])
      const s = await settingsOf(tx, p.companyId), before = (await connOf(tx, p.companyId))!, was = configOf(before.config)
      const place = (provider: string, env: string, c: ProviderConfig) => provider === 'test' ? 'test' : [provider, env, hostOf(c.baseUrl), c.auth === 'oauth' ? hostOf(c.tokenUrl) : ''].join('|')
      const moved = place(before.provider, before.environment, was) !== place(b.provider, environment, config)
      const other = moved || (http && JSON.stringify(was) !== JSON.stringify(config))
      // one PROfixs has stopped asking about does not hold the change for ever
      const waiting = moved ? (await tx.query<{ no: string }>(`SELECT doc_no AS no FROM einv_doc WHERE company_id=$1 AND NOT test AND status IN ('queued','sent') AND next_try_at IS NOT NULL ORDER BY updated_at LIMIT 1`, [p.companyId])).rows[0] : undefined
      if (waiting) throw conflict(`${waiting.no} is still waiting for an answer from ${before.name || 'the provider'}. Change the provider once it is decided.`)
      await tx.query(`UPDATE einv_connection SET provider=$2, name=$3, environment=$4, config=$5, updated_by=$6, updated_at=now()
          ${other ? ', sending=false, receiving=false, tested_at=NULL, test_ok=NULL, test_note=NULL, receive_note=NULL, next_receive_at=NULL' : ''}${moved ? ', key_enc=NULL, key_hint=NULL, key_set_at=NULL, key_set_by=NULL, received_at=NULL' : ''} WHERE company_id=$1`,
      [p.companyId, b.provider, http ? b.name : '', environment, JSON.stringify(http ? config : {}), p.userId])
      const shown = (c: { provider: string; name: string; environment: string }, x: ProviderConfig) => c.provider === 'test' ? { provider: 'test' } : { provider: c.provider, name: c.name, environment: c.environment, config: x }
      await audit(tx, p, 'provider', 'einvoice_connection', p.companyId, shown(before, was), { ...shown({ provider: b.provider, name: b.name, environment }, config), ...(moved && before.keyEnc ? { keyRemoved: true } : {}) }, req.ip)
      return connectionView(await connOf(tx, p.companyId), s)
    })
  })

  /** Whether suppliers' e-invoices are fetched: every few minutes from a provider, or when asked on the test connection. */
  app.put('/einvoicing/connection/receiving', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { on } = z.object({ on: z.boolean() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const s = await settingsOf(tx, p.companyId), before = await connOf(tx, p.companyId)
      if (on) {
        if (!s) throw badRequest('Set up e-invoicing first.')
        if (s.asp === 'tally') throw badRequest('TallyPrime handles your e-invoices, so receiving in PROfixs stays off.')
        if (!before?.keyEnc) throw badRequest('Save the connection key before switching receiving on.')
        mustWork(before, s)
        if (before.provider === 'http' && !configOf(before.config).inboxPath) throw badRequest('Enter the received path in the provider\'s API details first.')
      }
      if (!before) throw notFound('Connection')
      await tx.query('UPDATE einv_connection SET receiving=$2, next_receive_at=CASE WHEN $2 THEN now() END, receive_note=NULL, updated_by=$3, updated_at=now() WHERE company_id=$1', [p.companyId, on, p.userId])
      await audit(tx, p, on ? 'receiving-on' : 'receiving-off', 'einvoice_connection', p.companyId, { receiving: before.receiving }, { receiving: on }, req.ip)
      return connectionView(await connOf(tx, p.companyId), s)
    })
  })

  /** The connection key: sealed on the server, and only its last four characters ever shown. Saving a new key clears
      the last test, so it has to be tested again. */
  app.put('/einvoicing/connection/key', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { key } = z.object({ key: z.string().trim().min(1, 'Enter the key.').max(500) }).parse(req.body)
    if (/\s/.test(key)) throw badRequest('A key has no spaces in it. Copy it again from the ASP.')
    return withCompany(db, p.companyId, async tx => {
      const before = await connOf(tx, p.companyId)
      const auth = before?.provider === 'http' ? configOf(before.config).auth : ''
      if ((auth === 'basic' || auth === 'oauth') && !/^[^:]+:.+/.test(key)) throw badRequest('This provider signs in with an ID and a secret. Enter them as ID:secret, with a colon between.')
      const hint = `…${key.slice(-4)}`
      await tx.query(`INSERT INTO einv_connection (company_id, key_enc, key_hint, key_set_at, key_set_by, updated_by) VALUES ($1,$2,$3,now(),$4,$4)
        ON CONFLICT (company_id) DO UPDATE SET key_enc=EXCLUDED.key_enc, key_hint=EXCLUDED.key_hint, key_set_at=now(), key_set_by=EXCLUDED.key_set_by,
          tested_at=NULL, test_ok=NULL, test_note=NULL, updated_by=EXCLUDED.updated_by, updated_at=now()`, [p.companyId, sealKey(key), hint, p.userId])
      // the audit log keeps the last four characters only, never the key
      await audit(tx, p, before?.keyEnc ? 'replace-key' : 'save-key', 'einvoice_connection', p.companyId, before?.keyHint ? { key: before.keyHint } : null, { key: hint }, req.ip)
      return connectionView(await connOf(tx, p.companyId), await settingsOf(tx, p.companyId))
    })
  })

  /** Removes the key; sending switches off with it. */
  app.post('/einvoicing/connection/key/remove', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    return withCompany(db, p.companyId, async tx => {
      const before = await connOf(tx, p.companyId)
      if (!before?.keyEnc) throw notFound('Connection key')
      await tx.query(`UPDATE einv_connection SET key_enc=NULL, key_hint=NULL, key_set_at=NULL, key_set_by=NULL, sending=false, receiving=false, next_receive_at=NULL, tested_at=NULL, test_ok=NULL, test_note=NULL, updated_by=$2, updated_at=now() WHERE company_id=$1`, [p.companyId, p.userId])
      await audit(tx, p, 'remove-key', 'einvoice_connection', p.companyId, { key: before.keyHint, sending: before.sending }, { key: null, sending: false }, req.ip)
      return connectionView(await connOf(tx, p.companyId), await settingsOf(tx, p.companyId))
    })
  })

  /** Tries the saved key against the connection. */
  app.post('/einvoicing/connection/test', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const c = await withCompany(db, p.companyId, tx => connOf(tx, p.companyId))
    if (!c?.keyEnc) throw badRequest('Save the connection key first.')
    const use = opened(c)
    // the provider is asked with no transaction open, so a slow one holds nothing
    const r = typeof use === 'string' ? { ok: false, message: use } : await use.con.check(use.conn)
    return withCompany(db, p.companyId, async tx => {
      // only the key and the address that were tested are marked as tested
      const saved = (await tx.query('UPDATE einv_connection SET tested_at=now(), test_ok=$2, test_note=$3 WHERE company_id=$1 AND key_enc=$4 AND config=$5::jsonb AND provider=$6', [p.companyId, r.ok, r.message, c.keyEnc, JSON.stringify(c.config), c.provider])).rowCount
      if (!saved) throw conflict('The connection was changed while it was being tested. Test it again.')
      const now = (await connOf(tx, p.companyId))!
      if (r.ok && now.sending) await resume(tx, p.companyId, now)
      await audit(tx, p, 'test', 'einvoice_connection', p.companyId, null, { ok: r.ok, message: r.message }, req.ip)
      return { ...r, connection: connectionView(now, await settingsOf(tx, p.companyId)) }
    })
  })

  /** The e-invoice status of every document sent, for the invoice and credit note lists. Empty until sending is used. */
  app.get('/einvoicing/statuses', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => {
      const c = await connOf(tx, p.companyId)
      const via = { provider: c?.provider ?? 'test', test: isTest(c) }
      const rows = c ? [...(await sendRows(tx, p.companyId)).values()].filter(r => counts(r, via)) : []
      return { used: !!c?.sending || rows.length > 0, docs: rows.map(r => ({ kind: r.kind, id: r.docId, status: r.status, label: `${STATUS_LABEL[r.status]}${r.test ? ' (test)' : ''}` })) }
    })
  })

  /** Every attempt on one document, newest first. */
  app.get('/einvoicing/:kind/:id/attempts', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = Kind.parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      if (!(await docs(tx, p, '0001-01-01', q)).length) throw notFound(q.kind === 'invoice' ? 'Invoice' : 'Credit note')
      return (await tx.query(`SELECT to_char(a.at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, COALESCE(u.name, a.user_id, 'PROfixs') AS "by", a.action, a.result, a.asp_ref AS "aspRef", a.message
        FROM einv_attempt a LEFT JOIN app_user u ON u.company_id=a.company_id AND u.id=a.user_id WHERE a.company_id=$1 AND a.kind=$2 AND a.doc_id=$3 ORDER BY a.id DESC LIMIT 50`, [p.companyId, q.kind, q.id])).rows
    })
  })

  /** Send, or Send again after a fixed rejection. The document is claimed first (Queued), so two presses at once send it
      once; it is handed to the ASP after that claim is saved, and the ASP's answer is saved after. */
  app.post('/einvoicing/:kind/:id/send', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const q = Kind.parse(req.params)
    const claim = await withCompany(db, p.companyId, async tx => {
      const s = await settingsOf(tx, p.companyId)
      const c = await connOf(tx, p.companyId)
      // a document outside the user's branches is not found, whatever the connection
      const { c: doc, uuid, xml, hash } = await currentXml(tx, p, s, q.kind, q.id)
      const v = connectionView(c, s)
      if (v.blocked) throw conflict(v.blocked)
      const use = opened(c)
      if (typeof use === 'string') throw conflict(use)
      const { con } = use, test = isTest(c)
      if (doc.doc.date < s!.goLive!) throw conflict(`This document is dated before e-invoicing goes live on ${s!.goLive}, so it is not sent.`)
      if (doc.issues.length) throw conflict(`Fix these first: ${doc.issues.map(i => i.field).join(', ')}.`)
      const inserted = (await tx.query(`INSERT INTO einv_doc (company_id, kind, doc_id, doc_no, einv_uuid, provider, test, status, xml_hash, xml, attempts, busy_until, next_try_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'queued',$8,$9,1,${BUSY},${BUSY}) ON CONFLICT (company_id, kind, doc_id) DO NOTHING RETURNING 1`, [p.companyId, q.kind, q.id, doc.doc.no, uuid, con.id, test, hash, xml])).rowCount
      let sub: SubmitDoc = { kind: q.kind, number: doc.doc.no, uuid, xml }, attempts = 1
      if (!inserted) {
        const row = (await tx.query<{ status: string; xmlHash: string; attempts: number; provider: string; test: boolean }>(`SELECT status, xml_hash AS "xmlHash", attempts, provider, test FROM einv_doc WHERE company_id=$1 AND kind=$2 AND doc_id=$3 FOR UPDATE`, [p.companyId, q.kind, q.id])).rows[0]!
        if (row.provider === con.id && row.test === test) {
          if (row.status === 'accepted') throw conflict(`${doc.doc.no} was accepted already. It is not sent again.`)
          if (row.status !== 'rejected') throw conflict(`${doc.doc.no} is with the ASP already. Check its status instead.`)
          if (row.xmlHash === hash && con.id === 'test') throw conflict(`${doc.doc.no} has not changed since it was rejected. Fix the reason first, then send it again.`)
          // a corrected document goes to a provider under a new ID, where the one it refused stays refused
          if (con.id !== 'test' && use.conn.config.newIdAfterRejection) { const id = einvUuid(p.companyId, `${q.id}:r${row.attempts}`); sub = { ...sub, uuid: id, xml: pintAeXml(doc.payload, id) } }
          attempts = row.attempts + 1
        } else if (!row.test) throw conflict(`${doc.doc.no} was sent for real through another connection. It is not sent again.`)
        await tx.query(`UPDATE einv_doc SET status='queued', provider=$4, test=$5, xml_hash=$6, xml=$7, einv_uuid=$8, attempts=$9, reason=NULL, asp_ref=NULL, sent_at=NULL, decided_at=NULL, fails=0, checks=0, last_error=NULL, busy_until=${BUSY}, next_try_at=${BUSY}, updated_at=now()
          WHERE company_id=$1 AND kind=$2 AND doc_id=$3`, [p.companyId, q.kind, q.id, con.id, test, hash, sub.xml, sub.uuid, attempts])
      }
      await tx.query(`INSERT INTO einv_attempt (company_id, kind, doc_id, user_id, action, result) VALUES ($1,$2,$3,$4,'send','queued')`, [p.companyId, q.kind, q.id, p.userId])
      return { use, sub, test, attempts }
    })
    // the hand-over happens outside the claim, so a slow ASP never holds the invoice; a failure leaves it Queued, and
    // the server tries again by itself, asking the ASP for it by its ID first
    const step = await talk(claim.use, claim.sub, { ask: false, submit: true, ref: '' })
    return withCompany(db, p.companyId, async tx => {
      await record(tx, p.companyId, { ...q, no: claim.sub.number, status: 'queued', attempts: claim.attempts, fails: 0, checks: 0, ref: null }, step,
        { by: p, test: claim.test, polls: claim.use.con.id !== 'test', ip: req.ip, auditAs: claim.attempts > 1 ? 'send-again' : 'send' })
      return { result: step.ans && step.ans.status !== 'unknown' ? step.ans.status : 'queued', ...(step.failed ? { error: step.failed } : {}), state: await stateOf(tx, p, q.kind, q.id) }
    })
  })

  /** Asks the ASP where a sent document stands (status), or tries one that got no answer again now (retry): the ASP is asked
      for it first, and it is handed over again only if it never arrived. Accepted and Rejected come only from the ASP. */
  for (const step of ['status', 'retry'] as const) app.post(`/einvoicing/:kind/:id/${step}`, async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const q = Kind.parse(req.params)
    await withCompany(db, p.companyId, async tx => {
      if (!(await docs(tx, p, '0001-01-01', q)).length) throw notFound(q.kind === 'invoice' ? 'Invoice' : 'Credit note')
      if (step === 'retry') { const v = connectionView(await connOf(tx, p.companyId), await settingsOf(tx, p.companyId)); if (v.blocked) throw conflict(v.blocked) }
    })
    const r = await advance(db, p.companyId, q, { by: p, again: step === 'retry', ip: req.ip })
    return withCompany(db, p.companyId, async tx => {
      const state = await stateOf(tx, p, q.kind, q.id)
      return { result: state.status, ...(r?.failed ? { error: r.failed } : {}), state }
    })
  })

  /** Check now: fetches the suppliers' e-invoices waiting at the provider. */
  app.post('/einvoicing/receive', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    return receive(db, p.companyId, p, req.ip)
  })
}

const hostOf = (u: string) => { try { return new URL(u).origin } catch { return '' } }
/** The provider's addresses, checked as every address PROfixs sends to is. */
function checked(c: ProviderConfig): ProviderConfig {
  if (!c.baseUrl) throw badRequest('Enter the provider\'s API address. It starts with https://')
  const base = checkAddress(c.baseUrl)
  if (base.search || c.baseUrl.includes('#')) throw badRequest('Leave everything from the ? on out of the API address.')
  if (!c.submitPath) throw badRequest('Enter the send path from the provider\'s API documentation.')
  if (!c.statusPath || !/\{(ref|uuid)\}/.test(c.statusPath)) throw badRequest('The status path needs {ref} or {uuid} where the document\'s ID goes.')
  if (c.inboxPath && !c.inboxDocPath.includes('{id}') && !c.inboxXmlField) throw badRequest('The received document path needs {id} where the document\'s ID goes.')
  if (!c.acceptedWords || !c.rejectedWords) throw badRequest('Enter the words the provider uses for accepted and rejected.')
  if (c.auth === 'oauth') { if (!c.tokenUrl) throw badRequest('Enter the provider\'s sign-in (token) address.'); checkAddress(c.tokenUrl) }
  return { ...c, baseUrl: c.baseUrl.replace(/\/+$/, ''), tokenUrl: c.auth === 'oauth' ? c.tokenUrl : '' }
}
/** A provider's connection is used only once its test passed, and for real documents only once the provider is appointed. */
function mustWork(c: ConnRow, s: Settings) {
  if (c.provider === 'test') return
  if (!c.testOk) throw badRequest('Test the connection first. It can be switched on once the provider takes the key.')
  if (c.environment === 'live' && !s.appointed) throw badRequest('Real e-invoices need an appointed provider. Tick "appointed" in Setup once the agreement is signed and the FTA knows.')
}

/** One document's send state, as the invoice panel shows it. */
export async function stateOf(tx: Tx, p: Principal, kind: 'invoice' | 'credit-note', id: string): Promise<SendState> {
  const s = await settingsOf(tx, p.companyId)
  const { c, hash } = await currentXml(tx, p, s, kind, id)
  const row = (await sendRows(tx, p.companyId, { kind, id })).get(`${kind}:${id}`)
  const v = connectionView(await connOf(tx, p.companyId), s)
  const canPost = can(p, 'finance', 'post')
  return sendState(row, { ready: !c.issues.length, beforeGoLive: !s?.goLive || c.doc.date < s.goLive, xmlHash: hash, connection: v, canPost })
}
