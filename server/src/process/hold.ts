import type { Tx } from '../db.js'
import { HttpError } from '../access.js'
import { isMaster, type DocType, type MasterKind } from './model.js'
import { latestRequests, names, view } from './engine.js'

/* Workflow Studio 3C (23 Dec): a new customer, supplier or item that waits for approval can be chosen on a document and saved
   with it, so nobody loses what they typed, but the document cannot be submitted, confirmed or posted with it. This is the one
   place that looks. A company that holds nothing is asked one small question and no more. */

type Used = { d: string; p: string | null; s: string | null }
/** The party and the items of a document: d the document, p a party, s an item. A posting document is read as it was posted. */
const USES: Partial<Record<DocType | 'draft', string>> = {
  quotation: `SELECT id AS d, customer_id AS p, NULL AS s FROM quotation WHERE company_id=$1 AND id = ANY($2) UNION ALL SELECT doc_id, NULL, sku FROM sales_line WHERE company_id=$1 AND doc_kind='q' AND doc_id = ANY($2)`,
  sales_order: `SELECT id AS d, customer_id AS p, NULL AS s FROM sales_order WHERE company_id=$1 AND id = ANY($2) UNION ALL SELECT doc_id, NULL, sku FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id = ANY($2)`,
  material_request: `SELECT mr_id AS d, NULL AS p, sku AS s FROM material_request_line WHERE company_id=$1 AND mr_id = ANY($2)`,
  purchase_order: `SELECT id AS d, supplier_id AS p, NULL AS s FROM purchase_order WHERE company_id=$1 AND id = ANY($2) UNION ALL SELECT po_id, NULL, sku FROM purchase_order_line WHERE company_id=$1 AND po_id = ANY($2)`,
  transfer: `SELECT transfer_id AS d, NULL AS p, sku AS s FROM transfer_line WHERE company_id=$1 AND transfer_id = ANY($2)`,
  delivery: `SELECT id AS d, customer_id AS p, NULL AS s FROM delivery_note WHERE company_id=$1 AND id = ANY($2) UNION ALL SELECT delivery_id, NULL, sku FROM delivery_note_line WHERE company_id=$1 AND delivery_id = ANY($2)`,
  invoice: `SELECT id AS d, customer_id AS p, NULL AS s FROM sales_invoice WHERE company_id=$1 AND id = ANY($2) UNION ALL SELECT invoice_id, NULL, sku FROM sales_invoice_line WHERE company_id=$1 AND invoice_id = ANY($2)`,
  receipt: `SELECT id AS d, customer_id AS p, NULL AS s FROM customer_receipt WHERE company_id=$1 AND id = ANY($2) UNION ALL SELECT id, party_id, NULL FROM party_advance WHERE company_id=$1 AND id = ANY($2)`,
  supplier_payment: `SELECT id AS d, supplier_id AS p, NULL AS s FROM supplier_payment WHERE company_id=$1 AND id = ANY($2) UNION ALL SELECT id, party_id, NULL FROM party_advance WHERE company_id=$1 AND id = ANY($2)`,
  grn: `SELECT id AS d, supplier_id AS p, NULL AS s FROM goods_receipt WHERE company_id=$1 AND id = ANY($2) UNION ALL SELECT receipt_id, NULL, sku FROM goods_receipt_line WHERE company_id=$1 AND receipt_id = ANY($2)`,
  bill: `SELECT id AS d, supplier_id AS p, NULL AS s FROM purchase_bill WHERE company_id=$1 AND id = ANY($2) UNION ALL SELECT bill_id, NULL, sku FROM purchase_bill_line WHERE company_id=$1 AND bill_id = ANY($2) AND sku IS NOT NULL`,
  journal: `SELECT journal_id AS d, party_id AS p, NULL AS s FROM journal_line WHERE company_id=$1 AND journal_id = ANY($2) AND party_id IS NOT NULL`,
  pdc: `SELECT id AS d, party_id AS p, NULL AS s FROM pdc WHERE company_id=$1 AND id = ANY($2)`,
  stock_entry: `SELECT adjustment_id AS d, NULL AS p, sku AS s FROM stock_adjustment_line WHERE company_id=$1 AND adjustment_id = ANY($2)`,
  landed_cost: `SELECT id AS d, supplier_id AS p, NULL AS s FROM landed_voucher WHERE company_id=$1 AND id = ANY($2)`,
  // a saved draft names them in what it will post
  draft: `SELECT d.id AS d, x.id AS p, NULL AS s FROM posting_draft d JOIN party x ON x.company_id=d.company_id AND x.unapproved AND position('"' || x.id || '"' in d.payload::text) > 0 WHERE d.company_id=$1 AND d.id = ANY($2)
    UNION ALL SELECT d.id, NULL, x.sku FROM posting_draft d JOIN item x ON x.company_id=d.company_id AND x.unapproved AND position('"' || x.sku || '"' in d.payload::text) > 0 WHERE d.company_id=$1 AND d.id = ANY($2)`,
}
const WORD: Record<MasterKind, string> = { customer: 'Customer', supplier: 'Supplier', item: 'Item' }

