import { onDataRefresh } from './dataRefresh'
import { useEffect, useState } from 'react'
import { api, SERVER } from './server'
import { VAT_RATE } from './engine'
import { round2 } from './util'

/**
 * BRD v1.3, stream E (BR-91, BR-97, BR-99): the tax code on each sales order, purchase order and bill line can be chosen
 * from the Tax Codes master. Until a user changes it, a line keeps the code the server would give it anyway (the item's,
 * zero rated for an export customer, reverse charge for an overseas supplier), so nothing changes for a line left alone.
 */
export interface TaxCodeRow { code: string; name: string; rate: string | number; kind: 'standard' | 'zero' | 'exempt' | 'reverse' | 'out'; active: boolean }

/** Taxability: the VAT category a code falls in, shown beside the code on each line. */
export const TAXABILITY: Record<TaxCodeRow['kind'], string> = {
  standard: 'Standard rated', zero: 'Zero rated', exempt: 'Exempt', reverse: 'Reverse charge', out: 'Out of scope',
}

let cache: TaxCodeRow[] | null = null
let loading: Promise<TaxCodeRow[]> | null = null
const listeners = new Set<(c: TaxCodeRow[]) => void>()

function load(): Promise<TaxCodeRow[]> {
  if (cache) return Promise.resolve(cache)
  if (!loading) loading = api<TaxCodeRow[]>('GET', '/tax-codes').then(r => { cache = r; listeners.forEach(f => f(r)); return r }, e => { loading = null; throw e })
  return loading
}

// Refresh: a code added since is offered too; the codes in use stay until the new list arrives
onDataRefresh(() => { if (cache) void api<TaxCodeRow[]>('GET', '/tax-codes').then(r => { cache = r; listeners.forEach(f => f(r)) }, () => { /* the last list stays */ }) })

/** The company's tax codes, read once per page load and again on Refresh (server mode only; the browser demo has none and shows no column). */
export function useTaxCodes(): TaxCodeRow[] | null {
  const [codes, setCodes] = useState<TaxCodeRow[] | null>(cache)
  useEffect(() => {
    if (!SERVER) return
    let on = true
    const f = (c: TaxCodeRow[]) => { if (on) setCodes(c) }
    listeners.add(f)
    load().then(f, () => { /* no codes: the column stays hidden and the server's own codes apply */ })
    return () => { on = false; listeners.delete(f) }
  }, [])
  return codes
}

/** The code a sales line gets when the user does not choose one: the item's, zero rated for an export customer. */
export function saleTaxDefault(itemCode: string | undefined, custVat: string | undefined): string {
  const code = itemCode || 'SR'
  return custVat === 'zero' && code === 'SR' ? 'ZR' : code
}
/** The code a purchase line gets when the user does not choose one: reverse charge for an overseas supplier, else the item's. */
export function buyTaxDefault(itemCode: string | undefined, supVat: string | undefined): string {
  return supVat === 'overseas' ? 'RC' : itemCode || 'SR'
}

/** The codes a line may take. Sales: never reverse charge (the server refuses it), and an export customer is never
 *  charged standard rate. Purchases: an overseas supplier is always reverse charge (fixed); anyone else never is. */
export function taxChoices(codes: TaxCodeRow[], side: 'sell' | 'buy', partyVat: string | undefined): TaxCodeRow[] {
  const live = codes.filter(c => c.active)
  if (side === 'sell') return live.filter(c => c.kind !== 'reverse' && !(partyVat === 'zero' && c.kind === 'standard'))
  // client answer 15 Dec (4.8, 16 Dec 3.3): an import is VAT-RCM IMPORT by default, and may also be VAT 0% or UNREG (or
  // out of scope); never the UAE standard rate or exempt, which only a UAE supplier charges
  if (partyVat === 'overseas') return live.filter(c => c.kind === 'reverse' || c.kind === 'zero' || c.kind === 'out')
  return live.filter(c => c.kind !== 'reverse')
}

/** A code's rate as a fraction (5 → 0.05); undefined when the code is not known. */
export function rateOf(codes: TaxCodeRow[] | null, code: string | undefined): number | undefined {
  const c = code ? codes?.find(x => x.code === code) : undefined
  return c ? Number(c.rate) / 100 : undefined
}

/** One option's words. Client answer 15 Dec (4.8): the client's own names (VAT 5%, VAT 0%, VAT-RCM IMPORT, UNREG) are what
 *  the screens show. A code whose name is still a long description keeps the old words: code then taxability. */
export const taxLabel = (c: TaxCodeRow, t: (s: string) => string = s => s) => c.name && c.name.length <= 20 ? c.name : `${c.code} · ${t(TAXABILITY[c.kind])}${Number(c.rate) > 0 ? ` ${Number(c.rate)}%` : ''}`
/** A line's tax code as the screens show it: the code's name from the master, or the code when the master is not loaded. */
export const taxNameOf = (codes: TaxCodeRow[] | null | undefined, code: string | undefined) => { const c = code ? codes?.find(x => x.code === code) : undefined; return c ? taxLabel(c) : code ?? '' }

/** A line's VAT to the fils, at its own code's rate (the standard rate when the code is not known), as the server works it out. */
export const lineVatOf = (net: number, rate: number | undefined) => round2(round2(net) * (rate ?? VAT_RATE))
/** Client list 23 Dec (QT-04): a line's amount with its VAT. */
export const lineInclVat = (net: number, rate: number | undefined) => round2(round2(net) + lineVatOf(net, rate))
