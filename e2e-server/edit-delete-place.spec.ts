import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { get, go, list, post, ready, shot, signIn, today, uniq } from './acceptance-helpers'

/* Client, 27 Dec: Edit always in the same place and the same colour, Delete the same; both on every entry screen while they are a
   valid step; and every large entry popup floats large over the page behind it (a small one, like a category, stays small). */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ timeout: 240_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), WH = 'WH-DXB-MAIN', day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 864e5).toISOString().slice(0, 10)
const LINE = [{ sku: 'LED-12', qty: '2', unitPrice: '40' }]
const PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const open = async (page: Page, spec: object) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}`); await ready(page); await expect(page.locator('.drawer-head').last()).toBeVisible() }
type Spot = { x: number; right: number; y: number; w: number; h: number; bg: string; ink: string; over: boolean }
const spot = (page: Page, which: 'edit' | 'del', box = '.drawer-head'): Promise<Spot> => {
  const b = page.locator(`${box} .ed-${which} .btn`).last()
  return expect(b).toBeVisible().then(() => b.evaluate(e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return { x: Math.round(r.left), right: Math.round(r.right), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), bg: s.backgroundColor, ink: s.color, over: e.scrollWidth > e.clientWidth + 1 } }))
}

/** One open record of each kind, each made by the role that enters it. */
async function records(page: Page) {
  const all: { name: string; spec: Record<string, string>; edit: boolean }[] = []
  const add = (name: string, spec: Record<string, string>, edit = true) => all.push({ name, spec, edit })
  await signIn(page, 'layla')
  const c = await post(page, '/customers', { name: `Placement Trading ${n}`, phone: '+971501112233', city: 'Dubai', creditDays: 0, creditLimit: '0' })
  const c0 = await post(page, '/customers', { name: `Placement Unused ${n}`, phone: '+971501112239', city: 'Dubai', creditDays: 0, creditLimit: '0' }); add('customer', { kind: 'party', type: 'customers', id: c0.id })
  const s = await post(page, '/suppliers', { name: `Placement Supply ${n}`, phone: '+971501112234', city: 'Dubai', creditDays: 0, creditLimit: '0' })
  const s0 = await post(page, '/suppliers', { name: `Placement Unused Supply ${n}`, phone: '+971501112238', city: 'Dubai', creditDays: 0, creditLimit: '0' }); add('supplier', { kind: 'party', type: 'suppliers', id: s0.id })
  const enq = await post(page, '/enquiries', { customerId: c.id, source: 'Email', subject: 'Lights', wh: WH, lines: LINE }); add('enquiry', { kind: 'enquiry', id: enq.id })
  const q = await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', wh: WH, lines: LINE }); add('quotation', { kind: 'quote', id: q.id })
  const so = await post(page, '/sales-orders', { customerId: c.id, wh: WH, lines: LINE }); add('sales-order', { kind: 'so', id: so.id })
  const po = await post(page, '/purchase-orders', { supplierId: s.id, wh: WH, lines: LINE }); add('purchase-order', { kind: 'po', id: po.id })
  const mr = await post(page, '/material-requests', { wh: WH, neededBy: day(3), purpose: 'Counter', lines: [{ sku: 'LED-12', qty: 1 }], draft: true }); add('material-request', { kind: 'mr', id: mr.id })
  const rfq = await post(page, '/rfqs', { wh: WH, supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 5 }], draft: true }); add('rfq', { kind: 'rfq', id: rfq.id })
  const tr = await post(page, '/transfers', { fromWh: WH, toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 3 }] }); add('transfer', { kind: 'transfer', id: tr.id })
  const deal = await post(page, '/deals', { title: 'Showroom lighting', customerId: c.id, expectedClose: day(9), wh: WH, branchId: 'BR-DXB', lines: LINE }); add('deal', { kind: 'deal', id: deal.id })
  const lead = await post(page, '/leads', { name: `Noura ${uniq()}`, phone: `+97150${uniq().slice(-7).padStart(7, '3')}`, source: 'Referral', branchId: 'BR-DXB' }); add('lead', { kind: 'lead', id: lead.id })
  const pr = await post(page, '/projects', { name: 'Fit-out', customerId: c.id, branchId: 'BR-DXB', start: day(-2), end: day(20), billing: 'time', rate: '100' }); add('project', { kind: 'project', id: pr.id })
  const sv = await post(page, '/service-calls', { customerId: c.id, issue: 'Flickers', priority: 'Low' }); add('service-call', { kind: 'service', id: sv.id })
  const fa = await post(page, '/assets', { name: `Forklift ${n}`, category: 'Equipment', account: '1500', branchId: 'BR-DXB', purchaseDate: day(-5), cost: '12600', salvage: '600', lifeMonths: 60 }); add('fixed-asset', { kind: 'asset', id: fa.id })
  return { all, c, so, po }
}

for (const [size, view] of [['desktop', DESK], ['phone', PHONE]] as const) test(`Edit and Delete stand in one place, in one colour, on every record (${size})`, async ({ page }) => {
  const { all, c } = await records(page); await page.setViewportSize(view)
  const edits: (Spot & { name: string })[] = [], dels: (Spot & { name: string })[] = []
  for (const r of all) {
    await open(page, r.spec); await expect(page.locator('.drawer-head .ed-del .btn').last(), `${r.name}: no Delete`).toBeVisible()
    if (r.edit) edits.push({ name: r.name, ...await spot(page, 'edit') }); dels.push({ name: r.name, ...await spot(page, 'del') })
    await shot(page, `${size}-${r.name}`)
    // nowhere else: no second Edit or Delete at the foot
    expect(await page.locator('.drawer-foot .btn-edit, .drawer-foot [data-testid=rec-delete]').count(), r.name).toBe(0)
    if (size === 'phone') expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), r.name).toBeLessThanOrEqual(0)
  }
  console.log(size, JSON.stringify([edits, dels].map(l => l.map(e => [e.name, e.x, e.right, e.y, e.w]))))
  for (const l of [edits, dels]) for (const e of l) {
    const a = l[0]!
    expect([e.name, e.right, e.bg, e.ink, e.over]).toEqual([e.name, a.right, a.bg, a.ink, false])
    expect(Math.abs(e.y - a.y), `${e.name} is ${e.y - a.y}px off`).toBeLessThanOrEqual(size === 'phone' ? 60 : 1)
    if (size === 'phone') { expect([e.name, e.x]).toEqual([e.name, a.x]); expect(e.h).toBeGreaterThanOrEqual(44) }
  }
  // a customer in use can't be deleted: no Delete, its reason at the foot, and Edit has not moved
  await open(page, { kind: 'party', type: 'customers', id: c.id }); await expect(page.getByTestId('rec-delete-blocked')).toBeAttached(); await expect(page.locator('.drawer-head .ed-del .btn')).toHaveCount(0)
  const still = await spot(page, 'edit'); expect([still.x, still.right]).toEqual([edits[0]!.x, edits[0]!.right]); await shot(page, `${size}-customer-in-use`)
  expect(edits[0]!.bg).not.toBe(dels[0]!.bg)
})

test('a large entry popup floats large over the page, and fills a phone; a small one stays small', async ({ page }) => {
  await signIn(page, 'layla')
  const { so, po } = await records(page)
  /** floats: 40px of the page behind stays in view each side on a computer; a phone, and a record's own screen, use every pixel */
  const large = async (sel: string, name: string, floats = true) => {
    for (const [size, view] of [['desktop', DESK], ['phone', PHONE]] as const) {
      await page.setViewportSize(view); const b = page.locator(sel).last(), rim = floats && size === 'desktop' ? [40, 28] : [0, 0]; await expect(b).toBeVisible()
      await expect.poll(async () => { const r = (await b.boundingBox())!; return [r.x, r.width].map(Math.round) }, { message: name }).toEqual([rim[0], view.width - 2 * rim[0]!])
      if (floats) expect(Math.round((await b.boundingBox())!.height), name).toBe(view.height - 2 * rim[1]!)
      await shot(page, `large-${size}-${name}`)
    }
    await page.setViewportSize(DESK)
  }
  await post(page, `/sales-orders/${so.id}/confirm`); await open(page, { kind: 'so', id: so.id }); 
  if (!await page.getByTestId('so-deposit').isVisible().catch(() => false)) await page.getByTestId('foot-more').click()
  await page.getByTestId('so-deposit').click(); await expect(page.getByTestId('order-adv-form')).toBeVisible(); await large('.drawer', 'collect-deposit')
  await page.getByTestId('order-adv-amount').fill('21'); await page.getByTestId('order-adv-bank').selectOption('1110'); await page.getByTestId('order-adv-save').click(); await expect(page.getByTestId('order-adv-form')).toHaveCount(0)
  await page.locator('[data-testid^=so-advance-] .link').first().click(); await expect(page.getByTestId('advance-print').or(page.locator('.drawer-head')).last()).toBeVisible(); await large('.drawer', 'deposit-record', false)
  // the full item form as a popup over an order: large, and the order keeps what was typed
  await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New (sales )?order/ }).first().click(); await page.getByTestId('so-customer').selectOption('__new__')
  const pop = page.locator('.drawer.drawer-quick').last(); await expect(pop).toBeVisible()
  await expect(page.locator('.drawer-quick-big')).toBeVisible(); await large('.drawer-quick-big', 'new-customer-over-order')
  await pop.getByTestId('drawer-close').click(); await expect(page.locator('.drawer-quick')).toHaveCount(0); await expect(page.getByTestId('so-customer')).toBeVisible()
  // popups on a page
  await go(page, '/#/settings/users'); await page.getByRole('button', { name: /Add user/ }).first().click(); await large('.modal', 'add-user')
  await go(page, '/#/inventory/categories'); await page.getByRole('button', { name: /New category/ }).first().click(); await expect(page.locator('.modal')).toBeVisible()
  expect((await page.locator('.modal').boundingBox())!.width, 'a category stays a small popup').toBeLessThan(600); await shot(page, 'small-new-category')
  expect(po.id).toBeTruthy()
})

test('a record on a page: Edit and Delete at the end of its card; gone when they are not the next step', async ({ page }) => {
  await signIn(page, 'aisha')
  const c = (await list(page, '/customers'))[0]!
  const e = await post(page, '/estimates', { customerId: c.id, title: `Villa ${n}`, trade: 'mep', branchId: 'BR-DXB' })
  await go(page, '/#/projects/estimates'); await page.getByRole('row', { name: new RegExp(e.no) }).first().locator('td').first().click()
  const ed = await spot(page, 'edit', '.est-detail'), del = await spot(page, 'del', '.est-detail'); expect(ed.right).toBeLessThan(del.x); expect(Math.abs(ed.y - del.y)).toBeLessThanOrEqual(1); await shot(page, 'card-desktop-estimate')
  await page.setViewportSize(PHONE); await spot(page, 'del', '.est-detail'); await page.locator('.est-detail').scrollIntoViewIfNeeded(); await shot(page, 'card-phone-estimate'); await page.setViewportSize(DESK)
  await page.locator('.est-detail [data-testid=rec-delete]').click(); await page.getByTestId('rec-delete-yes').click(); await expect(page.locator('.toast').last()).toContainText('deleted')
  expect((await get(page, '/estimates') as unknown as { id: string }[]).some(x => x.id === e.id)).toBe(false)
  // a service call: both while it is open; neither once resolved, and the reason is said at the foot
  const s = await post(page, '/service-calls', { customerId: c.id, issue: `Trips ${n}`, priority: 'Low' })
  await open(page, { kind: 'service', id: s.id }); await spot(page, 'edit'); await spot(page, 'del')
  await post(page, `/service-calls/${s.id}/resolve`, { resolution: 'Reset', charge: 0 })
  await open(page, { kind: 'service', id: s.id }); await expect(page.getByTestId('rec-delete-why')).toContainText('The work was done'); await expect(page.locator('.drawer-head .ed-slots .btn')).toHaveCount(0); await shot(page, 'service-resolved-no-edit-no-delete')
  // Finance may read it and is offered neither
  const s2 = await post(page, '/service-calls', { customerId: c.id, issue: `Hums ${n}`, priority: 'Low' })
  await signIn(page, 'arjun'); await open(page, { kind: 'service', id: s2.id }); await page.waitForTimeout(800); await expect(page.locator('.drawer-head .ed-slots .btn')).toHaveCount(0); await shot(page, 'service-finance-neither')
})

test('the same place in Arabic, in the dark and Classic looks and on a tablet; the store and HR too', async ({ page }) => {
  const { all, so } = await records(page); const three = all.filter(r => ['sales-order', 'transfer', 'project', 'customer'].includes(r.name))
  const prefs = (v: object) => page.evaluate(x => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...x })), v)
  await post(page, `/sales-orders/${so.id}/confirm`).catch(() => null)
  for (const [name, view, pref] of [['arabic-dark', DESK, { lang: 'ar', dark: true }], ['arabic-phone', PHONE, { lang: 'ar', dark: false }], ['classic', DESK, { lang: 'en', dark: false, theme: 'classic' }], ['tablet', { width: 820, height: 1180 }, { lang: 'en', dark: false }], ['tablet-wide', { width: 1180, height: 820 }, { lang: 'en' }], ['largest-text', DESK, { lang: 'en', theme: 'teal', textSize: 'larger' }], ['largest-text-phone', PHONE, { lang: 'en', textSize: 'larger' }]] as const) {
    await page.setViewportSize(view); await prefs(pref); const seen: Spot[] = []
    for (const r of three.filter(x => x.name !== 'sales-order')) {
      await open(page, r.spec); const e = await spot(page, 'edit'), d = await spot(page, 'del'); await shot(page, `look-${name}-${r.name}`)
      expect([name, r.name, e.over, d.over]).toEqual([name, r.name, false, false])
      if (name.startsWith('arabic')) expect(d.right, 'Delete is at the end of the line, which is the left in Arabic').toBeLessThanOrEqual(e.x); else expect(e.right).toBeLessThanOrEqual(d.x)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} ${r.name}`).toBeLessThanOrEqual(0)
      seen.push(e)
    }
    for (const e of seen) expect([e.x, e.right, e.bg]).toEqual([seen[0]!.x, seen[0]!.right, seen[0]!.bg])
    await go(page, '/#/settings/users'); await page.getByRole('button', { name: /^(Add user|إضافة مستخدم)/ }).first().click(); await expect(page.locator('.modal-entry')).toBeVisible(); await shot(page, `look-${name}-popup`)
    expect(await page.locator('.modal-entry').evaluate(m => m.scrollWidth - m.clientWidth), name).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize(DESK); await prefs({ lang: 'en', dark: false, theme: 'teal' })
  // the store (Sharjah) opens a transfer on its way to it; HR opens a person
  await signIn(page, 'yousuf'); await open(page, all.find(r => r.name === 'transfer')!.spec); await page.waitForTimeout(600); await shot(page, 'role-yousuf-transfer')
  await signIn(page, 'mariam'); await go(page, '/#/hr/employees'); await page.locator('table tbody tr').first().locator('td').first().click(); await page.waitForTimeout(800); await shot(page, 'role-mariam-employee')
})

