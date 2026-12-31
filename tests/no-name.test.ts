/** 31 Dec, owner ("why there is a blank mentioned"): rows that carry nothing in a field are named after the field in every
 *  grouped report, and a click on them still finds their records. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { setLang } from '../src/lib/i18n'
import { NO, noName, noNameOf } from '../src/lib/noName'
import { sysLabel } from '../src/reports/mis/profit'
import { SOURCES } from '../src/reports/reportBuilder'

const inAr = <T,>(f: () => T) => { setLang('ar'); try { return f() } finally { setLang('en') } }

test('a field gives its own words, in both languages', () => {
  assert.equal(noName('Salesman'), 'No salesman'); assert.equal(noName('Customer TRN'), 'No customer TRN'); assert.equal(noName('TRN'), 'No TRN')
  assert.equal(noName('To warehouse'), 'No warehouse'); assert.equal(noName('Late'), 'Not late')
  assert.equal(inAr(() => noName('Salesman')), 'بدون مندوب مبيعات')
  for (const s of Object.values(NO)) assert.match(inAr(() => sysLabel(s)), /[\u0600-\u06FF]/, s)
})
test('every field a report can be grouped by reads as words, with no English left on Arabic screens', () => {
  for (const s of SOURCES) for (const f of s.fields.filter(f => !f.type || f.type === 'text')) {
    assert.match(noNameOf(f.label), /^(No|Not) \S/, `${s.id} ${f.key}`)
    assert.match(inAr(() => noName(f.label)), /[\u0600-\u06FF]/, `${s.id} ${f.key}`)
  }
})
test('no report writes (blank) or Not tagged any more', () => {
  const files = readdirSync('src/reports', { recursive: true }).map(String).filter(f => /\.tsx?$/.test(f)).map(f => `src/reports/${f}`)
  for (const f of [...files, 'src/lib/salesperf.ts', 'src/lib/trade.ts', 'src/lib/metrics.ts', 'src/lib/crmReports.ts'])
    assert.doesNotMatch(readFileSync(f, 'utf8'), /['"`>](\(blank\)|Not tagged|Not assigned (?!yet))['"`<]/, f)
})
