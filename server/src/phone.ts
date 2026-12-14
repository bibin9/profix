/**
 * Round 8: a phone saved with a calling code keeps no national trunk 0, so "+971" with "0507770072" is stored as
 * "507770072" and shows as "+971 507770072". The same rule as the app's src/lib/phone.ts.
 */
export function nationalPhone(phone: string | undefined | null, code: string | undefined | null): string {
  const raw = (phone ?? '').trim()
  const c = (code ?? '').trim()
  if (!raw || !/^\+\d{1,4}$/.test(c)) return raw
  let rest = raw
  if (rest.startsWith(c)) rest = rest.slice(c.length).replace(/^[\s-]+/, '')
  else if (rest.startsWith(c.slice(1) + ' ') || rest.startsWith(c.slice(1) + '-')) rest = rest.slice(c.length - 1).replace(/^[\s-]+/, '')
  if (/^0(?!0)/.test(rest)) rest = rest.slice(1).replace(/^[\s-]+/, '')
  return rest
}
