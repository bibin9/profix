import { conflict, badRequest, notFound, type Principal } from '../access.js'
import { audit } from '../audit.js'
import { crmVisible, stagesOf } from '../crmAccess.js'
import type { Tx } from '../db.js'
import { today } from '../stock.js'

/* What a deal, its quotation and its sales order do to each other (CRM stage 1). Each runs inside the transaction that
   saves the document, so a deal never points at a quotation or an order that was not kept. */

/** A step of the deal in its history. */
export async function logStage(tx: Tx, p: Principal, dealId: string, stage: string) {
  await tx.query(`INSERT INTO deal_stage_log SELECT $1,$2,COALESCE(max(seq),0)+1,$3,$4,$5 FROM deal_stage_log WHERE company_id=$1 AND deal_id=$2`, [p.companyId, dealId, today(), stage, p.userId])
}

interface DealRow { id: string; doc_no: string; stage: string; so_id: string | null; quote_id: string | null; customer_id: string }
/** The deal a new quotation is made from: open, for the same customer, and with no quotation still being worked on. */
export async function dealToQuote(tx: Tx, p: Principal, dealId: string, customerId: string): Promise<DealRow> {
  const d = (await tx.query<DealRow>('SELECT id, doc_no, stage, so_id, quote_id, customer_id FROM deal WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, dealId])).rows[0]
  if (!d || !(await crmVisible(tx, p, 'deal', d.id))) throw notFound('Deal')
  if (d.so_id) throw conflict(`${d.doc_no} is already converted to a sales order and is closed.`)
  if (d.stage === 'Lost') throw conflict(`${d.doc_no} is lost. Move it to an open stage first.`)
  if (d.customer_id !== customerId) throw badRequest('The quotation must be for the deal\'s customer.')
  const q = d.quote_id ? (await tx.query<{ doc_no: string; status: string }>('SELECT doc_no, status FROM quotation WHERE company_id=$1 AND id=$2', [p.companyId, d.quote_id])).rows[0] : undefined
  if (q && q.status !== 'lost') throw conflict(`${d.doc_no} already has quotation ${q.doc_no}. Change that one instead.`)
  return d
}
/** The quotation is made: the deal keeps it, and moves on to Proposal when it is in a stage before it. */
export async function dealQuoted(tx: Tx, p: Principal, d: DealRow, quote: { id: string; docNo: string }, ip?: string) {
  const open = (await stagesOf(tx, p.companyId)).filter(s => s.active).map(s => s.key)
  const at = open.indexOf(d.stage), to = open.indexOf('Proposal')
  const move = at >= 0 && to > at
  await tx.query('UPDATE deal SET quote_id=$3, stage=$4, updated_on=$5, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, d.id, quote.id, move ? 'Proposal' : d.stage, today()])
  if (move) { await logStage(tx, p, d.id, 'Proposal'); await tx.query(`UPDATE party SET stage='Qualified' WHERE company_id=$1 AND id=$2 AND stage='Lead'`, [p.companyId, d.customer_id]) }
  await audit(tx, p, 'quote', 'deal', d.id, { stage: d.stage }, { quotation: quote.docNo, ...(move ? { stage: 'Proposal' } : {}) }, ip)
}
/** The customer accepted: every deal whose quotation became this sales order is won and closed with it. */
export async function dealsWonBy(tx: Tx, p: Principal, quoteIds: string[], so: { id: string; docNo: string }, ip?: string) {
  const deals = (await tx.query<DealRow>('SELECT id, doc_no, stage, so_id, quote_id, customer_id FROM deal WHERE company_id=$1 AND quote_id = ANY($2) AND so_id IS NULL ORDER BY id FOR UPDATE', [p.companyId, quoteIds])).rows
  for (const d of deals) {
    await tx.query(`UPDATE deal SET stage='Won', lost_reason=NULL, so_id=$3, updated_on=$4, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, d.id, so.id, today()])
    if (d.stage !== 'Won') await logStage(tx, p, d.id, 'Won')
    await tx.query(`UPDATE party SET stage='Customer' WHERE company_id=$1 AND id=$2`, [p.companyId, d.customer_id])
    await audit(tx, p, 'stage', 'deal', d.id, { stage: d.stage }, { stage: 'Won', soId: so.id, salesOrder: so.docNo }, ip)
  }
}
