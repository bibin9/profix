import type { DrawerSpec } from './store'
import { t, tf } from './i18n'

/* The Audit Log on the server (report step 1, 20 Dec): words for what the trail recorded, the panel each entry opens,
   and a short note of what changed. */

export interface AuditEntry { id: string; at: string; action: string; entity: string; entityId: string; ref: string | null; name: string | null
  before: unknown; after: unknown; userId: string | null; userName: string | null; roleName: string | null; doc: string | null }
export interface AuditPage { total: number; rows: AuditEntry[]; entities: string[]; actions: string[] }

/** Words for the actions the server records; anything else is shown with its underscores as spaces. */
const ACTION: Record<string, string> = {
  create: 'Created', update: 'Changed', delete: 'Deleted', post: 'Posted', approve: 'Approved', reject: 'Rejected', cancel: 'Cancelled',
  deliver: 'Delivered', receive: 'Received', pay: 'Paid', submit: 'Submitted', close: 'Closed', reopen: 'Reopened', void: 'Voided',
  login: 'Signed in', logout: 'Signed out', login_failed: 'Sign-in failed', change_password: 'Changed password', reset_password: 'Password reset',
  switch_company: 'Switched company', attach: 'Attached a file', detach: 'Removed a file', decide: 'Decided', award: 'Awarded', add_supplier: 'Supplier added', open: 'Opened',
  company_data_download: 'Downloaded the company data', system_backup: 'Started a system backup', system_restore: 'Restored a system backup', system_restore_refused: 'Restore refused',
  note: 'Wrote a note', note_remove: 'Removed a note',
}
/** Words for record types; anything else is shown with its underscores as spaces, first letter capital. */
const ENTITY: Record<string, string> = {
  sales_invoice: 'Sales invoice', sales_order: 'Sales order', quotation: 'Quotation', credit_note: 'Credit note', customer_receipt: 'Customer receipt',
  enquiry: 'Enquiry', deal: 'Deal', purchase_order: 'Purchase order', purchase_bill: 'Purchase bill', supplier_payment: 'Supplier payment',
  purchase_return: 'Purchase return', return_request: 'Return request', goods_receipt: 'Goods receipt', transfer: 'Transfer', journal: 'Journal',
  pdc: 'Post-dated cheque', material_request: 'Material request', rfq: 'Request for quotation', item: 'Item', party: 'Customer or supplier',
  user: 'User', role: 'Role', company: 'Company', branch: 'Branch', warehouse: 'Warehouse', company_setting: 'Company setting',
  document_note: 'Note', shift_roster: 'Shift roster', custom_field: 'Custom field', custom_value: 'Custom field values',
}
export const actionLabel = (a: string) => ACTION[a] ?? a.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
export const entityLabel = (e: string) => ENTITY[e] ?? e.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

/** The document panel an entry opens, when it is a document with a panel (the same panels the search opens). */
export function auditTarget(e: Pick<AuditEntry, 'doc' | 'entity' | 'entityId'>): DrawerSpec | null {
  const id = e.entityId
  switch (e.doc) {
    case 'sales_invoice': return { kind: 'invoice', id }
    case 'sales_order': return { kind: 'so', id }
    case 'quotation': return { kind: 'quote', id }
    case 'credit_note': return { kind: 'srn', id }
    case 'customer_receipt': case 'supplier_payment': return { kind: 'payment', id }
    case 'enquiry': return { kind: 'enquiry', id }
    case 'deal': return { kind: 'deal', id }
    case 'purchase_order': return { kind: 'po', id }
    case 'purchase_bill': return { kind: 'bill', id }
    case 'purchase_return': return { kind: 'prn', id }
    case 'goods_receipt': return { kind: 'grn', id }
    case 'transfer': return { kind: 'transfer', id }
    case 'pdc': return { kind: 'pdc', id }
    case 'material_request': return { kind: 'mr', id }
    case 'rfq': return { kind: 'rfq', id }
    case 'bom': return { kind: 'bom', id }
    case 'work_order': return { kind: 'wo', id }
  }
  if (e.entity === 'item') return { kind: 'item', sku: id }
  return null
}

const FIGURES: [string, string][] = [['total', 'Total'], ['amount', 'Amount'], ['qty', 'Qty'], ['reason', 'Reason'], ['status', 'Status']]
/** A recorded field name as words: salePrice and sale_price both read "sale price". */
export const fieldWords = (k: string) => t(k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, c => c.toUpperCase())).toLowerCase()
const SKIP = new Set(['version', 'updatedAt', 'updated_at', 'createdAt', 'created_at', 'id', 'companyId', 'company_id'])
/** What an entry changed, in a few words: the fields whose values differ, or the main figures of a new record. */
export function auditDetail(e: Pick<AuditEntry, 'action' | 'before' | 'after'>): string {
  const b = e.before && typeof e.before === 'object' && !Array.isArray(e.before) ? e.before as Record<string, unknown> : null
  const a = e.after && typeof e.after === 'object' && !Array.isArray(e.after) ? e.after as Record<string, unknown> : null
  if (b && a) {
    const changed = Object.keys(a).filter(k => !SKIP.has(k) && k in b && JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    if (changed.length) return tf('Changed: {fields}', { fields: changed.slice(0, 6).map(fieldWords).join(', ') + (changed.length > 6 ? ` +${changed.length - 6}` : '') })
  }
  if (a) {
    const bits: string[] = []
    for (const [k, w] of FIGURES) if (a[k] != null && typeof a[k] !== 'object') bits.push(`${t(w)} ${String(a[k])}`)
    return bits.join(' · ')
  }
  return ''
}

