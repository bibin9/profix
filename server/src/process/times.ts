import type { Tx } from '../db.js'
import { can, canBranch, docVisible, isScreenBased, SCREEN_PATHS, screenCan, type Principal } from '../access.js'
import { crmVisible } from '../crmAccess.js'
import * as proc from './engine.js'
import { CATALOG, DOC_TYPES, GATES, stagesOf, testsOf, type ApprovalRule, type Def, type Flow } from './model.js'
import { calendarFor, dayHours, workedMs } from './calendar.js'
import { mayOpen } from './progress.js'

/* Workflow Studio, where work waits (Phase 3, 23 Dec): how long documents really wait at each step and at each approval, what
   waits now, and what could be made shorter. It only reads, from the times PROfixs recorded when each step was done; nothing is
   typed in and nothing is changed. The suggestions follow fixed rules (tips, below).

   A wait runs from the step before to this one. "Usual" is the middle value, so that one forgotten document does not change it.
   The company's own steps count its working hours when those are switched on; waiting for a customer or a supplier counts
   every hour. */

/** Whose time it is: the company's own people, the customer, the supplier, or the days a supplier allows for payment. */
export type Whose = 'team' | 'customer' | 'supplier' | 'terms'
export type DocKind = 'quotation' | 'sales_order' | 'delivery_note' | 'sales_invoice' | 'material_request' | 'rfq' | 'purchase_order' | 'goods_receipt' | 'purchase_bill' | 'transfer' | 'expense_claim' | 'leave' | 'crm_lead' | 'deal' | 'crm_ticket'
interface Wait { id: string; what: string; whose: Whose; kind: DocKind; sql: string }

const AUDIT = (entity: string, actions: string, fn: 'min' | 'max' = 'min') => `(SELECT ${fn}(a.at) FROM audit_log a WHERE a.company_id=x.company_id AND a.entity='${entity}' AND a.entity_id=x.id AND a.action IN (${actions}))`
const PARTY = (col: string) => `(SELECT c.name FROM party c WHERE c.company_id=x.company_id AND c.id=x.${col})`
const EMP = `(SELECT e.name FROM employee e WHERE e.company_id=x.company_id AND e.id=x.emp_id)`
const WH = (col: string) => `(SELECT w.branch_id FROM warehouse w WHERE w.company_id=x.company_id AND w.id=x.${col})`
const STOCK_LEFT = `EXISTS (SELECT 1 FROM sales_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=x.company_id AND l.doc_kind='so' AND l.doc_id=x.id AND i.kind='stock' AND l.qty > l.delivered_qty)`
/** The first invoice and the first delivery of each order: named on the header, or line by line when several orders went together.
 *  Worked out once for all orders and then joined, so that a company with tens of thousands of orders does not wait for it. */
const FIRST = (alias: string, parts: string) => `LEFT JOIN (SELECT k, min(at) AS at FROM (${parts}) u WHERE k IS NOT NULL GROUP BY k) ${alias} ON ${alias}.k=x.id`
const JOIN_INVOICED = FIRST('inv', `SELECT v.so_id AS k, v.posted_at AS at FROM sales_invoice v WHERE v.company_id=$1
  UNION ALL SELECT l.so_id, v.posted_at FROM sales_invoice_line l JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id WHERE l.company_id=$1 AND l.so_id IS NOT NULL`)
const JOIN_DELIVERED = FIRST('del', `SELECT d.so_id AS k, d.posted_at AS at FROM delivery_note d WHERE d.company_id=$1
  UNION ALL SELECT l.so_id, d.posted_at FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id WHERE l.company_id=$1 AND l.so_id IS NOT NULL
  UNION ALL SELECT v.so_id, d.posted_at FROM delivery_note d JOIN sales_invoice v ON v.company_id=d.company_id AND v.id=d.invoice_id WHERE d.company_id=$1`)
const CONFIRMED = (entity: string, made: string) => `COALESCE(${AUDIT(entity, `'confirm'`)}, ${made})`
/** A day as the moment it starts in the UAE. */
const DAY_OF = (d: string) => `((${d})::timestamp AT TIME ZONE 'Asia/Dubai')`
/** A lead or a deal may belong to no branch: then its owner's only branch, or the company's first, so that someone is asked. */
const CRM_BRANCH = `COALESCE(x.branch_id, (SELECT min(b.branch_id) FROM user_branch b WHERE b.company_id=x.company_id AND b.user_id=x.owner_id HAVING count(*) = 1), (SELECT b.id FROM branch b WHERE b.company_id=x.company_id ORDER BY b.active DESC, b.id LIMIT 1))`
const LEAD_NAME = `COALESCE(NULLIF(x.company, ''), x.name)`
const LEAD_MADE = `COALESCE(${AUDIT('lead', `'create'`)}, ${DAY_OF('x.created')})`
const LEAD_MET = `CASE WHEN x.status <> 'New' THEN LEAST(${AUDIT('lead', `'status','convert'`)}, ${DAY_OF('x.last_activity')}, ${DAY_OF('x.converted_on')}) END`
const LOST = DAY_OF(`(SELECT max(l.at_date) FROM deal_stage_log l WHERE l.company_id=x.company_id AND l.deal_id=x.id AND l.stage='Lost')`)
const SO_MADE = AUDIT('sales_order', `'create'`)

