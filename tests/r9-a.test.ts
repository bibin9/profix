/* Round 9 (UAT retest as Owner): Arabic leftovers, plurals, the transfer history, the discard question and the
 * "Can't delete" note. Each test names the finding it covers. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AR, joinList, listComma, setLang, t, tf, tRole, tStatus } from '../src/lib/i18n'
import { apDueDetail, apDueTitle, attTitle, lowDetail, overdrawnDetail, overdueDetail, poDetail, transitDetail } from '../src/reports/home/attentionText'
import { lowItemsNote } from '../src/reports/charts/stockBranch'
import { historyMoney, historyStatus, statusWord } from '../src/lib/historyText'
import { discardNote } from '../src/lib/unsavedDrafts'
import { usedByCount, usedByLabel, usedBySep, usedByText } from '../src/lib/usedBy'
import { shortDate } from '../src/lib/util'

const read = (p: string) => readFileSync(p, 'utf8')
const FSI = '⁨', PDI = '⁩'
/** Arabic text without the bidi isolates, to compare the words. */
const plain = (s: string) => s.replace(/[⁦-⁩]/g, '')
function ar(fn: () => void) { setLang('ar'); try { fn() } finally { setLang('en') } }

// ---- 1a + 2: Home's Needs attention ----
test('1a: Needs attention reads as before in English, with the right singular and plural', () => {
  assert.equal(attTitle(1, 'overdue invoice', 'overdue invoices'), '1 overdue invoice')
  assert.equal(attTitle(3, 'transfer still in transit', 'transfers still in transit'), '3 transfers still in transit')
  assert.equal(overdueDetail('AED 5.00', 'OB-INV-2026-00002', 3), 'AED 5.00 past due. Oldest: OB-INV-2026-00002, 3 days.')
  assert.equal(overdueDetail('AED 5.00', 'OB-INV-2026-00002', 1), 'AED 5.00 past due. Oldest: OB-INV-2026-00002, 1 day.')
  assert.equal(transitDetail('TRF-2026-00003', 3), 'Oldest: TRF-2026-00003, 3 days.')
  assert.equal(poDetail(0), 'None is late.')
  assert.equal(poDetail(2), '2 past the expected date.')
  assert.equal(apDueTitle(2), '2 supplier bills due in 14 days')
  assert.equal(apDueDetail('AED 10.00'), 'AED 10.00 to pay.')
  assert.equal(overdrawnDetail(['1110 Bank AED -336.03', '1120 Cash AED -5.00']), '1110 Bank AED -336.03, 1120 Cash AED -5.00.')
  // 2: "1 items. Most short: C001." reads "1 item."
  assert.equal(lowDetail(1, 'C001'), '1 item. Most short: C001.')
  assert.equal(lowDetail(4, 'C001'), '4 items. Most short: C001.')
})

