import type { Data, ModuleId, PermAction } from './types'
import type { DrawerSpec } from './store'
import { deliveryNoteCount } from './docFacts'
import { countOf, demoCount } from './screenCounts'
/** The server build: credit notes there are a finance step (the demo keeps its own rule). */
const SERVER = import.meta.env?.VITE_SERVER === '1'

/** Every transaction entry screen in one menu, grouped by area. Each screen still lives in its own module (same address,
 *  same permissions and switches) and stays in that module's menu too: Transactions is a second way in. */
export const TX_GROUPS = [
  { id: 'sales', label: 'Sales' }, { id: 'purchase', label: 'Purchase' }, { id: 'inventory', label: 'Inventory' },
  { id: 'finance', label: 'Finance' }, { id: 'hr', label: 'HR & Payroll' }, { id: 'production', label: 'Production & Projects' }, { id: 'crm', label: 'CRM' },
  { id: 'commission', label: 'Sales Commission Management' },
] as const
export type TxGroup = typeof TX_GROUPS[number]['id']
/** Reports are grouped the same way, with the dashboards first. Commission reports are one screen of their own, in Sales Commission Management. */
export const REPORT_GROUPS: readonly { id: string; label: string }[] = [{ id: 'dashboards', label: 'Dashboards' }, ...TX_GROUPS.filter(g => g.id !== 'commission')]
/** Report screens that stay at the top of the Reports menu; every other report sits under its group. */
export const REPORT_GENERAL = ['insights', 'assist', 'overview', 'approvals', 'library', 'builder', 'help']
export const isReportGroup = (p: string) => REPORT_GROUPS.some(g => g.id === p)
/** The name of each area's page that lists every report in that area. It used to be "<area> reports", so "Sales reports"
 *  sat in the menu beside the different "Sales Reports" picker (UAT review 11 Dec); the name now says it lists them all. */
