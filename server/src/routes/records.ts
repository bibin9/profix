import { versionDeleted } from './quoteversions.js'
import { unlinkSources } from '../buyshort.js'
import type { FastifyInstance } from 'fastify'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, forbidden, notFound, conflict, badRequest, HttpError, type Principal, type ModuleId } from '../access.js'
import { itemsOnAccount } from '../itemLedger.js'
import { me } from '../app.js'
import { isCustom } from '../lists.js'
import { crmVisible, type CrmTable } from '../crmAccess.js'
import { SALESMAN_OWN, alwaysListed, salesmanBlockers, type SalesmanRow } from '../salesmanUse.js'
import { POSTED_DELETE, mayDeletePostedRole } from './chaindelete.js'

/*
 * Delete on every master and transaction screen (9 Dec). A record can be deleted only while nothing downstream uses it.
 * GET  /api/records/:type/:id/dependents  says whether this user may delete it now, and if not, which records block it.
 * DELETE /api/records/:type/:id           deletes it (the same check runs again inside the transaction).
 *
 * Masters (items, customers, suppliers, warehouses, accounts, units, price lists, payment terms, bank accounts, list
 * values): every table that points at the record is found from the database itself, by the column names that hold
 * such a reference (sku, customer_id, wh, account and so on), so a new table is covered without a change here. The
 * record's own parts (an item's units and barcodes, a customer's addresses and contacts) go with it.
 * Documents not posted to the books (enquiry, quotation, draft or cancelled sales and purchase orders, material
 * requests, open requests for quotation, draft transfers, deals) can be deleted while nothing was made from them; the
 * document they came from goes back to its open state. A document posted to the books (invoice, bill, goods receipt,
 * delivery, receipt, payment, credit note, purchase return, journal, stock entry) is never deleted: the ledger is kept
 * whole, and the screen names the entry and the step that reverses it.
 */

export interface Blocker { label: string; no: string; kind?: string; id?: string; count?: number }
/** The ledger entry that keeps a posted record. Only a manual journal has a screen of its own, and the screens know it by
 *  its source id. An entry that a document posted is that document's own posting, shown on the document itself, so it is
 *  named without a link (UAT retest 11 Dec: the "Ledger entry JV-…" link on an invoice opened "Journal not found"). */
export function ledgerBlocker(type: string, x: { id: string; doc_no: string; source_type: string; source_id: string }): Blocker {
  return { label: type === 'journal' ? 'Posted to the ledger' : 'Ledger entry', no: x.doc_no,
    ...(x.source_type === 'manual' && type !== 'journal' ? { id: x.source_id, kind: 'journal' } : {}) }
}
export interface DeleteCheck { type: string; id: string; name: string; allowed: boolean; deletable: boolean; reason: string | null; blockers: Blocker[]
  /** BR-105: a posted document the Owner or Finance may delete with a reason (POST /posted-delete) */
  withReason?: boolean
  /** a reason with counts in it: its English template and the values, so the screen can show it in its own language (reason is it filled in) */
  reasonKey?: string; reasonVars?: Record<string, string | number> }
/** A reason with values in it, e.g. how many units of a transfer are still on the move. */
export interface Reason { text: string; vars: Record<string, string | number> }
/** A quantity in a reason: whole numbers plain, otherwise up to four decimals without trailing zeros. */
const qtyText = (n: number) => String(Math.round(n * 10000) / 10000)
const fill = (r: string | Reason) => typeof r === 'string' ? r : r.text.replace(/\{(\w+)\}/g, (m, k: string) => (k in r.vars ? String(r.vars[k]) : m))

/** How a table that points at a record is named to the user, and the document a line belongs to. */
const TABLES: Record<string, { label: string; kind?: string; parent?: { table: string; fk: string } }> = {
  sales_invoice: { label: 'Sales invoice', kind: 'invoice' }, sales_invoice_line: { label: 'Sales invoice', kind: 'invoice', parent: { table: 'sales_invoice', fk: 'invoice_id' } },
  quotation: { label: 'Quotation', kind: 'quote' }, sales_order: { label: 'Sales order', kind: 'so' },
  enquiry: { label: 'Enquiry', kind: 'enquiry' }, enquiry_line: { label: 'Enquiry', kind: 'enquiry', parent: { table: 'enquiry', fk: 'enquiry_id' } },
  deal: { label: 'Deal', kind: 'deal' }, deal_line: { label: 'Deal', kind: 'deal', parent: { table: 'deal', fk: 'deal_id' } },
  delivery_note: { label: 'Delivery note' }, delivery_receipt: { label: 'Delivery receipt' }, delivery_invoice: { label: 'Sales invoice', kind: 'invoice', parent: { table: 'sales_invoice', fk: 'invoice_id' } }, delivery_note_line: { label: 'Delivery note', parent: { table: 'delivery_note', fk: 'delivery_id' } },
  credit_note: { label: 'Credit note', kind: 'srn' }, credit_note_line: { label: 'Credit note', kind: 'srn', parent: { table: 'credit_note', fk: 'credit_id' } },
  customer_receipt: { label: 'Customer receipt' }, supplier_payment: { label: 'Supplier payment', kind: 'payment' },
  purchase_order: { label: 'Purchase order', kind: 'po' }, purchase_order_line: { label: 'Purchase order', kind: 'po', parent: { table: 'purchase_order', fk: 'po_id' } },
  goods_receipt: { label: 'Goods receipt', kind: 'grn' }, goods_receipt_line: { label: 'Goods receipt', kind: 'grn', parent: { table: 'goods_receipt', fk: 'receipt_id' } },
  purchase_bill: { label: 'Purchase bill', kind: 'bill' }, purchase_bill_line: { label: 'Purchase bill', kind: 'bill', parent: { table: 'purchase_bill', fk: 'bill_id' } },
  purchase_return: { label: 'Purchase return', kind: 'prn' }, purchase_return_line: { label: 'Purchase return', kind: 'prn', parent: { table: 'purchase_return', fk: 'return_id' } },
  material_request: { label: 'Material request', kind: 'mr' }, material_request_line: { label: 'Material request', kind: 'mr', parent: { table: 'material_request', fk: 'mr_id' } },
  rfq: { label: 'Request for quotation', kind: 'rfq' }, rfq_line: { label: 'Request for quotation', kind: 'rfq', parent: { table: 'rfq', fk: 'rfq_id' } },
  rfq_offer: { label: 'Request for quotation', kind: 'rfq', parent: { table: 'rfq', fk: 'rfq_id' } },
  transfer: { label: 'Transfer', kind: 'transfer' }, transfer_line: { label: 'Transfer', kind: 'transfer', parent: { table: 'transfer', fk: 'transfer_id' } },
  stock_adjustment: { label: 'Stock entry', kind: 'ste' }, stock_adjustment_line: { label: 'Stock entry', kind: 'ste', parent: { table: 'stock_adjustment', fk: 'adjustment_id' } },
  stock_move: { label: 'Stock movement' }, stock_batch: { label: 'Stock batch' }, item_batch: { label: 'Batch' }, item_serial: { label: 'Serial number' }, cost_layer: { label: 'Stock cost layer' },
  journal: { label: 'Journal entry', kind: 'journal' }, journal_line: { label: 'Journal entry', kind: 'journal', parent: { table: 'journal', fk: 'journal_id' } },
  pos_sale: { label: 'Point of sale' }, pos_sale_line: { label: 'Point of sale', parent: { table: 'pos_sale', fk: 'sale_id' } },
  pick_list: { label: 'Pick list' }, pick_list_line: { label: 'Pick list', parent: { table: 'pick_list', fk: 'pick_id' } },
  price_list_price: { label: 'Price list', parent: { table: 'price_list', fk: 'list_id' } },
  customer_price: { label: 'Customer price' }, customer_group: { label: 'Customer group' },
  landed_cost_alloc: { label: 'Purchase bill', kind: 'bill', parent: { table: 'purchase_bill', fk: 'bill_id' } },
  landed_voucher: { label: 'Landed cost voucher' }, item_cost_adjust: { label: 'Stock cost change' }, landed_voucher_alloc: { label: 'Landed cost voucher' },
  party: { label: 'Customer or supplier', kind: 'party' }, item: { label: 'Item', kind: 'item' }, warehouse: { label: 'Warehouse' },
  bank_account: { label: 'Bank account' }, payroll_run: { label: 'Payroll' }, pdc: { label: 'Post-dated cheque' }, package: { label: 'Package' },
  bom: { label: 'Bill of materials', kind: 'bom' }, bom_line: { label: 'Bill of materials', kind: 'bom', parent: { table: 'bom', fk: 'bom_id' } }, work_order: { label: 'Work order', kind: 'wo' },
  production_run: { label: 'Work order', kind: 'wo', parent: { table: 'work_order', fk: 'work_order_id' } }, subcontract_order: { label: 'Subcontract order', kind: 'sco' },
  subcontract_sent: { label: 'Subcontract order', kind: 'sco', parent: { table: 'subcontract_order', fk: 'subcontract_id' } }, subcontract_receipt: { label: 'Subcontract order', kind: 'sco', parent: { table: 'subcontract_order', fk: 'subcontract_id' } },
  qc_inspection: { label: 'Quality inspection' }, ncr: { label: 'Non-conformance report' }, contra: { label: 'Contra (set-off)' },
  letter_of_credit: { label: 'Letter of credit' }, trust_receipt: { label: 'Trust receipt' }, project: { label: 'Project' }, service_call: { label: 'Service call' },
  estimate: { label: 'Estimate' }, recurring_profile: { label: 'Recurring document' }, fixed_asset: { label: 'Fixed asset' }, expense_claim: { label: 'Expense claim' },
  expense_claim_line: { label: 'Expense claim', parent: { table: 'expense_claim', fk: 'claim_id' } }, budget: { label: 'Budget' }, interco_charge: { label: 'Inter-company charge' },
  bank_rule: { label: 'Bank rule' }, bank_rec: { label: 'Bank reconciliation' }, bank_rec_cleared: { label: 'Bank reconciliation' }, bank_feed_line: { label: 'Bank statement line' },
  amortization: { label: 'Prepaid / amortisation schedule' }, crm_lead: { label: 'Lead' }, crm_activity: { label: 'CRM activity' }, crm_ticket: { label: 'Complaint' }, crm_team: { label: 'CRM team' }, payment_reminder: { label: 'Payment reminder' }, portal_access: { label: 'Customer portal access' },
  party_advance: { label: 'Advance' }, advance_application: { label: 'Advance applied' }, staff_advance: { label: 'Staff advance' }, final_settlement: { label: 'Final settlement' },
  opening_batch: { label: 'Opening balances' }, salesman_profile: { label: 'Salesman' }, employee: { label: 'Employee' },
  crm_message: { label: 'Message' }, crm_campaign: { label: 'Campaign' }, user_branch: { label: 'User of this branch' }, project_task: { label: 'Task' }, project_bill: { label: 'Project billing' }, time_entry: { label: 'Time entry' },
  muster_sheet: { label: 'Site muster' }, muster_line: { label: 'Site muster' }, checkin: { label: 'Check-in' }, punch_device: { label: 'Attendance device' }, asset_depreciation: { label: 'Depreciation' }, asset_disposal: { label: 'Disposal' },
  job_applicant: { label: 'Applicant' }, job_opening: { label: 'Job opening' }, leave_request: { label: 'Leave request' }, payroll_line: { label: 'Payslip' }, appraisal: { label: 'Appraisal' }, return_request: { label: 'Return request' }, posting_draft: { label: 'Draft' },
}

