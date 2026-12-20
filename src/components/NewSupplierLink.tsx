import { useEffect, useRef } from 'react'
import { useApp } from '../lib/store'
import { uid } from '../lib/util'

/** "+ New supplier" beside a list of supplier tick boxes (supplier quotes, 10 Dec). It opens the full supplier form on top,
 *  the user stays on the document underneath with everything they entered, and the new supplier comes back ticked. */
export function NewSupplierLink({ onAdd, testid }: { onAdd: (id: string) => void; testid?: string }) {
  const { can, openDrawer, picked, data } = useApp()
  // the token of the form opened on top: once saved, the store holds the new supplier's id under it
  const token = useRef<string | null>(null)
  useEffect(() => { const got = token.current ? picked[token.current] : undefined; if (got) { token.current = null; onAdd(got) } }, [picked, onAdd])
  // BRD BR-07 (a company switch since 20 Dec): while it is on, suppliers are added in Masters › Suppliers and then ticked here
  if (data.company.partyPickOnly || !can('crm', 'create')) return null
  return <button type="button" className="link small" data-testid={testid ?? 'new-supplier'} onClick={() => { const t = uid('pick'); token.current = t; openDrawer({ kind: 'party-new', type: 'suppliers', pick: t, keep: true }) }}>+ New supplier</button>
}
