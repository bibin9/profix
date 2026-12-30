/* Step 6, PR 1 of 4: the public pages under /site. The settings file, the trial button kept hidden, the price placeholders,
   the yearly maths, Arabic for every word shown, the official sources of every date, and that the pages stay apart from
   the signed-in app. The pages are rendered to HTML here as a browser would get them. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { wordmarkSvg } from '../src/lib/brand'
import { SITE_AR } from '../src/lib/i18n-site'
import {
  NO_SETTINGS, SITE_PAGES, demoLink, hrefFor, langFromSearch, money, pageFromPath, parseSiteSettings, priceView, showTrial,
  type SiteLang, type SitePage, type SiteSettings,
} from '../src/site/settings'

// the pages are written with the automatic JSX runtime, which this test runner does not set up
;(globalThis as { React?: unknown }).React = React
const { SiteView, Wordmark, TOPICS, COMPLIANCE_SOURCES, say } = await import('../src/site/Site.tsx')

const FILE = JSON.parse(readFileSync(new URL('../server/config/public-site.json', import.meta.url), 'utf8')) as Record<string, unknown>
const S = parseSiteSettings(FILE)
const html = (page: SitePage, lang: SiteLang, s: SiteSettings = S, loaded: 'loading' | 'ready' | 'failed' = 'ready') =>
  renderToStaticMarkup(React.createElement(SiteView, { page, lang, s, loaded }))
const PAGES = [...SITE_PAGES.map(p => p.id), 'missing'] as SitePage[]

test('the settings file reads as decided: no trial sign-up yet, prices not confirmed, AED, three tiers', () => {
  assert.equal(S.trialSignup, false)
  assert.equal(S.pricesConfirmed, false)
  assert.equal(S.currency, 'AED')
  assert.deepEqual(S.tiers.map(t => t.id), ['starter', 'business', 'group'])
  const [starter, business, group] = S.tiers
  assert.match(starter!.summary.en, /One branch, up to 3 users/)
  assert.match(business!.summary.en, /Several branches, e-invoicing and WhatsApp/)
  assert.equal(group!.quoteOnly, true)
  assert.equal(group!.monthly, null)
  for (const t of [starter!, business!]) { assert.ok(t.monthly! > 0 && t.yearly! > 0); assert.ok(t.includes.length >= 3) }
  assert.equal(S.contact.demoEmail, 'demo@example.com')
  assert.equal(S.contact.confirmed, false)
  for (const k of ['dataLocation', 'support', 'cancelling', 'afterTrial', 'tallyImport'] as const) assert.equal(S.faq[k].confirmed, false, k)
})

test('anything missing or of the wrong kind takes the safe value', () => {
  assert.deepEqual({ trial: NO_SETTINGS.trialSignup, confirmed: NO_SETTINGS.pricesConfirmed, tiers: NO_SETTINGS.tiers, demo: demoLink(NO_SETTINGS, 'en') }, { trial: false, confirmed: false, tiers: [], demo: '' })
  const odd = parseSiteSettings({ trialSignup: 'true', pricesConfirmed: 1, currency: 5, contact: { demoEmail: 'not an email', demoWhatsApp: '+971 (50) 123-4567' },
    tiers: [{ id: 'a', name: { en: 'A' }, monthly: -5, yearly: 'x' }, { name: { en: 'No id' } }, { id: 'q', name: { en: 'Q', ar: 'ق' }, quoteOnly: true, monthly: 10 }] })
  assert.equal(odd.trialSignup, false)
  assert.equal(odd.pricesConfirmed, false)
  assert.equal(odd.currency, 'AED')
  assert.equal(odd.contact.demoEmail, '')
  assert.equal(odd.contact.demoWhatsApp, '971501234567')
  assert.deepEqual(odd.tiers.map(t => [t.id, t.monthly, t.yearly, t.name.ar]), [['a', null, null, 'A'], ['q', null, null, 'ق']])
  assert.equal(parseSiteSettings(null).tiers.length, 0)
  assert.equal(parseSiteSettings([1, 2]).currency, 'AED')
})

test('Book a demo: a mail to the demo address, else WhatsApp, else no button', () => {
  assert.equal(demoLink(S, 'en'), 'mailto:demo@example.com?subject=PROfix%20demo')
  assert.match(demoLink(S, 'ar'), /^mailto:demo@example\.com\?subject=%D8/)
  const wa = parseSiteSettings({ ...FILE, contact: { demoEmail: '', demoWhatsApp: '971 50 000 0000', demoSubject: { en: 'Demo' } } })
  assert.equal(demoLink(wa, 'en'), 'https://wa.me/971500000000?text=Demo')
  const none = parseSiteSettings({ ...FILE, contact: {} })
  assert.equal(demoLink(none, 'en'), '')
  for (const lang of ['en', 'ar'] as const) {
    assert.doesNotMatch(html('home', lang, none), /data-testid="pub-demo"/)
    assert.match(html('home', lang), /href="mailto:demo@example\.com[^"]*" data-testid="pub-demo"/)
  }
})

test('Start a free trial is hidden on every page while trialSignup is false, and shows once it is true', () => {
  assert.equal(showTrial(S), false)
  for (const p of PAGES) for (const lang of ['en', 'ar'] as const) assert.doesNotMatch(html(p, lang), /pub-trial|Start a free trial|ابدأ تجربة مجانية/, `${p} ${lang}`)
  const on = { ...S, trialSignup: true }
  assert.match(html('home', 'en', on), /data-testid="pub-trial"/)
  // a quote-only tier never offers the trial
  const pricing = html('pricing', 'en', on)
  assert.match(pricing.slice(pricing.indexOf('pub-tier-starter'), pricing.indexOf('pub-tier-business')), /pub-trial/)
  assert.doesNotMatch(pricing.slice(pricing.indexOf('pub-tier-group')), /pub-trial/)
})

test('prices are marked "Prices to be confirmed" while pricesConfirmed is false', () => {
  for (const lang of ['en', 'ar'] as const) {
    const h = html('pricing', lang)
    assert.match(h, /data-testid="pub-prices-tbc"/)
    assert.match(h, lang === 'en' ? /Prices to be confirmed\./ : /الأسعار قيد التأكيد\./)
    // each priced tier carries the marker beside its figure
    for (const id of ['starter', 'business']) assert.match(h, new RegExp(`data-testid="pub-price-${id}"[^]*?pub-tbc`))
  }
  const confirmed = html('pricing', 'en', { ...S, pricesConfirmed: true })
  assert.doesNotMatch(confirmed, /pub-prices-tbc|Prices to be confirmed/)
  assert.match(confirmed, /AED 299<\/span><\/b> a month/)
  assert.match(html('pricing', 'en'), /data-testid="pub-price-group"><b>Quote only/)
  // before the file arrives, and if it cannot be read, no figure is shown
  assert.match(html('pricing', 'en', NO_SETTINGS, 'loading'), /Loading prices/)
  assert.match(html('pricing', 'en', NO_SETTINGS, 'failed'), /pub-prices-failed/)
  assert.doesNotMatch(html('pricing', 'en', NO_SETTINGS, 'failed'), /AED \d/)
})

test('monthly and yearly: the yearly price, what it is a month, and the saving against twelve monthly payments', () => {
  const starter = S.tiers[0]!
  assert.deepEqual(priceView(starter, 'monthly'), { amount: 299, perMonth: 299, savingPct: 0 })
  // 2,990 a year = 249.17 a month; twelve months at 299 = 3,588, so the year is 16.67% less: shown as 16%
  assert.deepEqual(priceView(starter, 'yearly'), { amount: 2990, perMonth: 249.17, savingPct: 16 })
  assert.deepEqual(priceView({ ...starter, monthly: 100, yearly: 1200 }, 'yearly'), { amount: 1200, perMonth: 100, savingPct: 0 })
  assert.equal(priceView({ ...starter, monthly: 100, yearly: 1500 }, 'yearly')!.savingPct, 0, 'a dearer year is never a saving')
  assert.equal(priceView({ ...starter, yearly: null }, 'yearly'), null)
  assert.equal(priceView(S.tiers[2]!, 'monthly'), null)
  assert.equal(money(2990), '2,990')
  assert.equal(money(249.17), '249.17')
  assert.equal(money(249.5), '249.50')
})

test('addresses: each page has one, shareable in either language; anything else under /site is "not found"', () => {
  assert.deepEqual(SITE_PAGES.map(p => p.path), ['/site', '/site/compliance', '/site/tally', '/site/pricing', '/site/questions'])
  assert.equal(pageFromPath('/site'), 'home')
  assert.equal(pageFromPath('/site/'), 'home')
  assert.equal(pageFromPath('/site/pricing/'), 'pricing')
  assert.equal(pageFromPath('/site/nothing'), 'missing')
  assert.equal(langFromSearch('?lang=ar'), 'ar')
  assert.equal(langFromSearch('?lang=fr'), 'en')
  assert.equal(langFromSearch(''), 'en')
  assert.equal(hrefFor('pricing', 'ar'), '/site/pricing?lang=ar')
  assert.equal(hrefFor('home', 'en'), '/site')
})

test('header and footer: every page links to the others, to the other language and to the sign-in page', () => {
  for (const p of PAGES) for (const lang of ['en', 'ar'] as const) {
    const h = html(p, lang)
    for (const x of SITE_PAGES) assert.ok(h.includes(`href="${hrefFor(x.id, lang).replace('&', '&amp;')}"`), `${p} ${lang} links ${x.id}`)
    assert.match(h, /data-testid="pub-signin"/)
    assert.match(h, /href="\/" data-testid="pub-signin"/)
    const other = lang === 'ar' ? 'en' : 'ar', here = p === 'missing' ? 'home' : p
    assert.ok(h.includes(`href="${hrefFor(here, other)}" lang="${other}"`), `${p} ${lang} switches language`)
    assert.match(h, new RegExp(`<div class="pub" lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"`))
  }
})

/** Latin words that stay as they are in Arabic: names, codes and the words Tally shows on its own screens. */
const KEEP_LATIN = new Set(['PROfix', 'PROf', 'Tally', 'TallyPrime', 'ERP', 'VAT', 'AED', 'ASP', 'PINT', 'AE', 'XML', 'Peppol', 'CSV', 'Excel', 'Day', 'Book',
  'Masters', 'All', 'Display', 'List', 'of', 'Accounts', 'Alt', 'E', 'Sundry', 'Debtors', 'Creditors', 'Nos', 'PCS', 'iPhone', 'Android', 'PostgreSQL',
  'F5', 'F6', 'F7', 'F8', 'F9', 'Ctrl', 'A', 'Esc', 'English'])
