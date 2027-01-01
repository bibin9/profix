/* Round 14 (15 Dec role review): fixes found by scoring the app as Sales, Finance, HR and Warehouse.
   - A "No access" page offers no Export, WhatsApp or print header.
   - The books load asks only for the lists the role may open (the same checks the server makes), so no refused calls.
   - Low Stock shows Purchase only to a role that may create purchase orders, instead of a greyed button.
   - A role without stock (HR & Payroll) gets Employees, Leave and Claims on the phone bottom bar; others keep theirs.
   - Statement tabs on a phone: smaller, the chosen one in view, and the edge fades while more lie beyond.
   The behaviour is checked in the browser for each role in e2e-server/…r14-role-fixes.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang, t } from '../src/lib/i18n'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const shell = read('../src/Shell.tsx'), app = read('../src/App.tsx'), server = read('../src/lib/server.ts')
const defs = read('../src/reports/defs.tsx'), fs = read('../src/pages/FinancialStatements.tsx'), css = read('../src/styles.css')

test('a No access page shows no report Export or print header', () => {
  assert.match(shell, /const share = \(!pid \|\| screenOpen\(route\.module, pid\)\) && isReportPage\(route\.module, pid\) && \(route\.module === 'reports' \|\| shown\(route\.module\)\)\n/)
  assert.match(shell, /\{share && <ReportShare \/>\}/)
  assert.equal(shell.split('<ReportShare />').length, 2)
  assert.match(app, /&& \(route\.module === 'reports' \|\| shown\(route\.module\)\) && <ReportPrintHead \/>/)
})

test('the books load skips lists the role may not open, by the server\'s own checks', () => {
  const load = server.slice(server.indexOf('export async function loadServerData'), server.indexOf('d.company = { ...d.company'))
  // read as it is, kept and topped up (keptDocs), or with the older documents that were opened (withOlder)
  const askedOnlyWhen = (who: string, path: string) => new RegExp(`only\\(${who.replace(/\|/g, '\\|')}, \\(\\) => (?:api<[^\\n]*?'GET', |keptDocs<\\w+>\\(|withOlder<\\w+>\\('\\w+', )'${path.replace(/[?&/]/g, m => '\\' + m)}'[,)]`).test(load)
  const gated: [string, string][] = [
    ['fin', '/bank-accounts'], ['fin', '/account-groups'], ['fin', '/supplier-payments'], ['proc', '/purchase-returns'], ['fin', '/pdcs'],
    ['fin', '/vat-returns'], ['fin', '/bank-recs'], ['fin', '/recurring'], ['fin', '/amortizations'], ['fin', '/assets'],
    ['fin || hrv', '/expense-claims'], ['fin', '/budgets'], ['fin', '/bank-rules'], ['fin', '/bank-feed'], ['hrv', '/recruitment'],
    ['fin || proc', '/supplier-advances'], ['fin', '/customer-advances'], ['proc', '/landed-costs'], ['proc', '/landed-costs/receipts'],
    ['proc', '/goods-receipts'], ['fin', '/accounts'], ['sets', '/users'], ['sets', '/roles'], ['proc', '/purchase-orders?full=1'],
    ['fin', '/purchase-bills'], ['fin', '/contras'], ['fin', '/journals?sourceType=manual&limit=500'],
  ]
  for (const [who, path] of gated) assert.ok(askedOnlyWhen(who, path), `${path} is asked for only when ${who}`)
  const more: [string, string][] = [
    ['inv || sal || proc', '/item-categories'], ['sal || fin', '/pos'], ['sal || fin', '/report-data/sales'], ['fin || sal', '/customer-receipts'],
    ['sal || fin', '/salesmen'], ['sal || fin', '/salesman-targets'], ['crm || sal', '/deals'], ['sal || fin', '/price-lists'],
    ['fin || sal || proc', '/payment-terms'], ['sal || crm', '/enquiries'], ['crm', '/campaigns'], ['crm', '/contacts'],
    ['crm', '/lead-routing'], ['inv', '/stock-cost-adjustments'], ['sal || fin', '/sales-invoices'],
    ['sal || fin', '/sales-orders?full=1'], ['inv', '/transfers?full=1'], ['inv', '/adjustments'], ['sal || fin', '/quotations?full=1'], ['sal || fin', '/credit-notes'],
  ]
  for (const [who, path] of more) assert.ok(askedOnlyWhen(who, path), `${path} is asked for only when ${who}`)
  assert.match(load, /only\(crm, \(\) => keptRows<SLead>\('\/leads', changes/)
  assert.match(load, /only\(crm, \(\) => keptRows<SActivity>\('\/activities', changes/)
  assert.match(load, /only\(inv, \(\) => keptAs\('items', changes, readItems\), null\)/)
  assert.match(load, /only\(inv, \(\) => keptAs\('moves', changes, readMoves\), null\)/)
  assert.match(load, /only\(may\('crm'\) \|\| may\('sales'\), \(\) => all<SParty>\('\/customers\?active=all', api, PAGE\), \[\]\)/)
  assert.match(load, /only\(may\('crm'\) \|\| may\('procurement'\), \(\) => all<SParty>\('\/suppliers\?active=all', api, PAGE\), \[\]\)/)
  assert.match(load, /gl: only\(fin, \(\) => keptAs\('gl', changes, readGl\), null\)/)
  // 24 Dec: a light first read (Workflow Studio, My Tasks) asks for still less, never for more
  assert.match(load, /const has = \(m: string\) => !light && may\(m\)/)
  assert.match(load, /const fin = has\('finance'\), proc = has\('procurement'\), sets = may\('settings'\), hrv = has\('hr'\)/)
  assert.match(load, /const inv = has\('inventory'\), sal = has\('sales'\), crm = has\('crm'\)/)
  // lists every role may open are still asked for as before
  for (const path of ['/lists', '/list-values', '/uom-compounds', '/company', '/uoms', '/fx-rates']) assert.ok(new RegExp(`safe\\(api<[^\\n]*?'GET', '${path.replace(/\//g, '\\/')}'\\)`).test(load), path)
})

test('Low Stock shows Purchase only to a role that may create purchase orders', () => {
  assert.ok(!defs.includes('disabled={!canP}'))
  assert.match(defs, /\{canP && <button className="btn btn-sm" data-testid=\{`low-purchase-/)
})

test('HR & Payroll gets its own phone tabs; roles that see stock keep theirs', () => {
  const bar = shell.slice(shell.indexOf('export function MobileBar'), shell.indexOf('export function useMedia'))
  assert.match(bar, /!shown\('inventory'\) && shown\('hr'\)/)
  for (const id of ['employees', 'leave', 'claims']) assert.ok(bar.includes(`id: '${id}'`) && bar.includes(`hrPage('${id}')`), id)
  for (const id of ['home', 'stock', 'scan', 'transfers', 'menu']) assert.ok(bar.includes(`id: '${id}'`), id)
  setLang('ar'); assert.equal(t('Employees'), 'الموظفون'); assert.equal(t('Leave'), 'الإجازات'); assert.equal(t('Claims'), 'المطالبات'); setLang('en')
})

test('statement tabs on a phone: smaller, chosen one in view, edge fades while more lie beyond', () => {
  const r14 = css.slice(css.indexOf('round 14 (15 Dec role review): on a phone the statement tabs'))
  assert.match(r14, /\.fs-tabs button \{ padding: 7px 12px; font-size: 14px;/)
  assert.match(r14, /\.fs-tabs\.more-after \{/)
  assert.match(r14, /\[dir="rtl"\] \.fs-tabs\.more-after/)
  assert.match(fs, /scrollIntoView\?\.\(\{ block: 'nearest', inline: 'center' \}\)/)
  assert.match(fs, /className=\{moreAfter \? 'fs-tabs more-after' : 'fs-tabs'\}/)
})
