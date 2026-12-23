/**
 * What a master form accepts in a text box (23 Dec, from the user: "we are able to add n number of digits on mobile number
 * filed this is just one exmaple please validate all the place"). One rule for each kind of box, used by every form that has it:
 * the screens check while you type (fieldLimits.ts) and the server refuses the same on its own.
 * server/src/fieldRules.ts is a copy of this file; tests/field-rules.test.ts fails when the two differ.
 * A blank box is no problem here: whether it must be filled is each form's own rule.
 */
export type TextKind = 'phone' | 'email' | 'trn' | 'iban' | 'swift' | 'eid' | 'passport' | 'idOrPassport' | 'labourCard' | 'routing'
  | 'poBox' | 'postalCode' | 'ip' | 'accountNo' | 'hsCode' | 'name' | 'person'

/** Digits after the calling code, without the leading 0: fewest and most. A country not listed takes 4 to 14. */
const NATIONAL: Record<string, readonly [number, number]> = {
  '971': [5, 10], '966': [9, 10], '968': [7, 8], '974': [7, 8], '965': [7, 8], '973': [8, 8],
  '91': [10, 11], '92': [9, 10], '1': [10, 10], '44': [9, 10], '86': [9, 11], '20': [8, 10],
}
const CODES = Object.keys(NATIONAL).sort((a, b) => b.length - a.length)
/** A phone number with its country code has at most 15 digits anywhere in the world. */
export const PHONE_MAX = 15
const lengthsOf = (cc: string): readonly [number, number] => NATIONAL[cc] ?? [4, PHONE_MAX - cc.length]
/** UAE: mobile 5x and 7 digits, landline area digit and 7 digits, 600 and 6 digits, toll-free 800 and 2 to 7 digits. */
const UAE = /^(5\d{8}|[2-46-79]\d{7}|600\d{6}|800\d{2,7})$/

/** The number split into its country code (blank when none is known) and the digits after it. */
function phoneParts(raw: string, code?: string): { cc: string; rest: string } {
  const digits = raw.replace(/\D/g, ''), cc = (code ?? '').replace(/\D/g, '')
  const intl = raw.startsWith('+') || digits.startsWith('00')
  if (intl) {
    const d = raw.startsWith('+') ? digits : digits.slice(2)
    const hit = cc && d.startsWith(cc) ? cc : CODES.find(c => d.startsWith(c)) ?? ''
    return { cc: hit, rest: d.slice(hit.length) }
  }
  // the country code typed again without its +, as in 971501234567
  const own = cc || '971'
  if (digits.startsWith(own) && digits.length - own.length >= 8) return { cc: own, rest: digits.slice(own.length) }
  return { cc: own, rest: digits }
}
const noTrunk = (d: string) => d.replace(/^0(?!0)/, '')

/** code: the calling code kept beside the number (+971); with none, a number not starting with + is read as a UAE number. */
export function phoneProblem(phone: string, code?: string, ar = false): string {
  const raw = phone.trim()
  if (!raw) return ''
  if (/[/,;&|]/.test(raw)) return ar ? 'أدخل رقم هاتف واحدًا فقط في هذه الخانة.' : 'Enter one phone number only in this box.'
  if (/[^\d\s+().-]/.test(raw) || raw.lastIndexOf('+') > 0) return ar ? 'استخدم الأرقام فقط في رقم الهاتف، ويمكن أن يبدأ بعلامة +.' : 'Use digits only in the phone number. It can start with +.'
  const { cc, rest } = phoneParts(raw, code), n = noTrunk(rest)
  if (cc === '971') return UAE.test(n) ? '' : ar ? 'رقم الإمارات: 9 أرقام للجوال (50 123 4567) أو 8 أرقام للهاتف الثابت (4 123 4567). لرقم من بلد آخر ابدأ برمز البلد، مثل +966.'
    : 'A UAE number has 9 digits for a mobile (50 123 4567) or 8 for a landline (4 123 4567). For another country, start with its code, such as +966.'
  const [min, max] = lengthsOf(cc)
  if (n.length < min || n.length > max || /^0*$/.test(n)) {
    const many = min === max ? String(min) : `${min} to ${max}`
    return ar ? `يجب أن يتكون الرقم${cc ? ` بعد +${cc}` : ''} من ${min === max ? min : `${min} إلى ${max}`} رقمًا.` : `The number${cc ? ` after +${cc}` : ''} must have ${many} digits.`
  }
  return ''
}
/** The most digits the box takes; the key after that is ignored, as in a box with a maximum length. */
export function phoneRoom(typed: string, code?: string): number {
  const raw = typed.trim(), own = (code ?? '').replace(/\D/g, '') || '971', digits = raw.replace(/\D/g, '')
  // the country code typed without its +: the number after it has yet to come
  const { rest, cc } = !raw.startsWith('+') && digits.startsWith(own) ? { cc: own, rest: digits.slice(own.length) } : phoneParts(raw, code)
  const trunk = /^0(?!0)/.test(rest) ? 1 : 0
  const max = cc === '971' && !noTrunk(rest).startsWith('800') ? 9 : lengthsOf(cc)[1]
  return digits.length - rest.length + trunk + max
}

