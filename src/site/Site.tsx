/* The public pages under /site (step 6, PR 1 of 4): Home, Compliance, Moving from Tally, Pricing and Questions, in English
   and Arabic. They need no session and call one public, read-only address (GET /api/public/site) for the settings file.
   Every claim about PROfix here was checked against the code (see the notes beside each section); every date links to
   the official page it comes from. Words: English here, Arabic in src/lib/i18n-site.ts. */
import { useEffect, useState, type ReactNode } from 'react'
import { SITE_AR } from '../lib/i18n-site'
import {
  NO_SETTINGS, SIGN_IN_HREF, SITE_PAGES, demoLink, hrefFor, money, parseSiteSettings, priceView, showTrial,
  type Billing, type Placeholder, type SiteLang, type SitePage, type SiteSettings, type Words,
} from './settings'

/** The words of the pages in the chosen language. */
export const say = (lang: SiteLang, s: string) => (lang === 'ar' ? SITE_AR[s] ?? s : s)
const pick = (w: Words, lang: SiteLang) => w[lang] || w.en

export type Loaded = 'loading' | 'ready' | 'failed'
/** The settings file, read once per visit without sending the session cookie. */
export function useSiteSettings(): { s: SiteSettings; loaded: Loaded } {
  const [state, setState] = useState<{ s: SiteSettings; loaded: Loaded }>({ s: NO_SETTINGS, loaded: 'loading' })
  useEffect(() => {
    let live = true
    fetch('/api/public/site', { credentials: 'omit', headers: { accept: 'application/json' } })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(j => { if (live) setState({ s: parseSiteSettings(j), loaded: 'ready' }) })
      .catch(() => { if (live) setState({ s: NO_SETTINGS, loaded: 'failed' }) })
    return () => { live = false }
  }, [])
  return state
}

interface P { lang: SiteLang; s: SiteSettings; loaded: Loaded }

const NAV: { id: Exclude<SitePage, 'missing' | 'home'>; label: string }[] = [
  { id: 'compliance', label: 'UAE compliance' }, { id: 'tally', label: 'Moving from Tally' }, { id: 'pricing', label: 'Pricing' }, { id: 'questions', label: 'Questions' },
]
const TITLES: Record<SitePage, string> = {
  home: 'PROfix · ERP for UAE trading companies', compliance: 'UAE compliance · PROfix', tally: 'Moving from Tally · PROfix',
  pricing: 'Pricing · PROfix', questions: 'Questions · PROfix', missing: 'Page not found · PROfix',
}
export const pageTitle = (page: SitePage, lang: SiteLang) => say(lang, TITLES[page])

/** The PROfix wordmark, drawn as in src/lib/brand.ts (wordmarkSvg); kept here so the pages share no file with the app.
 *  tests/public-site.test.ts checks the two stay the same. */
export function Wordmark() {
  return (
    <svg height="30" viewBox="0 0 274 84" role="img" aria-hidden="true" focusable="false">
      <text x="0" y="74" fontSize="92" fontWeight="800" textLength="190" lengthAdjust="spacingAndGlyphs" fill="currentColor" fontFamily="'Plus Jakarta Sans', system-ui, sans-serif" letterSpacing="-1">PROf</text>
      <rect x="196" y="28" width="19" height="46" rx="1.5" fill="currentColor" />
      <circle cx="206" cy="13" r="11.5" fill="var(--wm-accent)" />
      <polygon points="222,28 241,28 273,74 254,74" fill="currentColor" />
      <polygon points="222,74 241,74 273,28 254,28" fill="var(--wm-accent)" />
    </svg>
  )
}

/** Marks a part of the page that comes from the settings file and is not decided yet. */
function Tbc({ lang, show = true }: { lang: SiteLang; show?: boolean }) {
  return show ? <span className="pub-tbc" data-testid="pub-tbc">{say(lang, 'To be confirmed')}</span> : null
}
const PlaceholderText = ({ p, lang }: { p: Placeholder; lang: SiteLang }) => <>{pick(p, lang)} <Tbc lang={lang} show={!p.confirmed} /></>