/** Each wait: its documents with a start, an end (null when it has not come), and whether it is still waited for. $1 company, $2 branches. */
export const WAITS: Partial<Record<Flow, Wait[]>> = {
  sales: [
    { id: 'quotation', what: 'Quotation sent, until the customer orders', whose: 'customer', kind: 'quotation', sql: `
      SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, x.branch_id AS branch, COALESCE(${AUDIT('quotation', `'sent'`)}, ${AUDIT('quotation', `'submit'`)}, ${AUDIT('quotation', `'create'`)}) AS s,
             ord.at AS e, x.status IN ('ready','sent') AS waits
        FROM quotation x ${FIRST('ord', `SELECT o.quotation_id AS k, a.at FROM sales_order o JOIN audit_log a ON a.company_id=o.company_id AND a.entity='sales_order' AND a.entity_id=o.id AND a.action='create' WHERE o.company_id=$1 AND o.quotation_id IS NOT NULL
          UNION ALL SELECT q.id, a.at FROM quotation q JOIN audit_log a ON a.company_id=q.company_id AND a.entity='sales_order' AND a.entity_id=q.merged_into_so AND a.action='create' WHERE q.company_id=$1 AND q.merged_into_so IS NOT NULL`)} WHERE x.company_id=$1 AND x.status IN ('ready','sent','accepted')` },
    { id: 'sales_order', what: 'Order made, until it is confirmed', whose: 'team', kind: 'sales_order', sql: `
      SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, x.branch_id AS branch, ${SO_MADE} AS s, ${AUDIT('sales_order', `'confirm'`)} AS e, x.status='draft' AS waits
        FROM sales_order x WHERE x.company_id=$1 AND x.status <> 'cancelled'` },
    { id: 'delivery_note', what: 'Order confirmed, until the first delivery', whose: 'team', kind: 'sales_order', sql: `
      SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, x.branch_id AS branch, ${CONFIRMED('sales_order', SO_MADE)} AS s, del.at AS e, x.status IN ('confirmed','partly_invoiced','invoiced') AND ${STOCK_LEFT} AS waits
        FROM sales_order x ${JOIN_DELIVERED} WHERE x.company_id=$1 AND x.status NOT IN ('draft','cancelled')` },
    // goods sent on a note of their own, until their invoice; for an order invoiced before (or without) a delivery, from the order
    { id: 'invoice', what: 'Goods delivered, until they are invoiced', whose: 'team', kind: 'delivery_note', sql: `
      SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, ${WH('wh')} AS branch, x.posted_at AS s,
             inv.at AS e,
             due.k IS NOT NULL AS waits
        FROM delivery_note x ${FIRST('inv', `SELECT di.delivery_id AS k, v.posted_at AS at FROM delivery_invoice di JOIN sales_invoice v ON v.company_id=di.company_id AND v.id=di.invoice_id WHERE di.company_id=$1`)}
        LEFT JOIN (SELECT DISTINCT l.delivery_id AS k FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id
                     JOIN sales_order o ON o.company_id=l.company_id AND o.id=COALESCE(l.so_id, d.so_id) AND o.status NOT IN ('closed','cancelled')
                     LEFT JOIN (SELECT di.delivery_id, di.so_line_no, COALESCE(di.so_id, '') AS so, sum(di.qty) AS qty FROM delivery_invoice di WHERE di.company_id=$1 GROUP BY 1, 2, 3) i ON i.delivery_id=l.delivery_id AND i.so_line_no=l.so_line_no AND i.so=COALESCE(l.so_id, '')
                    WHERE l.company_id=$1 AND l.so_line_no IS NOT NULL AND l.qty > COALESCE(i.qty, 0)) due ON due.k=x.id
       WHERE x.company_id=$1 AND x.invoice_id IS NULL` },
    { id: 'invoice_first', what: 'Order confirmed, until it is invoiced', whose: 'team', kind: 'sales_order', sql: `
      SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, x.branch_id AS branch, ${CONFIRMED('sales_order', SO_MADE)} AS s, inv.at AS e,
             x.status='confirmed' AND NOT EXISTS (SELECT 1 FROM sales_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=x.company_id AND l.doc_kind='so' AND l.doc_id=x.id AND i.kind='stock') AS waits
        FROM sales_order x ${JOIN_INVOICED} ${JOIN_DELIVERED}
        LEFT JOIN (SELECT DISTINCT COALESCE(di.so_id, d.so_id) AS k FROM delivery_invoice di JOIN delivery_note d ON d.company_id=di.company_id AND d.id=di.delivery_id WHERE di.company_id=$1) bynote ON bynote.k=x.id
       WHERE x.company_id=$1 AND x.status NOT IN ('draft','cancelled') AND bynote.k IS NULL AND (del.at IS NULL OR del.at >= inv.at)` },
    { id: 'payment', what: 'Invoice posted, until it is paid', whose: 'customer', kind: 'sales_invoice', sql: `
      SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, x.branch_id AS branch, x.posted_at AS s,
             CASE WHEN x.paid + x.credited >= x.total THEN pay.at END AS e,
             x.paid + x.credited < x.total AS waits
        FROM sales_invoice x LEFT JOIN (SELECT al.invoice_id AS k, max(r.posted_at) AS at FROM customer_receipt_allocation al JOIN customer_receipt r ON r.company_id=al.company_id AND r.id=al.receipt_id WHERE al.company_id=$1 GROUP BY 1) pay ON pay.k=x.id
       WHERE x.company_id=$1 AND NOT x.opening AND x.sale_type <> 'cash' AND x.total > 0` },
  ],
  purchase: [
    { id: 'material_request', what: 'Purchase request sent, until it is decided', whose: 'team', kind: 'material_request', sql: `
      SELECT x.id, x.doc_no AS no, x.purpose AS party, x.branch_id AS branch, COALESCE(${AUDIT('material_request', `'submit'`, 'max')}, x.created_at) AS s, x.decided_at AS e, x.status='Awaiting approval' AS waits
        FROM material_request x WHERE x.company_id=$1 AND x.status <> 'Draft'` },
    { id: 'rfq', what: 'Supplier quotes asked, until the order', whose: 'supplier', kind: 'rfq', sql: `
      SELECT x.id, x.doc_no AS no, '' AS party, x.branch_id AS branch, COALESCE(${AUDIT('rfq', `'submit'`)}, x.created_at) AS s, (SELECT o.created_at FROM purchase_order o WHERE o.company_id=x.company_id AND o.id=x.po_id) AS e, x.status='Open' AS waits
        FROM rfq x WHERE x.company_id=$1 AND x.status IN ('Open','Awarded')` },
    { id: 'purchase_order', what: 'Purchase order made, until it is confirmed', whose: 'team', kind: 'purchase_order', sql: `
      SELECT x.id, x.doc_no AS no, ${PARTY('supplier_id')} AS party, x.branch_id AS branch, x.created_at AS s, ${AUDIT('purchase_order', `'confirm'`)} AS e, x.status='draft' AS waits
        FROM purchase_order x WHERE x.company_id=$1 AND x.status <> 'cancelled'` },
    { id: 'goods_receipt', what: 'Purchase order confirmed, until the first goods come', whose: 'supplier', kind: 'purchase_order', sql: `
      SELECT x.id, x.doc_no AS no, ${PARTY('supplier_id')} AS party, x.branch_id AS branch, ${CONFIRMED('purchase_order', 'x.created_at')} AS s,
             grn.at AS e, x.status IN ('open','partly_received') AS waits
        FROM purchase_order x ${FIRST('grn', `SELECT g.po_id AS k, g.posted_at AS at FROM goods_receipt g WHERE g.company_id=$1
          UNION ALL SELECT l.po_id, g.posted_at FROM goods_receipt_line l JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id WHERE l.company_id=$1 AND l.po_id IS NOT NULL`)} WHERE x.company_id=$1 AND x.status NOT IN ('draft','cancelled')` },
    { id: 'bill', what: 'Goods received, until the supplier bill is entered', whose: 'team', kind: 'goods_receipt', sql: `
      SELECT * FROM (SELECT x.id, x.doc_no AS no, ${PARTY('supplier_id')} AS party, COALESCE(x.branch_id, ${WH('wh')}) AS branch, x.posted_at AS s,
             COALESCE(bil.at, CASE WHEN due.untouched IS NOT TRUE THEN ord.at END) AS e,
             due.k IS NOT NULL AS waits
        FROM goods_receipt x ${FIRST('bil', `SELECT gb.receipt_id AS k, b.posted_at AS at FROM goods_receipt_billed gb JOIN purchase_bill b ON b.company_id=gb.company_id AND b.id=gb.bill_id WHERE gb.company_id=$1
          UNION ALL SELECT l.receipt_id, b.posted_at FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id WHERE l.company_id=$1 AND l.receipt_id IS NOT NULL`)}
        ${FIRST('ord', `SELECT g.id AS k, b.posted_at AS at FROM goods_receipt g JOIN purchase_bill b ON b.company_id=g.company_id AND b.po_id=g.po_id AND b.posted_at >= g.posted_at WHERE g.company_id=$1`)}
        -- received against an order: bills cover the goods that came first; received without one: until the receipt's own line is billed
        LEFT JOIN (SELECT r.k, bool_and(r.billed <= r.upto - r.qty) AS untouched FROM (
                     SELECT l.receipt_id AS k, l.qty, CASE WHEN o.po_id IS NULL THEN l.qty ELSE sum(l.qty) OVER (PARTITION BY o.po_id, o.line_no ORDER BY g.posted_at, g.id) END AS upto,
                            CASE WHEN o.po_id IS NULL THEN COALESCE(b.qty, 0) ELSE o.billed_qty + o.return_unbilled_qty END AS billed
                       FROM goods_receipt_line l JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id
                       LEFT JOIN purchase_order_line o ON o.company_id=l.company_id AND o.po_id=COALESCE(l.po_id, g.po_id) AND o.line_no=l.po_line_no
                       LEFT JOIN (SELECT b.receipt_id, b.receipt_line_no, sum(b.qty) AS qty FROM purchase_bill_line b WHERE b.company_id=$1 AND b.receipt_id IS NOT NULL GROUP BY 1, 2) b ON b.receipt_id=l.receipt_id AND b.receipt_line_no=l.line_no
                      WHERE l.company_id=$1) r WHERE r.upto > r.billed GROUP BY r.k) due ON due.k=x.id
       WHERE x.company_id=$1) y WHERE e IS NOT NULL OR waits` },
    { id: 'payment', what: 'Supplier bill posted, until it is paid', whose: 'terms', kind: 'purchase_bill', sql: `
      SELECT x.id, x.doc_no AS no, ${PARTY('supplier_id')} AS party, x.branch_id AS branch, x.posted_at AS s,
             CASE WHEN x.paid >= x.total THEN pay.at END AS e, x.paid < x.total AS waits
        FROM purchase_bill x LEFT JOIN (SELECT al.bill_id AS k, max(r.posted_at) AS at FROM supplier_payment_allocation al JOIN supplier_payment r ON r.company_id=al.company_id AND r.id=al.payment_id WHERE al.company_id=$1 GROUP BY 1) pay ON pay.k=x.id
       WHERE x.company_id=$1 AND NOT x.opening AND x.total > 0` },
  ],
  transfer: [
    { id: 'dispatch', what: 'Transfer made, until the goods are sent', whose: 'team', kind: 'transfer', sql: `
      SELECT x.id, x.doc_no AS no, (SELECT w.name FROM warehouse w WHERE w.company_id=x.company_id AND w.id=x.to_wh) AS party, ${WH('from_wh')} AS branch, x.created_at AS s, x.dispatched_at AS e, x.status IN ('draft','requested','approved','part_approved') AS waits
        FROM transfer x WHERE x.company_id=$1 AND x.status NOT IN ('cancelled','rejected')` },
    { id: 'receive', what: 'Goods sent, until the first are received', whose: 'team', kind: 'transfer', sql: `
      SELECT x.id, x.doc_no AS no, (SELECT w.name FROM warehouse w WHERE w.company_id=x.company_id AND w.id=x.to_wh) AS party, ${WH('to_wh')} AS branch, x.dispatched_at AS s, ${AUDIT('transfer', `'receive'`)} AS e, x.status IN ('dispatched','partly_received') AS waits
        FROM transfer x WHERE x.company_id=$1 AND x.dispatched_at IS NOT NULL AND x.status <> 'cancelled'` },
  ],
  books: [
    { id: 'expense_claim', what: 'Expense claim sent, until Finance decides', whose: 'team', kind: 'expense_claim', sql: `
      SELECT x.id, x.doc_no AS no, ${EMP} AS party, x.branch_id AS branch, ${AUDIT('expense_claim', `'submit'`)} AS s, ${AUDIT('expense_claim', `'approve','reject'`)} AS e, x.status='Submitted' AS waits
        FROM expense_claim x WHERE x.company_id=$1` },
    { id: 'expense_paid', what: 'Expense claim approved, until it is paid', whose: 'team', kind: 'expense_claim', sql: `
      SELECT x.id, x.doc_no AS no, ${EMP} AS party, x.branch_id AS branch, ${AUDIT('expense_claim', `'approve'`)} AS s, ${AUDIT('expense_claim', `'pay'`)} AS e, x.status='Approved' AS waits
        FROM expense_claim x WHERE x.company_id=$1 AND x.status IN ('Approved','Paid')` },
    { id: 'leave', what: 'Leave request sent, until HR decides', whose: 'team', kind: 'leave', sql: `
      SELECT x.id, x.doc_no AS no, ${EMP} AS party, (SELECT e.branch_id FROM employee e WHERE e.company_id=x.company_id AND e.id=x.emp_id) AS branch, x.requested_at AS s, ${AUDIT('leave_request', `'approve','reject'`)} AS e, x.status='Requested' AS waits
        FROM leave_request x WHERE x.company_id=$1` },
  ],
  crm: [
    { id: 'lead', what: 'New lead, until it is first contacted', whose: 'team', kind: 'crm_lead', sql: `
      SELECT x.id, x.doc_no AS no, ${LEAD_NAME} AS party, ${CRM_BRANCH} AS branch, ${LEAD_MADE} AS s, ${LEAD_MET} AS e, x.status='New' AS waits
        FROM crm_lead x WHERE x.company_id=$1 AND x.merged_into IS NULL` },
    { id: 'lead_open', what: 'Lead contacted, until it is converted or closed', whose: 'customer', kind: 'crm_lead', sql: `
      SELECT x.id, x.doc_no AS no, ${LEAD_NAME} AS party, ${CRM_BRANCH} AS branch, COALESCE(${LEAD_MET}, ${LEAD_MADE}) AS s,
             CASE WHEN x.status IN ('Converted','Unqualified') THEN COALESCE((SELECT max(a.at) FROM audit_log a WHERE a.company_id=x.company_id AND a.entity='lead' AND a.entity_id=x.id AND a.action IN ('convert','status')), ${DAY_OF('x.converted_on')}) END AS e,
             x.status IN ('Contacted','Qualified') AS waits
        FROM crm_lead x WHERE x.company_id=$1 AND x.merged_into IS NULL AND x.status <> 'New'` },
    { id: 'deal', what: 'Deal made, until it is won or lost', whose: 'customer', kind: 'deal', sql: `
      SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, ${CRM_BRANCH} AS branch, COALESCE(${AUDIT('deal', `'create'`)}, ${DAY_OF('x.created')}) AS s,
             CASE WHEN x.stage IN ('Won','Lost') THEN COALESCE(${AUDIT('deal', `'stage'`, 'max')}, ${DAY_OF('(SELECT max(l.at_date) FROM deal_stage_log l WHERE l.company_id=x.company_id AND l.deal_id=x.id)')}) END AS e, x.stage NOT IN ('Won','Lost') AS waits
        FROM deal x WHERE x.company_id=$1` },
  ],
}

