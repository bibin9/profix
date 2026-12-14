import { Children, useEffect, useRef, useState, type ReactNode, type SelectHTMLAttributes } from 'react'
import { useApp, type DrawerSpec } from '../lib/store'
import type { AccountType, ModuleId, PermAction } from '../lib/types'
import { uid } from '../lib/util'
import { t as tr } from '../lib/i18n'
import { RecordInfo } from './RecordPreview'
import { newOptionText } from '../lib/masterSave'
import type { RecKind } from '../lib/preview/records'

export type MasterKind = 'customer' | 'supplier' | 'item' | 'warehouse' | 'account' | 'unit' | 'bank' | 'branch' | 'salesman'
const NEW = '__new__'
/** The kinds whose chosen record has a preview card (13 Dec). */
const PREVIEW: Partial<Record<MasterKind, RecKind>> = { customer: 'customer', supplier: 'supplier', item: 'item', warehouse: 'warehouse' }
const KINDS: Record<MasterKind, { label: string; perm: [ModuleId, PermAction]; also?: [ModuleId, PermAction]; /** BRD BR-07: picked only, never created from a document; new ones are made in Masters. */ pickOnly?: boolean; make: (pick: string, accountType?: AccountType) => DrawerSpec; open?: (id: string) => DrawerSpec }> = {
  customer: { label: 'customer', perm: ['crm', 'create'], pickOnly: true, make: pick => ({ kind: 'party-new', type: 'customers', pick }), open: id => ({ kind: 'party', type: 'customers', id }) },
  supplier: { label: 'supplier', perm: ['crm', 'create'], pickOnly: true, make: pick => ({ kind: 'party-new', type: 'suppliers', pick }), open: id => ({ kind: 'party', type: 'suppliers', id }) },
  item: { label: 'item', perm: ['inventory', 'create'], make: pick => ({ kind: 'item-new', pick }), open: sku => ({ kind: 'item', sku }) },
  warehouse: { label: 'warehouse', perm: ['branches', 'create'], make: pick => ({ kind: 'warehouse-new', pick }) },
  branch: { label: 'branch', perm: ['branches', 'create'], make: pick => ({ kind: 'branch-new', pick }) },
  unit: { label: 'unit', perm: ['inventory', 'create'], make: pick => ({ kind: 'unit-new', pick }) },
  account: { label: 'account', perm: ['finance', 'create'], make: (pick, type) => ({ kind: 'account-new', pick, type }) },
  // server only: a bank account with its details makes its own bank ledger account
  bank: { label: 'bank account', perm: ['finance', 'create'], make: pick => ({ kind: 'bank-new', pick }) },
  // a salesman is set up by a sales manager: someone who may both create and post sales (UAT 8 Dec: "add salesman and new salesman")
  salesman: { label: 'salesman', perm: ['sales', 'post'], also: ['sales', 'create'], make: pick => ({ kind: 'salesman-new', pick }) },
}

/** A list that picks master data in a document. "+ New …" at the bottom adds a record without leaving the document
 *  (it opens on top, and is selected once saved); Open shows the chosen record's full details. */
export function MasterSelect({ kind, value, onChange, children, testid, accountType, noOpen, newOnServer, allowNew, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  kind: MasterKind; value: string; onChange: (v: string) => void; testid?: string; accountType?: AccountType; noOpen?: boolean
  /** "+ New" and Open only in the server build; the demo keeps the plain list it always had. */
  newOnServer?: boolean
  /** BR-07 limits pick-only to documents: a CRM record (contact, task) keeps "+ New" for customers and suppliers. */
  allowNew?: boolean
}) {
  const { can: canFn, openDrawer, picked, server, drawers } = useApp()
  const plain = (newOnServer || kind === 'bank') && !server
  const [token, setToken] = useState<string | null>(null)
  const k = KINDS[kind]
  const can = (m: ModuleId, a: PermAction) => !plain && (allowNew || !k.pickOnly) && canFn(m, a) && (!k.also || canFn(k.also[0], k.also[1]))
  const got = token ? picked[token] : undefined
  // the popup saved (got) or was closed: the cursor goes back to this list, on the same document (8 Dec)
  const selRef = useRef<HTMLSelectElement>(null)
  /** how many drawers were open with the popup on top: fewer means it was saved or closed */
  const depth = useRef(0)
  const refocus = () => setTimeout(() => selRef.current?.focus(), 0)
  useEffect(() => { if (got) { setToken(null); onChange(got) } }, [got, onChange])
  useEffect(() => { if (depth.current && drawers.length < depth.current) { depth.current = 0; refocus() } }, [drawers.length])
  // a list with no field label around it (Bill to on a sales document) still says what it picks to a screen reader (BRD BR-32)
  // (customers and suppliers: the party a document is for; branch and warehouse lists sit in labelled fields)
  useEffect(() => { const el = selRef.current; if (el && (kind === 'customer' || kind === 'supplier') && !el.getAttribute('aria-label') && !el.closest('label')) el.setAttribute('aria-label', k.label.charAt(0).toUpperCase() + k.label.slice(1)) }, [kind, k.label])
  return (
    <span className="ms-pick">
      <select ref={selRef} title={can(k.perm[0], k.perm[1]) ? `Alt+C: create a new ${k.label}` : undefined} {...rest} value={value} data-testid={testid} data-rec-kind={PREVIEW[kind]} onKeyDown={e => {
        if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyC' && can(k.perm[0], k.perm[1])) { e.preventDefault(); const t = uid('pick'); setToken(t); depth.current = drawers.length + 1; openDrawer({ ...k.make(t, accountType), keep: true }) }
        rest.onKeyDown?.(e)
      }} onChange={e => {
        if (e.target.value !== NEW) { onChange(e.target.value); return }
        // the dropdown search leaves what was typed on the list (data-typed): the new record starts with it
        const typed = e.target.dataset.typed?.trim()
        const t = uid('pick'); setToken(t); depth.current = drawers.length + 1; openDrawer({ ...k.make(t, accountType), keep: true, ...(typed ? { typed } : {}) })
      }}>
        {/* "+ New …" right under the blank "Choose …" line, so a long list never buries it (8 Dec) */}
        {withNewFirst(children, can(k.perm[0], k.perm[1]) ? <option key={NEW} value={NEW}>{newOptionText(k.label)}</option> : null)}
      </select>
      {value && PREVIEW[kind] && value !== NEW && <RecordInfo kind={PREVIEW[kind]!} id={value} testid={testid ? `${testid}-preview` : undefined} />}
      {value && k.open && !noOpen && !plain && <button type="button" className="link small" onClick={e => { e.preventDefault(); openDrawer({ ...k.open!(value), keep: true }) }} title={`Open this ${k.label}'s record`} data-testid={testid ? `${testid}-open` : undefined}>{tr('Open')}</button>}
    </span>
  )
}

/** The options with "+ New …" near the top: right after the first option. That first option is the blank "Choose …"
 *  line where the list has one; where it has none, it is the record a browser shows when nothing is chosen yet, so
 *  "+ New …" never becomes the shown value by itself. */
function withNewFirst(children: ReactNode, add: ReactNode): ReactNode {
  if (!add) return children
  const list = Children.toArray(children)
  return list.length ? [list[0], add, ...list.slice(1)] : [add]
}
