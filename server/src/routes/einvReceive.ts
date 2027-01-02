import { docFile, type FileNaming } from '../../../src/lib/fileName.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, conflict, notFound, requirePerm, requireScreenForPath, type Principal } from '../access.js'
import { me } from '../app.js'
import { today } from '../stock.js'
import { matchBill } from '../readBill.js'
import { asBillRead, readEInvoice } from '../ublRead.js'

/* The e-invoices suppliers sent (25 Dec), in E-Invoicing › Received. Nothing posts by itself: "Make the bill" opens the New
   supplier bill filled in from the e-invoice, matched and checked like a bill read from a PDF, and it is saved as a draft and
   submitted as every bill is. Whether one is in the books is worked out from the bills themselves, so a bill entered by hand
   counts too, and one that is deleted brings its e-invoice back. A credit note is entered on the bill it credits, and one that
   does not belong to the company is set aside with the reason. */

interface Row { id: string; kind: 'invoice' | 'credit-note' | 'unreadable'; test: boolean; no: string; date: string | null; dueDate: string | null; supplier: string; trn: string; orderRef: string; billingRef: string; currency: string
  net: string | null; vat: string | null; total: string | null; problem: string; receivedAt: string; handled: 'done' | 'aside' | null; handledNote: string; handledBy: string | null; handledAt: string | null }
const SQL = `SELECT id, kind, test, doc_no AS no, to_char(doc_date,'YYYY-MM-DD') AS date, to_char(due_date,'YYYY-MM-DD') AS "dueDate", supplier_name AS supplier, supplier_trn AS trn, order_ref AS "orderRef", billing_ref AS "billingRef", currency,
  net::text, vat::text, total::text, problem, to_char(received_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "receivedAt", handled, handled_note AS "handledNote",
  (SELECT name FROM app_user u WHERE u.company_id=x.company_id AND u.id=x.handled_by) AS "handledBy", to_char(handled_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "handledAt" FROM einv_inbox x WHERE company_id=$1`
const alnum = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')
export type InboxState = 'new' | 'draft' | 'billed' | 'done' | 'aside' | 'unreadable'

/** The e-invoices this user may see, each with where it stands. One that belongs to another branch's order, draft or bill is not shown. */
async function inbox(tx: Tx, p: Principal, id?: string) {
  const rows = (await tx.query<Row>(`${SQL}${id ? ' AND id=$2' : ''} ORDER BY received_at DESC, doc_no DESC LIMIT 500`, id ? [p.companyId, id] : [p.companyId])).rows
  if (!rows.length) return []
  const nums = [...new Set(rows.flatMap(r => [r.no, r.billingRef]).map(alnum).filter(Boolean))]
  const bills = (await tx.query<{ id: string; no: string; ref: string; trn: string; name: string; branch: string | null }>(`SELECT b.id, b.doc_no AS no, b.supplier_invoice_no AS ref, regexp_replace(COALESCE(s.trn,''), '\\D', '', 'g') AS trn, lower(s.name) AS name, b.branch_id AS branch
    FROM purchase_bill b JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id WHERE b.company_id=$1 AND regexp_replace(upper(b.supplier_invoice_no), '[^[:alnum:]]', '', 'g') = ANY($2)`, [p.companyId, nums])).rows
  const drafts = (await tx.query<{ einv: string; id: string; no: string; status: string; branch: string | null; billId: string | null; billNo: string | null }>(`SELECT d.form->'aiRead'->>'einv' AS einv, d.id, d.draft_no AS no, d.status, COALESCE(b.branch_id, d.branch_id) AS branch, b.id AS "billId", b.doc_no AS "billNo"
    FROM posting_draft d LEFT JOIN purchase_bill b ON b.company_id=d.company_id AND b.id=d.submitted_doc_id WHERE d.company_id=$1 AND d.doc_type='bill' AND d.form->'aiRead'->>'einv' = ANY($2)`, [p.companyId, rows.map(r => r.id)])).rows
  const orders = new Map((await tx.query<{ no: string; branch: string }>('SELECT upper(doc_no) AS no, branch_id AS branch FROM purchase_order WHERE company_id=$1 AND upper(doc_no) = ANY($2)', [p.companyId, rows.map(r => r.orderRef.toUpperCase()).filter(Boolean)])).rows.map(o => [o.no, o.branch]))
  const billOf = (r: Row, ref: string) => ref ? bills.find(b => alnum(b.ref) === alnum(ref) && (r.trn && b.trn ? b.trn === r.trn : b.name === r.supplier.toLowerCase())) : undefined
  const canPost = can(p, 'finance', 'post'), canBill = can(p, 'finance', 'create')
  return rows.flatMap(r => {
    const mine = drafts.filter(d => d.einv === r.id), made = mine.find(d => d.billId), open = mine.find(d => d.status !== 'submitted'), hit = r.kind === 'invoice' ? billOf(r, r.no) : undefined
    const bill = made ? { id: made.billId!, no: made.billNo!, branch: made.branch } : hit ? { id: hit.id, no: hit.no, branch: hit.branch } : null
    // a credit note belongs where the bill it credits is
    const credited = r.kind === 'credit-note' ? billOf(r, r.billingRef) : undefined
    const branch = bill?.branch ?? open?.branch ?? credited?.branch ?? orders.get(r.orderRef.toUpperCase()) ?? null
    if (branch && !canBranch(p, branch)) return []
    const status: InboxState = bill ? 'billed' : r.handled ?? (r.kind === 'unreadable' ? 'unreadable' : open ? 'draft' : 'new')
    const undecided = status === 'new' || status === 'unreadable'
    return [{ ...r, status, bill: bill && { id: bill.id, no: bill.no }, draft: !bill && open ? { id: open.id, no: open.no } : null,
      credited: credited ? { id: credited.id, no: credited.no } : null,
      canBill: canBill && status === 'new' && r.kind === 'invoice', canDone: canPost && status === 'new' && r.kind === 'credit-note', canAside: canPost && undecided, canBack: canPost && !bill && !!r.handled }]
  })
}
const Id = z.object({ id: z.string().min(1).max(80) })

