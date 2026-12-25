import { useMemo } from 'react'
import { useApp } from './store'
import { SERVER } from './server'
import { VAT_RATE } from './engine'
import { buyTaxDefault, rateOf, saleTaxDefault, useTaxCodes, type TaxCodeRow } from './taxCodes'

/* Client, 25 Dec: a unit price can be typed without tax or with tax; the other one is worked out. Documents keep the price
   without tax, to 4 decimals as the server does, so 10.00 with 5% tax is 9.5238 (shown 9.52) and comes back as 10.00. */

export const withoutTax = (incl: number, rate: number) => Math.round(incl / (1 + rate) * 10000) / 10000
export const withTax = (excl: number, rate: number) => Math.round((excl * (1 + rate) + Number.EPSILON) * 100) / 100

/** The tax a price itself carries: reverse charge is not charged by the supplier, so its price is the same either way. */
export function priceRate(codes: TaxCodeRow[] | null | undefined, code: string | undefined): number {
  const c = code ? codes?.find(x => x.code === code) : undefined
  if (c?.kind === 'reverse' || (!c && code === 'RC')) return 0
  return rateOf(codes ?? null, code) ?? VAT_RATE
}

/** The tax rate of an item's price for this customer (sell) or supplier (buy), unless the line has its own tax code. */
export function useItemRate(side: 'buy' | 'sell' | 'stock' = 'sell', partyId?: string): (sku: string, code?: string) => number {
  const { idx } = useApp()
  const codes = useTaxCodes()
  return useMemo(() => {
    // a supplier without VAT registration charges none
    if (side === 'buy' && idx.suppliers.get(partyId ?? '')?.vatStatus === 'unregistered') return (_sku: string, _code?: string) => 0
    const vat = side === 'buy' ? idx.suppliers.get(partyId ?? '')?.vatTreatment : idx.customers.get(partyId ?? '')?.vatTreatment
    return (sku: string, code?: string) => {
      if (!SERVER) return vat === 'zero' || vat === 'overseas' ? 0 : VAT_RATE
      const own = idx.items.get(sku)?.taxCode
      return priceRate(codes, code ?? (side === 'buy' ? buyTaxDefault(own, vat) : saleTaxDefault(own, vat)))
    }
  }, [idx, codes, side, partyId])
}
