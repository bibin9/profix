import type { ReactNode } from 'react'
import { useApp } from '../lib/store'

/**
 * A customer, supplier or item named on a screen: a link to its profile page (8 Dec request). Inside a clickable row
 * the link opens the profile and the row's own action does not run.
 */
export function ProfileLink({ type, id, children }: { type: 'customers' | 'suppliers' | 'items'; id: string | undefined | null; children?: ReactNode }) {
  const { idx, openDrawer } = useApp()
  if (!id) return <>{children ?? null}</>
  const name = children ?? (type === 'items' ? idx.items.get(id)?.name : (type === 'customers' ? idx.customers : idx.suppliers).get(id)?.name)
  if (name == null || name === '') return null
  const exists = type === 'items' ? idx.items.has(id) : (type === 'customers' ? idx.customers : idx.suppliers).has(id)
  if (!exists) return <>{name}</>
  return (
    <button type="button" className="link profile-link" data-testid={`profile-link-${type}`} title={`Open the ${type === 'items' ? 'item' : type === 'customers' ? 'customer' : 'supplier'} profile`}
      onClick={e => { e.stopPropagation(); openDrawer({ kind: 'profile', of: { type, id } }) }} onKeyDown={e => e.stopPropagation()}>{name}</button>
  )
}
