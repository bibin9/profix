import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, can, canBranch, docVisible, forbidden, isFullAdmin, notFound, type ModuleId, type Principal } from '../access.js'
import { me } from '../app.js'
import { toPlain } from '../../../src/lib/richText.js'
import { sender } from '../process/follow.js'
import { DOCS, openDoc, type HistoryKind } from './history.js'
import { mayViewDraft } from './postingDrafts.js'
import { settlement, sheet } from '../commission/service.js'
import { policy, view as seesCommission } from './commissionManagement.js'

/**
 * Notes on a document or a master record (client request, 28 Dec 2026): anyone who may open the document reads them and adds
 * one, on a posted document too, because a note changes no stock, money or status. A note keeps who wrote it and when. It is
 * not changed afterwards; the writer or an administrator takes it off, and the line then says who did. A colleague named with
 * @ is told in the bell, when they may open the document themselves. Notes are for the office: nothing printed or sent has them.
 */
const CRM_ONLY = ['deal', 'lead', 'activity', 'ticket'] as const
type FromHistory = Exclude<HistoryKind, (typeof CRM_ONLY)[number]>
/** Records without a history of their own: [table, its name, who sees it, its branch (d is the row), the number people know it by] */
const OTHER = {
  delivery_note: { table: 'delivery_note', label: 'Delivery note', view: ['sales', 'inventory'], branch: '(SELECT w.branch_id FROM warehouse w WHERE w.company_id=d.company_id AND w.id=d.wh)', no: 'd.doc_no' },
  landed_cost: { table: 'landed_voucher', label: 'Landed cost', view: ['procurement', 'finance'], branch: '(SELECT w.branch_id FROM goods_receipt g JOIN warehouse w ON w.company_id=g.company_id AND w.id=g.wh WHERE g.company_id=d.company_id AND g.id=d.receipt_id)', no: 'd.doc_no' },
  expense_claim: { table: 'expense_claim', label: 'Expense claim', view: ['hr', 'finance'], branch: 'd.branch_id', no: 'd.doc_no' },
  customer_advance: { table: 'party_advance', label: 'Customer deposit', view: ['finance'], branch: 'd.branch_id', no: 'd.doc_no', only: `d.kind='customer'` },
  supplier_advance: { table: 'party_advance', label: 'Supplier advance', view: ['finance', 'procurement'], branch: 'd.branch_id', no: 'd.doc_no', only: `d.kind='supplier'` },
  fixed_asset: { table: 'fixed_asset', label: 'Fixed asset', view: ['finance'], branch: 'd.branch_id', no: 'd.doc_no' },
  customer: { table: 'party', label: 'Customer', view: ['crm', 'sales', 'finance'], branch: 'NULL', no: 'd.name', only: `d.kind='customer'` },
  supplier: { table: 'party', label: 'Supplier', view: ['procurement', 'crm', 'finance'], branch: 'NULL', no: 'd.name', only: `d.kind='supplier'` },
  item: { table: 'item', label: 'Item', view: ['inventory', 'sales', 'procurement'], branch: 'NULL', no: 'd.sku', key: 'd.sku' },
} as const satisfies Record<string, { table: string; label: string; view: readonly ModuleId[]; branch: string; no: string; only?: string; key?: string }>
type OtherKind = keyof typeof OTHER
/** Commission has its own rule of who sees what: a salesman only their own, and somebody kept to some branches only those. */
const COMMISSION = {
  commission_policy: async (tx: Tx, p: Principal, id: string) => (await policy(tx, p, id)).code,
  commission_sheet: async (tx: Tx, p: Principal, id: string) => (await sheet(tx, p, id)).docNo,
  commission_settlement: async (tx: Tx, p: Principal, id: string) => (await settlement(tx, p, id)).docNo,
}
type CommissionKind = keyof typeof COMMISSION
export type NoteKind = FromHistory | OtherKind | CommissionKind
export const NOTE_KINDS = [...Object.keys(DOCS).filter(k => !(CRM_ONLY as readonly string[]).includes(k)), ...Object.keys(OTHER), ...Object.keys(COMMISSION)] as [NoteKind, ...NoteKind[]]
const KindZ = z.enum(NOTE_KINDS)
const words = (k: NoteKind) => k in OTHER ? OTHER[k as OtherKind].label : k === 'pdc' ? 'Cheque' : k === 'rfq' ? 'Request for quotation' : k === 'contra' ? 'Set-off' : k === 'posting_draft' ? 'Draft' : k === 'adjustment' ? 'Stock entry'
  : k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

