/* Round 9 (UAT retest as the Owner, server mode), helper B:
 * 1. a party phone shows with its calling code everywhere, as the 360 view shows it (display only);
 * 2. while a form saves, every footer step waits and the pressed one says Saving… (new sales order, new transfer, purchase order);
 * 3. the sales order's primary footer step is the stepper's next step (invoice delivered goods before delivering the rest);
 * 4. Home's "transfers still in transit" counts every transfer with quantity on the way, a partly received one too, oldest first;
 * 5. the purchase order form takes stock items only, as the server does, and says why before the save. */
import { transitDetail } from '../src/reports/home/attentionText'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { phoneShown } from '../src/lib/phone'
import { busyLabel } from '../src/lib/busy'
import { soPrimaryStep } from '../src/lib/docFacts'
import { transitAttention } from '../src/reports/home/data'
import { transferable } from '../src/lib/itemChecks'
import { setLang, t, tf } from '../src/lib/i18n'

const read = (p: string) => readFileSync(p, 'utf8')
const docs = read('src/drawers/Docs.tsx')
/** The source of one exported function of Docs.tsx, up to the next exported function. */
const fn = (name: string) => { const at = docs.indexOf(`export function ${name}(`); assert.ok(at >= 0, name); const end = docs.indexOf('\nexport function ', at + 10); return docs.slice(at, end < 0 ? undefined : end) }

/* ---------- 1. phone with its calling code ---------- */
test('1: the phone reads as the 360 view shows it: calling code, a space, the number; a number without a code is unchanged', () => {
  assert.equal(phoneShown('507770081', '+971'), '+971 507770081')
  assert.equal(phoneShown('0507770081', '+971'), '+971 507770081', 'the trunk 0 is not shown after a code')
  assert.equal(phoneShown('+971 4 555 0100', undefined), '+971 4 555 0100', 'a number kept without a code is shown as kept')
  assert.equal(phoneShown('', '+971'), '')
})

test('1: the customer and supplier lists, the order side card, the new order card, the record preview and the prints use the same formatter', () => {
  const lists = read('src/pages/Modules.tsx')
  const phoneCols = [...lists.matchAll(/\{ key: 'phone', label: 'Phone'[^}]*\}/g)].map(m => m[0])
  assert.equal(phoneCols.length, 2, 'customers and suppliers')
  for (const c of phoneCols) assert.match(c, /render: \(r: Row\) => phoneShown\(r\.phone, r\.phoneCode\), value: \(r: Row\) => phoneShown\(r\.phone, r\.phoneCode\)/)
  assert.match(docs, /<Ltr testid="party-phone">\{phoneShown\(p\.phone, p\.phoneCode\)\}<\/Ltr>/, 'the Customer / Supplier side card of every document panel')
  // 28 Dec: the card is one component for customers and suppliers, on every document
  assert.match(docs, /data-testid="so-cust-card">[\s\S]{0,80}<PartyLines p=\{cust\} \/>/, 'the customer card on a new order')
  assert.match(read('src/drawers/PartyDetails.tsx'), /<Ltr testid="party-card-phone">\{phoneShown\(p\.phone, p\.phoneCode\)\}<\/Ltr>/, 'the card itself')
  const pv = read('src/lib/preview/records.ts')
  assert.equal((pv.match(/\{ label: 'Phone', value: v\(phoneShown\(p\.phone, p\.phoneCode\)\) \}/g) ?? []).length, 2, 'both phone rows of the record preview')
  assert.doesNotMatch(pv, /label: 'Phone', value: v\(p\.phone\)/)
  assert.doesNotMatch(read('src/lib/printDoc.ts'), /esc\((cust|party)\?\.phone\)/, 'printed documents too')
  assert.match(read('src/lib/purchasePrint.ts'), /phoneShown\(sup\.phone, sup\.phoneCode\)/)
  // the 360 view keeps the formatter it already used, and what is saved is unchanged
  assert.match(read('src/drawers/Profile.tsx'), /phoneShown\(p\.phone, p\.phoneCode\)/)
  assert.match(read('src/drawers/Masters.tsx'), /phone: nationalPhone\(f\.phone, f\.phoneCode\)/)
})

/* ---------- 2. footer steps wait while a save runs ---------- */
test('2: the pressed button reads Saving… for every footer save of these forms, Issue purchase order included', () => {
  for (const s of ['Confirm sales order', 'Confirm, deliver and invoice', 'Save and dispatch', 'Save draft', 'Issue purchase order', 'Save changes'])
    assert.equal(busyLabel(s), 'Saving…', s)
  assert.equal(busyLabel('Receive goods'), 'Working…', 'other steps keep their words')
})

