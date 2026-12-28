import { useContext, useState } from 'react'
import { Copy } from 'lucide-react'
import { useApp } from '../lib/store'
import { copyOf, copyPerm, type DocCopy } from '../lib/copyDoc'
import { roleOpensDrawer } from '../lib/screens'
import { DrawerSpecOf } from './drawerSpec'
import { t, tf } from '../lib/i18n'
import { Btn } from './ui'
import type { ModuleId, PermAction } from '../lib/types'

export type CopyRight = [ModuleId, PermAction] | null
/*
 * 28 Dec (client: "copy and create option in each document"): Copy, in the same place on every saved document: the last
 * of its buttons before Edit and Delete. It opens the New form of the same kind over the document, filled in from it
 * (lib/copyDoc says what comes over and what does not). It shows only to those who can save the copy.
 */
export function CopyDoc({ of, perm }: { /** the record, where it is not in a panel of its own (a request open on its list) */ of?: { kind: string; id: string }
  /** a record that knows better than its kind what copying it takes (a posting draft); null: it cannot be copied */ perm?: CopyRight }) {
  const { idx, server, can, role, branchesAllowed, openDrawer, toast, busy } = useApp()
  const panel = useContext(DrawerSpecOf)
  const [opening, setOpening] = useState(false)
  const spec = of ?? panel
  const need = perm !== undefined ? perm : copyPerm(spec, idx.data, server)
  if (!spec || !need || !can(need[0], need[1]) || !roleOpensDrawer(role, spec)) return null
  const go = async () => {
    setOpening(true)
    try { openDrawer(await copyOf(spec, { data: idx.data, server, branches: branchesAllowed })) }
    catch (e) { toast('err', (e as Error).message) } finally { setOpening(false) }
  }
  return <Btn icon={<Copy size={15} />} disabled={busy || opening} onClick={() => void go()} title={t('Opens a new document of the same kind, filled in from this one. Nothing is saved until you press Save.')} data-testid="doc-copy">{t('Copy')}</Btn>
}

/** At the top of the new form: where its entries came from, and what was left out. */
export function CopiedFrom() {
  const c = useContext(DrawerSpecOf)?.copy as DocCopy | undefined
  if (!c) return null
  const rows = c.form.lines ?? c.form.glines, priced = Array.isArray(rows) && rows.some((l: { sku?: string; amount?: unknown }) => !!l.sku && l.amount !== undefined)
  return <div className="callout copied-from" role="status" data-testid="copied-from"><Copy size={16} aria-hidden /><div>
    <b>{tf('Copied from {no}.', { no: c.no })}</b> {priced ? t('Prices are those of the old document. Check them, then save: it gets its own number and today\'s date.') : t('Check the entries, then save: it gets its own number and today\'s date.')}
    {c.left?.length ? <div data-testid="copied-left">{t('Not copied:')} {c.left.join('; ')}.</div> : null}</div></div>
}