/** Master kinds: the table, its key, who may delete it, the columns elsewhere that point at it, and its own parts. */
interface MasterSpec { table: string; key: string; what: string; may: (p: Principal) => boolean; refCols: string[]; own: string[]; nameSql: string; extraWhere?: string
  /** the column with its branch: a user of other branches is told it is not found */ branchCol?: string
  /** more that goes with it once nothing uses it */ also?: (tx: Tx, p: Principal, row: Record<string, unknown>) => Promise<void>
  /** stock and cost rows that are only a zero placeholder go with the record; any other is a blocker */ zeroRows?: { table: string; zero: string }[]
  check?: (tx: Tx, p: Principal, row: Record<string, unknown>) => Promise<string | null> }
const party = (kind: 'customer' | 'supplier'): MasterSpec => ({
  table: 'party', key: 'id', what: kind === 'customer' ? 'customer' : 'supplier', extraWhere: `kind='${kind}'`, nameSql: 'name',
  may: p => can(p, 'crm', 'create') || can(p, kind === 'customer' ? 'sales' : 'procurement', 'create'),
  refCols: ['customer_id', 'supplier_id', 'party_id', 'counterpart_id', ...(kind === 'customer' ? ['merged_into'] : [])], own: ['party_address', 'crm_contact'],
})
const MASTERS: Record<string, MasterSpec> = {
  item: { table: 'item', key: 'sku', what: 'item', nameSql: "sku || ' · ' || name", may: p => can(p, 'inventory', 'create'),
    refCols: ['sku', 'variant_of'], own: ['item_unit', 'item_barcode', 'item_picture', 'item_ledger_change'], zeroRows: [{ table: 'stock_balance', zero: 'on_hand = 0 AND reserved = 0' }, { table: 'item_cost', zero: 'qty = 0' }] },
  customer: party('customer'), supplier: party('supplier'),
  warehouse: { table: 'warehouse', key: 'id', what: 'warehouse', nameSql: 'name', may: p => can(p, 'branches', 'create'),
    refCols: ['wh', 'from_wh', 'to_wh', 'return_wh', 'last_wh'], own: [], zeroRows: [{ table: 'stock_balance', zero: 'on_hand = 0 AND reserved = 0' }] },
  account: { table: 'account', key: 'code', what: 'account', nameSql: "code || ' · ' || name", may: p => can(p, 'finance', 'create'),
    refCols: ['account', 'bank_account', 'expense_account', 'prepaid_account'], own: [],
    check: async (tx, p, row) => {
      if (row.system) return 'A system account the books post to cannot be deleted.'
      if (row.purpose) return 'The books post to this account automatically, so it cannot be deleted.'
      const used = await itemsOnAccount(tx, p.companyId, String(row.code))
      return used ? `It is the ledger of ${used}. Choose another account on the item first.` : null
    } },
  uom: { table: 'uom', key: 'code', what: 'unit', nameSql: "code || ' · ' || name", may: p => can(p, 'inventory', 'create'), refCols: ['uom', 'buy_uom', 'sell_uom', 'first', 'second'], own: [] },
  price_list: { table: 'price_list', key: 'id', what: 'price list', nameSql: 'name', may: p => can(p, 'sales', 'create') || can(p, 'finance', 'create'), refCols: ['price_list_id'], own: ['price_list_price'] },
  customer_group: { table: 'customer_group', key: 'id', what: 'customer group', nameSql: 'name', may: p => can(p, 'sales', 'create'), refCols: ['customer_group_id'], own: ['customer_price'] },
  payment_terms: { table: 'payment_terms', key: 'id', what: 'payment terms', nameSql: 'name', may: p => can(p, 'finance', 'create') || can(p, 'sales', 'create'), refCols: ['payment_terms_id', 'terms_id'], own: [] },
  bank_account: { table: 'bank_account', key: 'id', what: 'bank account', nameSql: "bank_name || ' · ' || account_no", may: p => can(p, 'finance', 'create'), refCols: ['bank_account_id'], own: [],
    // the bank account is a ledger account too: it goes only while nothing has been posted to it
    check: async (tx, p, row) => {
      const used = (await tx.query<{ doc_no: string }>(`SELECT j.doc_no FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id WHERE l.company_id=$1 AND l.account=$2 LIMIT 1`, [p.companyId, row.account])).rows[0]
      return used ? `Entries are posted to its ledger account (${used.doc_no} and maybe more). Close the account instead.` : null
    } },
  // 27 Dec (client: Delete on every entry screen): a branch or an employee nothing points at yet
  branch: { table: 'branch', key: 'id', what: 'branch', nameSql: 'name', branchCol: 'id', may: p => can(p, 'branches', 'create'), refCols: ['branch_id', 'last_branch'], own: [],
    // the cost centre made with it goes too, unless something uses that
    also: async (tx, p, row) => {
      const code = String(row.code).toUpperCase()
      if (!(await tx.query(`SELECT 1 FROM list_value WHERE company_id=$1 AND list='cost_centre' AND code=$2`, [p.companyId, code])).rowCount) return
      const cc = await checkDelete(tx, p, 'list:cost_centre', code)
      if (!cc.blockers.length) await cc.remove?.()
    } },
  employee: { table: 'employee', key: 'id', what: 'employee', nameSql: "emp_no || ' · ' || name", branchCol: 'branch_id', may: p => can(p, 'hr', 'create'), refCols: ['emp_id'], own: [],
    check: async (_tx, _p, row) => row.status === 'Left' ? 'They have left, and their record is kept.' : null },
}
/** List values (categories, brands, item groups, cost centres, areas and the company's own lists): where each list is used. */
const LIST_COLS: Record<string, string[]> = {
  category: ['category'], item_category: ['category', 'item_category'], brand: ['brand'], item_group: ['item_group', 'group'], cost_centre: ['cost_centre'], area: ['area'], division: ['division'], department: ['department'],
  item_type: ['item_type'], customer_category: ['category'], supplier_category: ['category'], customer_type: ['customer_type'], title: ['title', 'contact_title'], slab: ['slab'], city: ['city'], landed_charge: ['charge_type'],
}