/** The keys a box takes and how many of the counted characters fit in it; a kind not listed takes anything. */
const KEYS: Partial<Record<TextKind, { key: RegExp; count: RegExp; max: number }>> = {
  phone: { key: /[\d\s+().-]/, count: /\d/g, max: PHONE_MAX }, trn: { key: /[\d\s-]/, count: /\d/g, max: 15 }, eid: { key: /[\d\s-]/, count: /\d/g, max: 15 },
  labourCard: { key: /[\d\s-]/, count: /\d/g, max: 14 }, routing: { key: /[\d\s-]/, count: /\d/g, max: 9 }, ip: { key: /[\d.]/, count: /\d/g, max: 12 },
  hsCode: { key: /[\d\s.]/, count: /\d/g, max: 12 }, iban: { key: /[A-Za-z0-9\s]/, count: /[A-Za-z0-9]/g, max: 34 }, swift: { key: /[A-Za-z0-9\s]/, count: /[A-Za-z0-9]/g, max: 11 },
  passport: { key: /[A-Za-z0-9\s-]/, count: /[A-Za-z0-9]/g, max: 15 }, poBox: { key: /[A-Za-z0-9\s.]/, count: /\d/g, max: 10 },
}
/** Whether the key just pressed is taken: next is the text as it would read with it. */
export function takesKey(kind: TextKind, key: string, next: string, code?: string): boolean {
  const k = KEYS[kind]
  if (!k) return true
  if (!k.key.test(key)) return false
  if (!key.match(k.count)) return true
  const most = kind === 'phone' ? phoneRoom(next, code) : kind === 'iban' ? IBAN_LENGTH[next.trim().slice(0, 2).toUpperCase()] ?? k.max : k.max
  return (next.match(k.count) ?? []).length <= most
}

export const emailProblemOf = (v: string, ar = false) => {
  const e = v.trim()
  return !e || (e.length <= 120 && /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@.,;<>()"]{2,}$/.test(e) && !/\.\.|^\.|\.@|@\.|@-/.test(e)) ? ''
    : ar ? 'هذا البريد الإلكتروني غير مكتمل. مثال: name@company.ae.' : 'This email address is not complete, such as name@company.ae.'
}

const IBAN_LENGTH: Record<string, number> = { AE: 23, SA: 24, OM: 23, QA: 29, KW: 30, BH: 22, JO: 30, LB: 28, EG: 29, PK: 24, TR: 26, GB: 22, IE: 22, DE: 22, FR: 27, IT: 27, ES: 24, PT: 25, NL: 18, BE: 16, CH: 21, AT: 20 }
export function ibanProblem(v: string, ar = false): string {
  const s = v.replace(/\s/g, '').toUpperCase()
  if (!s) return ''
  const country = s.slice(0, 2), want = IBAN_LENGTH[country]
  if (country === 'AE' && !/^AE\d{21}$/.test(s)) return ar ? 'رقم الآيبان الإماراتي يبدأ بـ AE ويليه 21 رقمًا.' : 'A UAE IBAN is AE followed by 21 digits.'
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s) || (want && s.length !== want)) return ar ? 'هذا ليس رقم آيبان كاملًا. مثال: AE07 0331 2345 6789 0123 456.' : 'This is not a complete IBAN, such as AE07 0331 2345 6789 0123 456.'
  let m = 0
  for (const ch of (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55))) m = (m * 10 + Number(ch)) % 97
  return m === 1 ? '' : ar ? 'رقم الآيبان غير صحيح: راجع الأرقام، فقد يكون فيها خطأ.' : 'This is not a valid IBAN: one of its digits is wrong. Check it against the bank letter.'
}