/** The moments of the CRM that are no step to measure: a date that comes near or has passed, and records nobody looks after. */
export const CRM_MOMENTS: Record<string, string> = {
  deal_quiet: `SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, ${CRM_BRANCH} AS branch,
      GREATEST(${DAY_OF('x.created')}, ${DAY_OF(`(SELECT max(a.done_on) FROM crm_activity a WHERE a.company_id=x.company_id AND a.rel_kind='deal' AND a.rel_id=x.id AND a.status='Done')`)}) AS s, NULL::timestamptz AS e,
      x.stage NOT IN ('Won','Lost') AND NOT EXISTS (SELECT 1 FROM crm_activity a WHERE a.company_id=x.company_id AND a.rel_kind='deal' AND a.rel_id=x.id AND a.status='Open') AS waits
    FROM deal x WHERE x.company_id=$1 AND x.stage NOT IN ('Won','Lost')`,
  deal_late: `SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, ${CRM_BRANCH} AS branch, ${DAY_OF('x.expected_close + 1')} AS s, NULL::timestamptz AS e, x.stage NOT IN ('Won','Lost') AND ${DAY_OF('x.expected_close + 1')} <= now() AS waits
    FROM deal x WHERE x.company_id=$1 AND x.stage NOT IN ('Won','Lost')`,
  deal_lost: `SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, ${CRM_BRANCH} AS branch, COALESCE(${AUDIT('deal', `'stage'`, 'max')}, ${LOST}) AS s, NULL::timestamptz AS e,
      NOT EXISTS (SELECT 1 FROM crm_activity a WHERE a.company_id=x.company_id AND a.rel_kind='deal' AND a.rel_id=x.id AND a.status='Done' AND ${DAY_OF('a.done_on')} >= ${LOST}) AS waits
    FROM deal x WHERE x.company_id=$1 AND x.stage='Lost'`,
  quote_expiring: `SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, x.branch_id AS branch, ${DAY_OF('x.valid_until')} AS s, NULL::timestamptz AS e, x.status IN ('ready','sent') AND ${DAY_OF('x.valid_until + 1')} > now() AS waits
    FROM quotation x WHERE x.company_id=$1 AND x.status IN ('ready','sent')`,
  invoice_overdue: `SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, x.branch_id AS branch, ${DAY_OF('x.due_date + 1')} AS s, NULL::timestamptz AS e, x.paid + x.credited < x.total AND ${DAY_OF('x.due_date + 1')} <= now() AS waits
    FROM sales_invoice x WHERE x.company_id=$1 AND x.total > 0 AND x.paid + x.credited < x.total`,
  // CRM stage 3c: complaints. The time of one that waits for the customer does not run.
  ticket_new: `SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, ${CRM_BRANCH} AS branch, x.opened_at AS s, NULL::timestamptz AS e, x.status='New' AS waits FROM crm_ticket x WHERE x.company_id=$1 AND x.status <> 'Cancelled'`,
  ticket_late: `SELECT x.id, x.doc_no AS no, ${PARTY('customer_id')} AS party, ${CRM_BRANCH} AS branch, x.due_at AS s, NULL::timestamptz AS e, x.status IN ('New','In progress') AND x.due_at <= now() AS waits FROM crm_ticket x WHERE x.company_id=$1 AND x.status IN ('New','In progress')`,
  // the last invoice of each customer: a new one starts the count again
  customer_quiet: `SELECT x.id, x.no, x.party, x.branch, x.s, NULL::timestamptz AS e, true AS waits FROM (
      SELECT DISTINCT ON (v.customer_id) v.id, v.doc_no AS no, c.name AS party, v.branch_id AS branch, ${DAY_OF('v.doc_date')} AS s FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
       WHERE v.company_id=$1 AND v.total > v.credited AND c.active AND c.id <> 'c-walkin' ORDER BY v.customer_id, v.doc_date DESC, v.doc_no DESC) x`,
}