/** The document, when this person may open it: the id its notes are kept under, and its number. Refused or not found otherwise. */
async function mayOpen(tx: Tx, p: Principal, kind: NoteKind, id: string): Promise<{ id: string; no: string }> {
  if (kind in OTHER) {
    const o: { table: string; label: string; view: readonly ModuleId[]; branch: string; no: string; only?: string; key?: string } = OTHER[kind as OtherKind]
    if (!o.view.some(m => can(p, m, 'view'))) throw forbidden('Your role cannot see this document.')
    const r = (await tx.query<{ no: string; b: string | null }>(`SELECT ${o.no} AS no, ${o.branch} AS b FROM ${o.table} d WHERE d.company_id=$1 AND ${o.key ?? 'd.id'}=$2${o.only ? ` AND ${o.only}` : ''}`, [p.companyId, id])).rows[0]
    if (!r || (r.b && !canBranch(p, r.b))) throw notFound(o.label)
    return { id, no: r.no }
  }
  if (kind in COMMISSION) { seesCommission(p); return { id, no: await COMMISSION[kind as CommissionKind](tx, p, id) } }
  const d = await openDoc(tx, p, kind as HistoryKind, id)
  if ((kind === 'sales_invoice' || kind === 'purchase_bill') && !await docVisible(tx, p, kind, id)) throw notFound('Document')
  if (kind === 'posting_draft') {
    const r = (await tx.query<{ doc_type: string; path: string }>('SELECT doc_type, path FROM posting_draft WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]
    if (!r || !mayViewDraft(p, r)) throw forbidden('Your role cannot see this document.')
  }
  // a manual journal is opened by its own id or its source id: its notes are kept under one of them
  return { id: String((d.keys as (string | null)[] | null)?.find(Boolean) ?? id), no: String(d.docNo ?? '') }
}

/** The notes of a draft go with it to the document it became, and those of an amended document to the one that replaced it. */
export async function moveNotes(tx: Tx, companyId: string, from: { kind: string; id: string }, to: { kind: string; id: string }) {
  if (!(NOTE_KINDS as readonly string[]).includes(to.kind)) return
  let id = to.id
  if (to.kind === 'journal') id = (await tx.query<{ id: string }>(`SELECT id FROM journal WHERE company_id=$1 AND (id=$2 OR (source_type='manual' AND source_id=$2)) LIMIT 1`, [companyId, id])).rows[0]?.id ?? id
  const moved = await tx.query('UPDATE document_note SET doc_type=$4, doc_id=$5 WHERE company_id=$1 AND doc_type=$2 AND doc_id=$3', [companyId, from.kind, from.id, to.kind, id])
  // the bell of a colleague named in one opens the document where the note now is
  if (moved.rowCount) await tx.query(`UPDATE notification SET doc_type=$4, doc_id=$5 WHERE company_id=$1 AND event='note.mention' AND doc_type=$2 AND doc_id=$3`, [companyId, from.kind, from.id, to.kind, id])
}

export async function docNoteRoutes(app: FastifyInstance) {
  const db = app.db
  const list = async (tx: Tx, p: Principal, kind: NoteKind, id: string) => (await tx.query<{ id: string; body: string | null; at: string; by: string; byId: string; removedAt: string | null; removedBy: string | null; told: string[] }>(
    `SELECT n.id::text AS id, CASE WHEN n.removed_at IS NULL THEN n.body END AS body, n.at, u.name AS by, n.by_user AS "byId", n.removed_at AS "removedAt", r.name AS "removedBy",
            ARRAY(SELECT x.name FROM app_user x WHERE x.company_id=n.company_id AND x.id = ANY(n.told) ORDER BY x.name) AS told
       FROM document_note n JOIN app_user u ON u.company_id=n.company_id AND u.id=n.by_user LEFT JOIN app_user r ON r.company_id=n.company_id AND r.id=n.removed_by
      WHERE n.company_id=$1 AND n.doc_type=$2 AND n.doc_id=$3 ORDER BY n.id DESC LIMIT 500`, [p.companyId, kind, id])).rows
    .map(({ byId, ...n }) => ({ ...n, canRemove: !n.removedAt && (byId === p.userId || isFullAdmin(p)) }))

  /** GET /api/doc-notes/:kind/:id: the notes, newest first, and the colleagues who can be named with @. */
  app.get('/doc-notes/:kind/:id', async req => {
    const p = me(req)
    const q = z.object({ kind: KindZ, id: z.string().min(1).max(100) }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const d = await mayOpen(tx, p, q.kind, q.id)
      const people = (await tx.query<{ id: string; name: string }>('SELECT id, name FROM app_user WHERE company_id=$1 AND active AND id<>$2 ORDER BY name', [p.companyId, p.userId])).rows
      return { notes: await list(tx, p, q.kind, d.id), people }
    })
  })

  /** GET /api/doc-notes/:kind?ids=a,b: how many notes each document of a list has, for its Notes buttons; one this person may not open is left out. */
  app.get('/doc-notes/:kind', async req => {
    const p = me(req)
    const { kind } = z.object({ kind: KindZ }).parse(req.params)
    const { ids } = z.object({ ids: z.string().max(20000).default('') }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const counts: Record<string, number> = {}
      const all = (await tx.query<{ id: string; n: string }>('SELECT doc_id AS id, count(*) AS n FROM document_note WHERE company_id=$1 AND doc_type=$2 AND doc_id = ANY($3) AND removed_at IS NULL GROUP BY doc_id', [p.companyId, kind, ids.split(',').filter(Boolean)])).rows
      for (const x of all) if (await mayOpen(tx, p, kind, x.id).then(() => true, () => false)) counts[x.id] = Number(x.n)
      return { counts }
    })
  })

  app.post('/doc-notes/:kind/:id', async req => {
    const p = me(req)
    const q = z.object({ kind: KindZ, id: z.string().min(1).max(100) }).parse(req.params)
    const b = z.object({ body: z.string().trim().min(1, 'Write the note first.').max(2000, 'A note can be at most 2,000 characters.'), tell: z.array(z.string().max(100)).max(20).default([]) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const d = await mayOpen(tx, p, q.kind, q.id)
      // only a colleague whose name is in the note, who still signs in and may open this document, is told
      const plain = toPlain(b.body), told: string[] = [], notTold: string[] = []
      for (const uid of new Set(b.tell)) {
        const u = uid === p.userId ? null : await sender(tx, p.companyId, uid, '')
        if (!u || !plain.includes(`@${u.name}`)) continue
        const role = (await tx.query<{ docs: boolean | null; scope: 'all' | 'team' | 'own' | null }>('SELECT r.role_docs_only AS docs, r.crm_scope AS scope FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id WHERE u.company_id=$1 AND u.id=$2', [p.companyId, uid])).rows[0]
        const full: Principal = { ...u, ...(role?.docs ? { roleDocsOnly: true } : {}), ...(role?.scope && role.scope !== 'all' ? { crmScope: role.scope } : {}) }
        if (await mayOpen(tx, full, q.kind, q.id).then(() => true, () => false)) told.push(uid); else notTold.push(u.name)
      }
      const id = (await tx.query<{ id: string }>('INSERT INTO document_note (company_id, doc_type, doc_id, body, by_user, told) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id::text AS id', [p.companyId, q.kind, d.id, b.body, p.userId, told])).rows[0]!.id
      if (told.length) await tx.query(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, doc_no, title, body) SELECT $1, u, 'note.mention', $3, $4, $5, $6, $7 FROM unnest($2::text[]) u`,
        [p.companyId, told, q.kind, q.id, d.no, `${p.name} named you in a note on ${words(q.kind).toLowerCase()} ${d.no}`, plain.slice(0, 300)])
      await audit(tx, p, 'note', 'document_note', id, null, { docNo: d.no, document: words(q.kind), note: plain }, req.ip)
      return { id, notTold, notes: await list(tx, p, q.kind, d.id) }
    })
  })

  app.post('/doc-notes/:kind/:id/:note/remove', async req => {
    const p = me(req)
    const q = z.object({ kind: KindZ, id: z.string().min(1).max(100), note: z.string().regex(/^\d{1,18}$/) }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const d = await mayOpen(tx, p, q.kind, q.id)
      const n = (await tx.query<{ by_user: string; body: string; removed_at: Date | null }>('SELECT by_user, body, removed_at FROM document_note WHERE company_id=$1 AND id=$2 AND doc_type=$3 AND doc_id=$4 FOR UPDATE', [p.companyId, q.note, q.kind, d.id])).rows[0]
      if (!n) throw notFound('Note')
      if (n.by_user !== p.userId && !isFullAdmin(p)) throw forbidden('Only the person who wrote a note, or an administrator, can remove it.')
      if (n.removed_at) throw badRequest('This note was already removed.')
      await tx.query('UPDATE document_note SET removed_by=$3, removed_at=now() WHERE company_id=$1 AND id=$2', [p.companyId, q.note, p.userId])
      await audit(tx, p, 'note_remove', 'document_note', q.note, { docNo: d.no, document: words(q.kind), note: toPlain(n.body) }, null, req.ip)
      return { notes: await list(tx, p, q.kind, d.id) }
    })
  })
}
