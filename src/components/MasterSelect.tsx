import { useEffect, useState, type SelectHTMLAttributes } from 'react'
import { useApp, type DrawerSpec } from '../lib/store'
import type { AccountType, ModuleId, PermAction } from '../lib/types'
import { uid } from '../lib/util'

export type MasterKind = 'customer' | 'supplier' | 'item' | 'warehouse' | 'account' | 'unit'
const NEW = '__new__'
const KINDS: Record<MasterKind, { label: string; perm: [ModuleId, PermAction]; make: (pick: string, accountType?: AccountType) => DrawerSpec; open?: (id: string) => DrawerSpec }> = {
  customer: { label: 'customer', perm: ['crm', 'create'], make: pick => ({ kind: 'party-new', type: 'customers', pick }), open: id => ({ kind: 'party', type: 'customers', id }) },
  supplier: { label: 'supplier', perm: ['crm', 'create'], make: pick => ({ kind: 'party-new', type: 'suppliers', pick }), open: id => ({ kind: 'party', type: 'suppliers', id }) },
  item: { label: 'item', perm: ['inventory', 'create'], make: pick => ({ kind: 'item-new', pick }), open: sku => ({ kind: 'item', sku }) },
  warehouse: { label: 'warehouse', perm: ['branches', 'create'], make: pick => ({ kind: 'warehouse-new', pick }) },
  unit: { label: 'unit', perm: ['inventory', 'create'], make: pick => ({ kind: 'unit-new', pick }) },
  account: { label: 'account', perm: ['finance', 'create'], make: (pick, type) => ({ kind: 'account-new', pick, type }) },
}

/** A list that picks master data in a document. "+ New …" at the bottom adds a record without leaving the document
 *  (it opens on top, and is selected once saved); Open shows the chosen record's full details. */
export function MasterSelect({ kind, value, onChange, children, testid, accountType, noOpen, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  kind: MasterKind; value: string; onChange: (v: string) => void; testid?: string; accountType?: AccountType; noOpen?: boolean
}) {
  const { can, openDrawer, picked } = useApp()
  const [token, setToken] = useState<string | null>(null)
  const k = KINDS[kind]
  const got = token ? picked[token] : undefined
  useEffect(() => { if (got) { setToken(null); onChange(got) } }, [got, onChange])
  return (
    <span className="ms-pick">
      <select title={can(k.perm[0], k.perm[1]) ? `Alt+C: create a new ${k.label}` : undefined} {...rest} value={value} data-testid={testid} onKeyDown={e => {
        if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyC' && can(k.perm[0], k.perm[1])) { e.preventDefault(); const t = uid('pick'); setToken(t); openDrawer({ ...k.make(t, accountType), keep: true }) }
        rest.onKeyDown?.(e)
      }} onChange={e => {
        if (e.target.value !== NEW) { onChange(e.target.value); return }
        const t = uid('pick'); setToken(t); openDrawer({ ...k.make(t, accountType), keep: true })
      }}>
        {children}
        {can(k.perm[0], k.perm[1]) && <option value={NEW}>+ New {k.label}…</option>}
      </select>
      {value && k.open && !noOpen && <button type="button" className="link small" onClick={e => { e.preventDefault(); openDrawer({ ...k.open!(value), keep: true }) }} title={`Open this ${k.label}'s record`} data-testid={testid ? `${testid}-open` : undefined}>Open</button>}
    </span>
  )
}