/* 28 Dec: the four differences found when every document was measured: a draft and a delivery note stood 36px to the side, some
   posted documents had neither button and said nothing, a submitted claim had no Edit and said nothing, and orders said "Edit order". */
test('28 Dec: drafts and delivery notes keep the same place; what has no Edit or Delete says why; orders say Edit', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await post(page, '/customers', { name: `Same Place ${n}`, phone: '+971501112244', city: 'Dubai', creditDays: 30, creditLimit: '90000' })
  const s = await post(page, '/suppliers', { name: `Same Place Supply ${n}`, phone: '+971501112245', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  const same = async (name: string, size: string, want: Spot[]) => {
    const e = await spot(page, 'edit'), d = await spot(page, 'del'); await shot(page, `same-${size}-${name}`)
    expect([name, e.x, e.right, e.bg, d.x, d.right]).toEqual([name, want[0]!.x, want[0]!.right, want[0]!.bg, want[1]!.x, want[1]!.right])
  }
  const draftOf = async (docType: string, path: string, payload: object, text: string) => (await post(page, '/posting-drafts', { docType, path, payload, form: {}, summary: { party: c.name, amount: '42', date: today(), text } })).draft as Record<string, string>
  const so = await post(page, '/sales-orders', { customerId: c.id, wh: WH, lines: LINE }), po = await post(page, '/purchase-orders', { supplierId: s.id, wh: WH, lines: LINE })
  const dn = await post(page, '/delivery-notes', { customerId: c.id, wh: WH, date: today(), lines: LINE })
  const inv = await draftOf('invoice', '/sales-invoices', { customerId: c.id, wh: WH, date: today(), deliver: true, lines: LINE }, 'Lights')
  for (const [size, view] of [['desktop', DESK], ['tablet', { width: 820, height: 1180 }], ['phone', PHONE]] as const) {
    await page.setViewportSize(view); await open(page, { kind: 'so', id: so.id }); await expect(page.getByTestId('so-amend')).toHaveText('Edit')
    const want = [await spot(page, 'edit'), await spot(page, 'del')]
    await open(page, { kind: 'po', id: po.id }); await expect(page.getByTestId('po-amend')).toHaveText('Edit'); await same('purchase-order', size, want)
    await go(page, '/#/sales/delivery-notes'); await page.getByText(dn.docNo!).first().click(); await expect(page.locator('.drawer-head h2').last()).toContainText(dn.docNo!); await same('delivery-note', size, want)
    await page.setViewportSize(DESK); await go(page, '/#/sales/invoices'); await page.getByRole('tab', { name: /^Draft/ }).first().click(); await page.getByText(inv.draftNo!).first().click(); await expect(page.getByTestId('pdraft-view')).toBeVisible(); await page.setViewportSize(view); await same('invoice-draft', size, want)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  }
  // posted documents with neither button give the reason, on a computer in full and on a phone behind one line
  const g = await post(page, '/goods-receipts', { supplierId: s.id, wh: WH, deliveryNote: `L-${n}`, lines: [{ sku: 'LED-12', qty: 10, unitCost: '7' }] })
  const lcv = await post(page, '/landed-costs', { receiptId: g.id, supplierId: 's3', supplierInvoiceNo: `FR-${n}`, date: today(), charges: [{ label: 'Freight', amount: '50' }] })
  const jv = await post(page, '/journals', { narration: `Repairs ${n}`, branchId: 'BR-DXB', date: today(), lines: [{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }] })
  const si = await post(page, '/sales-invoices', { date: today(), customerId: c.id, wh: WH, deliver: true, lines: LINE })
  const chq = await post(page, '/pdcs/receive', { customerId: c.id, chequeNo: n.slice(0, 6), bankName: 'Emirates NBD', chequeDate: day(30), amount: '60', invoiceIds: [si.id] })
  const srn = await post(page, '/credit-notes', { customerId: c.id, wh: WH, reason: 'Surplus', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40', returnQty: 1 }] })
  const kept = [['landed-cost', { kind: 'lcv', id: lcv.id }, 'Its charges are already in the cost of the goods.'], ['journal-by-id', { kind: 'journal', id: jv.id }, 'Post a reversing journal.'], ['journal', { kind: 'journal', id: jv.sourceId }, 'Post a reversing journal.'],
    ['cheque', { kind: 'pdc', id: chq.id }, 'use Mark returned unpaid.'], ['sales-return', { kind: 'srn', id: srn.id }, 'Raise a new invoice to reverse it.']] as const
  const says = async (who: string) => { for (const [size, view] of [['desktop', DESK], ['phone', PHONE]] as const) for (const [name, spec, why] of kept) {
    await page.setViewportSize(view); await open(page, spec)
    if (size === 'phone') { await expect(page.getByTestId('rec-delete-why-btn'), name).toHaveText("Can't edit or delete. Why?"); await page.getByTestId('rec-delete-why-btn').click() }
    await expect(page.getByTestId('rec-delete-why'), `${who} ${name}`).toBeVisible(); await expect(page.getByTestId('rec-delete-why')).toContainText(`Can't edit or delete: Posted to the books, so it is kept.`); await expect(page.getByTestId('rec-delete-why')).toContainText(why)
    if (name.startsWith('journal')) await expect(page.getByTestId('rec-delete-why')).not.toContainText('Used by') // its own number uses nothing
    await expect(page.locator('.drawer-head .ed-slots .btn')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0)
    await shot(page, `why-${size}-${who}-${name}`)
  } }
  await says('owner'); await signIn(page, 'arjun'); await says('finance')
  // a submitted claim: HR may delete it, and is told why it has no Edit; Finance only decides on it
  await page.setViewportSize(DESK); await signIn(page, 'mariam')
  const cl = await post(page, '/expense-claims', { empId: 'e5', lines: [{ account: '6200', description: 'Taxi', amount: '85', withVat: true }] })
  for (const [size, view] of [['desktop', DESK], ['phone', PHONE]] as const) {
    await page.setViewportSize(view); await open(page, { kind: 'claim', id: cl.id }); await expect(page.getByTestId('posted-edit-why')).toContainText("Can't edit: It was submitted to Finance."); await expect(page.getByTestId('rec-delete')).toBeVisible(); await shot(page, `why-${size}-hr-claim`)
  }
  await page.setViewportSize(DESK); await signIn(page, 'arjun'); await open(page, { kind: 'claim', id: cl.id }); await expect(page.getByTestId('claim-approve')).toBeVisible(); await expect(page.getByTestId('posted-edit-why')).toHaveCount(0)
  await page.getByTestId('claim-approve').click(); await signIn(page, 'mariam'); await open(page, { kind: 'claim', id: cl.id }); await expect(page.getByTestId('rec-delete-why')).toContainText("Can't edit or delete: It is approved"); await expect(page.locator('.drawer-head .ed-slots .btn')).toHaveCount(0)
  // Arabic
  await signIn(page, 'layla'); await page.evaluate(() => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), lang: 'ar' })))
  await open(page, { kind: 'lcv', id: lcv.id }); await expect(page.getByTestId('rec-delete-why')).toContainText('رسومه محمّلة بالفعل'); await shot(page, 'why-arabic-landed-cost')
})
