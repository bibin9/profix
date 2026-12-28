/* 28 Dec: the question box in Help, the FAQ and the ? of every form, and "these needs to updated whenever any new changes":
   these tests fail when a new screen, form, document or button goes out without its help, so the help is never behind the app.
   (A new kind of panel without help does not even compile: lib/help/formHelp.ts.) */
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { MODULES } from '../src/lib/store'
import { AR, setLang, t } from '../src/lib/i18n'
import { TRANSACTIONS } from '../src/lib/transactions'
import { SCREEN_HELP } from '../src/lib/help/screens'
import { SERVER_MASTER_HELP } from '../src/lib/help/dec22'
import { WORKFLOWS } from '../src/lib/help/workflows'
import { FAQ } from '../src/lib/help/faq'
import { FORM_HELP, formHelpOf, helpAt, listHelpAt, stepsOn } from '../src/lib/help/formHelp'
import { ask, buildAsk, faqClicks, faqsFor } from '../src/lib/help/ask'

const HOWTO = { ...SERVER_MASTER_HELP, ...SCREEN_HELP }
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [])
const label = (k: string) => { const [m, p] = k.split(':'); return MODULES.find(x => x.id === m)?.pages.find(x => x.id === p)?.label ?? p! }
const index = (tr?: (s: string) => string) => buildAsk({ label, on: () => true, flowOn: () => true, tr })
const ix = index()
after(() => setLang('en'))

test('every FAQ says where its steps are, and they are there', () => {
  assert.equal(new Set(FAQ.map(f => f.id)).size, FAQ.length, 'two questions share an id')
  for (const f of FAQ) {
    const at = faqClicks(f)
    assert.ok(f.from || f.screen, `${f.id}: no steps and no screen`)
    if (f.from) assert.ok(at.clicks?.length, `${f.id}: no steps at ${f.from}. Was that help renamed?`)
    if (!f.any) assert.ok(at.screen && SCREEN_HELP[at.screen], `${f.id}: no such screen ${at.screen}`)
  }
})

test('the ? of every form and document opens help that exists, on the right steps', () => {
  const versions = [{}, { type: 'suppliers' }, { side: 'supplier' }, { side: 'po' }, { purpose: 'Damage' }, { compound: true }, { direction: 'out' }, { for: 'prn' }, { for: 'grn' }, { mode: 'invoice' }, { of: { type: 'items' } }]
  for (const kind of Object.keys(FORM_HELP)) for (const v of versions) {
    const { key, first } = formHelpOf({ kind, ...v })!
    if (key.startsWith('flow:')) { assert.ok(WORKFLOWS.some(w => w.id === key.slice(5)), `${kind} → ${key}`); continue }
    assert.ok(HOWTO[key], `${kind} → ${key}`)
    if (first) assert.ok(stepsOn(key, first) ?? HOWTO[key]!.steps.some(s => s.title === first), `${kind} → ${key}#${first}`)
  }
  assert.equal(formHelpOf(null), null)
  assert.equal(formHelpOf({ kind: 'no-such-panel' }), null)
})