/** Claims and leave are no part of a chain of documents: their own lists say who may read them. */
export const mayRead = (p: Principal, kind: DocKind) => {
  if (kind === 'crm_ticket') return isScreenBased(p.perms) ? screenCan(p.perms, SCREEN_PATHS['tickets']!.screen!, 'view') : can(p, 'crm', 'view')
  if (kind === 'crm_lead') return isScreenBased(p.perms) ? screenCan(p.perms, SCREEN_PATHS['leads']!.screen!, 'view') : can(p, 'crm', 'view')
  if (kind !== 'expense_claim' && kind !== 'leave') return mayOpen(p, kind)
  const screen = SCREEN_PATHS[kind === 'leave' ? 'leaves' : 'expense-claims']?.screen
  return isScreenBased(p.perms) && screen ? screenCan(p.perms, screen, 'view') : can(p, 'hr', 'view') || (kind === 'expense_claim' && can(p, 'finance', 'view'))
}

export interface Figure { count: number; /** the middle value, in hours */ usual: number | null; longest: number | null }
export interface WaitDoc { type: DocKind | 'draft'; id: string; no: string; party: string; hours: number }
export interface WaitStep extends Figure { id: string; what: string; whose: Whose; /** the step of the setup it belongs to */ step: string; /** hours in one day of this wait: 24, or a working day */ day: number
  before: Figure; now: { count: number; oldest: number | null; docs: WaitDoc[]; hidden: number }; slow: WaitDoc[] }
