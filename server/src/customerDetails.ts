import type { Tx } from './db.js'
import { badRequest } from './access.js'

/** 25 Dec: a document to a customer prints their contact person, phone, email, address and TRN, so it does not go out by
 *  email or WhatsApp while one is missing. The same rule as documentMissing in the app (src/lib/partyRules.ts). A supplier,
 *  the counter's walk-in customer and a sister company are left out of it. */
export async function requireCustomerDetails(tx: Tx, companyId: string, partyId: string | null | undefined) {
  if (!partyId || partyId === 'c-walkin') return
  const r = (await tx.query<{ kind: string; name: string; party_type: string; contact: string | null; phone: string | null; email: string | null; address: string | null; city: string | null; country: string; trn: string | null; vat_status: string; vat_treatment: string; party_zone: string | null; internal: string | null }>(
    `SELECT kind, name, party_type, contact, phone, email, address, city, country, trn, vat_status, vat_treatment, to_jsonb(party)->>'party_zone' AS party_zone, to_jsonb(party)->>'internal_company' AS internal FROM party WHERE company_id=$1 AND id=$2`, [companyId, partyId])).rows[0]
  if (!r || r.kind !== 'customer' || r.internal) return
  const person = r.party_type === 'individual', no = (v: string | null) => !v?.trim()
  // a customer saved before the VAT status existed: worked out from what is on it
  const status = r.vat_status || (r.country !== 'AE' || r.vat_treatment !== 'standard' ? 'outside' : r.party_zone === 'designated_zone' ? 'designated_zone' : !no(r.trn) || !person ? 'registered' : 'unregistered')
  const miss = [!person && no(r.contact) && 'Contact person', no(r.phone) && 'Phone', no(r.email) && 'Email', no(r.address) && 'Address line 1', no(r.city) && 'City', !person && (status === 'registered' || status === 'designated_zone') && no(r.trn) && 'TRN'].filter(Boolean)
  if (miss.length) throw badRequest(`${r.name} is missing: ${miss.join(', ')}. Fill these in on the customer, then send the document.`)
}