const visibleText = (h: string) => h.replace(/<svg[^]*?<\/svg>/g, ' PROfix ').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;|&#\d+;/g, ' ')
const attrsShown = (h: string) => [...h.matchAll(/(?:aria-label|title|alt|placeholder)="([^"]*)"/g)].map(m => m[1]!).join(' ')

test('Arabic: every word shown on every page is in Arabic, apart from names and codes', () => {
  const variants: [SitePage, SiteSettings, 'loading' | 'ready' | 'failed'][] = [
    ...PAGES.map(p => [p, S, 'ready'] as [SitePage, SiteSettings, 'ready']),
    ['pricing', NO_SETTINGS, 'loading'], ['pricing', NO_SETTINGS, 'failed'], ['home', { ...S, trialSignup: true }, 'ready'], ['pricing', { ...S, pricesConfirmed: true }, 'ready'],
  ]
  for (const [p, s, loaded] of variants) {
    const h = html(p, 'ar', s, loaded)
    const left = [...`${visibleText(h)} ${attrsShown(h)}`.matchAll(/[A-Za-z][A-Za-z0-9.]*/g)].map(m => m[0].replace(/\.$/, '')).filter(w => !KEEP_LATIN.has(w) && !KEEP_LATIN.has(w.split('.')[0]!))
    assert.deepEqual(left, [], `English left on ${p} (${loaded}) in Arabic`)
    assert.match(visibleText(h), /[\u0600-\u06FF]{3}/)
  }
})

