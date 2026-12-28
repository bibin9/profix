/** Which help belongs to each panel and form that opens over a screen (28 Dec), so its ? explains the thing in front of the
 *  user and not the screen behind it. Every kind of panel must be listed: a new one without its help does not compile, so
 *  the help is never left behind. '#<title>' names the steps to put first, such as how to fill in this form: steps of that screen, or of a workflow
 *  that are done on it. */
import type { DrawerSpec } from '../store'
import { SCREEN_HELP } from './screens'
import { WORKFLOWS, type Click } from './workflows'

type Kind = DrawerSpec['kind']
type D = { kind: string } & Record<string, unknown>
const party = (d: D, isNew = false) => d.type === 'suppliers' ? `crm:suppliers${isNew ? '#Add a supplier' : ''}` : `crm:customers${isNew ? '#Add a customer' : ''}`

export const FORM_HELP: Record<Kind, string | ((d: D) => string)> = {
  // items and stock
  item: 'inventory:items', 'item-new': 'inventory:items#Add an item', 'item-edit': 'inventory:items#Add an item', 'item-ledgers': 'inventory:items#Give an item its own ledger accounts (Owner and Finance)',
  'family-extend': 'inventory:variants#Add an attribute or more variants to a family you already have',
  transfer: 'inventory:transfers#Receive stock', 'transfer-new': 'inventory:transfers#Send stock', 'transfer-request-new': 'inventory:transfers#Ask another branch for stock',
  ste: d => d.purpose === 'Damage' ? 'inventory:damage' : 'inventory:entries', 'ste-new': d => d.purpose === 'Damage' ? 'inventory:damage#Record damage' : 'inventory:entries#Record a movement',
  'count-new': 'inventory:count#Count a warehouse', opening: 'inventory:opening-stock#Enter opening stock', 'stock-figure': 'inventory:stock',
  'unit-new': d => d.compound ? 'inventory:units#Add a compound unit' : 'inventory:units#Add a simple unit',
  'branch-new': 'branches:locations#Add a location', 'branch-edit': 'branches:locations', 'warehouse-new': 'branches:locations#Add a location', 'warehouse-edit': 'branches:locations',
  // buying
  mr: 'procurement:requests#Fill a request', 'mr-new': 'procurement:requests#Ask for items', rfq: 'procurement:rfqs#Compare and award', 'rfq-new': 'procurement:rfqs#Compare and award', 'rfq-ask': 'procurement:rfqs#Compare and award', 'rfq-suppliers': 'procurement:rfqs#Compare and award',
  po: 'procurement:orders#When goods arrive', 'po-new': 'procurement:orders#Order from a supplier',
  grn: 'procurement:receipts#Check a receipt', 'grn-new': 'procurement:receipts#Receive goods', 'grn-multi': 'procurement:receipts#One delivery for several purchase orders', grni: 'finance:bills#Record a bill',
  prn: 'procurement:returns', 'prn-new': 'procurement:returns#Return goods', lcv: 'procurement:landed-costs', 'lcv-new': 'procurement:landed-costs#Add a landed cost',
  bill: 'finance:bills', 'bill-new': 'finance:bills#Record a bill', 'bill-multi': 'finance:bills#One supplier invoice for several orders or goods receipts',
  payment: 'finance:supplier-payments', 'supplier-pay': 'finance:supplier-payments#Pay a supplier',
  // selling
  enquiry: 'sales:enquiries#Turn an enquiry into a quote', 'enquiry-new': 'sales:enquiries#Record the enquiry', 'enquiry-edit': 'sales:enquiries',
  quote: 'sales:quotations#Customer answers', 'quote-new': 'sales:quotations#Make a quotation', 'quote-edit': 'sales:quotations#Make a quotation', 'quote-multi': 'sales:quotations#Customer orders several quotations at once: one sales order',
  so: 'sales:orders#Deliver', 'so-new': 'sales:orders#Create the sales order', 'so-multi': d => d.mode === 'invoice' ? 'sales:orders#Several orders on one tax invoice' : 'sales:orders#One truck, several orders: one delivery note',
  invoice: 'sales:invoices#Collect payment', 'invoice-new': 'sales:invoices#Raise a sales invoice directly', dn: 'sales:delivery-notes', 'dn-new': 'sales:delivery-notes#Deliver',
  srn: 'sales:returns', 'srn-new': 'sales:returns#Return goods', refund: 'sales:returns', retreq: 'sales:returns#When returns are approved first',
  'ret-direct': d => d.for === 'prn' ? 'procurement:returns#Return goods' : 'sales:returns#Return goods', 'return-multi': d => d.side === 'supplier' ? 'procurement:returns#Return goods' : 'sales:returns#Return goods',
  'doc-pick': d => d.for === 'grn' ? 'procurement:receipts#Receive goods' : d.for === 'prn' ? 'procurement:returns#Return goods' : 'sales:returns#Return goods',
  'receipt-new': 'finance:receipts#Record a receipt', 'salesman-new': 'sales:salesmen#Add a salesman',
  deposit: d => d.side === 'supplier' ? 'procurement:advances' : 'finance:customer-advances', 'order-advance': d => d.side === 'po' ? 'procurement:advances#Pay the advance' : 'finance:customer-advances#Receive an advance',
  // customers, suppliers and CRM
  party: d => party(d), profile: d => { const of = d.of as { type?: string } | undefined; return of?.type === 'items' ? 'inventory:items' : party({ kind: '', type: of?.type }) }, 'party-new': d => party(d, true), 'party-edit': d => party(d, true), 'customer-merge': 'crm:customers',
  lead: 'crm:leads#Work the lead', 'lead-new': 'crm:leads#Add a lead', 'lead-import': 'crm:leads', 'lead-merge': 'crm:leads', deal: 'crm:pipeline#Work the deal', 'deal-new': 'crm:pipeline#Add a deal', 'deal-edit': 'crm:pipeline#Add a deal',
  'activity-new': 'crm:activities#Book a follow-up', 'contact-new': 'crm:contacts#Add a contact', 'campaign-new': 'crm:campaigns#Plan a campaign', 'message-new': 'crm:conversations', ticket: 'crm:complaints#Work on it', 'ticket-new': 'crm:complaints#Record a complaint',
  // money
  journal: 'finance:journal', 'journal-new': 'finance:journal#Find or add an entry', pdc: 'finance:cheques', 'pdc-new': d => d.direction === 'out' ? 'finance:cheques#Cheques you give' : 'finance:cheques#Received cheques',
  account: 'finance:accounts#Move or rename', 'account-new': 'finance:accounts#Add an account', group: 'finance:accounts#Add a group or sub-group', 'bank-new': () => import.meta.env?.VITE_SERVER === '1' ? 'finance:bank-accounts#Add a bank account' : 'finance:bank',
  'vat-box': 'finance:vat', asset: 'finance:assets', 'asset-new': 'finance:assets#Add and depreciate', 'asset-edit': 'finance:assets',
  // people
  claim: 'hr:claims#Approve', 'claim-new': 'hr:claims#Claim', employee: 'hr:employees', 'leave-new': 'hr:leave#Ask', payroll: 'hr:payroll', payslip: 'hr:payroll',
  // making and projects
  wo: 'manufacturing:work-orders', 'wo-new': 'manufacturing:work-orders#Make items', bom: 'manufacturing:boms', 'bom-new': 'manufacturing:boms#Add a recipe',
  project: 'projects:list', 'project-new': 'projects:list#Run a project', 'project-edit': 'projects:list#Run a project', 'time-new': 'projects:timesheets#Log time', 'time-edit': 'projects:timesheets#Correct hours', 'task-edit': 'projects:tasks',
  service: 'projects:service#Handle a call', 'service-new': 'projects:service#Handle a call', 'service-edit': 'projects:service#Handle a call',
  // a saved draft of any posting: what Save and Submit do
  'posting-draft': 'flow:draft-submit',
}

