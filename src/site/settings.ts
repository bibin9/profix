/* The public pages (step 6, PR 1 of 4): what they read from the settings file (server/config/public-site.json, served
   unchanged by GET /api/public/site), and the small rules the pages follow. Nothing here needs a session. */

export type SiteLang = 'en' | 'ar'
export interface Words { en: string; ar: string }
export interface Tier { id: string; name: Words; summary: Words; quoteOnly: boolean; monthly: number | null; yearly: number | null; includes: Words[] }
export interface Placeholder extends Words { confirmed: boolean }
export interface SiteSettings {
  trialSignup: boolean
  pricesConfirmed: boolean
  currency: string
  contact: { confirmed: boolean; demoEmail: string; demoWhatsApp: string; demoSubject: Words }
  company: { confirmed: boolean; legalName: Words; supportHours: Words; supportEmail: string }
  tiers: Tier[]
  faq: { dataLocation: Placeholder; support: Placeholder; cancelling: Placeholder; afterTrial: Placeholder; tallyImport: Placeholder }
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
/** A text in both languages; a missing Arabic falls back to the English, and the coverage test catches it in the file. */
const words = (v: unknown): Words => { const o = obj(v); const en = str(o.en); return { en, ar: str(o.ar) || en } }
/** A price: a whole or decimal number of zero or more, else none. */
const price = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
/** Undecided until the file says otherwise: anything but true is false. */
const yes = (v: unknown) => v === true
const placeholder = (v: unknown): Placeholder => ({ ...words(v), confirmed: yes(obj(v).confirmed) })

/** Reads the settings file. Anything missing or of the wrong kind takes the safe value: no trial button, prices marked
 *  as placeholders, no contact (so no Book a demo button), no tiers. */
export function parseSiteSettings(raw: unknown): SiteSettings {
  const o = obj(raw), contact = obj(o.contact), company = obj(o.company), faq = obj(o.faq)
  const tiers = (Array.isArray(o.tiers) ? o.tiers : []).map(t => {
    const x = obj(t)
    const quoteOnly = yes(x.quoteOnly)
    return { id: str(x.id), name: words(x.name), summary: words(x.summary), quoteOnly, monthly: quoteOnly ? null : price(x.monthly), yearly: quoteOnly ? null : price(x.yearly),
      includes: (Array.isArray(x.includes) ? x.includes : []).map(words).filter(w => w.en) }
  }).filter(t => t.id && t.name.en)
  return {
    trialSignup: yes(o.trialSignup),
    pricesConfirmed: yes(o.pricesConfirmed),
    currency: str(o.currency) || 'AED',
    contact: { confirmed: yes(contact.confirmed), demoEmail: validEmail(str(contact.demoEmail)), demoWhatsApp: str(contact.demoWhatsApp).replace(/\D/g, ''), demoSubject: words(contact.demoSubject) },
    company: { confirmed: yes(company.confirmed), legalName: words(company.legalName), supportHours: words(company.supportHours), supportEmail: validEmail(str(company.supportEmail)) },
    tiers,
    faq: { dataLocation: placeholder(faq.dataLocation), support: placeholder(faq.support), cancelling: placeholder(faq.cancelling), afterTrial: placeholder(faq.afterTrial), tallyImport: placeholder(faq.tallyImport) },
  }
}
const validEmail = (s: string) => (/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(s) ? s : '')

/** The safe settings, used until the file arrives and if it cannot be read. */
export const NO_SETTINGS: SiteSettings = parseSiteSettings({})

/** "Start a free trial" shows only once the trial sign-up exists (PR 2) and the file turns it on. */
export const showTrial = (s: SiteSettings) => s.trialSignup

/** "Book a demo": a mail to the demo address, else a WhatsApp chat, else nothing (and then no button). */
export function demoLink(s: SiteSettings, lang: SiteLang): string {
  const subject = s.contact.demoSubject[lang] || s.contact.demoSubject.en
  if (s.contact.demoEmail) return `mailto:${s.contact.demoEmail}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`
  if (s.contact.demoWhatsApp.length >= 8) return `https://wa.me/${s.contact.demoWhatsApp}${subject ? `?text=${encodeURIComponent(subject)}` : ''}`
  return ''
}

export type Billing = 'monthly' | 'yearly'
export interface PriceView { amount: number; perMonth: number; savingPct: number }
/** What a tier costs on the chosen billing: the amount, what that is a month, and how much a year saves against
 *  twelve monthly payments (whole percent, rounded down, never below zero). Quote-only and unpriced tiers give null. */
export function priceView(t: Tier, billing: Billing): PriceView | null {
  if (t.quoteOnly || t.monthly === null) return null
  if (billing === 'monthly') return { amount: t.monthly, perMonth: t.monthly, savingPct: 0 }
  if (t.yearly === null) return null
  const full = t.monthly * 12
  return { amount: t.yearly, perMonth: Math.round((t.yearly / 12) * 100) / 100, savingPct: full > 0 ? Math.max(0, Math.floor(((full - t.yearly) / full) * 100)) : 0 }
}
/** Whole numbers without decimals, others with two, grouped by thousands; Western digits in both languages, as the app shows money. */
export const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })

/* ---------- the pages and their addresses ---------- */
export type SitePage = 'home' | 'compliance' | 'tally' | 'pricing' | 'questions' | 'missing'
export const SITE_PAGES: { id: Exclude<SitePage, 'missing'>; path: string }[] = [
  { id: 'home', path: '/site' }, { id: 'compliance', path: '/site/compliance' }, { id: 'tally', path: '/site/tally' },
  { id: 'pricing', path: '/site/pricing' }, { id: 'questions', path: '/site/questions' },
]
/** The page an address shows: /site, /site/ and /site/pricing/ are pages; any other address under /site is "missing". */
export function pageFromPath(pathname: string): SitePage {
  const p = pathname.replace(/\/+$/, '') || '/'
  return SITE_PAGES.find(x => x.path === p)?.id ?? 'missing'
}
/** The language an address asks for: ?lang=ar is Arabic, anything else English. */
export const langFromSearch = (search: string): SiteLang => (new URLSearchParams(search).get('lang') === 'ar' ? 'ar' : 'en')
/** A page's shareable address in a language. */
export function hrefFor(page: Exclude<SitePage, 'missing'>, lang: SiteLang): string {
  const path = SITE_PAGES.find(x => x.id === page)!.path
  return lang === 'ar' ? `${path}?lang=ar` : path
}
/** The sign-in page, as it is today (the root address). */
export const SIGN_IN_HREF = '/'
