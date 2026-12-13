import type { ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { useApp } from '../lib/store'

/**
 * A customer, supplier or item named on a screen: a link to its profile page (8 Dec request). Inside a clickable row
 * the link opens the profile and the row's own action does not run.
 */
/** compact: inside a row that opens its own document, the name is plain text (a click on it opens the row's document, as
 *  anywhere on the row) and a small arrow before it opens the profile (usability audit UX-013). */
export function ProfileLink({ type, id, children, compact }: { type: 'customers' | 'suppliers' | 'items'; id: string | undefined | null; children?: ReactNode; compact?: boolean }) {
  const { idx, openDrawer } = useApp()
  if (!id) return <>{children ?? null}</>
  const name = children ?? (type === 'items' ? idx.items.get(id)?.name : (type === 'customers' ? idx.customers : idx.suppliers).get(id)?.name)
  if (name == null || name === '') return null
  const exists = type === 'items' ? idx.items.has(id) : (type === 'customers' ? idx.customers : idx.suppliers).has(id)
  if (!exists) return <>{name}</>
  const what = type === 'items' ? 'item' : type === 'customers' ? 'customer' : 'supplier'
  // the record's preview card (13 Dec) shows on pointing at the name
  const rec = `${type === 'items' ? 'item' : type === 'customers' ? 'customer' : 'supplier'}:${id}`
  if (compact) return <span className="profile-inline" data-rec={rec}><button type="button" className="profile-link profile-link-ico" data-testid={`profile-link-${type}`} title={`Open the ${what} profile`} aria-label={`Open the ${what} profile: ${typeof name === 'string' ? name : ''}`.trim()}
    onClick={e => { e.stopPropagation(); openDrawer({ kind: 'profile', of: { type, id } }) }} onKeyDown={e => e.stopPropagation()}><ArrowUpRight size={14} aria-hidden /></button>{name}</span>
  return (
    <button type="button" className="link profile-link" data-rec={rec} data-testid={`profile-link-${type}`} title={`Open the ${type === 'items' ? 'item' : type === 'customers' ? 'customer' : 'supplier'} profile`}
      onClick={e => { e.stopPropagation(); openDrawer({ kind: 'profile', of: { type, id } }) }} onKeyDown={e => e.stopPropagation()}>{name}</button>
  )
}