export const REPORT_GROUP_LABEL: Record<string, string> = {
  dashboards: 'All dashboards', sales: 'All sales reports', purchase: 'All purchase reports', inventory: 'All stock reports', finance: 'All finance reports',
  hr: 'All HR and payroll reports', production: 'All production and project reports', crm: 'All CRM reports',
}
export const reportGroupLabel = (id: string) => REPORT_GROUP_LABEL[id] ?? `${REPORT_GROUPS.find(g => g.id === id)?.label ?? ''} reports`
/** The modules whose reports fill each group: a group shows when the company uses one of them. */
export const REPORT_GROUP_MODULES: Record<string, ModuleId[]> = { dashboards: ['reports'], sales: ['sales'], purchase: ['procurement'], inventory: ['inventory'], finance: ['finance'], hr: ['hr'], production: ['manufacturing', 'projects'], crm: ['crm'] }
export interface TxDef {
  id: string; label: string; group: TxGroup; module: ModuleId; page: string; blurb: string
  /** "+ New" opens this, with the permission it needs. */
  create?: { spec: DrawerSpec; perm: [ModuleId, PermAction]; label?: string }
  /** For screens whose entry form sits on the screen itself (payroll run, opening stock, count sheet…): "+ New" opens the screen at that form. */
  start?: { label: string; perm: [ModuleId, PermAction] }
  count?: (d: Data) => number | undefined
}
const n = (a?: unknown[]) => (a ?? []).length
export const TRANSACTIONS: TxDef[] = [
  { id: 'enquiry', label: 'Enquiry', group: 'sales', module: 'sales', page: 'enquiries', blurb: 'A customer asks for a price.', create: { spec: { kind: 'enquiry-new' }, perm: ['sales', 'create'] }, count: d => d.enquiries.length },
  { id: 'quotation', label: 'Quotation', group: 'sales', module: 'sales', page: 'quotations', blurb: 'Prices offered, valid until a date.', create: { spec: { kind: 'quote-new' }, perm: ['sales', 'create'] }, count: d => d.quotations.length },
  { id: 'sales-order', label: 'Sales Order', group: 'sales', module: 'sales', page: 'orders', blurb: 'Confirmed order with salesman, discounts and credit checks.', create: { spec: { kind: 'so-new' }, perm: ['sales', 'create'] }, count: d => d.salesOrders.length },
  // client notes 17 Dec: Delivery Note before Sales Invoice, in the order the work is done
  // start at any stage (10 Dec, server): a delivery note without a sales order
  ...(SERVER ? [{ id: 'delivery-note', label: 'Delivery Note', group: 'sales', module: 'sales', page: 'delivery-notes', blurb: 'Goods sent to a customer before any order or invoice; invoiced later.', create: { spec: { kind: 'dn-new' }, perm: ['sales', 'post'], label: 'New delivery note' }, count: deliveryNoteCount } as TxDef] : []),
  { id: 'delivery-invoice', label: 'Sales Invoice', group: 'sales', module: 'sales', page: 'invoices', blurb: SERVER ? 'Bill a customer. The goods go out in the same step, or later on a delivery note.' : 'Bill and deliver in one step, or invoice each delivery of an order.', create: { spec: { kind: 'invoice-new' }, perm: ['sales', 'create'], label: 'New invoice' }, count: d => d.invoices.length },
  { id: 'sales-return', label: 'Sales Return / Credit Note', group: 'sales', module: 'sales', page: 'returns', blurb: SERVER ? 'Goods back from a customer, on an invoice or without one.' : 'Goods back from a customer against an invoice.', create: { spec: { kind: 'doc-pick', for: 'srn' }, perm: SERVER ? ['finance', 'create'] : ['sales', 'post'] }, count: d => n(d.salesReturns) },
  { id: 'package', label: 'Package & Shipment', group: 'sales', module: 'sales', page: 'packages', blurb: 'Pack a delivery, ship it by van or courier, record who signed.', start: { label: 'Pack a delivery', perm: ['sales', 'post'] }, count: countOf('package', d => n(d.packages)) },
  { id: 'pos', label: 'Point of Sale', group: 'sales', module: 'sales', page: 'pos', blurb: 'Counter sales: scan, take payment, print the receipt.', start: { label: 'Open the till', perm: ['sales', 'create'] } },
  { id: 'commissions', label: 'Sales Commissions', group: 'sales', module: 'sales', page: 'commissions', blurb: 'Approve the month\'s commission into payroll.', start: { label: 'Approve commission', perm: ['sales', 'post'] }, count: countOf('commissions', d => n(d.commissionRuns)) },
  // Sales Commission Management (28 Dec): on the server only (ONLY_ON_SERVER in lib/industry)
  { id: 'commission-dashboard', label: 'Commission Dashboard', group: 'commission', module: 'sales', page: 'commission-dashboard', blurb: 'Targets, sales, commission earned, waiting and paid.', start: { label: 'See the figures', perm: ['sales', 'view'] } },
  { id: 'commission-policies', label: 'Commission Policies', group: 'commission', module: 'sales', page: 'commission-policies', blurb: 'How each salesman earns: rate, slabs, target and release.', start: { label: 'New policy', perm: ['sales', 'post'] } },
  { id: 'commission-targets', label: 'Sales Targets', group: 'commission', module: 'sales', page: 'commission-targets', blurb: 'What each salesman should sell, month by month.', start: { label: 'Set the targets', perm: ['sales', 'post'] } },
  { id: 'commission-processing', label: 'Commission Processing', group: 'commission', module: 'sales', page: 'commission-processing', blurb: 'Work commission out, check each sale, prepare it for approval.', start: { label: 'Work it out', perm: ['sales', 'post'] } },
  { id: 'commission-approvals', label: 'Commission Approvals', group: 'commission', module: 'sales', page: 'commission-approvals', blurb: 'Submit, approve or reject each salesman\'s commission.', start: { label: 'Approve commission', perm: ['sales', 'post'] } },
  { id: 'commission-settlements', label: 'Commission Settlements', group: 'commission', module: 'sales', page: 'commission-settlements', blurb: 'Pay approved commission with payroll or from the bank.', start: { label: 'Pay commission', perm: ['finance', 'post'] } },
  { id: 'commission-reports', label: 'Commission Reports', group: 'commission', module: 'sales', page: 'commission-reports', blurb: 'By salesman, customer and product, and each salesman\'s statement.', start: { label: 'Open the reports', perm: ['sales', 'view'] } },
  { id: 'portal', label: 'Customer Portal', group: 'sales', module: 'sales', page: 'portal', blurb: 'Orders and payments customers place themselves.', start: { label: 'Invite a customer', perm: ['sales', 'create'] } },
  { id: 'material-request', label: 'Material Request', group: 'purchase', module: 'procurement', page: 'requests', blurb: 'Ask for goods from stock or a supplier.', create: { spec: { kind: 'mr-new' }, perm: ['procurement', 'create'] }, count: countOf('material-request', d => d.materialRequests.length) },
  { id: 'rfq', label: 'Supplier Quotation (RFQ)', group: 'purchase', module: 'procurement', page: 'rfqs', blurb: 'Ask several suppliers and compare.', create: { spec: { kind: 'rfq-new' }, perm: ['procurement', 'create'] }, count: countOf('rfq', d => d.rfqs.length) },
  { id: 'purchase-order', label: 'Purchase Order', group: 'purchase', module: 'procurement', page: 'orders', blurb: 'Order goods, with the supplier\'s last rate shown.', create: { spec: { kind: 'po-new' }, perm: ['procurement', 'create'] }, count: d => d.pos.length },
  { id: 'goods-receipt', label: 'Goods Receipt (GRN)', group: 'purchase', module: 'procurement', page: 'receipts', blurb: SERVER ? 'Receive goods on a purchase order, or without one.' : 'Receive goods against a purchase order.', create: { spec: { kind: 'doc-pick', for: 'grn' }, perm: ['procurement', 'post'] }, count: d => SERVER && d.grns ? d.grns.length : d.pos.reduce((s, p) => s + p.receipts.length, 0) + (d.grns ?? []).filter(g => !g.poId).length },
  { id: 'purchase-bill', label: 'Purchase Bill', group: 'purchase', module: 'finance', page: 'bills', blurb: 'The supplier\'s invoice, matched to the order.', create: { spec: { kind: 'bill-new' }, perm: ['finance', 'create'] }, count: d => d.bills.length },
  { id: 'purchase-return', label: 'Purchase Return / Debit Note', group: 'purchase', module: 'procurement', page: 'returns', blurb: 'Goods sent back to a supplier.', create: { spec: { kind: 'doc-pick', for: 'prn' }, perm: ['procurement', 'post'] }, count: d => d.purchaseReturns.length },
  { id: 'landed-cost', label: 'Landed Cost', group: 'purchase', module: 'procurement', page: 'landed-costs', blurb: 'Freight, duty and clearing added to stock cost.', create: { spec: { kind: 'lcv-new' }, perm: ['procurement', 'post'] }, count: d => n(d.landedCosts) },
  { id: 'letter-of-credit', label: 'Letter of Credit (LC)', group: 'purchase', module: 'procurement', page: 'lcs', blurb: 'Imports paid through the bank: margin, documents, settlement.', start: { label: 'Open an LC', perm: ['finance', 'post'] }, count: countOf('letter-of-credit', d => n(d.lcs)) },
  { id: 'trust-receipt', label: 'Trust Receipt', group: 'finance', module: 'procurement', page: 'lcs', blurb: 'Bank loans that paid an LC, repaid with interest.', start: { label: 'Repay a trust receipt', perm: ['finance', 'post'] }, count: countOf('trust-receipt', d => n(d.trustReceipts)) },
  { id: 'supplier-advance', label: 'Supplier Advance', group: 'purchase', module: 'procurement', page: 'advances', blurb: 'Money paid before the goods arrive.', start: { label: 'Pay an advance', perm: ['finance', 'post'] }, count: d => n(d.supplierAdvances) },
  { id: 'opening-stock', label: 'Opening Stock', group: 'inventory', module: 'inventory', page: 'opening-stock', blurb: 'Quantity and value of each item by location and batch.', start: { label: 'Enter opening stock', perm: ['inventory', 'post'] }, count: demoCount(d => d.openings.length) },
  { id: 'transfer', label: 'Stock Transfer (branch to branch)', group: 'inventory', module: 'inventory', page: 'transfers', blurb: 'Moves stock at cost: no profit or loss.', create: { spec: { kind: 'transfer-new' }, perm: ['inventory', 'create'] }, count: d => d.transfers.length },
  { id: 'material-issue', label: 'Material Issue / Receipt', group: 'inventory', module: 'inventory', page: 'entries', blurb: 'Goods used on a job, or received without an order.', create: { spec: { kind: 'ste-new', purpose: 'Material Issue' }, perm: ['inventory', 'post'], label: 'New issue' }, count: d => (d.stockEntries ?? []).filter(e => e.purpose === 'Material Issue' || e.purpose === 'Material Receipt').length },
  { id: 'damage', label: 'Damage / Write-off', group: 'inventory', module: 'inventory', page: 'damage', blurb: 'Broken, expired or missing goods to the P&L.', create: { spec: { kind: 'ste-new', purpose: 'Damage' }, perm: ['inventory', 'post'] }, count: d => (d.stockEntries ?? []).filter(e => e.purpose === 'Damage').length },
  { id: 'stock-count', label: 'Physical Stock Adjustment', group: 'inventory', module: 'inventory', page: 'count', blurb: 'Count the shelves; differences are booked.', start: { label: 'New count', perm: ['inventory', 'post'] }, count: d => (d.stockEntries ?? []).filter(e => e.purpose === 'Stock Count').length },
  { id: 'pick-list', label: 'Pick List', group: 'inventory', module: 'inventory', page: 'pick-lists', blurb: 'What to pick for today\'s deliveries.', start: { label: 'Create pick list', perm: ['inventory', 'post'] }, count: countOf('pick-list', d => n(d.pickLists)) },
  { id: 'quality', label: 'Quality Inspection', group: 'inventory', module: 'inventory', page: 'quality', blurb: 'Check goods on receipt; failed lots are rejected.', start: { label: 'Inspect a receipt', perm: ['inventory', 'post'] }, count: countOf('quality', d => n(d.inspections)) },
  { id: 'receipt', label: 'Customer Receipt', group: 'finance', module: 'finance', page: 'receipts', blurb: 'Money received against invoices.', create: { spec: { kind: 'receipt-new' }, perm: ['finance', 'post'] }, count: d => d.payments.filter(p => p.kind === 'receipt').length },
  { id: 'customer-advance', label: 'Customer Advance', group: 'finance', module: 'finance', page: 'customer-advances', blurb: 'Money received before you invoice: apply it to invoices later, or refund it.', start: { label: 'Receive an advance', perm: ['finance', 'post'] }, count: d => n(d.customerAdvances) },
  { id: 'payment', label: 'Supplier Payment', group: 'finance', module: 'finance', page: 'supplier-payments', blurb: 'Pay bills by transfer or cheque.', create: { spec: { kind: 'supplier-pay' }, perm: ['finance', 'post'] }, count: d => d.payments.filter(p => p.kind === 'supplier').length },
  { id: 'pdc', label: 'Post-Dated Cheque (PDC)', group: 'finance', module: 'finance', page: 'cheques', blurb: 'Cheques received or issued, held until their date.', create: { spec: { kind: 'pdc-new', direction: 'in' }, perm: ['finance', 'post'], label: 'Cheque received' }, count: d => n(d.pdcs) },
  { id: 'cheque-print', label: 'Cheque Printing', group: 'finance', module: 'finance', page: 'cheque-printing', blurb: 'Print payee, amount in words and figures on the leaf.', start: { label: 'Print a cheque', perm: ['finance', 'post'] } },
  { id: 'journal', label: 'Journal Voucher', group: 'finance', module: 'finance', page: 'journal', blurb: 'Manual double entry.', create: { spec: { kind: 'journal-new' }, perm: ['finance', 'post'] }, count: d => d.journals.filter(j => !j.auto).length },
  { id: 'recurring', label: 'Recurring Invoice, Bill or Journal', group: 'finance', module: 'finance', page: 'recurring', blurb: 'Rent, AMC contracts and monthly accruals created on schedule.', start: { label: 'New recurring profile', perm: ['finance', 'post'] }, count: d => n(d.recurring) },
  { id: 'amortization', label: 'Spread a Prepaid Cost (Amortization)', group: 'finance', module: 'finance', page: 'amortization', blurb: 'Rent, insurance and licences spread month by month.', start: { label: 'New schedule', perm: ['finance', 'post'] }, count: d => n(d.amortizations) },
  { id: 'depreciation', label: 'Depreciation', group: 'finance', module: 'finance', page: 'assets', blurb: 'Monthly charge on fixed assets.', create: { spec: { kind: 'asset-new' }, perm: ['finance', 'post'], label: 'Add asset' }, count: d => n(d.assets) },
  { id: 'reminders', label: 'Payment Reminders', group: 'finance', module: 'finance', page: 'reminders', blurb: 'Chase overdue invoices by letter.', start: { label: 'Prepare reminders', perm: ['finance', 'post'] } },
  { id: 'opening-balances', label: 'Opening Balances', group: 'finance', module: 'finance', page: 'opening', blurb: 'Go-live balances: accounts, and each customer\'s and supplier\'s opening amount.', start: { label: 'Enter opening balances', perm: ['finance', 'post'] } },
  { id: 'group', label: 'Inter-company Charges', group: 'finance', module: 'finance', page: 'group', blurb: 'Charges between group companies, invoiced both sides.', start: { label: 'New charge', perm: ['finance', 'post'] } },
  { id: 'fx-revaluation', label: 'Currency Gain or Loss (Revaluation)', group: 'finance', module: 'finance', page: 'fx-revaluation', blurb: 'Revalue foreign-currency balances at month end.', start: { label: 'Run revaluation', perm: ['finance', 'post'] } },
  { id: 'period-close', label: 'Period Close', group: 'finance', module: 'finance', page: 'period-close', blurb: 'Lock a month once its books are final.', start: { label: 'Close a month', perm: ['finance', 'post'] } },
  // menu review 9 Dec: finance work screens that were in no default menu (only under Reports › More or All menus)
  { id: 'bank', label: 'Bank & Cash', group: 'finance', module: 'finance', page: 'bank', blurb: 'Bank balances, and matching the bank statement to the books.', start: { label: 'Reconcile the bank', perm: ['finance', 'post'] } },
  // Statements of Account was also here (9 Dec); since the Reports menu lists it under Finance and VAT (11 Dec), it is listed
  // only there, so it is in one menu (13 Dec, one home per report)
  { id: 'vat', label: 'VAT Return (VAT 201)', group: 'finance', module: 'finance', page: 'vat', blurb: 'All VAT 201 boxes for the period: file, pay and lock.', start: { label: 'Prepare the VAT return', perm: ['finance', 'post'] } },
  { id: 'einvoicing', label: 'E-Invoicing', group: 'finance', module: 'finance', page: 'einvoicing', blurb: 'PINT AE e-invoices: readiness, customers\' TRN and ASP setup.', start: { label: 'Set up e-invoicing', perm: ['finance', 'post'] } },
  { id: 'corporate-tax', label: 'Corporate Tax', group: 'finance', module: 'finance', page: 'corporate-tax', blurb: 'Taxable income and the 9% corporate tax estimate.', start: { label: 'Work out corporate tax', perm: ['finance', 'post'] } },
  { id: 'payroll', label: 'Payroll Run', group: 'hr', module: 'hr', page: 'payroll', blurb: 'Monthly salaries through WPS.', start: { label: 'Run payroll', perm: ['hr', 'post'] }, count: countOf('payroll', d => d.payrolls.length) },
  { id: 'leave', label: 'Leave Request', group: 'hr', module: 'hr', page: 'leave', blurb: 'Annual, sick and unpaid leave.', create: { spec: { kind: 'leave-new' }, perm: ['hr', 'create'] }, count: countOf('leave', d => d.leaves.length) },
  { id: 'claim', label: 'Expense Claim', group: 'hr', module: 'hr', page: 'claims', blurb: 'Staff spends, approved and reimbursed.', create: { spec: { kind: 'claim-new' }, perm: ['hr', 'create'] }, count: d => n(d.claims) },
  { id: 'settlement', label: 'End of Service', group: 'hr', module: 'hr', page: 'gratuity', blurb: 'Gratuity and final settlement.', start: { label: 'Settle a leaver', perm: ['hr', 'post'] }, count: countOf('settlement', d => n(d.settlements)) },
  { id: 'attendance', label: 'Attendance', group: 'hr', module: 'hr', page: 'attendance', blurb: 'Monthly absence and overtime for payroll.', start: { label: 'Enter attendance', perm: ['hr', 'create'] } },
  { id: 'checkin', label: 'Check-in', group: 'hr', module: 'hr', page: 'checkins', blurb: 'Daily in and out times from the device or phone.', start: { label: 'Check in', perm: ['hr', 'create'] }, count: demoCount(d => n(d.checkins)) },
  { id: 'muster', label: 'Site Muster', group: 'hr', module: 'hr', page: 'muster', blurb: 'Daily roll call of the crew on each project site.', start: { label: 'Take a muster', perm: ['hr', 'create'] }, count: countOf('muster', d => n(d.musters)) },
  { id: 'documents', label: 'Visas & Documents', group: 'hr', module: 'hr', page: 'documents', blurb: 'Renew visas, Emirates IDs and passports.', start: { label: 'Renew a document', perm: ['hr', 'create'] } },
  { id: 'recruitment', label: 'Recruitment', group: 'hr', module: 'hr', page: 'recruitment', blurb: 'Openings, applicants and offers.', start: { label: 'New job opening', perm: ['hr', 'create'] } },
  { id: 'appraisal', label: 'Appraisals', group: 'hr', module: 'hr', page: 'appraisals', blurb: 'Yearly reviews and ratings.', start: { label: 'New review cycle', perm: ['hr', 'create'] } },
  { id: 'shifts', label: 'Shift Roster', group: 'hr', module: 'hr', page: 'shifts', blurb: 'Who works which shift, week by week.', start: { label: 'Plan shifts', perm: ['hr', 'create'] } },
  { id: 'work-order', label: 'Work Order', group: 'production', module: 'manufacturing', page: 'work-orders', blurb: 'Make items from their bill of materials.', create: { spec: { kind: 'wo-new' }, perm: ['manufacturing', 'create'] }, count: d => n(d.workOrders) },
  { id: 'timesheet', label: 'Timesheet', group: 'production', module: 'projects', page: 'timesheets', blurb: 'Hours worked on projects.', create: { spec: { kind: 'time-new' }, perm: ['projects', 'create'] }, count: countOf('timesheet', d => n(d.timesheets)) },
  { id: 'subcontracting', label: 'Subcontracting', group: 'production', module: 'manufacturing', page: 'subcontracting', blurb: 'Send materials out to be made by a subcontractor.', start: { label: 'New subcontract order', perm: ['manufacturing', 'create'] } },
  { id: 'estimate', label: 'Estimate / Bill of Quantities (BOQ)', group: 'production', module: 'projects', page: 'estimates', blurb: 'Price a job line by line before quoting.', start: { label: 'New estimate', perm: ['projects', 'create'] } },
  { id: 'task', label: 'Project Tasks', group: 'production', module: 'projects', page: 'tasks', blurb: 'Who does what, on a board.', start: { label: 'New task', perm: ['projects', 'create'] } },
  { id: 'project', label: 'Project', group: 'production', module: 'projects', page: 'list', blurb: 'A job for a customer, billed by time or contract value.', create: { spec: { kind: 'project-new' }, perm: ['projects', 'create'] } },
  { id: 'service-call', label: 'Service Call', group: 'production', module: 'projects', page: 'service', blurb: 'A customer call-out: visit, fix and bill.', create: { spec: { kind: 'service-new' }, perm: ['projects', 'create'] } },
  { id: 'production-plan', label: 'Production Plan', group: 'production', module: 'manufacturing', page: 'plan', blurb: 'What to make and when, from orders and stock.', start: { label: 'Plan production', perm: ['manufacturing', 'create'] } },
  { id: 'my-work', label: 'My Work', group: 'crm', module: 'crm', page: 'my-work', blurb: 'Your follow-ups due, leads and deals that need one, and quotations waiting for an answer.', start: { label: 'See my work', perm: ['crm', 'view'] } },
  { id: 'lead', label: 'Lead', group: 'crm', module: 'crm', page: 'leads', blurb: 'A person who may buy: qualify, then convert to customer, contact and deal.', create: { spec: { kind: 'lead-new' }, perm: ['crm', 'create'] }, count: d => (d.leads ?? []).filter(l => l.status !== 'Converted' && l.status !== 'Unqualified').length },
  { id: 'activity', label: 'Task, Call or Meeting', group: 'crm', module: 'crm', page: 'activities', blurb: 'Follow-ups with a date and an owner, on a lead, customer or deal.', create: { spec: { kind: 'activity-new' }, perm: ['crm', 'create'] }, count: d => (d.activities ?? []).filter(a => a.status === 'Open').length },
  { id: 'conversation', label: 'Conversations', group: 'crm', module: 'crm', page: 'conversations', blurb: 'Emails and WhatsApp messages with customers and leads, and who is waiting for an answer.', start: { label: 'Open conversations', perm: ['crm', 'view'] } },
  { id: 'complaint', label: 'Complaint', group: 'crm', module: 'crm', page: 'complaints', blurb: 'What a customer complained about, who handles it and by when.', create: { spec: { kind: 'ticket-new' }, perm: ['crm', 'create'] }, count: d => (d.tickets ?? []).filter(t => t.status === 'New' || t.status === 'In progress' || t.status === 'Waiting').length },
  { id: 'deal', label: 'Pipeline Deal', group: 'crm', module: 'crm', page: 'pipeline', blurb: 'Leads and deals through to won or lost.', create: { spec: { kind: 'deal-new' }, perm: ['crm', 'create'] }, count: d => n(d.deals) },
  { id: 'campaign', label: 'Campaign', group: 'crm', module: 'crm', page: 'campaigns', blurb: 'Email and WhatsApp campaigns to customers.', start: { label: 'New campaign', perm: ['crm', 'create'] } },
]
export const txGroupLabel = (g: string) => TX_GROUPS.find(x => x.id === g)?.label ?? g
