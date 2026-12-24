import { useEffect, useState, type ReactNode } from 'react'
import { Drawer } from '../components/ui'
import { askOlder, SERVER, type OlderKind } from '../lib/server'
import { useApp } from '../lib/store'

/** Opens a document that is older than the newest 500 its list holds: it is read from the server first. Before, a search found it
 *  and the screen said that it no longer exists (performance test, 24 Dec). */
export function OlderDoc({ kind, id, children }: { kind: OlderKind; id: string; children: ReactNode }) {
  const { idx, reload } = useApp(), d = idx.data
  const lists: Record<OlderKind, { id: string }[] | undefined> = { so: d.salesOrders, po: d.pos, quote: d.quotations, transfer: d.transfers, grn: d.grns, ste: d.stockEntries, srn: d.salesReturns }
  const held = !SERVER || !!lists[kind]?.some(x => x.id === id)
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    if (held || asked) return
    askOlder(kind, id)
    reload().catch(() => undefined).finally(() => setAsked(true))
  }, [held, asked, kind, id, reload])
  if (held || asked) return children
  return <Drawer title="Opening the document"><p role="status" data-testid="older-doc-opening">Reading it from the server…</p></Drawer>
}
