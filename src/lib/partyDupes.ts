import type { Party } from './types'

/** The last 9 digits of a phone number, so +971 50 123 4567 and 050-1234567 match; '' when too short to compare. */
export function phoneKey(s: string | undefined): string {
  const d = (s ?? '').replace(/\D/g, '')
  return d.length < 7 ? '' : d.slice(-9)
}
/** A TRN with spaces and dashes taken out. */
export const trnKey = (s: string | undefined) => (s ?? '').replace(/[\s-]/g, '')
const emailKey = (s: string | undefined) => (s ?? '').trim().toLowerCase()

export type PartyDupes = { trn?: Party; phone?: Party; email?: Party }

/**
 * Another customer (or supplier) of the same kind already on file with this TRN, phone or email.
 * The TRN is only checked when it is new or changed, as the server does, so an old record that
 * already shares one can still be edited.
 */
export function findPartyDupes(list: Party[], f: Pick<Party, 'trn' | 'phone' | 'email'>, existing?: Pick<Party, 'id' | 'trn'>): PartyDupes {
  const others = list.filter(x => x.id !== existing?.id)
  const t = trnKey(f.trn), ph = phoneKey(f.phone), em = emailKey(f.email)
  const trnChanged = t !== trnKey(existing?.trn)
  return {
    trn: t && trnChanged ? others.find(x => trnKey(x.trn) === t) : undefined,
    phone: ph ? others.find(x => phoneKey(x.phone) === ph) : undefined,
    email: em ? others.find(x => emailKey(x.email) === em) : undefined,
  }
}