export interface WaitApproval extends Figure { ruleId: string; name: string; step: string; doc: string; day: number; before: Figure; approved: number; sentBack: number; rejected: number; now: { count: number; oldest: number | null }
  people: { name: string; count: number; usual: number }[] }
/** An amount people would choose: 13,870 becomes 13,000. */
export const roundDown = (n: number) => { const u = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(n, 1))) - 1); return Math.floor(n / u) * u }
export type Tip = { kind: 'reminder' | 'limit' | 'returned' | 'together' | 'old'; step: string; name: string; count: number; of: number; hours: number; day: number; /** the rule it is about */ ruleId?: string
  /** limit: a higher amount to ask from, and how many of those approved would then not have waited for this rule */ limit?: { from: number; to: number; saved: number } }
export interface Times { flow: Flow; from: string; to: string; working: boolean; slowest: string | null; steps: WaitStep[]; approvals: WaitApproval[]; tips: Tip[]
  versions: { id: string; versionNo: number; branch: string | null; publishedAt: string }[] }

const HOUR = 3600_000, DAY = 24 * HOUR
/** Below this many documents a figure says little: no comparison, no slowest step and no suggestion is made from it. */
export const FEW = 3
const ENOUGH = 5, LONG = 8, OLD_DAYS = 30
const STEP_OF: Record<string, string> = { lead_open: 'lead', invoice_first: 'invoice', dispatch: 'transfer', expense_paid: 'expense_claim' }