test('1a: Needs attention in Arabic: Arabic words, the count first and isolated, codes isolated, Arabic comma', () => {
  ar(() => {
    const title = attTitle(1, 'overdue invoice', 'overdue invoices')
    assert.equal(title, 'فاتورة متأخرة واحدة')
    const three = attTitle(3, 'transfer still in transit', 'transfers still in transit')
    assert.ok(three.startsWith(`${FSI}3${PDI} `), 'the count comes first, isolated') // not "تحويلات ... 3"
    assert.equal(plain(three), '3 تحويلات لا تزال في الطريق')
    for (const [one, many] of [['location below reorder level', 'locations below reorder level'], ['purchase order to receive', 'purchase orders to receive'],
      ['sales order to deliver', 'sales orders to deliver'], ['bank or cash account below zero', 'bank and cash accounts below zero'], ['order on credit hold', 'orders on credit hold'],
      ['approval waiting for you', 'approvals waiting for you'], ['document expiring', 'documents expiring'], ['leave request to review', 'leave requests to review']]) {
      for (const n of [1, 2, 5, 12]) assert.doesNotMatch(attTitle(n, one, many), /[a-z]/i, `${n} ${one}`)
    }
    const od = overdueDetail('AED 5.00', 'OB-INV-2026-00002', 3)
    assert.ok(od.includes(`${FSI}OB-INV-2026-00002${PDI}`) && od.includes(`${FSI}AED 5.00${PDI}`))
    assert.equal(plain(od), 'AED 5.00 متأخرة السداد. الأقدم: OB-INV-2026-00002، منذ 3 أيام.')
    assert.equal(plain(transitDetail('TRF-2026-00003', 3)), 'الأقدم: TRF-2026-00003، منذ 3 أيام.')
    assert.equal(plain(lowDetail(1, 'C001')), 'صنف واحد. الأكثر عجزًا: C001.')
    assert.equal(poDetail(0), 'لا يوجد متأخر.')
    assert.equal(t('Confirmed and not yet delivered in full.'), 'مؤكدة ولم تُسلَّم بالكامل بعد.')
    assert.doesNotMatch(plain(poDetail(2)), /past/)
    assert.doesNotMatch(plain(apDueTitle(2)), /[a-z]/i)
    assert.ok(overdrawnDetail(['1110 Bank', '1120 Cash']).includes('، '), 'the Arabic comma')
  })
})

