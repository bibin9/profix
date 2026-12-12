/** BRD BR-03: the international calling code of a country (ISO two-letter code), suggested on the phone when the country changes. */
export const CALLING_CODES: Record<string, string> = {
  AE: '+971', SA: '+966', OM: '+968', QA: '+974', KW: '+965', BH: '+973', IN: '+91', PK: '+92', BD: '+880', LK: '+94', NP: '+977',
  CN: '+86', HK: '+852', TW: '+886', JP: '+81', KR: '+82', SG: '+65', MY: '+60', TH: '+66', VN: '+84', ID: '+62', PH: '+63',
  TR: '+90', EG: '+20', JO: '+962', LB: '+961', IQ: '+964', IR: '+98', SY: '+963', YE: '+967', MA: '+212', DZ: '+213', TN: '+216', SD: '+249',
  GB: '+44', IE: '+353', DE: '+49', FR: '+33', IT: '+39', ES: '+34', PT: '+351', NL: '+31', BE: '+32', CH: '+41', AT: '+43', SE: '+46',
  NO: '+47', DK: '+45', FI: '+358', PL: '+48', CZ: '+420', GR: '+30', RU: '+7', UA: '+380',
  US: '+1', CA: '+1', MX: '+52', BR: '+55', AR: '+54', AU: '+61', NZ: '+64', ZA: '+27', NG: '+234', KE: '+254', ET: '+251', TZ: '+255',
}
export const callingCode = (country?: string | null) => (country ? CALLING_CODES[country.toUpperCase()] ?? '' : '')
/**
 * The calling code after the country changes: it follows the new country when it was blank or was the old country's
 * own code; a code the user typed by hand for another country is kept. The phone number itself is never touched.
 */
export function followCallingCode(current: string | undefined, oldCountry: string | undefined, newCountry: string) {
  const cur = (current ?? '').trim()
  if (cur && cur !== callingCode(oldCountry)) return cur
  return callingCode(newCountry) || cur
}
