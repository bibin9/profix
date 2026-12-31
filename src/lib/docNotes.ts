/* Notes on a document or master (client request, 28 Dec 2026): the parts of components/DocNotes.tsx that need no screen. */
import type { DrawerSpec, Route } from './store'
import type { Data } from './types'
import { t, tf } from './i18n'

export type NoteKind = 'enquiry' | 'quotation' | 'sales_order' | 'delivery_note' | 'sales_invoice' | 'credit_note' | 'return_request' | 'customer_receipt'
  | 'material_request' | 'rfq' | 'purchase_order' | 'goods_receipt' | 'purchase_bill' | 'purchase_return' | 'supplier_payment' | 'landed_cost'
  | 'transfer' | 'adjustment' | 'journal' | 'contra' | 'pdc' | 'letter_of_credit' | 'customer_advance' | 'supplier_advance' | 'expense_claim' | 'fixed_asset' | 'payroll_run'
  | 'posting_draft' | 'customer' | 'supplier' | 'item' | 'commission_policy' | 'commission_sheet' | 'commission_settlement' | 'bom' | 'work_order' | 'subcontract_order'
export interface NotePerson { id: string; name: string }

export const noteLabel = (n: number) => n ? tf('Notes ({n})', { n }) : t('Notes')

/** What is typed after the last @ before the cursor, when a name is being typed there; null otherwise. An @ inside a word (an email address) is not one. */
export function atWord(text: string, caret: number): string | null {
  if (caret < 0) return null
  const m = /(?:^|[\s(])@([^\s@]*(?: [^\s@]*)?)$/.exec(text.slice(0, caret))
  return m ? m[1]! : null
}

/** The note cut at the colleagues named in it. The longest name goes first, so @Ali Hassan is not read as @Ali. */
export function noteParts(text: string, names: string[]): { text: string; at?: boolean }[] {
  const by = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length)
  if (!by.length) return [{ text }]
  const re = new RegExp(`@(?:${by.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'gu')
  const out: { text: string; at?: boolean }[] = []
  let from = 0
  for (const m of text.matchAll(re)) {
    if (m.index > from) out.push({ text: text.slice(from, m.index) })
    out.push({ text: m[0], at: true }); from = m.index + m[0].length
  }
  if (from < text.length) out.push({ text: text.slice(from) })
  return out
}
/** The colleagues to tell: the ones named with @ in the note. */
export function toldIn(text: string, people: NotePerson[]): string[] {
  const named = new Set(noteParts(text, people.map(p => p.name)).filter(p => p.at).map(p => p.text.slice(1)))
  return people.filter(p => named.has(p.name)).map(p => p.id)
}

/* From the bell to the note: the document opens with its notes open, once. */
let focus = ''
export const focusNotes = (kind: string, id: string) => { focus = `${kind}|${id}` }
// a manual journal goes by two ids, its own and the one of the entry it was typed as, and the panel may show either
export const takeNotesFocus = (kind: string, id: string) => { if (focus !== `${kind}|${id}` && !(kind === 'journal' && focus.startsWith('journal|'))) return false; focus = ''; return true }

/** The document of a kind whose notes are waiting to be opened, for a screen that shows its documents in a popup. The notes themselves take the focus. */
export const notesWaiting = (kind: string) => focus.startsWith(`${kind}|`) ? focus.slice(kind.length + 1) : null
/** Where a document with notes opens: its panel, or its list when it has no panel of its own. */
export function openNoted(d: Data, kind: string, id: string): { drawer: DrawerSpec } | { route: Route } | null {
  switch (kind as NoteKind) {
    case 'enquiry': return { drawer: { kind: 'enquiry', id } }
    case 'quotation': return { drawer: { kind: 'quote', id } }
    case 'sales_order': return { drawer: { kind: 'so', id } }
    case 'delivery_note': return { drawer: { kind: 'dn', id } }
    case 'sales_invoice': return { drawer: { kind: 'invoice', id } }
    case 'credit_note': return { drawer: { kind: 'srn', id } }
    case 'return_request': return { drawer: { kind: 'retreq', id } }
    case 'customer_receipt': case 'supplier_payment': return { drawer: { kind: 'payment', id } }
    case 'material_request': return { drawer: { kind: 'mr', id } }
    case 'rfq': return { drawer: { kind: 'rfq', id } }
    case 'purchase_order': return { drawer: { kind: 'po', id } }
    case 'goods_receipt': return { drawer: { kind: 'grn', id } }
    case 'purchase_bill': return { drawer: { kind: 'bill', id } }
    case 'purchase_return': return { drawer: { kind: 'prn', id } }
    case 'landed_cost': return { drawer: { kind: 'lcv', id } }
    case 'transfer': return { drawer: { kind: 'transfer', id } }
    case 'adjustment': return { drawer: { kind: 'ste', id } }
    case 'journal': return { drawer: { kind: 'journal', id } }
    case 'pdc': return { drawer: { kind: 'pdc', id } }
    case 'expense_claim': return { drawer: { kind: 'claim', id } }
    case 'fixed_asset': return { drawer: { kind: 'asset', id } }
    case 'posting_draft': return { drawer: { kind: 'posting-draft', id } }
    case 'customer_advance': return { drawer: { kind: 'deposit', side: 'customer', id } }
    case 'supplier_advance': return { drawer: { kind: 'deposit', side: 'supplier', id } }
    case 'customer': return { drawer: { kind: 'party', type: 'customers', id } }
    case 'supplier': return { drawer: { kind: 'party', type: 'suppliers', id } }
    case 'item': return { drawer: { kind: 'item', sku: id } }
    case 'contra': { const c = d.contras?.find(x => x.id === id); return c ? { drawer: { kind: 'party', type: 'customers', id: c.customerId } } : null }
    case 'letter_of_credit': return { route: { module: 'procurement', page: 'lcs' } as Route }
    case 'payroll_run': return { route: { module: 'hr', page: 'payroll' } as Route }
    case 'bom': return { drawer: { kind: 'bom', id } }
    case 'work_order': return { drawer: { kind: 'wo', id } }
    case 'subcontract_order': return { route: { module: 'manufacturing', page: 'subcontracting' } as Route }
    case 'commission_policy': return { route: { module: 'sales', page: 'commission-policies' } as Route }
    case 'commission_sheet': return { route: { module: 'sales', page: 'commission-approvals' } as Route }
    case 'commission_settlement': return { route: { module: 'sales', page: 'commission-settlements' } as Route }
    default: return null
  }
}
