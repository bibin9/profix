import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, cq } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, forbidden, notFound, badRequest, HttpError, type Principal } from '../access.js'
import type { ModuleId } from '../access.js'
import { me } from '../app.js'
import { requireCrm } from '../crmAccess.js'

/**
 * Supporting documents (a supplier's invoice scan, a signed delivery note, a customer's LPO) on sales and
 * purchase documents and on masters. The file is kept in the database; removing one hides it and records
 * who did it, the file itself stays for the audit trail.
 */
const MAX_BYTES = 5 * 1024 * 1024
// storage limits (security review E8): per document, and per person per hour, so one account cannot fill the database
const DOC_MAX_FILES = 20, DOC_MAX_BYTES = 25 * 1024 * 1024, USER_HOUR_BYTES = Number(process.env.UPLOAD_HOURLY_MB ?? 100) * 1024 * 1024
const TYPES = {
  // doc type: [table, module that may see it, module(s) that may add, has branch]
  quotation: ['quotation', 'sales', ['sales'], true],
  sales_order: ['sales_order', 'sales', ['sales'], true],
  sales_invoice: ['sales_invoice', 'sales', ['sales', 'finance'], true],
  credit_note: ['credit_note', 'sales', ['sales', 'finance'], false],
  customer_receipt: ['customer_receipt', 'finance', ['finance'], true],
  purchase_order: ['purchase_order', 'procurement', ['procurement'], true],
  purchase_bill: ['purchase_bill', 'finance', ['finance', 'procurement'], true],
  goods_receipt: ['goods_receipt', 'procurement', ['procurement', 'inventory'], false],
  supplier_payment: ['supplier_payment', 'finance', ['finance'], true],
  transfer: ['transfer', 'inventory', ['inventory'], false],
  adjustment: ['stock_adjustment', 'inventory', ['inventory'], false],
  journal: ['journal', 'finance', ['finance'], true],
  contra: ['contra', 'finance', ['finance'], true],
  item: ['item', 'inventory', ['inventory'], false],
  customer: ['party', 'crm', ['crm', 'sales'], false],
  supplier: ['party', 'procurement', ['procurement', 'crm'], false],
  // BRD v1.3, BR-79: the documents dropbox also on enquiries, delivery notes and purchase returns. 'wh' means the
  // document has no branch column of its own: its branch is its warehouse's.
  enquiry: ['enquiry', 'sales', ['sales'], 'wh'],
  delivery_note: ['delivery_note', 'sales', ['sales', 'inventory'], 'wh'],
  purchase_return: ['purchase_return', 'procurement', ['procurement', 'finance'], true],
  // 16 Dec 8.2: the customer's return note or photos, kept on a return request until it is posted
  return_request: ['return_request', 'finance', ['finance', 'procurement'], true],
  // BR-104 stage 3 (22 Dec): files attached to a posting draft; on Submit they move to the posted document
  posting_draft: ['posting_draft', 'sales', ['sales', 'finance', 'procurement', 'inventory'], true],
  // CRM stage 3c: photos and papers of a customer's complaint
  ticket: ['crm_ticket', 'crm', ['crm'], false],
} as const satisfies Record<string, readonly [string, ModuleId, readonly ModuleId[], boolean | 'wh']>
type DocType = keyof typeof TYPES
const DocTypeZ = z.enum(Object.keys(TYPES) as [DocType, ...DocType[]])
/** BR-79: what the file is, optional (the four the client named). Stored as a code; the screens show the words. */
const DOC_KINDS = ['credit_terms', 'trade_licence', 'lpo', 'other'] as const
const DocKindZ = z.enum(DOC_KINDS).nullish().transform(v => v ?? null)
const KIND_WORDS: Record<(typeof DOC_KINDS)[number], string> = { credit_terms: 'Credit terms form', trade_licence: 'Trade licence', lpo: 'LPO', other: 'Other' }