const eidOk = (v: string) => /^784-?(19|20)\d{2}-?\d{7}-?\d$/.test(v.replace(/\s/g, ''))
const passportOk = (v: string) => { const s = v.replace(/[\s-]/g, ''); return /^[A-Za-z0-9]{5,15}$/.test(s) && /\d/.test(s) }
const eidSay = (ar: boolean) => ar ? 'رقم الهوية الإماراتية 15 رقمًا يبدأ بـ 784، مثل 784-1990-1234567-1.' : 'An Emirates ID number has 15 digits starting with 784, such as 784-1990-1234567-1.'
const passportSay = (ar: boolean) => ar ? 'رقم الجواز من 5 إلى 15 حرفًا ورقمًا، مثل N1234567.' : 'A passport number has 5 to 15 letters and digits, such as N1234567.'

/** What is wrong with the text in a box of this kind; blank when nothing is. */
export function textProblem(kind: TextKind, value: string | null | undefined, o: { code?: string } = {}, ar = false): string {
  const v = (value ?? '').trim()
  if (!v) return ''
  const digits = v.replace(/[\s-]/g, '')
  switch (kind) {
    case 'phone': return phoneProblem(v, o.code, ar)
    case 'email': return emailProblemOf(v, ar)
    case 'trn': return /^1\d{14}$/.test(digits) ? '' : ar ? 'رقم التسجيل الضريبي في الإمارات 15 رقمًا يبدأ بالرقم 1.' : 'A UAE TRN is 15 digits starting with 1.'
    case 'iban': return ibanProblem(v, ar)
    case 'swift': return /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/i.test(v.replace(/\s/g, '')) ? '' : ar ? 'رمز السويفت 8 أو 11 حرفًا ورقمًا، مثل EBILAEAD.' : 'A SWIFT (BIC) code is 8 or 11 letters and digits, such as EBILAEAD.'
    case 'eid': return eidOk(v) ? '' : eidSay(ar)
    case 'passport': return passportOk(v) ? '' : passportSay(ar)
    case 'idOrPassport': return /^784/.test(digits) || /^\d{12,}$/.test(digits) ? (eidOk(v) ? '' : eidSay(ar)) : passportOk(v) ? '' : passportSay(ar)
    case 'labourCard': return /^\d{6,14}$/.test(digits) ? '' : ar ? 'رقم بطاقة العمل من 6 إلى 14 رقمًا.' : 'A labour card (MOHRE person) number is digits only, up to 14 of them.'
    case 'routing': return /^\d{9}$/.test(digits) ? '' : ar ? 'رمز توجيه البنك 9 أرقام، مثل 803320101.' : 'A bank routing code has 9 digits, such as 803320101.'
    case 'poBox': return /^(p\.?\s*o\.?\s*box\s*)?\d{1,10}$/i.test(v) ? '' : ar ? 'صندوق البريد أرقام فقط، مثل 12345.' : 'A PO Box is a number, such as 12345.'
    case 'postalCode': return /^[A-Za-z0-9][A-Za-z0-9 -]{1,10}$/.test(v) && /\d/.test(v) ? '' : ar ? 'الرمز البريدي أحرف وأرقام قصيرة، مثل 400001.' : 'A postal code is up to 11 letters and digits, such as 400001.'
    case 'ip': return /^(\d{1,3}\.){3}\d{1,3}$/.test(v) && v.split('.').every(x => Number(x) <= 255) ? '' : ar ? 'عنوان IP أربعة أرقام من 0 إلى 255، مثل 192.168.1.201.' : 'Enter the IP address as four numbers from 0 to 255, for example 192.168.1.201.'
    case 'accountNo': return /^[A-Za-z0-9][A-Za-z0-9 /.-]*$/.test(v) && v.replace(/\D/g, '').length >= 4 && v.length <= 34 ? '' : ar ? 'رقم الحساب أرقام (4 على الأقل)، ويمكن أن يحتوي على أحرف وشرطات.' : 'An account number has at least 4 digits; letters, spaces and dashes are allowed.'
    case 'hsCode': return /^\d{4,12}$/.test(v.replace(/[\s.]/g, '')) ? '' : ar ? 'رمز النظام المنسق من 4 إلى 12 رقمًا، مثل 9405.11.00.' : 'An HS code is 4 to 12 digits, such as 9405.11.00.'
    case 'name': return /[\p{L}\p{N}]/u.test(v) ? '' : ar ? 'أدخل اسمًا بأحرف أو أرقام.' : 'Enter a name with letters or numbers.'
    case 'person': return /\p{L}/u.test(v) ? '' : ar ? 'أدخل اسم الشخص بالأحرف.' : 'Enter the person\'s name in letters.'
  }
}