test('Arabic: every English text the pages pass to the translator has its Arabic, and every Arabic is Arabic', () => {
  const src = readFileSync('src/site/Site.tsx', 'utf8')
  const literals = new Set<string>()
  // say(lang, '...') and the lists the pages translate item by item
  for (const m of src.matchAll(/say\(lang, (?:[^)]*\? )?'((?:[^'\\]|\\.)+)'/g)) literals.add(m[1]!.replace(/\\'/g, "'"))
  for (const m of src.matchAll(/say\(lang, [^)]*\? '((?:[^'\\]|\\.)+)' : '((?:[^'\\]|\\.)+)'/g)) { literals.add(m[1]!); literals.add(m[2]!) }
  for (const m of src.matchAll(/\b(?:t|d|text|label|title|q): '((?:[^'\\]|\\.)+)'/g)) literals.add(m[1]!)
  for (const m of src.matchAll(/^ {2}'([^']+)',$/gm)) literals.add(m[1]!)
  for (const m of src.matchAll(/\['[^']+', '([^']+)'\]/g)) literals.add(m[1]!)
  for (const m of src.matchAll(/"([^"]{3,}'[^"]*)"/g)) if (!m[1]!.includes('{')) literals.add(m[1]!)
  assert.ok(literals.size > 90, `found ${literals.size} texts`)
  const missing = [...literals].filter(l => /[a-z]{2}/.test(l) && !l.includes('sans-serif') && !l.startsWith('pub-') && !/^(?:en|ar|monthly|yearly|loading|ready|failed)$/.test(l) && !(l in SITE_AR))
  assert.deepEqual(missing, [])
  for (const [en, ar] of Object.entries(SITE_AR)) assert.match(ar, /[\u0600-\u06FF]/, en)
  assert.equal(say('ar', 'Pricing'), 'الأسعار')
  assert.equal(say('en', 'Pricing'), 'Pricing')
})

test('Arabic: every text in the settings file that the pages show has its Arabic', () => {
  const texts: [string, { en: string; ar?: string }][] = []
  const walk = (v: unknown, at: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`))
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      if (typeof o.en === 'string') texts.push([at, o as { en: string; ar?: string }])
      for (const [k, x] of Object.entries(o)) if (k !== 'en' && k !== 'ar') walk(x, `${at}.${k}`)
    }
  }
  walk(FILE, 'file')
  assert.ok(texts.length >= 25, `found ${texts.length}`)
  for (const [at, w] of texts) assert.match(w.ar ?? '', /[\u0600-\u06FF]/, `${at} has Arabic`)
})

test('compliance: every rule links to the official Ministry of Finance or FTA page it comes from', () => {
  for (const s of COMPLIANCE_SOURCES) assert.match(s.url, /^https:\/\/(mof\.gov\.ae|tax\.gov\.ae)\//, s.url)
  for (const tp of TOPICS) for (const r of tp.rules) {
    assert.ok(r.src.length > 0, r.text)
    // a date in a rule is backed by a source
    if (/\d{4}/.test(r.text)) assert.ok(r.src.length >= 1)
  }
  assert.deepEqual(TOPICS.map(t => t.id), ['vat', 'einvoicing', 'corporate-tax', 'cash'])
  const h = html('compliance', 'en')
  for (const s of COMPLIANCE_SOURCES) assert.ok(h.includes(`href="${s.url}"`), s.url)
  for (const d of ['1 January 2027', '31 March 2027', '1 July 2027', 'AED 100,000', 'AED 1,000,000', 'AED 375,000', '28 days', 'nine months']) assert.ok(h.includes(d), d)
  // no claim of sending e-invoices or warning about cash limits, which PROfix does not do yet
  assert.match(h, /Sending through an ASP is not switched on in PROfix yet\./)
  assert.match(h, /PROfix does not yet warn when cash payments pass these limits\./)
})

test('placeholders from the settings file are marked "To be confirmed" where they show', () => {
  const q = html('questions', 'en')
  for (const k of ['data', 'support', 'cancel', 'trial']) assert.match(q, new RegExp(`data-testid="pub-q-${k}"[^]*?pub-tbc[^]*?</details>`), k)
  assert.match(html('tally', 'en'), /Who runs the Tally import[^]*?pub-tbc/)
  assert.match(html('home', 'en'), /pub-foot-co[^]*?pub-tbc/)
  const settled = parseSiteSettings({ ...FILE, faq: { dataLocation: { confirmed: true, en: 'Kept in the UAE.', ar: 'تُحفظ في الإمارات.' } }, company: { confirmed: true, legalName: { en: 'X LLC', ar: 'إكس' } } })
  assert.doesNotMatch(html('questions', 'en', settled).match(/pub-q-data[^]*?<\/details>/)![0], /pub-tbc/)
})

test('the pages use the app’s colours and the PROfix wordmark as the app draws them', () => {
  const vars = (block: string) => Object.fromEntries([...block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map(m => [m[1]!, m[2]!.trim()]))
  const app = readFileSync('src/styles.css', 'utf8')
  const appLight = vars(app.slice(app.indexOf(':root {'), app.indexOf('}', app.indexOf(':root {'))))
  const appDark = vars(app.slice(app.indexOf('html.dark {\n'), app.indexOf('}', app.indexOf('html.dark {\n'))))
  const site = readFileSync('src/site/site.css', 'utf8')
  const light = vars(site.slice(site.indexOf('.pub {'), site.indexOf('}', site.indexOf('.pub {'))))
  const darkAt = site.indexOf('@media (prefers-color-scheme: dark) {\n  .pub {')
  const dark = vars(site.slice(darkAt, site.indexOf('}', darkAt)))
  let same = 0
  for (const [k, v] of Object.entries(light)) if (k in appLight) { assert.equal(v, appLight[k], k); same++ }
  for (const [k, v] of Object.entries(dark)) if (k in appDark) { assert.equal(v, appDark[k], `dark ${k}`); same++ }
  assert.ok(same >= 20, `${same} colours compared`)
  const nums = (s: string) => [...s.matchAll(/\s(?:points|x|y|width|height|cx|cy|r|rx)="([^"]+)"/g)].map(m => m[1]).filter(v => v !== '30' && v !== '26')
  assert.deepEqual(nums(renderToStaticMarkup(React.createElement(Wordmark))), nums(wordmarkSvg(26)))
})

test('the stylesheet reaches only the public pages', () => {
  const css = readFileSync('src/site/site.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of css.matchAll(/(?:^|})\s*([^{}@]+)\{/g)) for (const sel of m[1]!.split(',')) {
    const s = sel.trim()
    if (!s || /^(from|to|\d+%)$/.test(s)) continue
    assert.match(s, /^(\.pub\b|html:has\(\.pub\))/, s)
  }
})

test('the pages stay apart from the signed-in app: their own entry, no app code, no link from the app', () => {
  for (const f of ['src/site/main.tsx', 'src/site/Site.tsx', 'src/site/settings.ts']) {
    const imports = [...readFileSync(f, 'utf8').matchAll(/^import [^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1]!)
    for (const i of imports) assert.match(i, /^(react|react-dom\/client|\.\/|\.\.\/lib\/i18n-site$)/, `${f} imports ${i}`)
  }
  assert.match(readFileSync('site.html', 'utf8'), /<script type="module" src="\/src\/site\/main\.tsx"><\/script>/)
  assert.match(readFileSync('site.html', 'utf8'), /<base href="\/" \/>/)
  // the settings are read without the session cookie
  assert.match(readFileSync('src/site/Site.tsx', 'utf8'), /fetch\('\/api\/public\/site', \{ credentials: 'omit'/)
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? (p === join('src', 'site') ? [] : walk(p)) : /\.tsx?$/.test(n) ? [p] : [] })
  const linking = walk('src').filter(f => f !== join('src', 'lib', 'i18n-site.ts') && /['"`]\/site(?:[/?'"`])/.test(readFileSync(f, 'utf8')))
  assert.deepEqual(linking, [])
  // and the app's own page is untouched: index.html still starts the app
  assert.match(readFileSync('index.html', 'utf8'), /<script type="module" src="\/src\/main\.tsx"><\/script>/)
})