test('every popup that creates something has its ?', () => {
  const pop = files('src').flatMap(f => readFileSync(f, 'utf8').split('\n').map((l, i) => [`${f}:${i + 1}`, l] as const)).filter(([, l]) => l.includes('<Modal '))
  assert.ok(pop.length > 60)
  const without = pop.filter(([, l]) => /title=.{0,60}?['"`(](New|Add) /.test(l) && !/New starting password/.test(l) && !/<Modal help=/.test(l)).map(([at]) => at)
  assert.deepEqual(without, [], 'give the popup help="<screen>#<steps>"')
  const lists = ['brand', 'customer_type', 'title', 'country', 'cost_centre', 'currency', 'landed_charge', 'warranty'].map(l => ['list', listHelpAt(l)] as const)
  for (const [at, help] of [...pop.flatMap(([a, l]) => [...l.matchAll(/help=(?:"([^"]+)"|\{crm \? '([^']+)' : '([^']+)'\})/g)].flatMap(m => m.slice(1).filter(Boolean).map(h => [a, h!] as const))), ...lists]) {
    const { key, first } = helpAt(help)
    assert.ok(HOWTO[key], `${at} → ${key}`)
    if (first) assert.ok(HOWTO[key]!.steps.some(x => x.title === first), `${at} → ${help}`)
  }
})

test('every document that can be made can be asked about', () => {
  for (const x of TRANSACTIONS.filter(d => d.create)) {
    const top = ask(ix, `how do I create a ${x.label.split('/')[0]}`).slice(0, 3)
    assert.ok(top.some(a => a.screen === `${x.module}:${x.page}`), `${x.label}: ${top.map(a => a.title).join(' | ') || 'no answer'}. Add a question to lib/help/faq.ts.`)
  }
})

test('questions in everyday words get the right answer', () => {
  const want: [string, string][] = [
    ['how do i return goods', 'faq:customer-return'], ['customer gave back 5 panels what to do', 'faq:customer-return'], ['send back goods to vendor', 'faq:supplier-return'],
    ['how to create new item', 'faq:new-item'], ['add vendor', 'faq:new-supplier'], ['create customer', 'faq:new-customer'], ['how to add warehouse', 'faq:new-warehouse'], ['how do i add a new brand', 'faq:new-brand'],
    ['i cant find my invoice', 'faq:missing-list'], ['where are my drafts', 'faq:find-draft'], ['why submit button is not showing', 'faq:no-button'], ['difference between save and submit', 'faq:save-submit'],
    ['how to make po', 'faq:new-po'], ['make invoice', 'faq:new-invoice'], ['convert quotation to order', 'faq:quote-to-order'], ['how can i pay a supplier', 'faq:pay-supplier'], ['customer paid', 'faq:receipt'],
    ['stock is wrong how to correct', 'faq:count'], ['transfer goods to sharjah', 'faq:transfer'], ['damaged goods', 'faq:damage'], ['who owes us money', 'faq:who-owes'],
    ['order on credit hold', 'faq:credit-hold'], ['delete invoice', 'faq:delete-doc'], ['change price after invoice posted', 'faq:wrong-posted'], ['customer paid by cheque dated next month', 'faq:cheque'],
    ['forgot password', 'faq:password'], ['make font bigger', 'faq:look'], ['upload logo', 'faq:logo'], ['multi currency invoice', 'faq:currency'], ['vat return', 'faq:vat'], ['bank charges entry', 'faq:bank-charges'],
    ['how to make delivery without order', 'faq:deliver-no-order'], ['what is GRN', 'word:GRN'], ['what is reorder level', 'word:Reorder level'], ['meaning of landed cost', 'word:Landed cost'],
    // typed in a hurry
    ['recieve goods from suplier', 'faq:receive'], ['how to creat qoutation', 'faq:new-quotation'], ['HOW DO I PAY A SUPPLIER???', 'faq:pay-supplier'],
  ]
  const wrong = want.map(([q, id]) => [q, id, ask(ix, q)[0]?.id] as const).filter(([, id, got]) => id !== got)
  assert.deepEqual(wrong, [])
})

test('what the help does not know is not answered with something else', () => {
  for (const q of ['weather in dubai', 'xyzzy nothing', 'asdf qwer', '', '???', 'how do i', '12345']) assert.deepEqual(ask(ix, q), [], q)
})

test('questions can be asked in Arabic, and every FAQ is in Arabic', () => {
  const missing = FAQ.flatMap(f => [f.q, f.a]).filter(s => !AR[s])
  assert.deepEqual(missing, [], 'add these to lib/i18n-help-ask.ts')
  setLang('ar')
  const ar = index(t)
  for (const [q, id] of [['كيف أنشئ أمر شراء', 'faq:new-po'], ['نسيت كلمة المرور', 'faq:password'], ['كيف ادفع لمورد', 'faq:pay-supplier'], ['how do I add a customer', 'faq:new-customer']] as const) assert.equal(ask(ar, q)[0]?.id, id, q)
  setLang('en')
})

test('the questions offered on a screen are about that screen, and only about screens the person opens', () => {
  assert.equal(faqsFor('procurement:orders', () => true)[0]!.id, 'new-po')
  assert.equal(faqsFor('sales:orders', () => true)[0]!.id, 'new-order')
  for (const k of Object.keys(SCREEN_HELP)) assert.ok(faqsFor(k, () => true).length > 0, k)
  assert.ok(faqsFor('sales:invoices', () => true).some(f => f.id === 'new-invoice'))
  for (const f of faqsFor('sales:orders', k => k.startsWith('sales:'), 50)) assert.ok(!faqClicks(f).screen || faqClicks(f).screen!.startsWith('sales:'), f.id)
})

test('every button the help tells people to click is in the app', () => {
  const src = files('src').filter(f => !f.startsWith('src/lib/help/') && !f.includes('i18n')).map(f => readFileSync(f, 'utf8')).join('\n')
  // said with where the button is, or a label made up as the page is drawn
  const known = ['Open next to', 'Change next to', 'Rename next to', 'Canvas next to', 'Set date to record', 'Send while it', 'Log call', 'Approve together']
  const says = [...Object.entries(SCREEN_HELP).flatMap(([k, h]) => h.steps.flatMap(s => s.clicks.map(c => [k, c.do] as const))), ...WORKFLOWS.flatMap(w => w.steps.flatMap(s => s.clicks.map(c => [w.id, c.do] as const))), ...FAQ.map(f => [f.id, f.a] as const)]
  const joins = /^(and|to|on|in|for|beside|or|the|when|if|at|a|then|under|with|as)$/
  const missing: string[] = []
  for (const [where, text] of says) for (const m of text.matchAll(/\b[Cc]licks? ([A-Z][A-Za-z]*(?: (?:[a-z]+|[A-Z][A-Za-z]*)){0,5})/g)) {
    const w = m[1]!.split(' ')
    const found = w.some((_, i) => { const n = w.length - i; return src.includes(w.slice(0, n).join(' ')) && (n > 1 || w.length === 1 || joins.test(w[1]!)) })
    if (!found && !known.some(k => m[1]!.startsWith(k))) missing.push(`${where}: "${m[1]}"`)
  }
  assert.deepEqual([...new Set(missing)], [], 'the help names a button the app does not have: correct the help')
})
