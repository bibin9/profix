/* Retest item 6: what still showed in English on Arabic screens (page descriptions, counts, "Not tagged", account names
 * and journal narrations, Home labels). Each check runs the English screen too, which must read exactly as before. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { AR, setLang, t, tAccount, tCount, tMemo } from '../src/lib/i18n'
import { CHART } from '../src/lib/accounting'
import { PRIMARY_GROUPS } from '../src/lib/coa'
import { DEFAULT_ACCOUNTS } from '../server/src/defaults'
import { KINDS, STARTERS, VIZ_LABEL } from '../src/reports/home/layout'

const inAr = <T>(f: () => T): T => { setLang('ar'); try { return f() } finally { setLang('en') } }
const strip = (s: string) => s.replace(/[⁦-⁩]/g, '')

test('counts read "1 line" in English and use the dual and plural in Arabic', () => {
  assert.equal(tCount(1, 'line', 'lines'), '1 line')
  assert.equal(tCount(3, 'line', 'lines'), '3 lines')
  inAr(() => {
    assert.equal(tCount(1, 'line', 'lines'), 'بند واحد')
    assert.equal(tCount(2, 'line', 'lines'), 'بندان')
    assert.equal(strip(tCount(3, 'line', 'lines')), '3 بنود')
    assert.equal(strip(tCount(12, 'line', 'lines')), '12 بنداً')
  })
})

test('standard account and group names have Arabic; English and own accounts stay as named', () => {
  assert.equal(tAccount('Accounts Receivable'), 'Accounts Receivable')
  const names = new Set([...CHART.map(a => a.name), ...PRIMARY_GROUPS.map(g => g.name), ...DEFAULT_ACCOUNTS.map(a => a.name)])
  inAr(() => {
    const missing = [...names].filter(n => tAccount(n) === n)
    assert.deepEqual(missing, [])
    assert.equal(tAccount('Accounts Receivable'), 'الذمم المدينة')
    assert.equal(tAccount('Accounts Receivable', 'حسابات العملاء'), 'حسابات العملاء', 'an Arabic name on the account wins')
    assert.equal(tAccount('Rashid Petty Float'), 'Rashid Petty Float')
  })
})

test('journal narrations: Arabic words around the numbers and names, English unchanged', () => {
  const memo = 'Invoice SI-0012 to Al Noor Trading'
  assert.equal(tMemo(memo), memo)
  inAr(() => {
    assert.equal(strip(tMemo(memo)), 'فاتورة SI-0012 إلى Al Noor Trading')
    assert.equal(strip(tMemo('Salaries PR-0003 for 2026-11 paid by WPS')), 'رواتب PR-0003 عن 2026-11 مدفوعة عبر نظام حماية الأجور')
    assert.equal(strip(tMemo('Invoiced to Gulf Lights (goods to follow)')), 'فُوترت إلى Gulf Lights (البضاعة تتبع)')
    assert.equal(tMemo('Something nobody wrote a pattern for'), 'Something nobody wrote a pattern for')
  })
})

test('every page description written into a screen has Arabic', () => {
  const files = execSync('git ls-files src', { encoding: 'utf8' }).split('\n').filter(f => /\.tsx$/.test(f))
  const missing: string[] = []
  for (const f of files) {
    const s = readFileSync(f, 'utf8')
    const found = [
      ...[...s.matchAll(/<ListPage[^>]*?\bsub=(?:"([^"]+)"|\{(?:productWording\()?["']([^"']+)["']\)?\})/g)].map(m => m[1] ?? m[2]),
      ...[...s.matchAll(/<PageHeader[^>]*?subtitle=\{<span className="muted">([^<{]+)<\/span>\}/g)].map(m => m[1]),
    ]
    for (const k of found.map(x => x.replace(/&amp;/g, '&'))) if (!(k in AR)) missing.push(`${f}: ${k.slice(0, 60)}`)
  }
  assert.deepEqual(missing, [])
})

test('Home labels have Arabic: widget names and descriptions, starting layouts, chart kinds, Not tagged', () => {
  const keys = [...KINDS.flatMap(k => [k.title, k.what]), ...STARTERS.flatMap(s => [s.label, s.what]), ...Object.values(VIZ_LABEL),
    'Sales by category', 'Gross profit by category', 'Bill customers and see what is unpaid', 'Save layout', 'Saving…', 'Not tagged', 'Over 90 days']
  inAr(() => assert.deepEqual(keys.filter(k => t(k) === k), []))
})