/** Transactions: the table, the module and branch that guard them, the states in which nothing is posted, and what was made from them. */
interface DocSpec { table: string; label: string; module: ModuleId; branchSql?: string
  /** who may delete it, when that is not simply Create on its module */ may?: (p: Principal) => boolean
  /** a CRM record: only those who may see it find it (crmAccess) */ crm?: CrmTable
  /** its name, where it has no number (SQL over x) */ nameSql?: string
  /** why it can't be deleted, from its state and what was made from it (UAT 11 Dec: each state its own true reason); null while nothing is posted */
  draft: (row: Record<string, unknown>, made: Blocker[]) => string | Reason | null
  /** figures the reason needs that are not on the document's own row (e.g. a transfer's units still on the move), added to the row as _facts */
  facts?: (tx: Tx, companyId: string, id: string) => Promise<Record<string, number>>
  /** downstream documents made from this one (they block the delete) */ refs: { table: string; col: string; label: string; kind?: string; where?: string }[]
  /** what happens to the document it came from, and its own lines, inside the delete */ remove: (tx: Tx, p: Principal, row: Record<string, unknown>) => Promise<void> }
/** What to do with a wrong cheque, by its direction and where it stands. */
const CHEQUE_UNDO: Record<string, string> = {
  'in In hand': 'If the bank returns it, use Mark returned unpaid.', 'in Deposited': 'If the bank returns it, use Mark returned unpaid.', 'out Issued': 'Use Cancel cheque to stop it.',
  'in Bounced': 'It was returned unpaid, and its entries are already reversed.', 'out Cancelled': 'It was cancelled, and its entries are already reversed.',
}
const POSTED: Record<string, { table: string; label: string; module: ModuleId; undo: string | ((row: Record<string, unknown>) => string)
  /** another module whose people work on it too, and are told why */ also?: ModuleId; refs: { table: string; col: string; label: string; kind?: string }[] }> = {
  sales_invoice: { table: 'sales_invoice', label: 'Sales invoice', module: 'sales', undo: 'Issue a credit note (sales return) to reverse it.',
    refs: [{ table: 'delivery_note', col: 'invoice_id', label: 'Delivery note' }, { table: 'delivery_receipt', col: 'invoice_id', label: 'Delivery receipt' }, { table: 'credit_note', col: 'invoice_id', label: 'Credit note', kind: 'srn' }, { table: 'customer_receipt_allocation', col: 'invoice_id', label: 'Customer receipt' }] },
  purchase_bill: { table: 'purchase_bill', label: 'Purchase bill', module: 'finance', undo: 'Record a purchase return (debit note) to reverse it.',
    refs: [{ table: 'supplier_payment_allocation', col: 'bill_id', label: 'Supplier payment' }, { table: 'purchase_bill', col: 'landed_for', label: 'Landed-cost charge bill', kind: 'bill' }] },
  goods_receipt: { table: 'goods_receipt', label: 'Goods receipt', module: 'procurement', undo: 'Return the goods with a purchase return to reverse it.', refs: [{ table: 'landed_voucher', col: 'receipt_id', label: 'Landed cost voucher' }] },
  delivery_note: { table: 'delivery_note', label: 'Delivery note', module: 'sales', undo: 'Take the goods back with a sales return to reverse it.', refs: [{ table: 'delivery_invoice', col: 'delivery_id', label: 'Sales invoice' }, { table: 'package', col: 'delivery_id', label: 'Package' }] },
  customer_receipt: { table: 'customer_receipt', label: 'Customer receipt', module: 'finance', undo: 'Refund it from Customer Advances, or post a journal to reverse it.', refs: [] },
  supplier_payment: { table: 'supplier_payment', label: 'Supplier payment', module: 'finance', undo: 'Post a journal (or a refund from the supplier) to reverse it.', refs: [] },
  credit_note: { table: 'credit_note', label: 'Credit note', module: 'finance', undo: 'Raise a new invoice to reverse it.', refs: [] },
  purchase_return: { table: 'purchase_return', label: 'Purchase return', module: 'procurement', undo: 'Post a new bill to reverse it.', refs: [] },
  journal: { table: 'journal', label: 'Journal entry', module: 'finance', undo: 'Post a reversing journal.', refs: [] },
  stock_adjustment: { table: 'stock_adjustment', label: 'Stock entry', module: 'inventory', undo: 'Post an opposite stock entry to reverse it.', refs: [] },
  // 28 Dec: these said nothing where Edit and Delete would stand; now they give their reason like every posted document
  landed_cost: { table: 'landed_voucher', label: 'Landed cost', module: 'procurement', also: 'finance', undo: 'Its charges are already in the cost of the goods.', refs: [] },
  pdc: { table: 'pdc', label: 'Post-dated cheque', module: 'finance', undo: row => CHEQUE_UNDO[`${String(row.direction)} ${String(row.status)}`] ?? 'Post a reversing journal.', refs: [] },
  customer_advance: { table: 'party_advance', label: 'Customer deposit', module: 'finance', undo: 'Refund it from Customer Advances, or post a journal to reverse it.', refs: [] },
  supplier_advance: { table: 'party_advance', label: 'Supplier advance', module: 'finance', undo: 'Post a journal (or a refund from the supplier) to reverse it.', refs: [] },
}

