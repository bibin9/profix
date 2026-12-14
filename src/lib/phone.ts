/**
 * Round 8: phone numbers with a country calling code. The national trunk prefix (the leading 0 of 050 777 0072) is not
 * dialled after a calling code, so "+971 0507770072" is shown and saved as "+971 507770072".
 */

/** The number as it is kept with a calling code: one leading 0 (after any spaces) dropped. A number typed with the
 *  calling code in front ("+971 0507770072") loses it too, since the code is kept on its own. "00" (the international
 *  prefix) and a number with no calling code are left as typed. */
export function nationalPhone(phone: string | undefined | null, code: string | undefined | null): string {
  const raw = (phone ?? '').trim()
  const c = (code ?? '').trim()
  if (!raw || !/^\+\d{1,4}$/.test(c)) return raw
  let rest = raw
  // the calling code typed again in front of the number
  if (rest.startsWith(c)) rest = rest.slice(c.length).replace(/^[\s-]+/, '')
  else if (rest.startsWith(c.slice(1) + ' ') || rest.startsWith(c.slice(1) + '-')) rest = rest.slice(c.length - 1).replace(/^[\s-]+/, '')
  // a single trunk 0 (not the 00 international prefix)
  if (/^0(?!0)/.test(rest)) rest = rest.slice(1).replace(/^[\s-]+/, '')
  return rest
}

/** The phone as shown: the calling code, a space, and the number without its trunk 0; or only what there is. */
export function phoneShown(phone: string | undefined | null, code: string | undefined | null): string {
  // round 10 (UAT retest): a number kept with no calling code that is plainly a UAE number (05x mobile, or a 0x landline)
  // reads with +971 like the others. Anything else kept without a code is still shown as kept.
  if (!(code ?? '').trim() && uaeLocal(phone)) return phoneShown(phone, '+971')
  const n = nationalPhone(phone, code)
  return n ? [(code ?? '').trim(), n].filter(Boolean).join(' ') : ''
}

/** A UAE number written the local way: 05x and seven digits (mobile), or 0 and an area digit and seven digits (landline),
 *  spaces and dashes allowed. */
export function uaeLocal(phone: string | undefined | null): boolean {
  const d = (phone ?? '').trim().replace(/[\s-]/g, '')
  return /^05\d{8}$/.test(d) || /^0[2-79]\d{7}$/.test(d)
}