test('1a: the Needs attention card is built from these sentences and worked out again when the language changes', () => {
  const src = read('src/reports/home/HomeDash.tsx')
  const att = src.slice(src.indexOf('function AttentionW'), src.indexOf('/** The readable table behind a chart.'))
  assert.match(att, /attTitle\(late\.length, 'overdue invoice', 'overdue invoices'\)/)
  assert.match(att, /lowDetail\(/)
  assert.match(att, /const lang = getLang\(\)/)
  assert.match(att, /seeSales, can, lang\]\)/)
  // no count is glued in front of translated words any more ("overdue invoice 1" in right to left)
  assert.doesNotMatch(att, /title: `\$\{/)
  assert.doesNotMatch(att, /\.join\(', '\)/)
})

// ---- 1b: Report library subtitle ----
test('1b: the Report library subtitle has its Arabic and goes through t()', () => {
  const what = 'Every report, grouped by the business question it answers. Star the ones you use; recently opened reports are kept on the right.'
  assert.ok(read('src/reports/mis/ReportHub.tsx').includes(`what="${what}"`))
  assert.match(read('src/reports/mis/ui.tsx'), /typeof what === 'string' \? t\(what\)/)
  ar(() => assert.notEqual(t(what), what))
})

// ---- 1c: the stepper's "this one" ----
test('1c: "this one" in the document stepper is written by the shared stepper and translated, not CSS text', () => {
  const ui = read('src/components/ui.tsx')
  assert.match(ui, /s\.here && <span className="ds-this">\{' · '\}\{t\('this one'\)\}<\/span>/)
  const css = read('src/styles.css')
  assert.doesNotMatch(css, /content: ' · this one'/)
  assert.match(css, /\.doc-steps \.ds-here \.ds-text b \.ds-this \{/)
  ar(() => assert.equal(t('this one'), 'هذا المستند'))
})

// ---- 1d: role names ----
test('1d: role names read in Arabic on the header button and in the history; the stored name is unchanged', () => {
  assert.equal(tRole('Owner'), 'Owner')
  ar(() => {
    assert.equal(tRole('Owner'), 'المالك')
    assert.equal(tRole('Finance Manager'), 'مدير المالية')
    assert.equal(tRole('Sales'), 'المبيعات')
    assert.equal(tRole('Night shift lead'), 'Night shift lead') // a role the company named itself stays as typed
    assert.equal(tRole(undefined), '')
  })
  assert.match(read('src/Shell.tsx'), /<span>\{tRole\(role\.name\)\}<\/span>/)
  const hist = read('src/components/Approvals.tsx')
  assert.match(hist, /\(\{tRole\(r\.roleName\)\}\)/)
  assert.match(hist, /\(\{tRole\(idx\.data\.roles\.find\(x => x\.id === r\.roleId\)\?\.name\)\}\)/)
  assert.match(read('src/reports/dashBits.tsx'), /hello-role">\{tRole\(role\.name\)\}/)
})

// ---- 1e: week names on the stock movement trend ----
test('1e: the stock movement trend names its weeks with the app\'s Arabic dates, worked out again on a language change', () => {
  assert.equal(shortDate('2026-09-22'), '22 Sep')
  ar(() => assert.equal(shortDate('2026-09-22'), '22 سبتمبر'))
  const src = read('src/reports/Overview.tsx')
  assert.match(src, /name: shortDate\(addDays\(start, i \* 7\)\)/)
  assert.match(src, /\[idx, prefs\.branch, prefs\.warehouse, t, weeks, lang\]/)
})

// ---- 1f: the Arabic comma and "and" in lists ----
test('1f: lists in a sentence use the comma and "and" of the reader\'s language', () => {
  assert.equal(listComma(), ', ')
  assert.equal(joinList(['a']), 'a')
  assert.equal(joinList(['a', 'b', 'c']), 'a, b and c')
  ar(() => {
    assert.equal(listComma(), '، ')
    assert.equal(joinList(['أ', 'ب', 'ج']), 'أ، ب وج')
  })
})

// ---- 2: the stock by branch note ----
test('2: the stock by branch note counts items in the singular and plural, in English and Arabic', () => {
  assert.equal(lowItemsNote(1), '1 item below reorder level, counted once in each branch')
  assert.equal(lowItemsNote(5), '5 items below reorder level, counted once in each branch')
  ar(() => {
    assert.equal(plain(lowItemsNote(1)), 'صنف واحد تحت حد إعادة الطلب، يُحسب الصنف مرة في كل فرع')
    assert.equal(plain(lowItemsNote(5)), '5 أصناف تحت حد إعادة الطلب، يُحسب الصنف مرة في كل فرع')
  })
  assert.match(read('src/reports/charts/StockBranchChart.tsx'), /: lowItemsNote\(rows\.reduce\(\(s, r\) => s \+ r\.lowItems, 0\)\)/)
})

// ---- 3: the transfer history ----
test('3: a transfer\'s history uses its badge\'s status words and shows its value as money', () => {
  assert.equal(historyStatus('transfer', 'partly_received'), 'Partially received')
  assert.equal(historyStatus('transfer', 'dispatched'), 'In transit')
  assert.equal(historyStatus('transfer', 'received'), 'Received')
  assert.equal(historyStatus('transfer', 'draft'), 'Draft')
  // other documents as before (round 8)
  assert.equal(historyStatus('purchase_order', 'partly_received'), 'Partly received')
  assert.equal(historyStatus(undefined, 'open'), 'Open')
  assert.equal(statusWord('partly_received'), 'Partly received')
  ar(() => {
    assert.equal(historyStatus('transfer', 'partly_received'), tStatus('Partially Received'))
    assert.equal(historyStatus('transfer', 'dispatched'), tStatus('In Transit'))
  })
  assert.equal(historyMoney('transfer', 'value', '24.35'), 'AED 24.35')
  assert.equal(historyMoney('transfer', 'value', '1200'), 'AED 1,200.00')
  assert.equal(historyMoney('transfer', 'status', 'dispatched'), 'dispatched')
  assert.equal(historyMoney('sales_invoice', 'value', '24.35'), '24.35', 'only the fields named as money change')
  assert.equal(historyMoney(undefined, 'value', '24.35'), '24.35')
  const src = read('src/components/Approvals.tsx')
  assert.match(src, /const dk = r\.fromDoc\?\.kind \?\? kind/)
  assert.match(src, /historyMoney\(dk, k, v0\)/)
  assert.match(src, /historyStatus\(dk, v\)/)
})

// ---- 4: the discard question ----
test('4: the discard question says "Press Esc again" only when Esc opened it; both buttons stay', () => {
  assert.match(discardNote(true), /Press Esc again to discard\./)
  assert.doesNotMatch(discardNote(false), /Esc/)
  assert.match(discardNote(false), /Choose Discard to close it, or Keep editing to go back to it\./)
  ar(() => { for (const v of [true, false]) assert.notEqual(t(discardNote(v)), discardNote(v)) })
  const ui = read('src/components/ui.tsx')
  assert.match(ui, /\{t\(discardNote\(askEsc\)\)\}/)
  assert.match(ui, /viaEsc\.current = true; closeDrawer\(\)/)
  assert.match(ui, /data-testid="discard-keep" autoFocus>Keep editing<\/Btn>/)
  assert.match(ui, /data-testid="discard-yes">Discard<\/Btn>/)
})

// ---- 5: the "Can't delete" note ----
test('5: the records that block a delete read as one sentence, with counts in words and "and" before the last', () => {
  const inv = { label: 'Sales invoice', no: 'INV-2026-00013' }, dn = { label: 'Delivery note', no: 'DN-2026-00013' }
  assert.equal(usedByText([inv, dn]), 'sales invoice INV-2026-00013 and delivery note DN-2026-00013')
  assert.equal(usedByText([{ label: 'Customer receipt', no: '1 record', count: 1 }]), '1 customer receipt')
  assert.equal(usedByCount({ label: 'Customer receipt', no: '3 records', count: 3 }), '3 customer receipts')
  assert.equal(usedByCount({ label: 'Stock movement', no: '2 lines', count: 2 }), '2 stock movement lines')
  assert.equal(usedByCount({ label: 'Stock on hand', no: '1 record', count: 1 }), '1 stock on hand record')
  assert.equal(usedByCount({ label: 'Stock batch', no: '2 records', count: 2 }), '2 stock batches')
  assert.equal(usedByCount(inv), null)
  assert.equal(usedByText([inv, { label: 'Customer receipt', no: '1 record', count: 1 }]), 'sales invoice INV-2026-00013 and 1 customer receipt')
  assert.equal(usedByLabel('Sales invoice'), 'sales invoice')
  assert.deepEqual([0, 1, 2].map(i => usedBySep(i, 3)), ['', ', ', ' and '])
  assert.deepEqual([0, 1].map(i => usedBySep(i, 2, 3)), ['', ', '], 'with "and N more" after, commas only')
  ar(() => {
    assert.equal(usedByText([inv, dn]), `${t('Sales invoice')} INV-2026-00013 و${t('Delivery note')} DN-2026-00013`)
    assert.equal(plain(usedByCount({ label: 'Customer receipt', no: '1 record', count: 1 })!), `${t('Customer receipt')} (سجل واحد)`)
    assert.equal(usedBySep(1, 3), '، ')
    assert.equal(usedBySep(2, 3), ' و')
  })
  const src = read('src/components/DeleteRecord.tsx')
  assert.match(src, /\{usedBySep\(i, shown\.length, more\)\}\{usedByCount\(b\) \?\?/)
  assert.doesNotMatch(src, /\{i \? ', ' : ''\}/)
  assert.match(src, /and \{n\} more/) // round 6 kept
})

test('every new English string has its Arabic', () => {
  for (const k of ['{amount} past due. Oldest: {no}, {days}.', 'Oldest: {no}, {days}.', '{items}. Most short: {sku}.', '{amount} to pay.', '{n} past the expected date.',
    '{items} below reorder level, counted once in each branch', 'this one', discardNote(true), discardNote(false)]) assert.ok(AR[k], k)
  ar(() => assert.ok(!/[a-z]{3}/i.test(plain(tf('{n} past the expected date.', { n: 2 })))))
})