const statusOf = (row: Record<string, unknown>) => String(row.status ?? '')
/** Documents whose rows the application role may not delete directly: a draft goes through delete_draft_document (105). */
const DRAFT_ONLY = new Set(['purchase_order', 'transfer'])
/** The same for an asset or a prepaid schedule with nothing posted, a claim not yet decided and a recurring profile that made nothing (324). */
const OPEN_ONLY = new Set(['fixed_asset', 'expense_claim', 'recurring_profile', 'amortization'])
const DOCS: Record<string, DocSpec> = {
  enquiry: { table: 'enquiry', label: 'Enquiry', module: 'sales',
    draft: () => null, refs: [{ table: 'quotation', col: 'id', label: 'Quotation', kind: 'quote', where: `id = (SELECT quote_id FROM enquiry WHERE company_id=$1 AND id=$2)` }],
    remove: async (tx, p, row) => { await tx.query('DELETE FROM enquiry_line WHERE company_id=$1 AND enquiry_id=$2', [p.companyId, row.id]) } },
  quotation: { table: 'quotation', label: 'Quotation', module: 'sales', branchSql: 'x.branch_id',
    draft: row => statusOf(row) === 'accepted' ? 'It was accepted and turned into a sales order.' : null,
    refs: [{ table: 'sales_order', col: 'quotation_id', label: 'Sales order', kind: 'so' }],
    remove: async (tx, p, row) => {
      // a new version of an older one: that one is with the customer again
      await versionDeleted(tx, p.companyId, String(row.id))
      // the enquiry it answered is open again, so it can be quoted afresh
      await tx.query(`UPDATE enquiry SET status='Open', quote_id=NULL WHERE company_id=$1 AND quote_id=$2`, [p.companyId, row.id])
      await tx.query(`UPDATE quotation SET status='draft' WHERE company_id=$1 AND id=$2`, [p.companyId, row.id])
      await tx.query(`DELETE FROM sales_line WHERE company_id=$1 AND doc_kind='q' AND doc_id=$2`, [p.companyId, row.id])
    } },
  sales_order: { table: 'sales_order', label: 'Sales order', module: 'sales', branchSql: 'x.branch_id',
    // UAT 11 Dec: a delivered order holds no stock any more, so it says what went out and how to undo that instead
    draft: (row, made) => ['draft', 'cancelled'].includes(statusOf(row)) ? null
      : made.some(x => x.label === 'Delivery note') ? 'Goods have gone out on its delivery notes. Take them back with a sales return instead.'
        : made.some(x => x.label === 'Sales invoice') || ['partly_invoiced', 'invoiced'].includes(statusOf(row)) ? 'It has been invoiced. Reverse the invoice with a credit note (sales return) instead.'
          : statusOf(row) === 'closed' ? 'It is closed. Nothing more is delivered or invoiced on it.'
            : 'It is confirmed: stock is held for it. Cancel the order first (nothing invoiced), then delete it.',
    refs: [{ table: 'sales_invoice', col: 'so_id', label: 'Sales invoice', kind: 'invoice' }, { table: 'delivery_note', col: 'so_id', label: 'Delivery note' }, { table: 'pick_list_line', col: 'so_id', label: 'Pick list' },
      // D14: lines of a delivery note or invoice that carries several orders
      { table: 'delivery_note_line', col: 'so_id', label: 'Delivery note' }, { table: 'sales_invoice_line', col: 'so_id', label: 'Sales invoice', kind: 'invoice' }],
    remove: async (tx, p, row) => {
      await tx.query(`UPDATE deal SET so_id=NULL WHERE company_id=$1 AND so_id=$2`, [p.companyId, row.id])
      await unlinkSources(tx, p.companyId, [String(row.id)])
      await tx.query(`UPDATE sales_order SET status='draft' WHERE company_id=$1 AND id=$2`, [p.companyId, row.id])
      await tx.query(`DELETE FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2`, [p.companyId, row.id])
    } },
  purchase_order: { table: 'purchase_order', label: 'Purchase order', module: 'procurement', branchSql: 'x.branch_id',
    // round 2 (11 Dec): each state says why and what to do instead. An issued order's panel offers no Cancel (it goes once the
    // order is confirmed), so the note no longer says "Cancel it first": it points to Edit (Change order before BR-93), which the panel offers
    // while nothing is received; once goods are in or billed the order is kept, and the way back is a purchase return
    draft: (row, made) => {
      const st = statusOf(row)
      if (['draft', 'cancelled'].includes(st)) return null
      const got = made.some(x => x.label === 'Goods receipt') || ['partly_received', 'received'].includes(st)
      const billed = made.some(x => x.label === 'Purchase bill')
      if (got && billed) return 'Goods were received and billed on it, so it is kept. To undo it, return the goods with a purchase return: it raises a debit note against the bill.'
      if (st === 'partly_received') return 'Part of the goods were received on it, so it is kept. Receive the rest when it comes, or send back what came with a purchase return.'
      if (got) return 'Goods were received against it. Send them back with a purchase return instead.'
      if (billed) return 'A supplier bill was recorded against it. Reverse the bill with a purchase return (debit note) instead.'
      if (st === 'closed') return 'It is closed. Nothing more is received on it.'
      return 'It has been issued to the supplier, so it is kept. Nothing has been received on it yet: correct it with Edit, or receive the goods when they arrive.'
    },
    refs: [{ table: 'goods_receipt', col: 'po_id', label: 'Goods receipt' }, { table: 'purchase_bill', col: 'po_id', label: 'Purchase bill', kind: 'bill' },
      { table: 'purchase_return', col: 'po_id', label: 'Purchase return', kind: 'prn' }, { table: 'landed_voucher', col: 'po_id', label: 'Landed cost voucher' }],
    remove: async (tx, p, row) => {
      // an awarded request for quotation is open again; back orders it was to fill wait for a new source
      await tx.query(`UPDATE rfq SET status='Open', po_id=NULL, award_supplier=NULL, award_reason=NULL, awarded_by=NULL, awarded_on=NULL, version=version+1 WHERE company_id=$1 AND po_id=$2`, [p.companyId, row.id])
      await tx.query(`UPDATE sales_line SET bo_source_type=NULL, bo_source_id=NULL, bo_source_no=NULL, bo_expected=NULL WHERE company_id=$1 AND bo_source_type='po' AND bo_source_id=$2`, [p.companyId, row.id])
      await unlinkSources(tx, p.companyId, [String(row.id)])
      await tx.query(`UPDATE purchase_order SET status='draft' WHERE company_id=$1 AND id=$2`, [p.companyId, row.id])
      await tx.query('DELETE FROM purchase_order_line WHERE company_id=$1 AND po_id=$2', [p.companyId, row.id])
    } },
  material_request: { table: 'material_request', label: 'Material request', module: 'procurement', branchSql: 'x.branch_id',
    draft: row => (row.transfer_ids as string[] | null)?.length || (row.rfq_ids as string[] | null)?.length ? 'Transfers or requests for quotation were raised from it.' : null,
    refs: [{ table: 'rfq', col: 'mr_id', label: 'Request for quotation', kind: 'rfq' }],
    remove: async (tx, p, row) => { await tx.query('DELETE FROM material_request_line WHERE company_id=$1 AND mr_id=$2', [p.companyId, row.id]) } },
  // 31 Dec: a recipe goes while no order was made from it, and an order while it is a draft
  bom: { table: 'bom', label: 'Bill of materials', module: 'manufacturing', draft: () => null,
    refs: [{ table: 'work_order', col: 'bom_id', label: 'Work order', kind: 'wo' }, { table: 'subcontract_order', col: 'bom_id', label: 'Subcontract order', kind: 'sco' }],
    remove: async (tx, p, row) => {
      await tx.query('DELETE FROM bom_line WHERE company_id=$1 AND bom_id=$2', [p.companyId, row.id])
      if (!row.is_default) return
      // the newest of the item's other recipes takes over as the default
      await tx.query('UPDATE bom SET is_default=false WHERE company_id=$1 AND id=$2', [p.companyId, row.id])
      await tx.query(`UPDATE bom SET is_default=true WHERE company_id=$1 AND id=(SELECT id FROM bom WHERE company_id=$1 AND sku=$2 AND id<>$3 AND active ORDER BY doc_date DESC, doc_no DESC LIMIT 1)`, [p.companyId, row.sku, row.id])
    } },
  work_order: { table: 'work_order', label: 'Work order', module: 'manufacturing', branchSql: 'x.branch_id',
    draft: row => statusOf(row) === 'Draft' ? null : 'It was submitted. Cancel it instead, or close it short once some of it is made.', refs: [], remove: async () => {} },
  subcontract_order: { table: 'subcontract_order', label: 'Subcontract order', module: 'manufacturing', branchSql: 'x.branch_id',
    draft: row => statusOf(row) === 'Draft' ? null : 'It was submitted. Cancel it instead, or close it once some of it is received.', refs: [], remove: async () => {} },
  rfq: { table: 'rfq', label: 'Request for quotation', module: 'procurement', branchSql: 'x.branch_id',
    draft: row => statusOf(row) === 'Awarded' ? 'It was awarded and its purchase order raised.' : null,
    refs: [{ table: 'purchase_order', col: 'id', label: 'Purchase order', kind: 'po', where: `id = (SELECT po_id FROM rfq WHERE company_id=$1 AND id=$2)` }],
    remove: async (tx, p, row) => {
      await tx.query(`UPDATE material_request SET rfq_ids = array_remove(rfq_ids, $2), version=version+1 WHERE company_id=$1 AND $2 = ANY(rfq_ids)`, [p.companyId, row.id])
      await tx.query('DELETE FROM rfq_offer WHERE company_id=$1 AND rfq_id=$2', [p.companyId, row.id])
      await tx.query('DELETE FROM rfq_line WHERE company_id=$1 AND rfq_id=$2', [p.companyId, row.id])
    } },
  transfer: { table: 'transfer', label: 'Transfer', module: 'inventory', branchSql: `(SELECT branch_id FROM warehouse w WHERE w.company_id=x.company_id AND w.id=x.from_wh)`,
    // round 2 (11 Dec): partly received says how much is still on the move; fully received says the stock has arrived
    draft: row => {
      const st = statusOf(row), f = (row._facts ?? {}) as Record<string, number>
      const left = Number(f.left ?? 0), sent = Number(f.sent ?? 0), got = Number(f.got ?? 0)
      if (st === 'draft') return null
      // BR-109: a request not yet dispatched moved nothing, so it can go; one refused on arrival went back to the sender
      if (['requested', 'approved', 'part_approved', 'rejected'].includes(st) && sent === 0) return null
      if (st === 'rejected') return 'It was refused at the other store and the goods went back to the sender. It stays as the record of that.'
      if (st === 'received' || (sent > 0 && left <= 0.00001 && st !== 'cancelled')) return 'The goods were received at the other store. Send them back with a new transfer instead.'
      if (st === 'partly_received') return sent > 0
        // round 3: one unit left reads "1 unit is still on the move", not "1 units are"
        ? { text: Math.abs(left - 1) < 0.00001 ? '{got} of {sent} units were received; {left} unit is still on the move. Receive the rest, or send it back with a new transfer.'
          : '{got} of {sent} units were received; {left} units are still on the move. Receive the rest, or send them back with a new transfer.', vars: { got: qtyText(got), sent: qtyText(sent), left: qtyText(left) } }
        : 'Part of the goods were received and the rest is on the move. Receive the rest, or send them back with a new transfer.'
      if (st === 'cancelled') return 'It was cancelled.'
      return 'It has been dispatched: the stock is on the move. Receive it, or send it back with a new transfer.'
    },
    facts: async (tx, companyId, id) => {
      const r = (await tx.query<{ sent: string; got: string; left: string }>(`SELECT COALESCE(sum(dispatched_qty),0) AS sent, COALESCE(sum(received_qty),0) AS got, COALESCE(sum(dispatched_qty - received_qty - returned_qty - written_off_qty),0) AS left
        FROM transfer_line WHERE company_id=$1 AND transfer_id=$2`, [companyId, id])).rows[0]
      return { sent: Number(r?.sent ?? 0), got: Number(r?.got ?? 0), left: Number(r?.left ?? 0) }
    },
    refs: [],
    remove: async (tx, p, row) => {
      await tx.query(`UPDATE material_request SET transfer_ids = array_remove(transfer_ids, $2), version=version+1 WHERE company_id=$1 AND $2 = ANY(transfer_ids)`, [p.companyId, row.id])
      await tx.query(`UPDATE sales_line SET bo_source_type=NULL, bo_source_id=NULL, bo_source_no=NULL, bo_expected=NULL WHERE company_id=$1 AND bo_source_type='transfer' AND bo_source_id=$2`, [p.companyId, row.id])
      await unlinkSources(tx, p.companyId, [String(row.id)])
      await tx.query('DELETE FROM transfer_line WHERE company_id=$1 AND transfer_id=$2', [p.companyId, row.id])
    } },
  deal: { table: 'deal', label: 'Deal', module: 'crm',
    draft: () => null, refs: [{ table: 'sales_order', col: 'id', label: 'Sales order', kind: 'so', where: `id = (SELECT so_id FROM deal WHERE company_id=$1 AND id=$2)` }],
    remove: async (tx, p, row) => {
      await tx.query('DELETE FROM deal_stage_log WHERE company_id=$1 AND deal_id=$2', [p.companyId, row.id])
      await tx.query('DELETE FROM deal_line WHERE company_id=$1 AND deal_id=$2', [p.companyId, row.id])
    } },
  // ---- 27 Dec (client: Edit and Delete on every entry screen): the other records entered on a screen of their own. As with
  // the rest, one goes only while nothing was made from it and nothing is posted for it.
  lead: { table: 'crm_lead', label: 'Lead', module: 'crm', crm: 'crm_lead', nameSql: `x.doc_no || ' ' || x.name`,
    draft: row => row.merged_into ? 'It was merged into another lead, which shows it.' : statusOf(row) === 'Converted' ? 'It became a customer, so it is kept: it says where the customer came from.' : null,
    refs: [{ table: 'crm_lead', col: 'merged_into', label: 'Merged lead' }, { table: 'crm_message', col: 'lead_id', label: 'Message' },
      { table: 'crm_activity', col: 'rel_id', label: 'CRM activity', where: `rel_kind='lead' AND rel_id=$2` }],
    remove: async (tx, p, row) => { await tx.query('DELETE FROM crm_lead_item WHERE company_id=$1 AND lead_id=$2', [p.companyId, row.id]) } },
  activity: { table: 'crm_activity', label: 'Activity', module: 'crm', crm: 'crm_activity', nameSql: `x.doc_no || ' ' || x.subject`,
    draft: row => statusOf(row) === 'Done' ? 'It is done, so it is kept as part of the history.' : null, refs: [], remove: async () => undefined },
  ticket: { table: 'crm_ticket', label: 'Complaint', module: 'crm', crm: 'crm_ticket',
    draft: row => ['Resolved', 'Closed'].includes(statusOf(row)) || Number(row.reopened) > 0 ? 'It was answered, so it is kept as part of the customer\'s history.' : null,
    refs: [{ table: 'service_call', col: 'id', label: 'Service call', where: `id = (SELECT service_call_id FROM crm_ticket WHERE company_id=$1 AND id=$2)` }, { table: 'crm_message', col: 'doc_id', label: 'Message', where: `doc_type='ticket' AND doc_id=$2` }],
    remove: async (tx, p, row) => { await tx.query('DELETE FROM crm_ticket_note WHERE company_id=$1 AND ticket_id=$2', [p.companyId, row.id]) } },
  campaign: { table: 'crm_campaign', label: 'Campaign', module: 'crm', nameSql: 'x.name',
    draft: row => row.sent_on ? 'It has been sent, so it is kept with its results.' : Number(row.spent) > 0 ? 'Money was recorded as spent on it, so it is kept.' : null,
    refs: [{ table: 'enquiry', col: 'campaign_id', label: 'Enquiry', kind: 'enquiry' }, { table: 'crm_lead', col: 'campaign_id', label: 'Lead' }, { table: 'crm_message', col: 'campaign_id', label: 'Message' }], remove: async () => undefined },
  contact: { table: 'crm_contact', label: 'Contact', module: 'crm', nameSql: 'x.name', draft: () => null,
    refs: [{ table: 'deal', col: 'contact_id', label: 'Deal', kind: 'deal' }, { table: 'crm_lead', col: 'contact_id', label: 'Lead' }, { table: 'crm_message', col: 'contact_id', label: 'Message' }], remove: async () => undefined },
  project: { table: 'project', label: 'Project', module: 'projects', branchSql: 'x.branch_id', nameSql: `x.doc_no || ' ' || x.name`,
    draft: row => statusOf(row) === 'Completed' ? 'It is completed, so it is kept.' : null,
    refs: [{ table: 'project_task', col: 'project_id', label: 'Task' }, { table: 'time_entry', col: 'project_id', label: 'Time entry' }, { table: 'project_bill', col: 'project_id', label: 'Project billing' }, { table: 'stock_adjustment', col: 'project_id', label: 'Stock entry', kind: 'ste' },
      { table: 'estimate', col: 'project_id', label: 'Estimate' }, { table: 'employee', col: 'mission_project_id', label: 'Employee' }, { table: 'muster_sheet', col: 'project_id', label: 'Site muster' }, { table: 'checkin', col: 'project_id', label: 'Check-in' }, { table: 'punch_device', col: 'project_id', label: 'Attendance device' }],
    remove: async () => undefined },
  project_task: { table: 'project_task', label: 'Task', module: 'projects', branchSql: `(SELECT j.branch_id FROM project j WHERE j.company_id=x.company_id AND j.id=x.project_id)`, nameSql: `x.doc_no || ' ' || x.title`,
    draft: () => null, refs: [{ table: 'time_entry', col: 'task_id', label: 'Time entry' }], remove: async () => undefined },
  time_entry: { table: 'time_entry', label: 'Time entry', module: 'projects', branchSql: `(SELECT j.branch_id FROM project j WHERE j.company_id=x.company_id AND j.id=x.project_id)`,
    nameSql: `x.hours::float8::text || ' h, ' || (SELECT e.name FROM employee e WHERE e.company_id=x.company_id AND e.id=x.emp_id) || ', ' || to_char(x.work_date,'DD Mon YYYY')`,
    draft: (row, made) => row.invoice_id ? 'These hours are on an invoice, so they are kept.' : made.some(m => m.label === 'Site muster') ? 'These hours came from a site muster. Reopen the muster to correct them.' : made.length ? 'These hours came from a check-in, so they are kept with it. Correct them with Edit.' : null,
    refs: [{ table: 'muster_line', col: 'time_entry_id', label: 'Site muster' }, { table: 'checkin', col: 'time_entry_id', label: 'Check-in' }], remove: async () => undefined },
  service_call: { table: 'service_call', label: 'Service call', module: 'projects',
    draft: row => row.invoice_id ? 'It was invoiced, so it is kept.' : ['Resolved', 'Closed'].includes(statusOf(row)) ? 'The work was done, so it is kept as the record of it.' : null,
    refs: [{ table: 'crm_ticket', col: 'service_call_id', label: 'Complaint' }], remove: async () => undefined },
  estimate: { table: 'estimate', label: 'Estimate', module: 'projects', branchSql: 'x.branch_id',
    draft: row => statusOf(row) !== 'Draft' ? 'It has been submitted, so it is kept. Revise it to change it, or mark it lost.' : row.parent_id ? 'It replaced an earlier version, which would be left without a current one. Change it with Edit instead.' : null,
    refs: [{ table: 'estimate', col: 'parent_id', label: 'Later version' }], remove: async () => undefined },
  fixed_asset: { table: 'fixed_asset', label: 'Fixed asset', module: 'finance', branchSql: 'x.branch_id', may: p => can(p, 'finance', 'post'), nameSql: `x.doc_no || ' ' || x.name`,
    draft: (_row, made) => made.some(m => m.label === 'Disposal') ? 'It was disposed of, so it is kept.' : made.length ? 'Depreciation is posted for it, so it is kept. Dispose of it instead.' : null,
    refs: [{ table: 'asset_disposal', col: 'asset_id', label: 'Disposal' }, { table: 'asset_depreciation', col: 'asset_id', label: 'Depreciation' }], remove: async () => undefined },
  expense_claim: { table: 'expense_claim', label: 'Expense claim', module: 'hr', branchSql: 'x.branch_id',
    draft: row => ['Approved', 'Paid'].includes(statusOf(row)) ? 'It is approved and posted to the books, so it is kept.' : statusOf(row) === 'Rejected' ? 'It was rejected, and it is kept with the reason.' : null, refs: [], remove: async () => undefined },
  recurring: { table: 'recurring_profile', label: 'Recurring document', module: 'finance', branchSql: 'x.branch_id', may: p => can(p, 'finance', 'post'), nameSql: `x.doc_no || ' ' || x.name`,
    draft: (_row, made) => made.length ? 'Documents were made from it, so it is kept. Stop it for good instead.' : null,
    refs: [{ table: 'recurring_run', col: 'profile_id', label: 'Document made from it' }], remove: async () => undefined },
  amortization: { table: 'amortization', label: 'Prepaid cost schedule', module: 'finance', branchSql: 'x.branch_id', may: p => can(p, 'finance', 'post'), nameSql: `x.doc_no || ' ' || x.name`,
    draft: (row, made) => row.open_journal_no ? `Its payment is posted (${String(row.open_journal_no)}), so it is kept.` : made.length ? 'Months of it are posted, so it is kept.' : null,
    refs: [{ table: 'amortization_post', col: 'amortization_id', label: 'Month posted' }], remove: async () => undefined },
  job_opening: { table: 'job_opening', label: 'Job opening', module: 'hr', branchSql: 'x.branch_id', nameSql: `x.doc_no || ' ' || x.title`,
    draft: () => null, refs: [{ table: 'job_applicant', col: 'job_id', label: 'Applicant' }], remove: async () => undefined },
  job_applicant: { table: 'job_applicant', label: 'Applicant', module: 'hr', branchSql: `(SELECT j.branch_id FROM job_opening j WHERE j.company_id=x.company_id AND j.id=x.job_id)`, nameSql: 'x.name',
    draft: row => statusOf({ status: row.stage }) === 'Hired' ? 'They were hired, so the application is kept.' : null, refs: [], remove: async () => undefined },
}

