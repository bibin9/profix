import { useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { ItemInsight, type InsightMode } from './ItemInsight'
import { RecordSummary } from './RecordPreview'
import { getRowPreview, subscribeRowPreview } from '../lib/ssPreview'

/** An item's preview opened under its row in the Add item list (21 Dec, client: see the item from the dropdown itself,
 *  on a phone too). On a sales or purchase document the smart insight for its customer or supplier comes first (last rates,
 *  suggested rate, best supplier …), then the item's own details (stock in each store, prices, unit, picture). */
export function SelectSearchPreview({ sku, insight }: { sku: string; insight?: string }) {
  const [mode, party] = insight ? insight.split(':') as [InsightMode, string] : []
  return <div className="ss-preview-in">
    {mode && <ItemInsight sku={sku} mode={mode} party={party || undefined} compact />}
    <RecordSummary kind="item" id={sku} testid={`ss-summary-${sku}`} />
  </div>
}

/** Drawn inside the app (it needs the user, items and permissions): fills the box the Add item list marks for a preview. */
export function SelectSearchPreviewHost() {
  const slot = useSyncExternalStore(subscribeRowPreview, getRowPreview, getRowPreview)
  if (!slot || !slot.el.isConnected) return null
  return createPortal(<SelectSearchPreview key={slot.sku} sku={slot.sku} insight={slot.insight} />, slot.el)
}