export function figure(hours: number[]): Figure {
  if (!hours.length) return { count: 0, usual: null, longest: null }
  const s = [...hours].sort((a, b) => a - b), m = Math.floor(s.length / 2), r = (x: number) => Math.round(x * 100) / 100
  return { count: s.length, usual: r(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2), longest: r(s.at(-1)!) }
}

export async function times(tx: Tx, p: Principal, q: { flow: Flow; branchId?: string; days: number; since?: string }): Promise<Times> {
  const n = await proc.names(tx, p.companyId), now = new Date()
  const branches = [...n.branches.keys()].filter(b => canBranch(p, b) && (!q.branchId || b === q.branchId)), inScope = new Set(branches)
  const versions = (await tx.query<{ id: string; no: number; branch: string | null; at: Date }>(
    `SELECT v.id, v.version_no AS no, t.branch_id AS branch, v.published_at AS at FROM process_version v JOIN process_template t ON t.company_id=v.company_id AND t.id=v.template_id
      WHERE v.company_id=$1 AND t.flow=$2 AND t.scope_kind IN ('company','branch') AND v.published_at IS NOT NULL AND (t.scope_kind='branch' OR v.version_no > 1) ORDER BY v.published_at DESC LIMIT 12`, [p.companyId, q.flow])).rows.filter(v => !v.branch || inScope.has(v.branch))
  const since = q.since ? versions.find(v => v.id === q.since) : undefined
  const from = since ? new Date(since.at) : new Date(+now - q.days * DAY), prev = new Date(2 * +from - +now)
  // for "since version" both ends of a wait lie on the same side of the change, so that before and after are alike
  const side = (s: Date, e: Date): 'after' | 'before' | null => +e >= +from ? !since || +s >= +from ? 'after' : null : +e >= +prev && (!since || +s >= +prev) ? 'before' : null
  const cals = n.calendars, lengths = cals.active ? cals.company.flatMap(h => h ? [dayHours(h)] : []) : []
  const workDay = lengths.length ? Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length * 100) / 100 : 24
  const hours = (own: boolean, branch: string, s: Date, e: Date) => Math.max(0, own ? workedMs(calendarFor(cals, branch), s, e) : +e - +s) / HOUR

  const steps: WaitStep[] = []
  for (const w of WAITS[q.flow] ?? []) {
    const own = w.whose === 'team', after: { doc: Row; h: number }[] = [], before: number[] = [], open: { doc: Row; h: number }[] = []
    interface Row { id: string; no: string; party: string | null; branch: string | null; s: Date | null; e: Date | null; waits: boolean }
    const rows = (await tx.query<Row>(`SELECT * FROM (${w.sql}) z WHERE z.s IS NOT NULL AND z.branch = ANY($2) AND (z.waits OR z.e >= $3)`, [p.companyId, branches, prev])).rows
    for (const r of rows) {
      const s = new Date(r.s!)
      if (r.waits) open.push({ doc: r, h: hours(own, r.branch!, s, now) })
      const on = r.e ? side(s, new Date(r.e)) : null
      if (on) { const h = hours(own, r.branch!, s, new Date(r.e!)); if (on === 'after') after.push({ doc: r, h }); else before.push(h) }
    }
    const show = async (list: { doc: Row; h: number }[], most: number) => {
      const docs: WaitDoc[] = [], sorted = list.sort((a, b) => b.h - a.h)
      let hidden = 0
      if (!mayRead(p, w.kind)) return { docs, hidden: list.length }
      for (const x of sorted) {
        if (docs.length >= most) break
        if ((w.kind === 'sales_invoice' || w.kind === 'purchase_bill') && !await docVisible(tx, p, w.kind, x.doc.id)) { hidden++; continue }
        if ((w.kind === 'crm_lead' || w.kind === 'deal' || w.kind === 'crm_ticket') && !await crmVisible(tx, p, w.kind, x.doc.id)) { hidden++; continue }
        docs.push({ type: w.kind, id: x.doc.id, no: x.doc.no, party: x.doc.party ?? '', hours: Math.round(x.h * 100) / 100 })
      }
      return { docs, hidden }
    }
    const waiting = await show(open, 10), oldest = open.length ? Math.round(Math.max(...open.map(x => x.h)) * 100) / 100 : null
    // the way that is not used in this company is not shown
    if (w.id === 'invoice_first' && !after.length && !before.length && !open.length) continue
    steps.push({ id: w.id, what: w.what, whose: w.whose, step: STEP_OF[w.id] ?? w.id, day: own ? workDay : 24, ...figure(after.map(x => x.h)), before: figure(before), now: { count: open.length, oldest, docs: waiting.docs, hidden: waiting.hidden }, slow: (await show(after.filter(x => x.h > 0), 5)).docs })
  }

  // payroll has no branch: it counts for someone who looks at the whole company
  const approvals = await approvalTimes(tx, p, q.flow, n, (p.branches === 'all' || q.flow === 'masters') && !q.branchId ? new Set([...inScope, '']) : inScope, prev, now, side, (b, s, e) => hours(true, b, s, e), workDay)
  const team = steps.filter(s => s.whose === 'team' && s.count >= FEW && s.usual! >= 1).sort((a, b) => b.usual! - a.usual!)
  const ctx = await proc.loadCtx(tx, p.companyId), defs = (q.branchId ? [q.branchId] : [null, ...branches]).map(b => proc.effective(ctx, q.flow, b, null).def)
  return { flow: q.flow, from: from.toISOString(), to: now.toISOString(), working: cals.active, slowest: team[0]?.id ?? null, steps, approvals: approvals.list, tips: tips(steps, approvals.list, defs, approvals.amounts),
    versions: versions.map(v => ({ id: v.id, versionNo: v.no, branch: v.branch ? n.branches.get(v.branch) ?? null : null, publishedAt: new Date(v.at).toISOString() })) }
}

