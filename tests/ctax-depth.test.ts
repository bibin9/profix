/* Report step 8 (21 Dec): corporate tax depth on Finance › Corporate Tax. Every new piece of screen text has Arabic, the
   CSV for the accountant carries the same figures as the popup with the estimate notice on top, and the Small Business
   Relief end date reads 31 Dec 2029 everywhere (Ministerial Decision 131 of 2026; it read 2026 before). The server side is
   tested in server/tests/ctax-depth.test.ts; the browser flow in e2e-server/…-corporate-tax-depth.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang, t } from '../src/lib/i18n'
import { CHECK_TEXT, MONTHS, packCsv } from '../src/lib/ctaxPack'
import type { SCtPack } from '../src/lib/server'

const depth = readFileSync('src/pages/CorporateTaxDepth.tsx', 'utf8')
const tax = readFileSync('src/pages/Tax.tsx', 'utf8')
const page = tax.slice(tax.indexOf('function ServerCorporateTaxPage()'), tax.indexOf('function DemoCorporateTaxPage()'))
const route = readFileSync('server/src/routes/ctax.ts', 'utf8')

/** The words of each t('…') (every literal in its argument, so both sides of a ?: count) and the template of each tf('…'). */
function screenStrings(src: string): Set<string> {
  const out = new Set<string>()
  const lit = /'((?:[^'\\]|\\.)*)'/g
  for (const m of src.matchAll(/\bt\(/g)) {
    let depthN = 0, i = m.index! + 1, q = ''
    for (; i < src.length; i++) {
      const c = src[i]
      if (q) { if (c === '\\') { i++; continue } if (c === q) q = ''; continue }
      if (c === "'" || c === '`' || c === '"') { q = c; continue }
      if (c === '(') depthN++
      else if (c === ')') { depthN--; if (depthN === 0) break }
    }
    for (const x of src.slice(m.index!, i).matchAll(lit)) out.add(x[1]!.replace(/\\'/g, "'"))
  }
  for (const m of src.matchAll(/\btf\('((?:[^'\\]|\\.)*)'/g)) out.add(m[1]!.replace(/\\'/g, "'"))
  for (const m of src.matchAll(/<(?:Field|Modal|Section|Kpi)\b[^>]*?\b(?:label|title)="([^"]+)"/g)) out.add(m[1]!)
  for (const m of src.matchAll(/\bnum\('[A-Za-z]+',\s*'([^']+)',\s*'([^']+)'/g)) { out.add(m[1]!); out.add(m[2]!) }
  for (const m of src.matchAll(/\[\['([^']+)', (?:true|false)\]/g)) out.add(m[1]!)
  for (const m of src.matchAll(/\], \['([^']+)', (?:true|false)\]/g)) out.add(m[1]!)
  return out
}

test('every new string on the Corporate Tax screen, its popups and the pack lines has Arabic', () => {
  const words = new Set([...screenStrings(depth), ...screenStrings(page), ...MONTHS, ...Object.values(CHECK_TEXT).flatMap(c => [c.name, c.over])])
  // the pack's line names come from the server and are shown with t()
  const pack = route.slice(route.indexOf("app.get('/corporate-tax/pack'"))
  for (const m of pack.matchAll(/label: '([^']+)'/g)) words.add(m[1]!)
  for (const w of ['Tax loss register', 'Corporate tax profile', 'Pack for the accountant', 'Accounting income (net profit after tax, per the books)', 'January']) assert.ok(words.has(w), `found ${w}`)
  assert.ok(words.size > 150, `${words.size} strings found`)
  setLang('ar')
  try {
    // words to read, not a value compared against ('typed') or a template of values only ('{end}: {amount} ({source})')
    const missing = [...words].filter(w => /[A-Za-z]/.test(w.replace(/\{\w+\}/g, '')) && !/^[a-z]+$/.test(w) && t(w) === w)
    assert.deepEqual(missing, [])
    assert.equal(t('Pack for the accountant'), 'ملف المحاسب')
  } finally { setLang('en') }
})

test('Small Business Relief reads "by 31 Dec 2029" on the screens; 2026 is gone from the relief', () => {
  for (const [name, src] of [['server page', page], ['demo page', tax.slice(tax.indexOf('function DemoCorporateTaxPage()'))]] as const) {
    assert.match(src, /31 Dec 2029/, name)
    assert.doesNotMatch(src, /31 Dec 2026|ends after 2026/, name)
  }
  assert.match(readFileSync('src/lib/tax.ts', 'utf8'), /to <= '2029-12-31'/)
  assert.match(readFileSync('server/src/ctaxcalc.ts', 'utf8'), /SBR_LAST_END = '2029-12-31'/)
})

test('the CSV for the accountant: the estimate notice first, the FTA fields in the return guide\'s order, whole dirhams, the register and the checks', () => {
  const p: SCtPack = {
    notice: 'Estimate for the accountant. PROfix does not file with the FTA. Check every figure before filing on EmaraTax.', company: 'Marwa Coast Trading LLC', ctTrn: '100000000000999',
    period: { from: '2032-01-01', end: '2032-12-31', key: '2032', first: false, ended: false }, due: '2033-09-30', to: '2032-12-31', revenue: '12000000', sbr: false, sbrEligible: false,
    sbrReasons: [{ code: 'ends-after-2029' }], qfzp: false, mneMember: false, taxComputed: true, final: null,
    lines: [{ field: '7.1.1', label: 'Accounting income (net profit after tax, per the books)', amount: '1200000' }, { field: '9.1.1', label: 'Entertainment not deductible (50%)', amount: '30000', note: '=cmd' },
      { field: '9.1.8', label: 'Fines and penalties', amount: '8000', sub: true }, { field: '10.1.1', label: 'Taxable income or tax loss for the period', amount: '-600000' }, { field: '10.4.2', label: 'Corporate tax liability', amount: null }],
    register: [{ key: '2032', from: '2032-01-01', end: '2032-12-31', bf: '600000.00', incurred: '0.00', used: '600000.00', carried: '0.00', sbr: false, final: false, current: true }],
    checks: [{ code: 'interest', value: '13000000.00', threshold: '12000000.00', over: true }, { code: 'connected', value: null, threshold: '500000.00', over: null }],
  }
  const csv = packCsv(p).split('\n')
  assert.equal(csv[0], p.notice)
  assert.ok(csv.includes('Corporate Tax TRN,100000000000999'))
  const fields = csv.filter(l => /^\d+(\.\d+)+,/.test(l))
  assert.deepEqual(fields.map(l => l.split(',')[0]), ['7.1.1', '9.1.1', '9.1.8', '10.1.1', '10.4.2'])
  assert.ok(csv.includes("9.1.1,Entertainment not deductible (50%),30000,'=cmd"), 'a note that looks like a formula is kept as text')
  assert.ok(csv.includes('10.1.1,Taxable income or tax loss for the period,-600000,'), 'a loss stays a number')
  assert.ok(csv.includes('10.4.2,Corporate tax liability,accountant,'))
  assert.ok(csv.includes(',2032-01-01,2032-12-31,600000,0,600000,0,no'))
  assert.ok(csv.includes('Net interest expense,13000000,12000000,yes'))
  assert.ok(csv.includes('Largest payment to one connected person,not entered,500000,'))
})
