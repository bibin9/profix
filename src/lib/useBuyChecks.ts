import { useEffect, useMemo, useState } from 'react'
import { useApp } from './store'
import { buyCheck, buyCheckFromServer, type BuyCheck } from './onorder'
import { buyCheckOnServer } from './server'

/**
 * For the New purchase order screen: per item, the open orders that already bring it and the stock other warehouses
 * hold. Browser data in the demo; on the server the server answers for every branch, because a branch-limited user's
 * screen holds only their own branch.
 */
export interface BuyChecks {
  checks: Record<string, BuyCheck>
  /** The answer for every item now on the order: from the screen when it is in, otherwise asked for now, so an order
   *  issued before the answer arrived is still checked. */
  latest: () => Promise<Record<string, BuyCheck>>
}
export function useBuyChecks(wh: string, skus: string[]): BuyChecks {
  const { idx, server } = useApp()
  const list = [...new Set(skus)].sort().join(',')
  const ask = server && wh && list ? `${wh}|${list}` : ''
  const local = useMemo(() => server || !wh ? {} : Object.fromEntries(list.split(',').filter(Boolean).map(s => [s, buyCheck(idx, s, wh)])), [idx, server, wh, list])
  const [remote, setRemote] = useState<{ ask: string; data: Record<string, BuyCheck> }>({ ask: '', data: {} })
  useEffect(() => {
    if (!ask) return
    let live = true
    const [w, l] = ask.split('|')
    buyCheckOnServer(w, l.split(',')).then(r => { if (live) setRemote({ ask, data: Object.fromEntries(r.map(c => [c.sku, buyCheckFromServer(c)])) }) }, () => { if (live) setRemote({ ask, data: {} }) })
    return () => { live = false }
  }, [ask, idx])
  const fetchNow = async () => {
    if (!ask) return {}
    const [w, l] = ask.split('|')
    const data = Object.fromEntries((await buyCheckOnServer(w, l.split(','))).map(c => [c.sku, buyCheckFromServer(c)]))
    setRemote({ ask, data })
    return data
  }
  if (!server) return { checks: local, latest: async () => local }
  // while the answer for this warehouse and these items is on its way, the last one is not shown against them
  const ready = remote.ask === ask
  return { checks: ready ? remote.data : {}, latest: () => ready ? Promise.resolve(remote.data) : fetchNow().catch(() => ({})) }
}
