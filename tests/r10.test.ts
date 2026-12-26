/* Round 10 (UAT retest as the Owner, 14 Dec), checked without a screen:
 * 1. phones: "Can't delete. Why?" folds the reason also when the panel footer is open;
 * 2. number gaps: Insights' business-type share and top category come from the same profit facts as Profitability, the MIS
 *    target note names sales with no salesperson, the stock value names its rounding difference to Inventory (1300), and a
 *    transfer's value in transit is the value it left the sender with;
 * 3. Reset and Cancel wait while a save runs; the sales order list says Partly delivered as the panel does; Save and dispatch
 *    waits for a line; a fully billed goods receipt never reads "more to bill";
 * 4. Arabic: the Purchase transactions hub, the supplier invoice number in history, goods receipts as إيصال استلام, one and
 *    two units and locations, the Arabic comma, and one-line Needs attention chips on a wide screen;
 * 5. a UAE number kept without a calling code reads with +971. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang, t, tf, tCount, arAgree } from '../src/lib/i18n'
import { purchaseChain, type PurchaseFacts } from '../src/lib/chain'
import { transitLeft } from '../src/lib/moneyfigures'
import { phoneShown, uaeLocal } from '../src/lib/phone'
import { historyKey } from '../src/lib/historyText'
import { TRANSACTIONS, TX_GROUPS } from '../src/lib/transactions'

const read = (p: string) => readFileSync(p, 'utf8')
const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const inAr = <T>(f: () => T): T => { setLang('ar'); try { return f() } finally { setLang('en') } }
const strip = (s: string) => s.replace(/[⁦-⁩]/g, '')

/* ---------- 1. phone "Why?" ---------- */
test('1: on a phone the open footer folds the "Can\'t delete" reason until Why? is pressed', () => {
  const css = noComments(read('src/r9-look.css'))
  assert.match(css, /\.drawer-foot\.foot-open \.del-blocked:not\(\.del-why-open\) > :not\(\.del-why-btn\)[^{]*\{ display: none; \}/)
  // the rule it has to beat (styles.css) is more specific than the round 9 rule alone
  assert.match(read('src/styles.css'), /\.drawer-foot\.foot-open \.del-blocked \.small \{/)
})

/* ---------- 2. number gaps ---------- */
test('2a: Insights reads business type and top category from the profit facts, as Profitability does', () => {
  const src = read('src/reports/Insights.tsx')
  assert.match(src, /import \{ facts as profitFacts \} from '\.\/home\/data'/)
  assert.match(src, /filterLines\(profitFacts\(idx\), \{ from, to: t, branch \}\)/)
  assert.match(src, /pgroup\(pl, l => l\.businessType\)/)
  assert.match(src, /pgroup\(pl, l => l\.category\)\.filter\(r => r\.costedNet\)\.sort\(\(a, b\) => b\.gp - a\.gp\)\[0\]/)
  assert.doesNotMatch(src, /from '\.\.\/lib\/salesperf'/)
})
test('2b: Executive MIS names the sales with no salesperson beside the target, in Arabic too', () => {
  const src = read('src/reports/mis/ExecutiveMis.tsx')
  assert.match(src, /untagged = round2\(lines\.filter\(l => !ids\.has\(l\.salesmanId\)\)/)
  assert.match(src, /data-testid="exec-target-untagged"/)
  assert.equal(strip(inAr(() => tf('{amount} with no salesperson', { amount: 'AED 121.00' }))), 'AED 121.00 بدون مندوب مبيعات')
})
test('2c: stock valuation shows its rounding difference to Inventory (1300) only when nothing is filtered; 1 or more is shown as a real difference (round 15)', () => {
  const src = read('src/reports/defs.tsx')
  assert.match(src, /extra: inventoryRounding\(idx, f, rows\)/)
  // 26 Dec: Inventory (1300), and the accounts that items keep their stock on
  assert.match(src, /const b = balances\(idx, journalFor\(idx\), null, f\.asOf\)/)
  assert.match(src, /a\.code === ACC\.inventory \|\| a\.itemUse\?\.includes\('inventory'\)/)
  // round 15 (15 Dec brief): a gap of 1 or more is no longer hidden; it shows as a difference to check, not rounding
  assert.match(src, /Math\.abs\(d\) < 0\.005 \? null/)
  assert.match(src, /: Math\.abs\(d\) < 1 \? <p className="muted small" data-testid="stock-rounding">/)
  assert.match(src, /data-testid="stock-gl-diff"/)
  assert.ok(inAr(() => t('Difference to Inventory (1300): {amount}. This is more than rounding: check the postings to the inventory account.')).includes('1300'))
  assert.match(src, /\['branch', 'warehouse', 'category', 'brand', 'group', 'sku'\]\.every/)
  assert.ok(inAr(() => t('Rounding difference to Inventory (1300): {amount}')).includes('1300'))
})
test('2d: a transfer in transit is valued at what left the sender, less what came in', () => {
  const tr = { id: 'T1', dispatch: { date: '2026-12-10' }, lines: [{ qty: 2, received: 1 }] } as never
  const mv = [{ docId: 'T1', kind: 'TRANSFER_OUT' as const, qty: -2, unitCost: 34.25 }, { docId: 'T1', kind: 'TRANSFER_IN' as const, qty: 1, unitCost: 34.25 }]
  assert.equal(transitLeft(tr, mv, () => 99), 34.25)
  // posted values on the server win
  assert.equal(transitLeft({ ...(tr as object), value: { sent: 68.5, received: 34.25 } } as never, [], () => 99), 34.25)
  // nothing left to receive, a draft, and no posted value yet
  assert.equal(transitLeft({ id: 'T2', dispatch: { date: 'x' }, lines: [{ qty: 2, received: 2 }] } as never, mv, () => 99), 0)
  assert.equal(transitLeft({ id: 'T3', lines: [{ qty: 2, received: 0 }] } as never, mv, () => 99), 0)
  assert.equal(transitLeft({ id: 'T4', dispatch: { date: 'x' }, lines: [{ qty: 2, received: 0 }] } as never, [], () => 99), 99)
  assert.match(read('src/pages/Modules.tsx'), /transitValue: transitLeft\(t, idx\.data\.movements,/)
})

/* ---------- 3. buttons and statuses ---------- */
test('3a: Reset and Cancel are footer steps, so they wait while a save runs', () => {
  const ui = read('src/components/ui.tsx')
  assert.match(ui, /const foot = useContext\(FootSaving\)\n  return <FootSaving\.Provider value=\{foot \?\? \{ saving: false \}\}>/)
  assert.match(ui, /<FootSaving\.Provider value=\{\{ saving: false \}\}><Btn onClick=\{closeDrawer\} data-testid="master-cancel">/)
})
test('3b: the sales order list shows the same delivery status as the order panel', () => {
  const src = read('src/pages/Modules.tsx')
  assert.match(src, /const shownStatus = \(s: [^)]+\) => soPanelStatus\(s\.status, server \? s\.serverFlow : undefined\)\.status/)
  assert.match(src, /tab === 'All' \|\| shownStatus\(s\) === tab/)
  assert.match(src, /status: shownStatus\(s\),/)
})
test('3c: Save and dispatch waits until the transfer has a line with a quantity', () => {
  const src = read('src/drawers/Docs.tsx')
  assert.match(src, /const noLines = !lines\.some\(l => l\.sku && Number\(l\.qty\) > 0\)/)
  assert.match(src, /disabled=\{short\.length > 0 \|\| noLines\}/)
  assert.ok(inAr(() => t('Add at least one item with a quantity to dispatch.')) !== 'Add at least one item with a quantity to dispatch.')
})
const money = (n: number) => `AED ${n.toFixed(2)}`
const buy = (x: Partial<PurchaseFacts>): PurchaseFacts => ({ order: { no: 'PO-1' }, receipts: [], toReceive: false, bills: [], toBill: false, balance: 0, money, ...x })
test('3d: a fully billed goods receipt does not read "more to bill" while other units of its order are still to come', () => {
  const own = purchaseChain(buy({ receipts: ['GRN-1'], toReceive: true, bills: ['BILL-1'], toBill: false, balance: 0, paid: 26.25, ownReceipt: true }))
  assert.equal(own[2].sub, 'BILL-1'); assert.equal(own[2].state, 'done')
  assert.equal(own[3].sub, 'Paid')
  // the order's own panel still says what is left to bill
  const order = purchaseChain(buy({ receipts: ['GRN-1'], toReceive: true, bills: ['BILL-1'], toBill: true }))
  assert.match(order[2].sub ?? '', /more to bill/)
  const chain = read('src/drawers/Chain.tsx')
  assert.match(chain, /const toBill = ownGrn \? grn!\.lines\.some\(l => l\.toBill > 0\.0001\)/)
  assert.match(chain, /ownReceipt: ownGrn,/)
})

/* ---------- 4. Arabic ---------- */
test('4a: every group title, name and line of the transactions hub has its Arabic, and the hub shows it', () => {
  inAr(() => {
    for (const g of TX_GROUPS) assert.notEqual(t(`${g.label} transactions`), `${g.label} transactions`, g.label)
    for (const x of TRANSACTIONS) { assert.notEqual(t(x.label), x.label, x.label); assert.notEqual(t(x.blurb), x.blurb, x.blurb) }
  })
  const hub = read('src/pages/Trade.tsx')
  for (const s of ['<b>{t(x.label)}</b>', '{t(x.blurb)}', "t(`${title} transactions`)", "placeholder={t('Find a transaction')}"]) assert.ok(hub.includes(s), s)
})
test('4b: the purchase order history names the supplier invoice number, in Arabic too', () => {
  assert.equal(historyKey('supplierInvoiceNo'), 'Supplier invoice no.')
  assert.equal(inAr(() => t(historyKey('supplierInvoiceNo'))), 'رقم فاتورة المورّد')
})
test('4c: a goods receipt is إيصال استلام, never سند قبض', () => {
  assert.equal(strip(inAr(() => tCount(2, 'goods receipt', 'goods receipts'))), 'إيصالا استلام')
  assert.equal(inAr(() => t('goods receipt')), 'إيصال استلام')
  assert.match(read('src/pages/Modules.tsx'), /noun: \['goods receipt', 'goods receipts'\]/)
  assert.match(read('src/reports/mis/Profitability.tsx'), /\{ key: 'receipt', label: tGoods\('Receipt'\) \}/)
})
test('4d: one and two units and locations take the Arabic singular and dual', () => {
  const s = (n: string | number) => strip(inAr(() => tf('{n} units on the way', { n })))
  assert.equal(s(1), 'وحدة واحدة في الطريق')
  assert.equal(s(2), 'وحدتان في الطريق')
  assert.equal(s(3), '3 وحدات في الطريق')
  assert.equal(s(12), '12 وحدة في الطريق')
  assert.equal(s('2.5'), '2.5 وحدة في الطريق', 'a part quantity is left as written')
  assert.equal(strip(inAr(() => tf('{done} of {all} units', { done: 1, all: 2 }))), '1 من وحدتين')
  assert.equal(strip(inAr(() => tCount(1, 'location', 'locations'))), 'موقع واحد')
  assert.equal(strip(inAr(() => tCount(2, 'location', 'locations'))), 'موقعان')
  // English is unchanged
  assert.equal(tf('{n} units on the way', { n: 1 }), '1 units on the way')
  assert.equal(arAgree('{x} وحدة', {}), '{x} وحدة')
  assert.match(read('src/pages/Workspace.tsx'), /sub: tCount\(low\.length, 'location', 'locations'\)/)
})
test('4e: Arabic text uses the Arabic comma on Home card subtitles and in history lists', () => {
  const home = read('src/reports/home/HomeDash.tsx')
  assert.doesNotMatch(home, /meta=\{`[^`]*\}, \$\{/)
  assert.match(home, /\$\{tr\('Net sales and gross profit by month'\)\}\$\{listComma\(\)\}/)
  const hist = read('src/components/Approvals.tsx')
  assert.match(hist, /v\.map\(show\)\.join\(listComma\(\)\)/)
})
test('4f: on a wide screen a Needs attention chip stays on one line, with the full text in its tooltip', () => {
  const css = noComments(read('src/r10-look.css'))
  assert.match(css, /@media \(min-width: 761px\) \{\s*\.hd \.att-links \.att-link \{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/)
  assert.match(read('src/App.tsx'), /import '\.\/r9-look\.css'\nimport '\.\/r10-look\.css'/)
  // 20 Dec: a chip naming a customer (an overdue invoice) is marked att-link-full and wraps instead, so the name shows in full
  assert.match(read('src/reports/home/HomeDash.tsx'), /className=\{cx\('att-link', o\.full && 'att-link-full'\)\} title=\{o\.label\}/)
  assert.match(noComments(read('src/full-names.css')), /\.hd \.att-links \.att-link\.att-link-full \{[^}]*white-space: normal;/)
})

/* ---------- 5. +971 ---------- */
test('5: a UAE number kept without a calling code reads with +971; other numbers stay as kept', () => {
  assert.equal(phoneShown('050 777 0072', ''), '+971 50 777 0072')
  assert.equal(phoneShown('0507770072', undefined), '+971 507770072')
  assert.equal(phoneShown('04 555 0100', null), '+971 4 555 0100')
  assert.equal(phoneShown('+971 4 555 0100', undefined), '+971 4 555 0100')
  assert.equal(phoneShown('12345', ''), '12345')
  assert.equal(phoneShown('0044 20 7946 0000', ''), '0044 20 7946 0000')
  assert.equal(phoneShown('0507770081', '+966'), '+966 507770081', 'a number with its own code keeps it')
  assert.ok(uaeLocal('050-777-0072')); assert.ok(!uaeLocal('0507770')); assert.ok(!uaeLocal('00971501234567'))
})