/** For each of these documents that uses a record nobody has approved yet: what it waits for, in words. */
export async function heldBy(tx: Tx, companyId: string, type: DocType | 'draft', ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>(), sql = USES[type]
  if (!sql || !ids.length) return out
  const any = (await tx.query<{ yes: boolean }>('SELECT EXISTS (SELECT 1 FROM party WHERE company_id=$1 AND unapproved) OR EXISTS (SELECT 1 FROM item WHERE company_id=$1 AND unapproved) AS yes', [companyId])).rows[0]!.yes
  if (!any) return out
  const rows = (await tx.query<Used & { kind: MasterKind; name: string; change: string | null }>(
    `SELECT DISTINCT u.d, u.p, u.s, COALESCE(a.kind, 'item') AS kind, COALESCE(a.name, i.name) AS name, c.id AS change FROM (${sql}) u
       LEFT JOIN party a ON a.company_id=$1 AND a.id=u.p AND a.unapproved LEFT JOIN item i ON i.company_id=$1 AND i.sku=u.s AND i.unapproved
       LEFT JOIN master_change c ON c.company_id=$1 AND c.status='draft' AND ((a.id IS NOT NULL AND c.kind=a.kind AND c.record_id=a.id) OR (i.sku IS NOT NULL AND c.kind='item' AND c.record_id=COALESCE(i.variant_of, i.sku)))
      WHERE a.id IS NOT NULL OR i.sku IS NOT NULL ORDER BY u.d, kind, name`, [companyId, ids])).rows
  if (!rows.length) return out
  const n = await names(tx, companyId), who = new Map<string, string>()
  for (const kind of new Set(rows.map(r => r.kind))) if (isMaster(kind))
    for (const [id, req] of await latestRequests(tx, companyId, kind, [...new Set(rows.filter(r => r.kind === kind && r.change).map(r => r.change!))])) if (req.status === 'pending') who.set(id, view(req, n, [], false).waitingFor ?? '')
  for (const r of rows) {
    if (out.has(r.d)) continue
    const mine = rows.filter(x => x.d === r.d), more = mine.length - 1, w = who.get(r.change ?? '')
    out.set(r.d, `${WORD[r.kind]} ${r.name}${more ? ` and ${more} more` : ''} ${more ? 'are' : 'is'} not approved yet${w ? ` (waiting for ${w})` : ''}. This document can go on once ${more ? 'they are' : 'it is'} approved.`)
  }
  return out
}

/** Refuse a document that uses a record nobody has approved yet. */
export async function requireApproved(tx: Tx, companyId: string, type: DocType, ids: string[]) {
  const said = [...(await heldBy(tx, companyId, type, ids)).values()][0]
  if (said) throw new HttpError(409, said, 'not_approved_yet')
}

/** Refuse opening stock and opening balances on a record nobody has approved yet. */
export async function approvedMaster(tx: Tx, companyId: string, kind: MasterKind, key: string) {
  const r = (await tx.query<{ name: string }>(kind === 'item' ? 'SELECT name FROM item WHERE company_id=$1 AND sku=$2 AND unapproved' : 'SELECT name FROM party WHERE company_id=$1 AND id=$2 AND unapproved', [companyId, key])).rows[0]
  if (r) throw new HttpError(409, `${WORD[kind]} ${r.name} is not approved yet. Enter this once it is approved.`, 'not_approved_yet')
}