/** The screen help and the steps to put first for an open panel; key is 'flow:<id>' where a whole workflow says it best. */
export function formHelpOf(d: D | null | undefined): { key: string; first?: string } | null {
  const at = d && FORM_HELP[d.kind as Kind]
  return at ? helpAt(typeof at === 'function' ? at(d) : at) : null
}
/** '<screen>#<title>' read into its two parts. */
export function helpAt(at: string): { key: string; first?: string } {
  const [key, first] = at.split('#') as [string, string | undefined]
  return { key, first }
}

/** The steps called that on a screen: its own, or those of a workflow that are done there. */
export const stepsOn = (key: string, title?: string): { title: string; clicks: Click[] } | undefined =>
  title ? SCREEN_HELP[key]?.steps.find(s => s.title === title) ?? WORKFLOWS.flatMap(w => w.steps).find(s => s.screen === key && s.title === title) : undefined

/** The help of a small list (brands, titles, countries…), for its "New …" popup wherever it opens. */
export const listHelpAt = (list: string): string => ({
  brand: 'inventory:item-lists', division: 'inventory:item-lists', department: 'inventory:item-lists', item_type: 'inventory:item-lists', customer_type: 'crm:customer-types', title: 'crm:titles', country: 'crm:places', city: 'crm:places',
  cost_centre: 'finance:cost-centre-master', currency: 'finance:currencies', landed_charge: 'procurement:landed-charge-types',
}[list] ?? 'settings:lists')