async function approvalTimes(tx: Tx, p: Principal, flow: Flow, n: proc.Names, inScope: Set<string>, prev: Date, now: Date, side: (s: Date, e: Date) => 'after' | 'before' | null, hours: (branch: string, s: Date, e: Date) => number, day: number): Promise<{ list: WaitApproval[]; amounts: Map<string, number[]> }> {
  const types = DOC_TYPES.filter(t => GATES[t].flow === flow)
  if (!types.length) return { list: [], amounts: new Map() }
  const reqs = (await tx.query<proc.Req>(`SELECT * FROM approval_request WHERE company_id=$1 AND doc_type = ANY($2) AND branch_id = ANY($3) AND (status='pending' OR status IN ('approved','rejected','sent_back') AND decided_at >= $4) ORDER BY requested_at`, [p.companyId, types, [...inScope], prev])).rows
  const taken = reqs.length ? (await tx.query<proc.Step>('SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id = ANY($2) ORDER BY at', [p.companyId, reqs.map(r => r.id)])).rows : []
  const stepsOf = new Map<string, proc.Step[]>()
  for (const s of taken) stepsOf.set(s.request_id, [...stepsOf.get(s.request_id) ?? [], s])
  interface Group { last: proc.Req; after: number[]; before: number[]; got: Record<string, number>; open: number[]; amounts: number[]; people: Map<string, number[]> }
  const by = new Map<string, Group>()
  for (const r of reqs) {
    const g: Group = by.get(r.rule.id) ?? { last: r, after: [], before: [], got: {}, open: [], amounts: [], people: new Map() }
    by.set(r.rule.id, g); g.last = r
    const s = new Date(r.requested_at)
    if (r.status === 'pending') { g.open.push(hours(r.branch_id, s, now)); continue }
    const e = new Date(r.decided_at!), on = side(s, e)
    if (!on) continue
    const h = hours(r.branch_id, s, e)
    if (on === 'before') { g.before.push(h); continue }
    g.after.push(h); g.amounts.push(Number(r.amount)); g.got[r.status] = (g.got[r.status] ?? 0) + 1
    // each person's own wait: from when it reached their level, not from when the document was sent
    let start = s
    for (const stage of stagesOf(r.rule.levels)) {
      const mine = (stepsOf.get(r.id) ?? []).filter(x => stage.includes(x.level_no))
      for (const x of mine) g.people.set(x.approver_id, [...g.people.get(x.approver_id) ?? [], hours(r.branch_id, start, new Date(x.at))])
      if (mine.length) start = new Date(mine.at(-1)!.at)
    }
  }
  const list = [...by].filter(([, g]) => g.after.length || g.open.length).map(([ruleId, g]): WaitApproval => ({
    ruleId, name: g.last.rule.name, step: CATALOG[flow].steps.find(s => s.gate === g.last.doc_type)?.id ?? '', doc: GATES[g.last.doc_type].doc, day, ...figure(g.after), before: figure(g.before),
    approved: g.got.approved ?? 0, sentBack: g.got.sent_back ?? 0, rejected: g.got.rejected ?? 0, now: { count: g.open.length, oldest: g.open.length ? Math.round(Math.max(...g.open) * 100) / 100 : null },
    people: [...g.people].map(([id, hs]) => ({ name: n.users.get(id)?.name ?? '', count: hs.length, usual: figure(hs).usual! })).sort((a, b) => b.usual - a.usual).slice(0, 6),
  })).sort((a, b) => (b.usual ?? 0) - (a.usual ?? 0) || b.now.count - a.now.count)
  return { list, amounts: new Map([...by].map(([id, g]) => [id, g.amounts])) }
}