// What may be uploaded, by its first bytes as well as its name; scripts and HTML (and SVG) are refused.
const KINDS: { mime: string; ext: string[]; magic?: (b: Buffer) => boolean }[] = [
  { mime: 'application/pdf', ext: ['pdf'], magic: b => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'image/png', ext: ['png'], magic: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/jpeg', ext: ['jpg', 'jpeg'], magic: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', ext: ['gif'], magic: b => b.subarray(0, 4).toString('latin1') === 'GIF8' },
  { mime: 'image/webp', ext: ['webp'], magic: b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: ['xlsx'], magic: b => b[0] === 0x50 && b[1] === 0x4b },
  { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: ['docx'], magic: b => b[0] === 0x50 && b[1] === 0x4b },
  { mime: 'application/vnd.ms-excel', ext: ['xls'], magic: b => b[0] === 0xd0 && b[1] === 0xcf },
  { mime: 'application/msword', ext: ['doc'], magic: b => b[0] === 0xd0 && b[1] === 0xcf },
  { mime: 'text/csv', ext: ['csv'] },
  { mime: 'text/plain', ext: ['txt'] },
]
const kindOf = (name: string) => KINDS.find(k => k.ext.includes(name.toLowerCase().split('.').pop() ?? ''))

function mayView(p: Principal, t: DocType) { const m = TYPES[t][1]; return can(p, m, 'view') || TYPES[t][2].some(x => can(p, x, 'view')) }
function mayAdd(p: Principal, t: DocType) { return TYPES[t][2].some(m => can(p, m, 'create') || can(p, m, 'post')) }