export async function eInvReceiveRoutes(app: FastifyInstance) {
  const db = app.db
  const one = async (tx: Tx, p: Principal, id: string) => { const x = (await inbox(tx, p, id))[0]; if (!x) throw notFound('E-invoice'); return x }
  const xmlOf = async (tx: Tx, p: Principal, id: string) => (await tx.query<{ xml: string }>('SELECT xml FROM einv_inbox WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]!.xml

  app.get('/einvoicing/received', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, tx => inbox(tx, p))
  })

  /** One e-invoice with its lines, read from the XML it came as. */
  app.get('/einvoicing/received/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const { id } = Id.parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const x = await one(tx, p, id)
      if (x.kind === 'unreadable') return { ...x, lines: [], buyer: null, hasPdf: false }
      const e = readEInvoice(await xmlOf(tx, p, id))
      return { ...x, lines: e.lines, buyer: e.buyer, hasPdf: !!e.pdf }
    })
  })

  app.get('/einvoicing/received/:id/xml', async (req, reply) => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const { id } = Id.parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const x = await one(tx, p, id)
      // named like every other document: the number and who it is from, in the company's own order
      const co = (await tx.query<{ name: string; fileNaming?: FileNaming }>(`SELECT name, features->'fileNaming' AS "fileNaming" FROM company WHERE id=$1`, [p.companyId])).rows[0]
      void reply.header('content-type', 'application/xml; charset=utf-8').header('x-content-type-options', 'nosniff').header('content-disposition', `attachment; filename="${(x.no || 'e-invoice').replace(/[^\w.-]/g, '-')}.xml"; filename*=UTF-8''${encodeURIComponent(docFile(co ?? {}, { no: x.no || 'e-invoice', party: x.supplier })).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}.xml`)
      return xmlOf(tx, p, id)
    })
  })

  /** The New supplier bill filled in from it: the same matching and points to check as a bill read from a file. Saves nothing. */
  app.post('/einvoicing/received/:id/fill', async req => {
    const p = me(req)
    // the same right as entering the bill, on the same screen
    requireScreenForPath(p, 'POST', '/api/purchase-bills')
    requirePerm(p, 'finance', 'create')
    const { id } = Id.parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const x = await one(tx, p, id)
      if (x.bill) throw conflict(`This e-invoice is in the books already as ${x.bill.no}.`)
      if (x.draft) throw conflict(`This e-invoice is on draft ${x.draft.no} already. Open that instead.`)
      if (x.status !== 'new' || x.kind !== 'invoice') throw conflict('A bill cannot be made from this one.')
      const e = readEInvoice(await xmlOf(tx, p, id)), fill = await matchBill(tx, p, asBillRead(e), today())
      // from the test connection or a provider's test system: a person says so before it can go in the books
      if (x.test) fill.flags.unshift({ key: 'test_einvoice', field: 'bill', code: 'test_einvoice', p: {} })
      return { isBill: true as const, name: `E-invoice ${e.no}`, fill, pdf: e.pdf }
    })
  })

  /** A credit note entered in the books by hand (done), or one that is not to be entered, with the reason (aside); and back. */
  app.post('/einvoicing/received/:id/handled', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { id } = Id.parse(req.params), b = z.object({ as: z.enum(['done', 'aside']).nullable(), note: z.string().trim().max(300).default('') }).parse(req.body)
    if (b.as === 'aside' && !b.note) throw conflict('Write why it is set aside.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT 1 FROM einv_inbox WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
      const x = await one(tx, p, id)
      if (!(b.as === 'done' ? x.canDone : b.as === 'aside' ? x.canAside : x.canBack)) throw conflict('That step is not open for this e-invoice any more.')
      await tx.query(`UPDATE einv_inbox SET handled=$3, handled_note=$4, handled_by=CASE WHEN $3::text IS NULL THEN NULL ELSE $5 END, handled_at=CASE WHEN $3::text IS NULL THEN NULL ELSE now() END WHERE company_id=$1 AND id=$2`, [p.companyId, id, b.as, b.note, p.userId])
      await audit(tx, p, b.as ?? 'back', 'einvoice_inbox', id, { status: x.status }, { document: x.no, supplier: x.supplier, ...(b.note ? { note: b.note } : {}) }, req.ip)
      return one(tx, p, id)
    })
  })
}
