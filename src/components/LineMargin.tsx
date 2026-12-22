import { onDataRefresh } from '../lib/dataRefresh'
import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { avgCostAsOf } from '../lib/engine'
import { factorOf } from '../lib/units'
import { today } from '../lib/util'
import type { Item } from '../lib/types'

/**
 * Line margin (15 Dec, compared with Business Central's sales order lines). The margin of each sales order line and of the
 * whole order, after line and order discounts, against the item's current average cost.
 *
 * - Finance figure: shown only to roles that see finance (Owner, Finance Manager, Branch Manager). Sales and the warehouse
 *   see no margin; the server refuses them the cost too.
 * - An item with no cost shows "No cost", never a margin of 100%; the order's margin is then worked out on its costed lines
 *   and says how many lines have no cost.
 * - One request for all the document's items (server: GET /api/line-costs), asked again only when the items change.
 */

const cache = new Map<string, { at: number; p: Promise<Record<string, number | null>> }>()
onDataRefresh(() => cache.clear())

/** Who sees margin: the same rule as the server. */
export function useSeesMargin() {
  const { can } = useApp()
  return can('finance', 'view')
}

/** The cost per stock unit of each item (null: no cost), or undefined while it is read or for a role that sees no margin. */
export function useLineCosts(skus: string[]): Record<string, number | null> | undefined {
  const { server, idx, refreshTick } = useApp()
  const may = useSeesMargin()
  const want = [...new Set(skus.filter(Boolean))].sort()
  const key = may ? want.join(',') : ''
  const [res, setRes] = useState<{ key: string; costs: Record<string, number | null> } | null>(null)
  useEffect(() => {
    if (!key) return
    let live = true
    let hit = cache.get(key)
    if (!hit || Date.now() - hit.at > 60_000) {
      hit = {
        at: Date.now(),
        p: server
          ? api<{ costs: Record<string, string | null> }>('GET', `/line-costs?${new URLSearchParams({ skus: key })}`)
            .then(r => Object.fromEntries(Object.entries(r.costs).map(([s, c]) => [s, c == null || !(Number(c) > 0) ? null : Number(c)])))
          : Promise.resolve(Object.fromEntries(want.map(s => { const c = avgCostAsOf(idx, s, today()); return [s, c > 0 ? c : null] }))),
      }
      cache.set(key, hit)
      hit.p.catch(() => cache.delete(key))
    }
    hit.p.then(costs => { if (live) setRes({ key, costs }) }, () => { /* no margin shown when the cost cannot be read */ })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the question is its key
  }, [key, refreshTick])
  return res && res.key === key ? res.costs : undefined
}

export interface MarginLine { sku: string; qty: number; uom?: string; mix?: boolean; /** what the line sells for, after every discount, before VAT */ net: number }

/** One line's cost and margin %: cost null when the item has no cost (or is a service with none); pct null then, or when it sells for 0. */
export function lineMargin(l: MarginLine, item: Item | undefined, costs: Record<string, number | null>) {
  const unit = costs[l.sku]
  if (unit == null) return { cost: null, pct: null }
  const factor = l.mix ? 1 : factorOf(item, l.uom)
  const cost = l.qty * factor * unit
  return { cost, pct: l.net > 0 ? ((l.net - cost) / l.net) * 100 : null }
}

/** The order's margin on its costed lines, and how many lines have no cost. */
export function orderMargin(lines: MarginLine[], items: Map<string, Item>, costs: Record<string, number | null>) {
  let net = 0, cost = 0, costed = 0, uncosted = 0
  for (const l of lines) {
    const m = lineMargin(l, items.get(l.sku), costs)
    if (m.cost == null) { uncosted++; continue }
    costed++; net += l.net; cost += m.cost
  }
  return { pct: costed && net > 0 ? ((net - cost) / net) * 100 : null, uncosted, costed, profit: net - cost }
}

export const pctText = (p: number) => `${p.toFixed(1)}%`
