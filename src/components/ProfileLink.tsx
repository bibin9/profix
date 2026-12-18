import type { ReactNode } from 'react'
import { t } from '../lib/i18n'
import { ArrowUpRight } from 'lucide-react'
import { useApp } from '../lib/store'
import { panelHref } from '../lib/panelLink'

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
  if (compact) return <span className="profile-inline" data-rec={rec}><button type="button" className="profile-link profile-link-ico" data-testid={`profile-link-${type}`} title={t(`Open the ${what} profile`)} aria-label={`${t(`Open the ${what} profile`)}: ${typeof name === 'string' ? name : ''}`.trim()}
    onClick={e => { e.stopPropagation(); openDrawer({ kind: 'profile', of: { type, id } }) }} onKeyDown={e => e.stopPropagation()}><ArrowUpRight size={14} aria-hidden /></button>{name}</span>
  return (
    <button type="button" className="link profile-link" data-rec={rec} data-testid={`profile-link-${type}`} title={t(`Open the ${what} profile`)}
      onClick={e => { e.stopPropagation(); openDrawer({ kind: 'profile', of: { type, id } }) }} onKeyDown={e => e.stopPropagation()}>{name}</button>
  )
}

/** An item on a document line (client, 18 Dec: "in the grid the item should be a link; clicked, it opens in a new tab"):
 *  a link that opens the item's profile in a new browser tab, so the document stays as it is. Pointing at it shows the
 *  item's card as before. A code with no item record shows as plain text. */
export function ItemLink({ sku, children, bold, className }: { sku: string | undefined | null; children?: ReactNode; className?: string
  /** in bold, as the code stood on the line before it was a link (no <b> around it, so the cell keeps its layout) */ bold?: boolean }) {
  const { idx } = useApp()
  if (!sku) return <>{children ?? null}</>
  const shown = children ?? sku
  if (!idx.items.has(sku) || typeof location === 'undefined') return bold ? <b>{shown}</b> : <>{shown}</>
  const href = panelHref({ kind: 'profile', of: { type: 'items', id: sku } }, { href: location.href, hash: location.hash })
  if (!href) return bold ? <b>{shown}</b> : <>{shown}</>
  return <a className={['link item-link', bold && 'item-link-bold', className].filter(Boolean).join(' ')} href={href} target="_blank" rel="noopener" data-rec={`item:${sku}`} data-testid="item-link" title={t('Open this item in a new tab.')}
    onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>{shown}</a>
}