/** The boxes each kind stands for, by their label. Exact labels, so "Phone number ID" or "Calling code" is never taken for a phone. */
const LABELS: readonly [RegExp, TextKind][] = [
  [/^(phone|mobile|mobile \/ whatsapp|telephone|phone number|mobile number)$/i, 'phone'],
  [/^((owner's )?email|email \(optional with a username\))$/i, 'email'],
  [/^trn( \(.*\))?$/i, 'trn'],
  [/^iban$/i, 'iban'],
  [/^swift( \/ bic| \(bic\))?$/i, 'swift'],
  [/^(new )?emirates id number$/i, 'eid'],
  [/^(new )?passport number$/i, 'passport'],
  [/^emirates id or passport$/i, 'idOrPassport'],
  [/^labour card \(mohre person\) number$/i, 'labourCard'],
  [/^routing code$/i, 'routing'],
  [/^po box$/i, 'poBox'],
  [/^postal code$/i, 'postalCode'],
  [/^ip address$/i, 'ip'],
  [/^account number$/i, 'accountNo'],
  [/^hs code$/i, 'hsCode'],
  [/^(contact person|first name|last name|full name \(as on passport\)|owner's name|nationality)$/i, 'person'],
  [/^(name|company name|trade name|legal name|item name|warehouse name|branch name|group name|account name|bank|bank name|charge type|name of the list)$/i, 'name'],
]
export const textKindOf = (label: string): TextKind | null => LABELS.find(([re]) => re.test(label.replace(/\s*\*$/, '').trim()))?.[1] ?? null

/** Whole-number and percentage boxes with a limit the server also keeps: fewest, most, and whether decimals are allowed. */
const RANGES: readonly [RegExp, { min: number; max: number; whole: boolean; unit: string; unitAr: string }][] = [
  [/^credit terms \(days\)$/i, { min: 0, max: 365, whole: true, unit: 'days', unitAr: 'يومًا' }],
  [/^due in \(days\)$/i, { min: 0, max: 3650, whole: true, unit: 'days', unitAr: 'يومًا' }],
  [/^shelf life \(days\)$/i, { min: 0, max: 36500, whole: true, unit: 'days', unitAr: 'يومًا' }],
  [/^annual leave balance \(days\)$/i, { min: 0, max: 365, whole: false, unit: 'days', unitAr: 'يومًا' }],
  [/^useful life \(months\)$/i, { min: 1, max: 600, whole: true, unit: 'months', unitAr: 'شهرًا' }],
  [/^years of experience( needed)?$/i, { min: 0, max: 60, whole: true, unit: 'years', unitAr: 'سنة' }],
  [/^people to hire$/i, { min: 1, max: 500, whole: true, unit: 'people', unitAr: 'شخصًا' }],
  [/^(default )?discount %$/i, { min: 0, max: 99.99, whole: false, unit: '%', unitAr: '%' }],
  [/^weight \(gsm\)$|^gsm$/i, { min: 20, max: 2000, whole: false, unit: 'GSM', unitAr: 'جم/م²' }],
  [/^(width|length) \(cm\)$/i, { min: 0.1, max: 300, whole: false, unit: 'cm', unitAr: 'سم' }],
]
export const rangeOf = (label: string) => RANGES.find(([re]) => re.test(label.replace(/\s*\*$/, '').trim()))?.[1] ?? null
export function rangeProblem(label: string, text: string, ar = false): string {
  const r = rangeOf(label), s = text.trim().replace(/,/g, '')
  if (!r || !s) return ''
  const n = Number(s)
  if (!Number.isFinite(n)) return ar ? 'أدخل رقمًا.' : 'Enter a number.'
  if (r.whole && !Number.isInteger(n)) return ar ? 'أدخل رقمًا صحيحًا بلا كسور.' : 'Enter a whole number.'
  if (n < r.min || n > r.max) return ar ? `أدخل قيمة من ${r.min} إلى ${r.max} ${r.unitAr}.` : r.unit === '%' ? `Enter a percentage from ${r.min} to ${r.max}.` : `Enter ${r.min} to ${r.max} ${r.unit}.`
  return ''
}