export async function attachmentRoutes(app: FastifyInstance) {
  const db = app.db

  /** Check the document exists in this company, in a branch the user may see. */
  async function docCheck(p: Principal, t: DocType, id: string) {
    const [table, , , branch] = TYPES[t]
    // a manual journal is opened on the screens by its own id (the source id its ledger journal carries)
    const key = table === 'item' ? 'sku=$2' : t === 'journal' ? `(id=$2 OR (source_type='manual' AND source_id=$2))` : 'id=$2'
    const kind = t === 'customer' ? `AND kind='customer'` : t === 'supplier' ? `AND kind='supplier'` : ''
    const b = branch === 'wh' ? `(SELECT w.branch_id FROM warehouse w WHERE w.company_id=d.company_id AND w.id=d.wh)` : branch ? 'branch_id' : 'NULL'
    const r = (await cq(db, p.companyId, `SELECT ${b} AS b FROM ${table} d WHERE company_id=$1 AND ${key} ${kind} LIMIT 1`, [p.companyId, id])).rows[0]
    if (!r) throw notFound('Document')
    // an enquiry follows the CRM's rule: branch, team and owner (CRM stage 0)
    if (t === 'enquiry') return withCompany(db, p.companyId, tx => requireCrm(tx, p, 'enquiry', id, 'Document')).catch(e => { throw r.b && !canBranch(p, r.b) ? forbidden('That document is in a branch you do not have access to.') : e })
    if (t === 'ticket') return withCompany(db, p.companyId, tx => requireCrm(tx, p, 'crm_ticket', id, 'Document'))
    if (r.b && !canBranch(p, r.b)) throw forbidden('That document is in a branch you do not have access to.')
  }

  app.get('/attachments', async req => {
    const p = me(req)
    const q = z.object({ docType: DocTypeZ, docId: z.string().min(1) }).parse(req.query)
    if (!mayView(p, q.docType)) throw forbidden('Your role cannot see these documents.')
    await docCheck(p, q.docType, q.docId)
    return (await cq(db, p.companyId,
      `SELECT a.id, a.file_name AS "fileName", a.mime, a.size_bytes AS size, a.note, a.doc_kind AS "kind", a.uploaded_at AS "uploadedAt", u.name AS "uploadedBy"
         FROM attachment a LEFT JOIN app_user u ON u.company_id=a.company_id AND u.id=a.uploaded_by
        WHERE a.company_id=$1 AND a.doc_type=$2 AND a.doc_id=$3 AND a.removed_at IS NULL ORDER BY a.uploaded_at, a.id`,
      [p.companyId, q.docType, q.docId])).rows.map(r => ({ ...r, canRemove: mayAdd(p, q.docType) }))
  })

  app.post('/attachments', { bodyLimit: 8 * 1024 * 1024 }, async req => {
    const p = me(req)
    const b = z.object({ docType: DocTypeZ, docId: z.string().min(1), fileName: z.string().trim().min(1).max(200), content: z.string().min(1), note: z.string().trim().max(300).default(''), kind: DocKindZ }).parse(req.body)
    if (!mayAdd(p, b.docType)) throw forbidden('Your role cannot add supporting documents here.')
    await docCheck(p, b.docType, b.docId)
    const k = kindOf(b.fileName)
    if (!k) throw badRequest('Upload a PDF, an image (PNG, JPEG, GIF, WebP), Excel, Word, CSV or text file.')
    const bytes = Buffer.from(b.content.replace(/^data:[^,]*,/, ''), 'base64')
    if (!bytes.length) throw badRequest('The file is empty.')
    if (bytes.length > MAX_BYTES) throw badRequest('A supporting document can be at most 5 MB.')
    if (k.magic && !k.magic(bytes)) throw badRequest(`${b.fileName} is not really a ${k.ext[0]!.toUpperCase()} file.`)
    const name = b.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    const id = randomUUID()
    await withCompany(db, p.companyId, async tx => {
      // one upload at a time per document, so two at once cannot both slip under the limit
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`att:${p.companyId}:${b.docType}:${b.docId}`])
      const q = (await tx.query<{ n: number; bytes: string; mine: string }>(
        `SELECT count(*) FILTER (WHERE doc_type=$2 AND doc_id=$3 AND removed_at IS NULL)::int AS n,
                COALESCE(sum(size_bytes) FILTER (WHERE doc_type=$2 AND doc_id=$3 AND removed_at IS NULL), 0) AS bytes,
                COALESCE(sum(size_bytes) FILTER (WHERE uploaded_by=$4 AND uploaded_at > now() - interval '1 hour'), 0) AS mine
           FROM attachment WHERE company_id=$1 AND ((doc_type=$2 AND doc_id=$3) OR uploaded_by=$4)`, [p.companyId, b.docType, b.docId, p.userId])).rows[0]!
      if (q.n >= DOC_MAX_FILES) throw badRequest(`A document can have at most ${DOC_MAX_FILES} supporting files. Remove one first.`)
      if (Number(q.bytes) + bytes.length > DOC_MAX_BYTES) throw badRequest(`A document's supporting files can add up to at most ${DOC_MAX_BYTES / 1024 / 1024} MB. Remove one first.`)
      if (Number(q.mine) + bytes.length > USER_HOUR_BYTES) throw new HttpError(429, 'You have uploaded a lot in the last hour. Try again later.', 'rate_limited')
      await tx.query(`INSERT INTO attachment (company_id, id, doc_type, doc_id, file_name, mime, size_bytes, content, note, uploaded_by, doc_kind) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [p.companyId, id, b.docType, b.docId, name, k.mime, bytes.length, bytes, b.note, p.userId, b.kind])
      await audit(tx, p, 'attach', b.docType, b.docId, null, { attachmentId: id, fileName: name, size: bytes.length, ...(b.kind ? { documentType: KIND_WORDS[b.kind] } : {}) }, req.ip)
    })
    return { id, fileName: name, mime: k.mime, size: bytes.length, kind: b.kind }
  })

  app.get('/attachments/:id/file', async (req, reply) => {
    const p = me(req)
    const id = (req.params as { id: string }).id
    const a = (await cq(db, p.companyId, 'SELECT doc_type, doc_id, file_name, mime, content FROM attachment WHERE company_id=$1 AND id=$2 AND removed_at IS NULL', [p.companyId, id])).rows[0]
    if (!a) throw notFound('Document')
    if (!mayView(p, a.doc_type as DocType)) throw forbidden('Your role cannot see these documents.')
    await docCheck(p, a.doc_type as DocType, a.doc_id)
    // BR-79: Download saves the file (?download=1); open shows a PDF or picture in the browser, as before
    const inline = (a.mime === 'application/pdf' || a.mime.startsWith('image/')) && !(req.query as { download?: string }).download
    reply.header('content-type', a.mime)
      .header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.file_name)}`)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox")
      .header('cache-control', 'private, no-store')
    return reply.send(a.content)
  })

  app.post('/attachments/:id/remove', async req => {
    const p = me(req)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const a = (await tx.query('SELECT doc_type, doc_id, file_name FROM attachment WHERE company_id=$1 AND id=$2 AND removed_at IS NULL FOR UPDATE', [p.companyId, id])).rows[0]
      if (!a) throw notFound('Document')
      if (!mayAdd(p, a.doc_type as DocType)) throw forbidden('Your role cannot remove supporting documents here.')
      await docCheck(p, a.doc_type as DocType, a.doc_id)
      await tx.query('UPDATE attachment SET removed_at=now(), removed_by=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, p.userId])
      await audit(tx, p, 'detach', a.doc_type, a.doc_id, { attachmentId: id, fileName: a.file_name }, null, req.ip)
      return { ok: true }
    })
  })
}