const looksAtAmount = (r: ApprovalRule) => r.conditions.amountFrom !== undefined || testsOf(r.when).some(t => t.field === 'amount' || t.field === 'recentTotal')
/** A higher amount for a rule that asks from one amount up: about half of what was approved would then not have waited for it. */
function higher(r: ApprovalRule, all: number[]): Pick<Tip, 'limit'> {
  const from = r.conditions.amountFrom, over = all.filter(n => from !== undefined && n > from)
  if (from === undefined || r.when || over.length < ENOUGH) return {}
  const to = roundDown(figure(over).usual!), saved = over.filter(n => n <= to).length
  return to > from && saved && (r.conditions.amountTo ?? Infinity) > to ? { limit: { from, to, saved } } : {}
}
/** What could be made shorter. Fixed rules over the figures above; each names the setting to look at, and none changes it. */
export function tips(steps: WaitStep[], approvals: WaitApproval[], defs: Def[], amounts: Map<string, number[]> = new Map()): Tip[] {
  const out: Tip[] = [], live = (id: string) => defs.flatMap(d => d.approvals).find(r => r.id === id && r.active)
  for (const a of approvals) {
    const rule = live(a.ruleId), base = { step: a.step, name: a.name, of: a.count, hours: a.usual ?? 0, day: a.day, ruleId: a.ruleId }, back = a.sentBack + a.rejected
    if (!rule) continue
    if (a.count >= ENOUGH && back >= FEW && back / a.count >= 0.2) out.push({ kind: 'returned', ...base, count: back })
    if (a.count >= 2 * ENOUGH && !back && a.usual! >= LONG / 2 && looksAtAmount(rule)) out.push({ kind: 'limit', ...base, count: a.count, ...higher(rule, amounts.get(a.ruleId) ?? []) })
    else if (a.count >= ENOUGH && a.usual! >= LONG && rule.levels.some(l => !l.remindAfterHours)) out.push({ kind: 'reminder', ...base, count: a.count })
  }
  const inv = steps.find(s => s.id === 'invoice')
  if (inv && inv.count >= ENOUGH && inv.usual! >= LONG && defs.some(d => (d.rules.saleOrder?.[0] ?? 'delivery_first') === 'delivery_first')) out.push({ kind: 'together', step: 'invoice', name: '', count: inv.count, of: inv.count, hours: inv.usual!, day: inv.day })
  for (const s of steps) if (s.whose === 'team' && s.now.oldest !== null && s.now.oldest >= OLD_DAYS * s.day) out.push({ kind: 'old', step: s.id, name: s.what, count: s.now.count, of: s.now.count, hours: s.now.oldest, day: s.day })
  return out.slice(0, 5)
}
