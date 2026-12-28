/* The customer or supplier just chosen on a document, under the box they were chosen in (owner, 28 Dec 2026): who to ask
   for, phone, email, address and TRN, as they are saved on the record. */
import { listName } from '../components/ListSelect'
import { Ltr } from '../components/ui'
import { t as tx } from '../lib/i18n'
import { phoneShown } from '../lib/phone'
import { useApp } from '../lib/store'
import { countryName } from '../lib/trade'
import type { Data, Party } from '../lib/types'

const cityOf = (d: Data, p: Party) => listName(d, 'city', p.city)
/** The main address on one line, as it is written on an envelope. */
export function addressLine(d: Data, p: Party): string {
  return [p.address, p.address2, p.area, cityOf(d, p), p.state !== cityOf(d, p) && p.state, p.poBox && `${tx('PO Box')} ${p.poBox}`, p.postalCode, p.country && tx(countryName(p.country))].filter(Boolean).join(', ')
}

/** Contact and phone, email, address and TRN, a line each; a line with nothing saved is left out. */
export function PartyLines({ p }: { p: Party }) {
  const { idx } = useApp()
  const address = addressLine(idx.data, p)
  return <>
    {(p.contact || p.phone) && <span>{p.contact}{p.contact && p.phone ? ' · ' : ''}{p.phone && <Ltr testid="party-card-phone">{phoneShown(p.phone, p.phoneCode)}</Ltr>}</span>}
    {p.email && <span><Ltr testid="party-card-email">{p.email}</Ltr></span>}
    {address && <span data-testid="party-card-address">{address}</span>}
    {p.trn && <span>{tx('TRN')} <Ltr testid="party-card-trn">{p.trn}</Ltr></span>}
  </>
}

export function PartyDetails({ type, id }: { type: 'customers' | 'suppliers'; id: string }) {
  const { idx } = useApp()
  const p = (type === 'customers' ? idx.customers : idx.suppliers).get(id)
  if (!p) return null
  return <div className="paper-cust" data-testid={`party-card-${type}`}><b>{p.name}</b><PartyLines p={p} /></div>
}
