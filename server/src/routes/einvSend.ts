import type { FastifyInstance } from 'fastify'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, requirePerm, notFound, badRequest, HttpError, type Principal } from '../access.js'
import { me } from '../app.js'
import { sealKey, openKey } from '../ask.js'
import { connectorOf, type Answer, type SubmitDoc } from '../einvAsp.js'
import { docs, payloads, settingsOf, pintAeXml, type Settings } from './einvoice.js'

/* Report step 3B (21 Dec, e-invoicing design PR 2): the connection layer, a status for every document, and Send.
   - The connection is off until Finance switches sending on, and only the test connection exists so far: it never leaves
     PROfix, and every status it gives is marked as a test.
   - The ASP key is sealed on the server, shown only as its last four characters, and never written to the audit log.
   - A document is Queued while it is being handed over, Sent once the ASP has taken it, and Accepted or Rejected only on
     the ASP's own answer to a status check. Nothing is marked Accepted by PROfix itself.
   - Each document's e-invoice ID is fixed (the UUID the XML download already carries), so a retry is the same document.
   - Send shows only for a ready document dated from go-live that has not been sent; Send again only after a rejection,
     once the document has changed; Check status only while it waits for the ASP's answer.
   - Every send, status check, key and setting change goes in the Audit Log. */

export const einvUuid = (companyId: string, docId: string) => {
  const h = createHash('md5').update(`${companyId}:${docId}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export interface ConnRow { provider: string; sending: boolean; mode: string; keyEnc: string | null; keyHint: string | null; keySetAt: string | null; keySetBy: string | null
  testedAt: string | null; testOk: boolean | null; testNote: string | null; updatedAt: string | null; updatedBy: string | null }
const CONN_SQL = `SELECT provider, sending, mode, key_enc AS "keyEnc", key_hint AS "keyHint",
  to_char(key_set_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "keySetAt", (SELECT name FROM app_user u WHERE u.company_id=c.company_id AND u.id=c.key_set_by) AS "keySetBy",
  to_char(tested_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "testedAt", test_ok AS "testOk", test_note AS "testNote",
  to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt", (SELECT name FROM app_user u WHERE u.company_id=c.company_id AND u.id=c.updated_by) AS "updatedBy"
  FROM einv_connection c WHERE company_id=$1`
export const connOf = async (tx: Tx, companyId: string) => (await tx.query<ConnRow>(CONN_SQL, [companyId])).rows[0] ?? null

/** The connection as the browser sees it: never the key, only its last four characters. */
export function connectionView(c: ConnRow | null, s: Settings | null) {
  const con = connectorOf(c?.provider ?? 'test')
  return {
    provider: c?.provider ?? 'test', providerName: con?.name ?? 'Test connection', test: con?.test ?? true,
    sending: !!c?.sending, mode: c?.mode ?? 'manual', keyHint: c?.keyHint ?? null, keySetAt: c?.keySetAt ?? null, keySetBy: c?.keySetBy ?? null,
    testedAt: c?.testedAt ?? null, testOk: c?.testOk ?? null, testNote: c?.testNote ?? null, updatedAt: c?.updatedAt ?? null, updatedBy: c?.updatedBy ?? null,
    // Tally's own e-invoicing sends for a company that chose TallyPrime, so PROfix itself never sends there
    tally: s?.asp === 'tally',
    // what stops a Send, in plain words; empty when documents can be sent
    blocked: !s ? 'Set up e-invoicing first.' : s.asp === 'tally' ? 'TallyPrime sends your e-invoices, not PROfix.' : !s.goLive ? 'Set the go-live date in Setup first.'
      : !c?.keyEnc ? 'Save the connection key first.' : !c.sending ? 'Sending is switched off.' : '',
  }
}

export interface SendRow { kind: string; docId: string; status: 'queued' | 'sent' | 'accepted' | 'rejected'; test: boolean; aspRef: string | null; reason: string | null; xmlHash: string; attempts: number
  sentAt: string | null; decidedAt: string | null; updatedAt: string }
const SEND_SQL = `SELECT kind, doc_id AS "docId", status, test, asp_ref AS "aspRef", reason, xml_hash AS "xmlHash", attempts,
  to_char(sent_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "sentAt", to_char(decided_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "decidedAt",
  to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt" FROM einv_doc WHERE company_id=$1`
export async function sendRows(tx: Tx, companyId: string, one?: { kind: string; id: string }) {
  const r = (await tx.query<SendRow>(`${SEND_SQL}${one ? ' AND kind=$2 AND doc_id=$3' : ''}`, one ? [companyId, one.kind, one.id] : [companyId])).rows
  return new Map(r.map(x => [`${x.kind}:${x.docId}`, x]))
}

export const STATUS_LABEL = { queued: 'Queued', sent: 'Sent', accepted: 'Accepted', rejected: 'Rejected' } as const
/** Where one document stands and which one step is valid next. */
export function sendState(row: SendRow | undefined, o: { ready: boolean; beforeGoLive: boolean; xmlHash: string; blocked: string; canPost: boolean }) {
  const changed = !!row && row.status === 'rejected' && row.xmlHash !== o.xmlHash
  const free = !o.blocked && o.canPost && o.ready && !o.beforeGoLive
  return {
    status: row?.status ?? null, label: row ? `${STATUS_LABEL[row.status]}${row.test ? ' (test)' : ''}` : 'Not sent', test: row?.test ?? false,
    aspRef: row?.aspRef ?? null, reason: row?.reason ?? null, attempts: row?.attempts ?? 0, sentAt: row?.sentAt ?? null, decidedAt: row?.decidedAt ?? null,
    changedSinceRejection: changed,
    canSend: free && !row,
    canSendAgain: free && changed,
    canCheck: o.canPost && !!row && (row.status === 'queued' || row.status === 'sent'),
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
    const b = z.object({ provider: z.enum(['test']).default('test'), sending: z.boolean() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const s = await settingsOf(tx, p.companyId)
      const before = await connOf(tx, p.companyId)
      if (b.sending) {
        if (!s) throw badRequest('Set up e-invoicing first.')
        if (s.asp === 'tally') throw badRequest('TallyPrime sends your e-invoices, so sending from PROfix stays off.')
        if (!s.goLive) throw badRequest('Set the go-live date in Setup before switching sending on.')
        if (!before?.keyEnc) throw badRequest('Save the connection key before switching sending on.')
      }
      await tx.query(`INSERT INTO einv_connection (company_id, provider, sending, updated_by) VALUES ($1,$2,$3,$4)
        ON CONFLICT (company_id) DO UPDATE SET provider=EXCLUDED.provider, sending=EXCLUDED.sending, updated_by=EXCLUDED.updated_by, updated_at=now()`, [p.companyId, b.provider, b.sending, p.userId])
      await audit(tx, p, b.sending ? 'sending-on' : 'sending-off', 'einvoice_connection', p.companyId,
        before ? { provider: before.provider, sending: before.sending } : null, { provider: b.provider, sending: b.sending }, req.ip)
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
      await tx.query(`UPDATE einv_connection SET key_enc=NULL, key_hint=NULL, key_set_at=NULL, key_set_by=NULL, sending=false, tested_at=NULL, test_ok=NULL, test_note=NULL, updated_by=$2, updated_at=now() WHERE company_id=$1`, [p.companyId, p.userId])
      await audit(tx, p, 'remove-key', 'einvoice_connection', p.companyId, { key: before.keyHint, sending: before.sending }, { key: null, sending: false }, req.ip)
      return connectionView(await connOf(tx, p.companyId), await settingsOf(tx, p.companyId))
    })
  })

  /** Tries the saved key against the connection. */
  app.post('/einvoicing/connection/test', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    return withCompany(db, p.companyId, async tx => {
      const c = await connOf(tx, p.companyId)
      if (!c?.keyEnc) throw badRequest('Save the connection key first.')
      const key = openKey(c.keyEnc)
      const con = connectorOf(c.provider)
      const r = !key ? { ok: false, message: 'The saved key cannot be read on this server any more. Save it again.' }
        : !con ? { ok: false, message: 'This connection is not available.' } : await con.check(key)
      await tx.query('UPDATE einv_connection SET tested_at=now(), test_ok=$2, test_note=$3 WHERE company_id=$1', [p.companyId, r.ok, r.message])
      await audit(tx, p, 'test', 'einvoice_connection', p.companyId, null, { ok: r.ok, message: r.message }, req.ip)
      return { ...r, connection: connectionView(await connOf(tx, p.companyId), await settingsOf(tx, p.companyId)) }
    })
  })

  /** The e-invoice status of every document sent, for the invoice and credit note lists. Empty until sending is used. */
  app.get('/einvoicing/statuses', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => {
      const c = await connOf(tx, p.companyId)
      const rows = c ? [...(await sendRows(tx, p.companyId)).values()] : []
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
      return (await tx.query(`SELECT to_char(a.at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, COALESCE(u.name, a.user_id) AS "by", a.action, a.result, a.asp_ref AS "aspRef", a.message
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
      const con = connectorOf(c!.provider), key = openKey(c!.keyEnc!)
      if (!con) throw conflict('This connection is not available.')
      if (!key) throw conflict('The saved key cannot be read on this server any more. Save it again.')
      if (doc.doc.date < s!.goLive!) throw conflict(`This document is dated before e-invoicing goes live on ${s!.goLive}, so it is not sent.`)
      if (doc.issues.length) throw conflict(`Fix these first: ${doc.issues.map(i => i.field).join(', ')}.`)
      const inserted = (await tx.query(`INSERT INTO einv_doc (company_id, kind, doc_id, doc_no, einv_uuid, provider, test, status, xml_hash, xml, attempts)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'queued',$8,$9,1) ON CONFLICT (company_id, kind, doc_id) DO NOTHING RETURNING 1`, [p.companyId, q.kind, q.id, doc.doc.no, uuid, con.id, con.test, hash, xml])).rowCount
      if (!inserted) {
        const row = (await tx.query<{ status: string; xmlHash: string }>(`SELECT status, xml_hash AS "xmlHash" FROM einv_doc WHERE company_id=$1 AND kind=$2 AND doc_id=$3 FOR UPDATE`, [p.companyId, q.kind, q.id])).rows[0]!
        if (row.status === 'accepted') throw conflict(`${doc.doc.no} was accepted already. It is not sent again.`)
        if (row.status !== 'rejected') throw conflict(`${doc.doc.no} is with the ASP already. Check its status instead.`)
        if (row.xmlHash === hash) throw conflict(`${doc.doc.no} has not changed since it was rejected. Fix the reason first, then send it again.`)
        await tx.query(`UPDATE einv_doc SET status='queued', provider=$4, test=$5, xml_hash=$6, xml=$7, reason=NULL, asp_ref=NULL, decided_at=NULL, attempts=attempts+1, updated_at=now()
          WHERE company_id=$1 AND kind=$2 AND doc_id=$3`, [p.companyId, q.kind, q.id, con.id, con.test, hash, xml])
      }
      await tx.query(`INSERT INTO einv_attempt (company_id, kind, doc_id, user_id, action, result) VALUES ($1,$2,$3,$4,'send','queued')`, [p.companyId, q.kind, q.id, p.userId])
      return { con, key, sub: { kind: q.kind, number: doc.doc.no, uuid, xml } as SubmitDoc, again: !inserted }
    })
    // the hand-over happens outside the claim, so a slow ASP never holds the invoice; a failure leaves it Queued, and
    // Check status asks the ASP for it by its fixed ID
    let ans: Answer | null = null, failed = ''
    try { ans = await claim.con.submit(claim.key, claim.sub) } catch (e) { failed = (e as Error).message || 'The ASP did not answer.' }
    return withCompany(db, p.companyId, async tx => {
      if (ans) {
        await tx.query(`UPDATE einv_doc SET status=$4, asp_ref=$5, reason=$6, sent_at=CASE WHEN $4='sent' THEN now() ELSE sent_at END, decided_at=CASE WHEN $4='rejected' THEN now() ELSE NULL END, updated_at=now()
          WHERE company_id=$1 AND kind=$2 AND doc_id=$3`, [p.companyId, q.kind, q.id, ans.status, ans.ref ?? null, ans.status === 'rejected' ? ans.reason : null])
      }
      await tx.query(`INSERT INTO einv_attempt (company_id, kind, doc_id, user_id, action, result, asp_ref, message) VALUES ($1,$2,$3,$4,'send',$5,$6,$7)`,
        [p.companyId, q.kind, q.id, p.userId, ans ? ans.status : 'failed', ans?.ref ?? null, ans?.status === 'rejected' ? ans.reason : failed || null])
      await audit(tx, p, claim.again ? 'send-again' : 'send', 'einvoice', q.id, null,
        { document: claim.sub.number, kind: q.kind, status: ans?.status ?? 'queued', ref: ans?.ref ?? null, test: claim.con.test, ...(failed ? { error: failed } : {}) }, req.ip)
      return { result: ans?.status ?? 'queued', ...(failed ? { error: failed } : {}), state: await stateOf(tx, p, q.kind, q.id) }
    })
  })

  /** Asks the ASP where a sent document stands. Accepted and Rejected come only from here. */
  app.post('/einvoicing/:kind/:id/status', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const q = Kind.parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      if (!(await docs(tx, p, '0001-01-01', q)).length) throw notFound(q.kind === 'invoice' ? 'Invoice' : 'Credit note')
      const row = (await tx.query<{ status: string; provider: string; aspRef: string | null; uuid: string; xml: string; no: string }>(`SELECT status, provider, asp_ref AS "aspRef", einv_uuid::text AS uuid, xml, doc_no AS no
        FROM einv_doc WHERE company_id=$1 AND kind=$2 AND doc_id=$3 FOR UPDATE`, [p.companyId, q.kind, q.id])).rows[0]
      if (!row) throw conflict('This document has not been sent.')
      if (row.status !== 'queued' && row.status !== 'sent') throw conflict(`${row.no} is ${row.status} already.`)
      const c = await connOf(tx, p.companyId)
      const con = connectorOf(row.provider), key = c?.keyEnc ? openKey(c.keyEnc) : null
      if (!con || !key) throw conflict('The connection key is missing. Save it again to check the status.')
      let ans: Answer | null = null, failed = ''
      try { ans = await con.status(key, { kind: q.kind, number: row.no, uuid: row.uuid, xml: row.xml, ref: row.aspRef ?? '' }) } catch (e) { failed = (e as Error).message || 'The ASP did not answer.' }
      if (ans) await tx.query(`UPDATE einv_doc SET status=$4, asp_ref=COALESCE($5, asp_ref), reason=$6, sent_at=COALESCE(sent_at, now()), decided_at=CASE WHEN $4 IN ('accepted','rejected') THEN now() ELSE NULL END, updated_at=now()
        WHERE company_id=$1 AND kind=$2 AND doc_id=$3`, [p.companyId, q.kind, q.id, ans.status, ans.ref ?? null, ans.status === 'rejected' ? ans.reason : null])
      await tx.query(`INSERT INTO einv_attempt (company_id, kind, doc_id, user_id, action, result, asp_ref, message) VALUES ($1,$2,$3,$4,'status',$5,$6,$7)`,
        [p.companyId, q.kind, q.id, p.userId, ans ? ans.status : 'failed', ans?.ref ?? row.aspRef, ans?.status === 'rejected' ? ans.reason : failed || null])
      await audit(tx, p, 'status', 'einvoice', q.id, { status: row.status }, { document: row.no, kind: q.kind, status: ans?.status ?? row.status, ...(ans?.status === 'rejected' ? { reason: ans.reason } : {}), ...(failed ? { error: failed } : {}) }, req.ip)
      return { result: ans?.status ?? row.status, ...(failed ? { error: failed } : {}), state: await stateOf(tx, p, q.kind, q.id) }
    })
  })
}

/** One document's send state, as the invoice panel shows it. */
export async function stateOf(tx: Tx, p: Principal, kind: 'invoice' | 'credit-note', id: string): Promise<SendState> {
  const s = await settingsOf(tx, p.companyId)
  const { c, hash } = await currentXml(tx, p, s, kind, id)
  const row = (await sendRows(tx, p.companyId, { kind, id })).get(`${kind}:${id}`)
  const v = connectionView(await connOf(tx, p.companyId), s)
  const canPost = can(p, 'finance', 'post')
  return sendState(row, { ready: !c.issues.length, beforeGoLive: !s?.goLive || c.doc.date < s.goLive, xmlHash: hash, blocked: v.blocked, canPost })
}