/** The two calls to action: Book a demo when the file gives a contact; Start a free trial only when the file turns it on. */
export function Actions({ lang, s, quote }: { lang: SiteLang; s: SiteSettings; quote?: boolean }) {
  const demo = demoLink(s, lang)
  if (!demo && !showTrial(s)) return null
  return (
    <div className="pub-actions">
      {demo && <a className="pub-btn pub-btn-primary" href={demo} data-testid="pub-demo" {...(demo.startsWith('https:') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{say(lang, quote ? 'Ask for a quote' : 'Book a demo')}</a>}
      {showTrial(s) && <a className="pub-btn" href={`/site/start${lang === 'ar' ? '?lang=ar' : ''}`} data-testid="pub-trial">{say(lang, 'Start a free trial')}</a>}
      {demo && !s.contact.confirmed && <span className="pub-note">{say(lang, 'Contact details')} <Tbc lang={lang} /></span>}
    </div>
  )
}

function Header({ lang, page }: { lang: SiteLang; page: SitePage }) {
  const [open, setOpen] = useState(false)
  const other: SiteLang = lang === 'ar' ? 'en' : 'ar'
  const here = page === 'missing' ? 'home' : page
  return (
    <header className="pub-head">
      <div className="pub-wrap pub-head-row">
        <a className="pub-logo" href={hrefFor('home', lang)} aria-label={say(lang, 'PROfix home')} data-testid="pub-home-link"><Wordmark /></a>
        <button type="button" className="pub-menu-btn" aria-expanded={open} aria-controls="pub-nav" onClick={() => setOpen(o => !o)} data-testid="pub-menu">{say(lang, open ? 'Close menu' : 'Menu')}</button>
        <nav id="pub-nav" className={open ? 'pub-nav open' : 'pub-nav'} aria-label={say(lang, 'Pages')}>
          <ul>
            {NAV.map(n => <li key={n.id}><a href={hrefFor(n.id, lang)} aria-current={page === n.id ? 'page' : undefined} data-testid={`pub-nav-${n.id}`}>{say(lang, n.label)}</a></li>)}
          </ul>
          <div className="pub-head-end">
            <a className="pub-lang" href={hrefFor(here, other)} lang={other} hrefLang={other} data-testid="pub-lang">{other === 'ar' ? 'العربية' : 'English'}</a>
            <a className="pub-btn pub-btn-small" href={SIGN_IN_HREF} data-testid="pub-signin">{say(lang, 'Sign in')}</a>
          </div>
        </nav>
      </div>
    </header>
  )
}

function Footer({ lang, s }: { lang: SiteLang; s: SiteSettings }) {
  return (
    <footer className="pub-foot">
      <div className="pub-wrap pub-foot-grid">
        <nav aria-label={say(lang, 'All pages')}>
          <ul>
            {SITE_PAGES.map(p => <li key={p.id}><a href={hrefFor(p.id, lang)} data-testid={`pub-foot-${p.id}`}>{say(lang, p.id === 'home' ? 'Home' : NAV.find(n => n.id === p.id)!.label)}</a></li>)}
            <li><a href={SIGN_IN_HREF}>{say(lang, 'Sign in')}</a></li>
          </ul>
        </nav>
        <div className="pub-foot-co">
          <p>{pick(s.company.legalName, lang) || say(lang, 'Company legal name')} <Tbc lang={lang} show={!s.company.confirmed} /></p>
          <p>{pick(s.company.supportHours, lang) || say(lang, 'Support hours')} {s.company.supportEmail && <a href={`mailto:${s.company.supportEmail}`}>{s.company.supportEmail}</a>} <Tbc lang={lang} show={!s.company.confirmed} /></p>
        </div>
      </div>
    </footer>
  )
}

/* ---------- Home ---------- */
// the flow: quotations (convert to an order, send by email or WhatsApp), delivery notes, tax invoices, customer receipts and ageing
const FLOW = [
  { t: 'Quotation', d: 'Price what the customer asked for and send it by email or WhatsApp. When they accept, it becomes a sales order.' },
  { t: 'Delivery', d: 'Deliver from the warehouse that holds the stock, with a delivery note for the goods.' },
  { t: 'Invoice', d: 'Raise the tax invoice with VAT for what was delivered.' },
  { t: 'Payment', d: 'Record what the customer pays against their invoices. What is still owed shows by age.' },
]
function Home({ lang, s }: P) {
  return (
    <>
      <section className="pub-hero">
        <div className="pub-wrap">
          <h1>{say(lang, 'Stock, sales and VAT for UAE trading companies, in one place')}</h1>
          <p className="pub-lead">{say(lang, 'PROfix runs the trading day: quotations, deliveries, invoices and payments, with stock across every branch and warehouse, in English and Arabic.')}</p>
          <Actions lang={lang} s={s} />
        </div>
      </section>
      <section className="pub-wrap pub-section" aria-labelledby="pub-flow-h">
        <h2 id="pub-flow-h">{say(lang, 'The trading day, start to finish')}</h2>
        <ol className="pub-flow" data-testid="pub-flow">
          {FLOW.map((f, i) => <li key={f.t}><span className="pub-step" aria-hidden>{i + 1}</span><h3>{say(lang, f.t)}</h3><p>{say(lang, f.d)}</p></li>)}
        </ol>
      </section>
      <section className="pub-wrap pub-section pub-cards" aria-label={say(lang, 'What PROfix does')}>
        {/* transfers: dispatch, in transit, receive (server/src/routes/inventory.ts); purchase orders, goods receipts, bills */}
        <div className="pub-card"><h2>{say(lang, 'Stock across branches')}</h2>
          <p>{say(lang, "See each item's stock in every branch and warehouse. Move stock between them with a transfer that is dispatched, shows as in transit, and is then received.")}</p>
          <p>{say(lang, 'On the buying side: purchase orders, goods received and supplier bills.')}</p></div>
        {/* roles with screen-level access and branch access per user (server/src/access.ts) */}
        <div className="pub-card"><h2>{say(lang, 'Your team, each in their place')}</h2>
          <p>{say(lang, 'Each user has a role and the branches they work in, and sees only the screens their role allows.')}</p></div>
        <div className="pub-card"><h2>{say(lang, 'Made for the UAE')}</h2>
          <p>{say(lang, 'VAT 201 returns, e-invoicing readiness and corporate tax workings.')} <a href={hrefFor('compliance', lang)}>{say(lang, 'UAE compliance')}</a></p>
          <p>{say(lang, 'Coming from Tally? Your masters and past sales can come with you.')} <a href={hrefFor('tally', lang)}>{say(lang, 'Moving from Tally')}</a></p></div>
        {/* public/sw.js and src/lib/pwa.ts: add to home screen, offline page only */}
        <div className="pub-card"><h2>{say(lang, 'On your phone')}</h2>
          <p>{say(lang, "PROfix works in the phone's browser and can be added to the home screen, where it opens full screen like an app.")}</p></div>
      </section>
    </>
  )
}

/* ---------- Compliance ---------- */
interface Source { label: string; url: string }
const SRC = {
  vatFiling: { label: 'Federal Tax Authority: Filing VAT returns and making payments', url: 'https://tax.gov.ae/en/taxes/vat/vat.topics/filing.vat.returns.and.making.payments.aspx' },
  eInvTimeline: { label: 'Ministry of Finance, 29 September 2025: the e-invoicing decisions and timelines', url: 'https://mof.gov.ae/en/news/ministry-of-finance-announces-the-issuance-of-two-ministerial-decisions-on-the-scope-of-obligations-and-the-timelines-for-implementing-the-electronic-invoicing-system-2/' },
  eInvAmend: { label: 'Ministry of Finance, 10 May 2026: amendments to the e-invoicing decisions', url: 'https://mof.gov.ae/en/news/ministry-of-finance-announces-targeted-amendments-to-einvoicing-system-decisions/' },
  ctRate: { label: 'Ministry of Finance, 1 February 2023: the corporate tax threshold', url: 'https://mof.gov.ae/en/news/ministry-of-finance-confirms-applicable-taxable-income-threshold-for-corporate-tax-abu-dhabi-uae/' },
  ctFiling: { label: 'Federal Tax Authority, 3 August 2026: corporate tax returns within the legal deadline', url: 'https://tax.gov.ae/en/media.centre/news/fta.confirms.taxable.persons.eligible.for.the.small.business.relief.must.submit.simplified.corporate.tax.returns.within.prescribed.legal.deadline.aspx' },
  cashDecision: { label: 'Ministerial Decision No. 256 of 2026 (Ministry of Finance)', url: 'https://mof.gov.ae/wp-content/uploads/2026/12/Ministerial-Decision-No.-256-of-2026-On-the-Financial-Threshold-and-Controls-Relating-to-Disallowance-of-Input-Tax-Recovery-Where-the-Consideration-is-Paid-or-Intended-to-be-Paid-in-Cash-en.pdf' },
  cashNews: { label: 'Ministry of Finance, 9 December 2026: the cash payment threshold for input tax', url: 'https://mof.gov.ae/en/news/ministry-of-finance-issues-decision-setting-out-financial-threshold-and-controls-governing-input-tax-recovery-for-cash-payments/' },
} satisfies Record<string, Source>
export const COMPLIANCE_SOURCES: Source[] = Object.values(SRC)

interface Topic { id: string; title: string; rules: { text: string; src: Source[] }[]; profix: string[] }
export const TOPICS: Topic[] = [
  // server/src/routes/reports.ts (vatReturnData) and banking.ts (/vat-returns, /vat-returns/:id/pay)
  { id: 'vat', title: 'VAT returns', rules: [{ text: 'File the VAT return and pay the VAT within 28 days of the end of each tax period.', src: [SRC.vatFiling] }],
    profix: [
      'Fills the boxes of the VAT 201 return from posted invoices, credit notes and bills.',
      'Splits sales by emirate from the selling branch, and puts reverse-charge purchases in boxes 3 and 10.',
      'Checks the return against the VAT accounts in the ledger before it can be marked as filed.',
      'Once you have filed with the FTA, marking the return as filed locks the period and moves the VAT to VAT due; you then record the payment from your bank.',
    ] },
  // server/src/routes/einvoice.ts: ready to send, sending stays off (no ASP account); PINT AE XML download; mandatory-field checks
  { id: 'einvoicing', title: 'E-invoicing', rules: [
      { text: 'Businesses with annual revenue of AED 50 million or more: e-invoicing in place by 1 January 2027.', src: [SRC.eInvTimeline, SRC.eInvAmend] },
      { text: 'Other businesses: appoint an Accredited Service Provider (ASP) by 31 March 2027 and go live on 1 July 2027.', src: [SRC.eInvTimeline] },
    ],
    profix: [
      'Keeps the ASP you appoint, your go-live date, the seller details every e-invoice needs and each customer’s Peppol status.',
      'Checks every invoice and credit note dated from your go-live date against the Ministry of Finance’s mandatory fields, and says how to fix anything missing.',
      'Gives each invoice and credit note as a PINT AE XML file to download.',
      'Sending through an ASP is not switched on in PROfix yet.',
    ] },
  // server/src/routes/ctax.ts
  { id: 'corporate-tax', title: 'Corporate tax', rules: [
      { text: '0% on taxable income up to AED 375,000, and 9% on taxable income above it.', src: [SRC.ctRate] },
      { text: 'File the corporate tax return and pay the tax within nine months of the end of the tax period.', src: [SRC.ctFiling] },
    ],
    profix: [
      'Works out the year’s estimate from the ledger.',
      'Takes your adjustments: half of entertainment added back, fines, exempt income, and losses brought forward (used up to 75% of the taxable income).',
      'Books the provision to the ledger and shows the date the return is due.',
    ] },
  // server/src/routes/purchase.ts (/supplier-payments: paid from a bank or cash account); no cash-limit warning exists yet
  { id: 'cash', title: 'Cash payments and input VAT', rules: [
      { text: 'For supplies dated on or after 1 January 2027, input VAT on supplies paid in cash cannot be recovered above these limits: AED 100,000 for one supply, and AED 1,000,000 for all cash-paid supplies in any 12 consecutive months.', src: [SRC.cashDecision, SRC.cashNews] },
      { text: 'Splitting a supply, its invoices or its payments to stay under the limits is not allowed.', src: [SRC.cashDecision] },
    ],
    profix: [
      'Every supplier payment records the bank or cash account it was paid from, so cash payments show in that cash account’s ledger.',
      'PROfix does not yet warn when cash payments pass these limits.',
    ] },
]
function Compliance({ lang }: P) {
  return (
    <section className="pub-wrap pub-section">
      <h1>{say(lang, 'UAE compliance')}</h1>
      <p className="pub-lead">{say(lang, 'The UAE tax rules a trading company works with, the dates that apply, and what PROfix does for each. Every date links to the official page it comes from.')}</p>
      <p className="pub-note" data-testid="pub-not-advice">{say(lang, 'This page is a summary, not tax advice. Check the official page before you act.')}</p>
      {TOPICS.map(tp => (
        <article key={tp.id} className="pub-card pub-topic" data-testid={`pub-topic-${tp.id}`} aria-labelledby={`pub-${tp.id}-h`}>
          <h2 id={`pub-${tp.id}-h`}>{say(lang, tp.title)}</h2>
          <h3>{say(lang, 'The rule')}</h3>
          <ul>{tp.rules.map(r => <li key={r.text}>{say(lang, r.text)} {r.src.map(x => <a key={x.url} className="pub-src" href={x.url} target="_blank" rel="noopener noreferrer" data-testid="pub-source">{say(lang, x.label)}</a>)}</li>)}</ul>
          <h3>{say(lang, 'In PROfix')}</h3>
          <ul>{tp.profix.map(x => <li key={x}>{say(lang, x)}</li>)}</ul>
        </article>
      ))}
    </section>
  )
}

/* ---------- Moving from Tally ---------- */
// server/src/tally.ts (readTally, readTallySales) and server/src/routes/imports.ts; Excel and CSV: src/lib/dataimport.ts and
// src/lib/importServer.ts (employees are not imported on the server yet, so they are not named); keys: src/components/TallyKeys.tsx
const TALLY_IN = [
  'Ledgers, under their groups, as accounts in the chart of accounts, with their opening balances.',
  'Sundry Debtors as customers, with their open bills, phone, email, address, TRN, credit days and credit limit.',
  'Sundry Creditors as suppliers, with their open bills, phone, email, address, TRN and credit days.',
  'Stock items, with their unit, group, category, HS code, standard cost and price. The Tally alias or part number is kept as the old code.',
  'Opening stock by godown and batch, with expiry dates. You choose the warehouse each godown goes to.',
  'Units, matched to PROfix units (Nos becomes PCS, for example).',
]
const TALLY_STEPS = [
  'In TallyPrime press Alt+E (Export), choose Masters, set the type to All Masters and the format to XML. In Tally.ERP 9 use Display, List of Accounts, then Alt+E.',
  'PROfix reads the file and shows a preview: what will be created, what is already there, and anything to fix. Nothing is saved at this step.',
  'On import, opening balances and stock are dated on your go-live date and posted in one go: if any part fails, nothing is kept. The same file cannot be imported twice.',
  'Compare the trial balance in PROfix with Tally’s opening trial balance. If they differ, the difference is shown and stays in Opening Balance Equity until it is corrected.',
]
const KEYS: [string, string][] = [['F5', 'Payment (pay a supplier)'], ['F6', 'Receipt (customer payment)'], ['F7', 'Journal'], ['F8', 'Sales invoice'], ['F9', 'Purchase bill'], ['Ctrl+A', 'Save the open form'], ['Esc', 'Close the open form']]
function Tally({ lang, s }: P) {
  return (
    <section className="pub-wrap pub-section">
      <h1>{say(lang, 'Moving from Tally')}</h1>
      <p className="pub-lead">{say(lang, 'PROfix reads the XML export of TallyPrime and Tally.ERP 9, so your Tally company comes across as it is, and you see everything before it is saved.')}</p>
      <div className="pub-card" data-testid="pub-tally-in"><h2>{say(lang, 'What comes across from the masters export')}</h2>
        <ul>{TALLY_IN.map(x => <li key={x}>{say(lang, x)}</li>)}</ul></div>
      <div className="pub-card"><h2>{say(lang, 'Past sales')}</h2>
        <p>{say(lang, 'A Day Book export brings in past sales invoices as read-only history, matched to your customers and items, so each customer’s last rates show from the first day. Nothing is posted from them: no invoice, stock or balance changes.')}</p></div>
      <div className="pub-card"><h2>{say(lang, 'What stays in Tally')}</h2>
        <p>{say(lang, 'Your past vouchers. PROfix starts from opening balances on your go-live date, and keeps the past sales only as history for rates.')}</p></div>
      <div className="pub-card"><h2>{say(lang, 'How it works')}</h2>
        <ol className="pub-steps">{TALLY_STEPS.map(x => <li key={x}>{say(lang, x)}</li>)}</ol>
        <p><PlaceholderText p={s.faq.tallyImport} lang={lang} /></p></div>
      <div className="pub-card"><h2>{say(lang, 'From Excel or CSV too')}</h2>
        <p>{say(lang, 'Items, opening stock, customers, suppliers, ledger accounts and opening balances can also come from Excel or CSV, using PROfix’s templates. Every row is checked first, and you see what will be added, what will be updated and what needs fixing.')}</p></div>
      <div className="pub-card"><h2>{say(lang, 'Keys you already know')}</h2>
        <dl className="pub-keys">{KEYS.map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{say(lang, v)}</dd></div>)}</dl></div>
      <div className="pub-card"><h2>{say(lang, 'How long it takes')}</h2>
        <p>{say(lang, 'That depends on the size and state of your Tally data. Book a demo and we will look at it with you.')}</p>
        <Actions lang={lang} s={s} /></div>
    </section>
  )
}

/* ---------- Pricing ---------- */
function Pricing({ lang, s, loaded }: P) {
  const [billing, setBilling] = useState<Billing>('monthly')
  const per = (b: Billing) => say(lang, b === 'monthly' ? 'a month' : 'a year')
  return (
    <section className="pub-wrap pub-section">
      <h1>{say(lang, 'Pricing')}</h1>
      {loaded === 'ready' && !s.pricesConfirmed && <p className="pub-banner" role="note" data-testid="pub-prices-tbc"><b>{say(lang, 'Prices to be confirmed.')}</b> {say(lang, 'The figures below are placeholders, not offers.')}</p>}
      {loaded === 'loading' && <p className="pub-note" role="status">{say(lang, 'Loading prices…')}</p>}
      {loaded === 'failed' && <p className="pub-banner" role="alert" data-testid="pub-prices-failed">{say(lang, 'The prices could not be loaded. Please try again later.')}</p>}
      {s.tiers.length > 0 && <>
        <div className="pub-seg" role="group" aria-label={say(lang, 'Billing')}>
          {(['monthly', 'yearly'] as const).map(b => <button key={b} type="button" aria-pressed={billing === b} onClick={() => setBilling(b)} data-testid={`pub-bill-${b}`}>{say(lang, b === 'monthly' ? 'Monthly' : 'Yearly')}</button>)}
        </div>
        <div className="pub-tiers">
          {s.tiers.map(t => {
            const v = priceView(t, billing)
            return (
              <article key={t.id} className="pub-card pub-tier" data-testid={`pub-tier-${t.id}`} aria-labelledby={`pub-tier-${t.id}-h`}>
                <h2 id={`pub-tier-${t.id}-h`}>{pick(t.name, lang)}</h2>
                <p className="pub-tier-sum">{pick(t.summary, lang)}</p>
                {v ? <p className="pub-price" data-testid={`pub-price-${t.id}`}><b><span dir="ltr">{s.currency} {money(v.amount)}</span></b> {per(billing)}{!s.pricesConfirmed && <> <Tbc lang={lang} /></>}
                  {billing === 'yearly' && <span className="pub-price-sub"><span dir="ltr">{s.currency} {money(v.perMonth)}</span> {say(lang, 'a month')}{v.savingPct > 0 && <>, {say(lang, 'less than paying monthly by')} <span dir="ltr">{v.savingPct}%</span></>}</span>}</p>
                  : <p className="pub-price" data-testid={`pub-price-${t.id}`}><b>{say(lang, t.quoteOnly ? 'Quote only' : 'Price to be confirmed')}</b></p>}
                <h3>{say(lang, 'Includes')}</h3>
                <ul>{t.includes.map(x => <li key={x.en}>{pick(x, lang)}</li>)}</ul>
                <Actions lang={lang} s={{ ...s, trialSignup: s.trialSignup && !t.quoteOnly }} quote={t.quoteOnly} />
              </article>
            )
          })}
        </div>
        <p className="pub-note">{say(lang, 'Prices are in UAE dirhams.')}</p>
      </>}
    </section>
  )
}

/* ---------- Questions ---------- */
function Questions({ lang, s }: P) {
  const qs: { id: string; q: string; a: ReactNode }[] = [
    { id: 'data', q: 'Where is my data kept?', a: <PlaceholderText p={s.faq.dataLocation} lang={lang} /> },
    // the Arabic switch (prefs.lang) and right to left (setLang in src/lib/i18n.ts)
    { id: 'arabic', q: 'Is PROfix in Arabic?', a: say(lang, 'Yes. The screens switch between English and Arabic at any time, and in Arabic they read right to left.') },
    // src/lib/pwa.ts and public/sw.js: installable; it never keeps business data, so a connection is needed
    { id: 'phones', q: 'Does it work on phones?', a: say(lang, 'Yes. PROfix works in the browser on iPhone and Android phones and tablets, and can be added to the home screen, where it opens full screen like an app. It needs an internet connection: every figure and every save goes to the server.') },
    { id: 'support', q: 'What support do I get?', a: <PlaceholderText p={s.faq.support} lang={lang} /> },
    { id: 'cancel', q: 'How do I cancel?', a: <PlaceholderText p={s.faq.cancelling} lang={lang} /> },
    { id: 'trial', q: 'What happens to my data after a trial?', a: <PlaceholderText p={s.faq.afterTrial} lang={lang} /> },
    { id: 'tally', q: 'Can I bring my data from Tally?', a: <>{say(lang, 'Yes, from Tally’s XML export.')} <a href={hrefFor('tally', lang)}>{say(lang, 'Moving from Tally')}</a></> },
  ]
  return (
    <section className="pub-wrap pub-section">
      <h1>{say(lang, 'Questions')}</h1>
      <div className="pub-faq">
        {qs.map(x => <details key={x.id} data-testid={`pub-q-${x.id}`}><summary>{say(lang, x.q)}</summary><p>{x.a}</p></details>)}
      </div>
      <Actions lang={lang} s={s} />
    </section>
  )
}

function Missing({ lang }: P) {
  return (
    <section className="pub-wrap pub-section" data-testid="pub-missing">
      <h1>{say(lang, 'Page not found')}</h1>
      <p><a href={hrefFor('home', lang)}>{say(lang, 'Go to the PROfix home page')}</a></p>
    </section>
  )
}

const PAGES: Record<SitePage, (p: P) => ReactNode> = { home: Home, compliance: Compliance, tally: Tally, pricing: Pricing, questions: Questions, missing: Missing }

/** One public page with its header and footer. */
export function SiteView({ page, lang, s, loaded }: { page: SitePage } & P) {
  const Page = PAGES[page]
  return (
    <div className="pub" lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} data-testid={`pub-page-${page}`}>
      {/* the page has <base href="/">, so a bare #pub-main would leave for the sign-in page: the link moves the focus instead */}
      <a className="pub-skip" href="#pub-main" onClick={e => { e.preventDefault(); document.getElementById('pub-main')?.focus() }}>{say(lang, 'Skip to the content')}</a>
      <Header lang={lang} page={page} />
      <main id="pub-main" tabIndex={-1}><Page lang={lang} s={s} loaded={loaded} /></main>
      <Footer lang={lang} s={s} />
    </div>
  )
}