test('2: a form footer (Actions) makes every step in it wait while a save runs, not only the main one', () => {
  const ui = read('src/components/ui.tsx'), common = read('src/drawers/common.tsx')
  assert.match(ui, /const foot = useContext\(FootSaving\)/)
  assert.match(ui, /const working = busy \|\| !!foot\?\.saving/)
  assert.match(ui, /const waiting = server && working && \(variant === 'primary' \|\| mine \|\| !!foot\)/)
  assert.match(ui, /const mine = !!\(server && working && isPressed\(token\)\)/, 'the pressed one shows the spinner and Saving…')
  assert.match(common, /export function Actions\(\{ children, saving = false \}[^\n]*<FootSaving\.Provider value=\{\{ saving \}\}><div className="drawer-actions">\{children\}<\/div><\/FootSaving\.Provider>/)
  // the three forms put their steps in that footer
  const so = fn('SONew'), tr = fn('TransferNew'), po = fn('PONew')
  assert.match(so, /footer=\{<Actions>[\s\S]*data-testid="so-save-invoice"/)
  // 22 Dec: on the server one Save (a draft first); the browser demo keeps its two
  assert.match(tr, /footer=\{server \? <Actions><Btn[^\n]*transfer-save-draft[^\n]*<\/Actions>\s*: <Actions><Btn[^\n]*transfer-save-dispatch[^\n]*transfer-save-draft/)
  // the purchase order's stock check before the save already counts as the save
  assert.match(po, /const \[checking, setChecking\] = useState\(false\)/)
  assert.match(po, /setChecking\(true\)\s*try \{ const c = await latest\(\);[^\n]*\} finally \{ setChecking\(false\) \}/)
  assert.match(po, /footer=\{<Actions saving=\{checking\}>/)
})

/* ---------- 3. the primary step is the stepper's next step ---------- */
test('3: delivered goods not invoiced: Invoice is primary, not "Deliver the rest"', () => {
  // partly delivered (1 of 2 out), nothing invoiced: the stepper says Invoice is next
  assert.equal(soPrimaryStep({ pendingDn: false, deliver: true, invoice: true, deliveredNotInvoiced: true }), 'invoice')
  // everything delivered is invoiced and more is left: deliver
  assert.equal(soPrimaryStep({ pendingDn: false, deliver: true, invoice: true, deliveredNotInvoiced: false }), 'deliver')
  assert.equal(soPrimaryStep({ pendingDn: false, deliver: true, invoice: false, deliveredNotInvoiced: false }), 'deliver')
  // nothing left to deliver: invoice
  assert.equal(soPrimaryStep({ pendingDn: false, deliver: false, invoice: true, deliveredNotInvoiced: true }), 'invoice')
  assert.equal(soPrimaryStep({ pendingDn: false, deliver: false, invoice: true, deliveredNotInvoiced: false }), 'invoice')
  // an invoice waiting for its delivery note stays first
  assert.equal(soPrimaryStep({ pendingDn: true, deliver: true, invoice: true, deliveredNotInvoiced: true }), 'pending-dn')
  // a step this user is not offered is never primary (the warehouse cannot invoice: delivering stays its step)
  assert.equal(soPrimaryStep({ pendingDn: false, deliver: true, invoice: false, deliveredNotInvoiced: true }), 'deliver')
  assert.equal(soPrimaryStep({ pendingDn: false, deliver: false, invoice: false, deliveredNotInvoiced: true }), undefined)
})

test('3: the sales order panel takes both buttons\' emphasis from that one step and keeps the other valid steps', () => {
  const v = fn('SOView')
  assert.match(v, /const primary = soPrimaryStep\(\{ pendingDn: pendingDn\.length > 0, deliver: !!flow && dnNext && dnOk, invoice: canInvoice && invInFoot, deliveredNotInvoiced: toInvoiceDelivered, \.\.\.\(so\.saleOrder \? \{ together: canDeliver, standard: saleStandard\(so\) \} : \{\}\) \}\)/)
  assert.match(v, /<Btn key="dn" variant=\{primary === 'deliver' \? 'primary' : undefined\}/)
  assert.match(v, /<Btn key="inv" perm=\{pp\(\['sales', 'post'\]\)\} variant=\{primary === 'invoice' \? 'primary' : undefined\}/)
  // the buttons themselves still show only while valid, as before
  assert.match(v, /flow && dnNext && dnOk && !partOn && <Btn key="dn"/)
  assert.match(v, /canInvoice && invInFoot && !partOn && <Btn key="inv"/)
  assert.match(v, /canDeliver && !partOn && <Btn key="del"/)
  // and the stepper's line names the invoice in that case
  assert.match(v, /toInvoiceDelivered \? tx\('Goods have gone out\. Next: invoice what was delivered\.'\)/)
})

/* ---------- 4. Home: transfers still in transit ---------- */
const row = (tid: string, no: string, days: number, received: number, outstanding: number) => ({ _tid: tid, transfer: no, days, received, outstanding, from: 'Dubai', to: 'Abu Dhabi' })
test('4: a partly received transfer (1 of 2 in, 1 on the way) and one dispatched today count; received ones do not; oldest first', () => {
  const rows = [
    row('t1', 'TR-0001', 5, 0, 3),
    row('t2', 'TR-0002', 0, 1, 1), // partly received, dispatched today
    row('t3', 'TR-0003', 9, 2, 0), row('t3', 'TR-0003', 9, 0, 4), // one line in, the other on the way
    row('t4', 'TR-0004', 2, 5, 0), // received in full: not in the list
    row('t5', 'TR-0005', 5, 0, 1),
  ]
  const out = transitAttention(rows)
  assert.deepEqual(out.map(x => x.row.transfer), ['TR-0003', 'TR-0001', 'TR-0005', 'TR-0002'])
  assert.deepEqual(out.map(x => x.partly), [true, false, false, true])
  assert.deepEqual(transitAttention([row('t4', 'TR-0004', 2, 5, 0)]), [])
})

test('4: Home uses it and no longer drops transfers dispatched today; the oldest line reads right for today', () => {
  const home = read('src/reports/home/HomeDash.tsx')
  assert.doesNotMatch(home, /r\.days >= 1/)
  assert.match(home, /const docs = transitAttention\(/)
  // combined with round 9 (a): the wording now comes from the shared Arabic-aware builder
  assert.match(home, /detail: transitDetail\(docs\[0\]\.row\.transfer, docs\[0\]\.row\.days\)/)
  assert.equal(transitDetail('TR-0001', 0), 'Oldest: TR-0001, dispatched today.')
  assert.equal(transitDetail('TR-0001', 3), 'Oldest: TR-0001, 3 days.')
  assert.match(home, /partly \? ` · \$\{tr\('partly received'\)\}` : ''/)
  setLang('ar')
  try { for (const s of ['dispatched today', 'partly received']) assert.notEqual(t(s), s, s) } finally { setLang('en') }
})

/* ---------- 5. purchase order: stock items only ---------- */
test('5: the server rule is unchanged: a purchase order line must be a stock item', () => {
  assert.match(read('server/src/stock.ts'), /if \(it\.kind !== 'stock'\) throw badRequest\(`\$\{sku\} is a \$\{it\.kind === 'service' \? 'service' : 'non-stock item'\} and does not move stock\.`\)/)
  // BR-98 (BRD v1.3): the order's lines are worked out in preparePOLines, which writePOLines and the change after receipt both use
  assert.match(read('server/src/routes/purchase.ts'), /async function preparePOLines[\s\S]{0,400}const it = await stockItem\(tx, p\.companyId, l\.sku\)/)
  assert.match(read('server/src/routes/purchase.ts'), /async function writePOLines[\s\S]{0,200}await preparePOLines\(/)
  assert.equal(transferable({ kind: 'service' }), false)
  assert.equal(transferable({ kind: 'nonstock' }), false)
  assert.equal(transferable({}), true)
})

test('5: the purchase order form leaves service lines out of the pickers with the reason, and holds Issue back for one on the form', () => {
  const po = fn('PONew')
  assert.match(po, /<LineEditor side="buy" withDisc=\{server\} pick=\{server \? transferable : undefined\} pickRefused=\{i => notOnPO\(i\.sku\)\}/)
  assert.match(po, /const badLines = server \? lines\.filter\(l => \{ const it = idx\.items\.get\(l\.sku\); return !!it && !transferable\(it\) \}\)\.map\(l => l\.sku\) : \[\]/)
  assert.match(po, /badLines\.includes\(sku\) && <span className="neg" role="status" data-testid=\{`po-nonstock-\$\{sku\}`\}>\{notOnPO\(sku\)\}<\/span>/)
  assert.match(po, /data-testid="po-nonstock-why">\{badWhy\}<\/span>\}\{!badWhy && <SaveNeeds needs=\{poNeeds\} \/>\}<Btn perm=\{\['procurement', 'create'\]\} variant="primary" disabled=\{badLines\.length > 0(?: \|\| belowReceived\.length > 0)? \|\| poNeeds\.some\(Boolean\)\} title=\{badWhy \|\| undefined\}/)
  assert.match(po, /const issue = async \(\) => \{\s*if \(badLines\.length(?: \|\| belowReceived\.length)?\) return/)
  // Find items shows such an item as not available with that reason (the picker's document rule)
  assert.match(read('src/drawers/common.tsx'), /allow=\{sku => \{[^\n]*pick && !pick\(it\) \? \(pickRefused\?\.\(it\)/)
  // sales documents are not changed: they take service lines
  assert.doesNotMatch(fn('SONew'), /pick=\{/)
})

test('5: the reasons read in Arabic, with the item codes kept apart', () => {
  const one = "{sku} is a service or non-stock item. A purchase order takes stock items only: put it on the supplier's bill."
  const all = "Remove {skus} to save this purchase order: it takes stock items only. Put services and non-stock items on the supplier's bill."
  assert.equal(tf(one, { sku: 'DLV-CHG' }), "DLV-CHG is a service or non-stock item. A purchase order takes stock items only: put it on the supplier's bill.")
  setLang('ar')
  try {
    assert.notEqual(t(one), one); assert.notEqual(t(all), all)
    assert.ok(tf(one, { sku: 'DLV-CHG' }).includes('⁨DLV-CHG⁩'))
    assert.ok(tf(all, { skus: 'DLV-CHG' }).includes('⁨DLV-CHG⁩'))
  } finally { setLang('en') }
})