const cols = new Map<string, Set<string>>()
async function columnsOf(tx: Tx, table: string) {
  let c = cols.get(table)
  if (!c) {
    c = new Set((await tx.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [table])).rows.map(r => r.column_name))
    cols.set(table, c)
  }
  return c
}
/** Every company table with one of these columns (cached per column set). */
const refCache = new Map<string, { table: string; col: string }[]>()
async function tablesWith(tx: Tx, names: string[]) {
  const k = names.join(',')
  let r = refCache.get(k)
  if (!r) {
    r = (await tx.query<{ table: string; col: string }>(
      `SELECT c.table_name AS table, c.column_name AS col FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name AND t.table_type='BASE TABLE'
        WHERE c.table_schema='public' AND c.column_name = ANY($1) AND c.data_type IN ('text','character varying')
          AND EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema='public' AND k.table_name=c.table_name AND k.column_name='company_id')
        ORDER BY c.table_name, c.column_name`, [names])).rows
    refCache.set(k, r)
  }
  return r
}
const humanize = (t: string) => t.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

/** The document numbers of the rows of `table` that hold `value` in `col` (lines are shown as their document). */
async function blockersIn(tx: Tx, companyId: string, table: string, col: string, value: unknown, where = ''): Promise<Blocker[]> {
  const info = TABLES[table]
  const c = await columnsOf(tx, table)
  const cond = `company_id=$1 AND ${col}=$2${where ? ` AND ${where}` : ''}`
  const total = Number((await tx.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE ${cond}`, [companyId, value])).rows[0]!.n)
  if (!total) return []
  if (info?.parent) {
    const pc = await columnsOf(tx, info.parent.table)
    const noCol = pc.has('doc_no') ? 'doc_no' : pc.has('name') ? 'name' : 'id'
    const r = await tx.query<{ id: string; no: string }>(
      `SELECT DISTINCT d.id, d.${noCol}::text AS no FROM ${table} x JOIN ${info.parent.table} d ON d.company_id=x.company_id AND d.id=x.${info.parent.fk}
        WHERE x.company_id=$1 AND x.${col}=$2 ORDER BY 2 LIMIT 6`, [companyId, value])
    return r.rows.map(x => ({ label: info.label, no: x.no, id: x.id, ...(info.kind ? { kind: info.kind } : {}) }))
  }
  if (table === 'sales_line') {
    const r = await tx.query<{ kind: string; id: string; no: string }>(
      `SELECT DISTINCT l.doc_kind AS kind, l.doc_id AS id, COALESCE(q.doc_no, o.doc_no) AS no FROM sales_line l
         LEFT JOIN quotation q ON l.doc_kind='q' AND q.company_id=l.company_id AND q.id=l.doc_id LEFT JOIN sales_order o ON l.doc_kind='so' AND o.company_id=l.company_id AND o.id=l.doc_id
        WHERE l.company_id=$1 AND l.${col}=$2 ORDER BY 3 LIMIT 6`, [companyId, value])
    return r.rows.map(x => ({ label: x.kind === 'q' ? 'Quotation' : 'Sales order', no: x.no, id: x.id, kind: x.kind === 'q' ? 'quote' : 'so' }))
  }
  const noCol = table === 'item' ? 'sku' : c.has('doc_no') ? 'doc_no' : c.has('name') ? 'name' : c.has('sku') ? null : c.has('id') ? 'id' : null
  if (!noCol) return [{ label: info?.label ?? humanize(table), no: `${total} record${total === 1 ? '' : 's'}`, count: total }]
  const r = await tx.query<{ id: string | null; no: string }>(`SELECT DISTINCT ${c.has('id') ? 'id' : table === 'item' ? 'sku AS id' : 'NULL::text AS id'}, ${noCol}::text AS no FROM ${table} WHERE ${cond} ORDER BY 2 LIMIT 6`, [companyId, value])
  const label = info?.label ?? humanize(table)
  const out: Blocker[] = r.rows.map(x => ({ label, no: x.no, ...(x.id ? { id: x.id } : {}), ...(info?.kind ? { kind: info.kind } : {}) }))
  if (total > out.length && out.length) out[out.length - 1] = { ...out[out.length - 1]!, count: total }
  return out
}

/** Items, customers and suppliers that hold a value of one of the company's own lists (any value, or this code). */
async function attrsBlockers(tx: Tx, companyId: string, list: string, code?: string): Promise<Blocker[]> {
  const cond = code === undefined ? `COALESCE(attrs->>$2, '') <> ''` : `attrs->>$2 = $3`
  const args = code === undefined ? [companyId, list] : [companyId, list, code]
  const out: Blocker[] = []
  const items = await tx.query<{ sku: string; n: string }>(`SELECT sku, count(*) OVER () AS n FROM item WHERE company_id=$1 AND ${cond} ORDER BY sku LIMIT 6`, args)
  out.push(...items.rows.map(x => ({ label: 'Item', no: x.sku })))
  if (items.rows.length && Number(items.rows[0]!.n) > items.rows.length) out[out.length - 1]!.count = Number(items.rows[0]!.n)
  const parties = await tx.query<{ id: string; name: string; kind: string; n: string }>(`SELECT id, name, kind, count(*) OVER (PARTITION BY kind) AS n FROM party WHERE company_id=$1 AND ${cond} ORDER BY kind, name LIMIT 12`, args)
  out.push(...parties.rows.map(x => ({ label: x.kind === 'supplier' ? 'Supplier' : 'Customer', no: x.name })))
  return out
}

/** Collapse blockers to one entry per document (several lines of one invoice are one blocker). */
function uniq(b: Blocker[]) {
  const seen = new Set<string>()
  return b.filter(x => { const k = `${x.label}|${x.no}`; if (seen.has(k)) return false; seen.add(k); return true })
}

/** Why a document of this type, in this state and with these documents made from it, can't be deleted (null: it can be). */
export const deleteReason = (type: string, row: Record<string, unknown>, made: Blocker[] = []) => { const r = DOCS[type]?.draft(row, made); return r == null ? null : fill(r) }

export async function checkDelete(tx: Tx, p: Principal, type: string, id: string): Promise<DeleteCheck & { remove?: () => Promise<void> }> {
  const base = { type, id }
  // ---- masters
  const m = MASTERS[type]
  if (m) {
    const row = (await tx.query(`SELECT *, ${m.nameSql} AS _name FROM ${m.table} WHERE company_id=$1 AND ${m.key}=$2${m.extraWhere ? ` AND ${m.extraWhere}` : ''} FOR UPDATE`, [p.companyId, id])).rows[0] as Record<string, unknown> | undefined
    if (!row || (m.branchCol && row[m.branchCol] && !canBranch(p, String(row[m.branchCol])))) throw notFound(humanize(m.what))
    const name = String(row._name)
    const allowed = m.may(p)
    const why = m.check ? await m.check(tx, p, row) : null
    const blockers: Blocker[] = []
    const skip = new Set([m.table, ...m.own, ...(m.zeroRows ?? []).map(z => z.table)])
    for (const ref of await tablesWith(tx, m.refCols)) {
      if (skip.has(ref.table)) continue
      // a party's own column (counterpart) and an item's variants point at the same table
      if (ref.table === m.table && ref.col === m.key) continue
      blockers.push(...await blockersIn(tx, p.companyId, ref.table, ref.col, row[m.key]))
    }
    for (const z of m.zeroRows ?? []) {
      const key = m.table === 'item' ? 'sku' : 'wh'
      const n = Number((await tx.query<{ n: string }>(`SELECT count(*) AS n FROM ${z.table} WHERE company_id=$1 AND ${key}=$2 AND NOT (${z.zero})`, [p.companyId, row[m.key]])).rows[0]!.n)
      if (n) blockers.push({ label: 'Stock on hand', no: `${n} record${n === 1 ? '' : 's'}`, count: n })
    }
    const b = uniq(blockers)
    const deletable = allowed && !why && !b.length
    return { ...base, name, allowed, deletable, reason: why ?? (b.length ? `Used by ${b.length === 1 ? 'another record' : 'other records'}.` : null), blockers: b,
      remove: async () => {
        for (const t of m.own) await tx.query(`DELETE FROM ${t} WHERE company_id=$1 AND ${t === 'price_list_price' ? 'list_id' : t === 'customer_price' ? 'customer_group_id' : t.startsWith('item') ? 'sku' : 'party_id'}=$2`, [p.companyId, row[m.key]])
        for (const z of m.zeroRows ?? []) await tx.query(`DELETE FROM ${z.table} WHERE company_id=$1 AND ${m.table === 'item' ? 'sku' : 'wh'}=$2`, [p.companyId, row[m.key]])
        // its notes go with it: an item made again under the same SKU starts without them
        await tx.query('DELETE FROM document_note WHERE company_id=$1 AND doc_type=$2 AND doc_id=$3', [p.companyId, type, row[m.key]])
        await tx.query(`DELETE FROM ${m.table} WHERE company_id=$1 AND ${m.key}=$2`, [p.companyId, row[m.key]])
        await m.also?.(tx, p, row)
      } }
  }
  // ---- salesmen (25 Dec): an agent goes with their user row; a user who signs in only leaves the salesmen list
  if (type === 'salesman') {
    // held until the delete is done: an invoice, order or customer crediting them meanwhile waits, then finds them gone
    const u = (await tx.query<SalesmanRow>('SELECT id, name, agent, role_id FROM app_user WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
    const profile = u && (await tx.query('SELECT 1 FROM salesman_profile WHERE company_id=$1 AND user_id=$2', [p.companyId, id])).rowCount
    if (!u || (!profile && !u.agent && !alwaysListed(u))) throw notFound('Salesman')
    // the same people who may set salesmen up (salesmen.ts)
    const allowed = can(p, 'sales', 'create') && can(p, 'sales', 'post')
    const b = uniq(await salesmanBlockers(tx, p.companyId, u))
    const why = b.length ? 'Other records use this salesman.' : alwaysListed(u) ? 'They sign in with the Sales role, so they are always listed as a salesman.' : null
    return { ...base, name: u.name, allowed, deletable: allowed && !why, reason: why, blockers: b,
      remove: async () => {
        for (const t of SALESMAN_OWN) await tx.query(`DELETE FROM ${t} WHERE company_id=$1 AND user_id=$2`, [p.companyId, id])
        if (u.agent) await tx.query('DELETE FROM app_user WHERE company_id=$1 AND id=$2 AND agent', [p.companyId, id])
      } }
  }
  // ---- list values: list:<name>, id = code
  if (type.startsWith('list:')) {
    const list = type.slice(5)
    const row = (await tx.query<{ code: string; name: string }>('SELECT code, name FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3 FOR UPDATE', [p.companyId, list, id])).rows[0]
    if (!row) throw notFound('Value')
    const def = (await tx.query<{ label: string }>('SELECT label FROM list_def WHERE company_id=$1 AND list=$2', [p.companyId, list]).catch(() => ({ rows: [] as { label: string }[] }))).rows[0]
    const allowed = can(p, 'inventory', 'create') || can(p, 'sales', 'create') || can(p, 'finance', 'create') || can(p, 'settings', 'create')
    const blockers: Blocker[] = []
    const colsFor = LIST_COLS[list] ?? [list]
    for (const ref of await tablesWith(tx, colsFor)) {
      if (ref.table === 'list_value') continue
      // the same column name holds different lists in different tables: party.category is the customer or supplier category
      if (list === 'category' && ref.table === 'party') continue
      // a stock category is on items (22 Dec: one in use by items could be deleted, as only a column named item_category was looked at)
      if (list === 'item_category' && ref.col === 'category' && ref.table !== 'item') continue
      if ((list === 'customer_category' || list === 'supplier_category') && ref.table !== 'party') continue
      blockers.push(...await blockersIn(tx, p.companyId, ref.table, ref.col, row.code))
      if (row.name !== row.code) blockers.push(...await blockersIn(tx, p.companyId, ref.table, ref.col, row.name))
    }
    // a value of one of the company's own lists is kept on items and parties in attrs ({ "u_warranty": "1 YEAR" }), not in a
    // column of that name, so look there (15 Dec: a value in use could be deleted and left behind on the record)
    if (isCustom(list)) blockers.push(...await attrsBlockers(tx, p.companyId, list, row.code))
    // a value that is the parent of others (a category with sub-categories)
    const kids = (await tx.query<{ name: string }>('SELECT name FROM list_value WHERE company_id=$1 AND parent=$2 LIMIT 6', [p.companyId, row.code])).rows
    for (const k of kids) blockers.push({ label: 'Sub-value', no: k.name })
    const b = uniq(blockers)
    return { ...base, name: `${def?.label ? def.label + ': ' : ''}${row.name}`, allowed, deletable: allowed && !b.length, reason: b.length ? 'Used by other records.' : null, blockers: b,
      remove: async () => { await tx.query('DELETE FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3', [p.companyId, list, row.code]) } }
  }
  // ---- one of the company's own lists (Settings › Your Own Lists): listdef:<list>, id = the list (15 Dec)
  // It can go while no item, customer or supplier holds one of its values; its values go with it.
  if (type === 'listdef') {
    const def = (await tx.query<{ list: string; label: string }>('SELECT list, label FROM list_def WHERE company_id=$1 AND list=$2 FOR UPDATE', [p.companyId, id])).rows[0]
    if (!def) throw notFound('List')
    const allowed = can(p, 'settings', 'create')
    const b = uniq(await attrsBlockers(tx, p.companyId, def.list))
    return { ...base, name: `List ${def.label}`, allowed, deletable: allowed && !b.length, reason: b.length ? 'Items, customers or suppliers hold one of its values. Clear the value on them first, or switch the list off.' : null, blockers: b,
      remove: async () => {
        await tx.query('DELETE FROM list_value WHERE company_id=$1 AND list=$2', [p.companyId, def.list])
        await tx.query('DELETE FROM list_def WHERE company_id=$1 AND list=$2', [p.companyId, def.list])
      } }
  }
  // ---- documents not posted to the books
  const d = DOCS[type]
  if (d) {
    const row = (await tx.query(`SELECT x.*, ${d.branchSql ?? 'NULL'} AS _branch, ${d.nameSql ?? 'NULL'} AS _name FROM ${d.table} x WHERE x.company_id=$1 AND x.id=$2 FOR UPDATE`, [p.companyId, id])).rows[0] as Record<string, unknown> | undefined
    if (!row || (row._branch && !canBranch(p, String(row._branch)))) throw notFound(d.label)
    const crm = type === 'enquiry' || type === 'deal' ? type : d.crm
    if (crm && !(await crmVisible(tx, p, crm, id))) throw notFound(d.label)
    const allowed = d.may ? d.may(p) : can(p, d.module, 'create')
    const blockers: Blocker[] = []
    for (const r of d.refs) {
      const found = r.where
        ? (await tx.query<{ id: string; doc_no: string }>(`SELECT id, doc_no FROM ${r.table} WHERE company_id=$1 AND ${r.where} ORDER BY doc_no LIMIT 6`, [p.companyId, id])).rows.map(x => ({ label: r.label, no: x.doc_no, id: x.id, ...(r.kind ? { kind: r.kind } : {}) }))
        : await blockersIn(tx, p.companyId, r.table, r.col, id)
      blockers.push(...found.map(x => ({ ...x, label: r.label, ...(r.kind ? { kind: r.kind } : {}) })))
    }
    const b = uniq(blockers)
    if (d.facts) row._facts = await d.facts(tx, p.companyId, String(row.id))
    const r = d.draft(row, b)
    const why = r == null ? null : fill(r)
    const name = d.nameSql ? String(row._name) : `${d.label} ${row.doc_no}`
    return { ...base, name, allowed, deletable: allowed && !why && !b.length, reason: why ?? (b.length ? 'Documents were made from it.' : null), blockers: b,
      ...(r && typeof r !== 'string' ? { reasonKey: r.text, reasonVars: r.vars } : {}),
      remove: async () => {
        await d.remove(tx, p, row)
        // purchase orders and transfers: the application role has no DELETE on them; one owner-rights function deletes a
        // draft of this company and refuses anything else (migration 105, decision of 13 Dec)
        if (DRAFT_ONLY.has(d.table)) await tx.query('SELECT delete_draft_document($1, $2)', [d.table, id])
        else if (OPEN_ONLY.has(d.table)) await tx.query('SELECT delete_open_record($1, $2)', [d.table, id])
        else await tx.query(`DELETE FROM ${d.table} WHERE company_id=$1 AND id=$2`, [p.companyId, id])
      } }
  }
  // ---- documents posted to the books: never deleted, the entry that blocks is named
  const ps = POSTED[type]
  if (ps) {
    // the screens know a manual journal by its source id, not by the id of its row in the ledger
    const row = (await tx.query(`SELECT * FROM ${ps.table} WHERE company_id=$1 AND ${type === 'journal' ? "(id=$2 OR (source_type='manual' AND source_id=$2))" : 'id=$2'}`, [p.companyId, id])).rows[0] as Record<string, unknown> | undefined
    if (!row) throw notFound(ps.label)
    const blockers: Blocker[] = []
    const j = (await tx.query<{ id: string; doc_no: string; source_type: string; source_id: string }>(`SELECT id, doc_no, source_type, source_id FROM journal WHERE company_id=$1 AND ${type === 'journal' ? 'id' : 'source_id'}=$2 ORDER BY doc_no LIMIT 3`, [p.companyId, type === 'journal' ? row.id : id])).rows
    // a journal is its own entry in the ledger: naming its own number as what uses it would say nothing
    if (type !== 'journal') for (const x of j) blockers.push(ledgerBlocker(type, x))
    const mv = (await tx.query<{ n: string }>(`SELECT count(*) AS n FROM stock_move WHERE company_id=$1 AND doc_id=$2`, [p.companyId, id])).rows[0]!.n
    if (Number(mv)) blockers.push({ label: 'Stock movement', no: `${mv} line${mv === '1' ? '' : 's'}`, count: Number(mv) })
    for (const r of ps.refs) {
      if (!(await columnsOf(tx, r.table)).has(r.col)) continue
      blockers.push(...(await blockersIn(tx, p.companyId, r.table, r.col, id)).map(x => ({ ...x, label: r.label, ...(r.kind ? { kind: r.kind } : {}) })))
    }
    return { ...base, name: `${ps.label} ${row.doc_no ?? ''}`.trim(), allowed: can(p, ps.module, 'create') || can(p, ps.module, 'post') || (!!ps.also && can(p, ps.also, 'post')) || (POSTED_DELETE.has(type) && mayDeletePostedRole(p)), deletable: false,
      reason: `Posted to the books, so it is kept. ${typeof ps.undo === 'string' ? ps.undo : ps.undo(row)}`, blockers: uniq(blockers),
      // BR-105: the Owner and Finance may delete it with a reason (its posting is reversed); the screen asks the server first
      ...(POSTED_DELETE.has(type) && mayDeletePostedRole(p) ? { withReason: true } : {}) }
  }
  throw notFound('Record type')
}

export async function recordRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/records/:type/:id/dependents', async req => {
    const p = me(req)
    const { type, id } = req.params as { type: string; id: string }
    return withCompany(db, p.companyId, async tx => { const { remove: _r, ...c } = await checkDelete(tx, p, type, id); void _r; return c })
  })
  /** The single delete, inside the caller's transaction: checked again, then removed and noted in the audit trail. */
  const deleteOne = async (tx: Tx, p: Principal, type: string, id: string, ip: string, via?: string) => {
    const c = await checkDelete(tx, p, type, id)
    if (!c.allowed) throw forbidden(`Your role cannot delete this ${type.replace(/_/g, ' ')}.`)
    if (!c.deletable || !c.remove) {
      const list = c.blockers.slice(0, 5).map(b => `${b.label} ${b.no}`).join(', ')
      throw conflict(`${c.name} cannot be deleted. ${c.reason ?? ''}${list ? ` Blocked by: ${list}.` : ''}`.trim())
    }
    await c.remove()
    await audit(tx, p, 'delete', type, id, { name: c.name, ...(via ? { via } : {}) }, null, ip)
    return c.name
  }
  app.delete('/records/:type/:id', async req => {
    const p = me(req)
    const { type, id } = req.params as { type: string; id: string }
    return withCompany(db, p.companyId, async tx => ({ ok: true, deleted: await deleteOne(tx, p, type, id, req.ip) }))
  })
  /*
   * Delete selected (BRD v1.2: BR-65, BR-66). Several records of one type: each is checked and deleted on its own, in its
   * own transaction, exactly as the single Delete does (role, branch, state, what uses it), so one that is refused never
   * stops or undoes the others. The answer names every id with its outcome. Not atomic by design: the screen shows the
   * outcome of each record. An id given twice is done once; an id of another company is not found (row security).
   */
  app.post('/records/:type/bulk-delete', async req => {
    const p = me(req)
    const { type } = req.params as { type: string }
    const body = (req.body ?? {}) as { ids?: unknown }
    if (!Array.isArray(body.ids) || !body.ids.length || body.ids.some(x => typeof x !== 'string' || !x.trim())) throw badRequest('Give the ids of the records to delete.')
    const ids = [...new Set(body.ids as string[])]
    if (ids.length > 200) throw badRequest('Delete at most 200 records at a time.')
    const results: { id: string; ok: boolean; name?: string; error?: string }[] = []
    for (const id of ids) {
      try {
        const name = await withCompany(db, p.companyId, tx => deleteOne(tx, p, type, id, req.ip, 'bulk'))
        results.push({ id, ok: true, name })
      } catch (e) {
        // a refusal says why (state, role, what uses it); anything else is not shown raw
        if (!(e instanceof HttpError)) req.log.error(e)
        results.push({ id, ok: false, error: e instanceof HttpError ? e.message : 'It could not be deleted just now. Try again.' })
      }
    }
    return { results, deleted: results.filter(r => r.ok).length, refused: results.filter(r => !r.ok).length }
  })
}
