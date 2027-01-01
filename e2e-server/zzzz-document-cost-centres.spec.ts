import { summaryView } from './register-view.ts'
import { test, expect, type Page } from '@playwright/test'
import { get, list, post, ready, signIn, today, uniq, type Row } from './acceptance-helpers'
import { addItem } from './add-item'

/* 29 Dec (client): one cost centre for the whole document on the sales, purchase and journal screens, a line's own in the side
   panel, and the salesman's when none is chosen. By the role that enters each document, on a desktop and a phone. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 180_000 })
const n = uniq(), WH = 'WH-DXB-MAIN', SHJ = 'WH-SHJ', SVC = `FIT-${n}`, STK = `BAN-${n}`, PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const cust = { id: '', name: `Cost Centre Trading ${n}` }, sup = { id: '', name: `Cost Centre Supply ${n}` }
const CC = { FAIR: 'FAIR', ONLINE: 'ONLINE' }
const SHOTS = process.env.ACC_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
/** nothing wider than the phone, no field or name running out of its box */
const fits = async (page: Page, name: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name}: wider than the screen`).toBeLessThanOrEqual(0)
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.cc-field, .cc-lines, .cc-line')].filter(e => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth + 1).map(e => e.className)), `${name}: spills out`).toEqual([])
}
const pic = async (page: Page, name: string, see?: string) => {
  await fits(page, name); await shot(page, `desktop-${name}`)
  await page.setViewportSize(PHONE); if (see) await page.getByTestId(see).last().scrollIntoViewIfNeeded()
  await fits(page, name); await shot(page, `phone-${name}`); await page.setViewportSize(DESK)
}
const open = async (page: Page, spec: object) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}`); await ready(page); await expect(page.locator('.drawer-head').last()).toBeVisible() }
/** a new form, from its own list as the user opens it */
const NEW = { so: ['sales/orders', /New sales order/, 'so-customer'], invoice: ['sales/invoices', 'inv-new', 'so-customer'], po: ['procurement/orders', /New purchase order/, 'po-supplier'], bill: ['finance/bills', 'bill-new', ''], srn: ['sales/returns', 'srn-direct', 'ret-party'], dn: ['sales/delivery-notes', 'dn-list-new', 'dn-customer'] } as const
const start = async (page: Page, what: keyof typeof NEW, party = '') => {
  const [url, b, field] = NEW[what]; await page.goto(`/#/${url}`); await page.reload(); await ready(page)
  await (typeof b === 'string' ? page.getByTestId(b) : page.getByRole('button', { name: b })).first().click(); await expect(page.locator('.drawer-head').last()).toBeVisible()
  if (field && party) await page.getByTestId(field).selectOption(party)
}
const enter = async (page: Page, who: string) => { await signIn(page, who); await page.evaluate(() => localStorage.setItem('profix.e2e.openAfterSave', '1')) }
const save = (page: Page) => page.locator('.drawer-foot .btn-primary').last().click()
const blank = (page: Page, id: string) => page.getByTestId(id).locator('option').first()
/** the saved draft on the screen, submitted, and the posted document opened again */
const submit = async (page: Page, kind: string, path: string) => {
  await expect(page.getByTestId('pdraft-view')).toBeVisible(); await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
  const said = await page.locator('.toast').last().innerText(), no = / ((?:[A-Z]+-)+\d{4}-\d+)/.exec(said)?.[1]; expect(no, said).toBeTruthy()
  const r = await newest(page, path, x => x.docNo === no); if (kind !== 'dn') await open(page, { kind, id: r.sourceId ?? r.id }); return r
}
/** a line's own cost centre, in the side panel */
const byLine = async (page: Page, id: string, line: number, cc: string, name?: string) => {
  await page.getByTestId(`${id}-lines-open`).click(); await expect(page.getByTestId(`${id}-lines`)).toBeVisible()
  await page.getByTestId(`${id}-line-${line}`).selectOption(cc); if (name) { await fits(page, name); await shot(page, `desktop-${name}`) }
  await page.keyboard.press('Escape'); await expect(page.getByTestId(`${id}-lines`)).toHaveCount(0)
  await expect(page.getByTestId(`${id}-lines-open`)).toContainText('By line (1)')
}
const newest = async (page: Page, path: string, is: (r: Row) => boolean) => { const r = (await list(page, path)).find(is); expect(r, path).toBeTruthy(); return r! }

test('the Owner adds the masters, and a cost centre from the order without losing it', async ({ page }) => {
  await enter(page, 'layla')
  cust.id = (await post(page, '/customers', { name: cust.name, phone: '+971501112255', city: 'Dubai', creditDays: 30, creditLimit: '500000' })).id
  sup.id = (await post(page, '/suppliers', { name: sup.name, phone: '+971501112256', city: 'Dubai', creditDays: 30, creditLimit: '0' })).id
  await post(page, '/items', { brand: 'Generic', sku: SVC, name: 'Fitting on site', uom: 'PCS', kind: 'service', salePrice: '80' }); await post(page, '/items', { brand: 'Generic', sku: STK, name: 'Roll-up banner', uom: 'PCS', salePrice: '90' })
  for (const wh of [WH, SHJ]) await post(page, '/adjustments', { wh, reason: 'found', lines: [{ sku: 'LED-12', qty: 100, unitCost: '20' }] })
  await start(page, 'so', cust.id)
  await page.getByTestId('so-lpo').fill(`LPO-${n}`); await addItem(page, 'LED-12'); await addItem(page, SVC)
  await page.getByTestId('so-cc').selectOption({ label: '+ New cost centre…' })
  await expect(page.getByTestId('so-cc-new-save')).toBeDisabled() // a code and a name are both needed, as in the master
  await page.getByTestId('so-cc-new').locator('input').first().fill(CC.FAIR); await page.getByTestId('so-cc-new').locator('input').last().fill('Trade fair'); await shot(page, 'desktop-01-new-cost-centre')
  await page.getByTestId('so-cc-new-save').click(); await expect(page.getByTestId('so-cc-new')).toHaveCount(0)
  await expect(page.getByTestId('so-cc').locator('option:checked')).toContainText('Trade fair')
  // the same from a line's own list
  await page.getByTestId('so-cc-lines-open').click()
  await expect(blank(page, 'so-cc-line-0')).toContainText('Same as the document: Trade fair')
  await page.getByTestId('so-cc-line-1').selectOption({ label: '+ New cost centre…' })
  await page.getByTestId('so-cc-line-1-new').locator('input').first().fill(CC.ONLINE); await page.getByTestId('so-cc-line-1-new').locator('input').last().fill('Online shop'); await page.getByTestId('so-cc-line-1-new-save').click()
  await expect(page.getByTestId('so-cc-line-1').locator('option:checked')).toContainText('Online shop')
  await pic(page, '02-order-by-line', 'so-cc-line-1')
  await page.getByTestId('so-cc-lines-clear').click(); await expect(page.getByTestId('so-cc-line-1')).toHaveValue(''); await expect(page.getByTestId('so-cc-lines-clear')).toHaveCount(0)
  await page.getByTestId('so-cc-line-1').selectOption(CC.ONLINE)
  await page.keyboard.press('Escape'); await expect(page.getByTestId('so-cc-lines-open')).toContainText('By line (1)')
  await expect(page.getByTestId('so-lpo')).toHaveValue(`LPO-${n}`) // nothing typed is lost
  await pic(page, '03-order-form', 'so-cc')
  await save(page); await expect(page.getByTestId('so-cc-view')).toContainText('Trade fair'); await expect(page.getByTestId('so-cc-view')).toContainText('1 by line')
  await page.getByTestId('so-cc-view-lines-open').click(); await expect(page.getByTestId('so-cc-view-lines')).toContainText('Online shop'); await pic(page, '04-order-saved', 'so-cc-view-lines'); await page.keyboard.press('Escape')
})

test('the order as another user finds it, changed and copied; the cost centre goes to its invoice', async ({ page }) => {
  await enter(page, 'layla')
  const so = await newest(page, '/sales-orders?limit=50', r => r.customerId === cust.id), d = await get(page, `/sales-orders/${so.id}`)
  expect([d.costCentre, d.lines.map((l: Row) => l.costCentre ?? null)]).toEqual([CC.FAIR, [null, CC.ONLINE]])
  await open(page, { kind: 'so', id: so.id }); await page.getByTestId('so-amend').click(); await expect(page.getByTestId('so-cc')).toHaveValue(CC.FAIR); await expect(page.getByTestId('so-cc-lines-open')).toContainText('By line (1)')
  await open(page, { kind: 'so', id: so.id }); await page.locator('.drawer-head').last().getByTestId('doc-copy').click(); await expect(page.getByTestId('copied-from')).toBeVisible()
  await expect(page.getByTestId('so-cc')).toHaveValue(CC.FAIR); await expect(page.getByTestId('so-cc-lines-open')).toContainText('By line (1)'); await shot(page, 'desktop-05-order-copied')
  await open(page, { kind: 'so', id: so.id }); await page.getByTestId('so-submit').click(); await expect(page.getByTestId('so-submit')).toHaveCount(0)
  await enter(page, 'arjun'); const inv = await post(page, `/sales-orders/${so.id}/invoice`, { date: today() })
  await open(page, { kind: 'invoice', id: inv.id }); await expect(page.getByTestId('inv-cc-view')).toContainText('Trade fair'); await pic(page, '06-invoice-from-order', 'inv-cc-view')
})

test('a salesperson: their own cost centre is there without choosing, and follows the invoice', async ({ page }) => {
  await enter(page, 'aisha')
  await start(page, 'invoice', cust.id)
  await expect(blank(page, 'so-cc')).toContainText('Not set'); const me = (await list(page, '/salesmen')).find(r => /Aisha/.test(r.name))!.id; await page.getByTestId('so-salesman').selectOption(me)
  await expect(blank(page, 'so-cc')).toContainText('Default: Sales'); await addItem(page, 'LED-12'); await pic(page, '07-salesman-default', 'so-cc')
  // tagging nobody takes it away again, and tagging them brings it back
  await page.getByTestId('so-salesman').selectOption(''); await expect(blank(page, 'so-cc')).not.toContainText('Sales'); await page.getByTestId('so-salesman').selectOption(me); await expect(blank(page, 'so-cc')).toContainText('Default: Sales')
  await save(page); await submit(page, 'invoice', '/sales-invoices'); await expect(page.getByTestId('inv-cc-view')).toBeVisible()
  await page.goto('/#/sales/register'); await page.reload(); await ready(page)
  await expect(page.getByTestId('reg-cc')).toBeVisible()
})

test('purchase: an order and its bill, in the header and for one line', async ({ page }) => {
  await enter(page, 'layla'); await start(page, 'po', sup.id); await addItem(page, 'LED-12'); await page.getByTestId('qty-LED-12').fill('10')
  await addItem(page, STK); await page.getByTestId('po-cc').selectOption(CC.FAIR); await byLine(page, 'po-cc', 1, CC.ONLINE, '08-po-by-line'); await pic(page, '09-po-form', 'po-cc')
  await page.getByTestId('amt-LED-12').fill('20'); await page.getByTestId(`amt-${STK}`).fill('35'); await save(page); await page.getByTestId('buy-confirm-issue').click({ timeout: 4000 }).catch(() => {})
  await expect(page.getByTestId('po-cc-view')).toContainText('Trade fair'); await pic(page, '10-po-saved', 'po-cc-view')
  const po = await newest(page, '/purchase-orders?limit=50', r => r.supplierId === sup.id), d = await get(page, `/purchase-orders/${po.id}`)
  expect([d.costCentre, d.lines.map((l: Row) => l.costCentre ?? null)]).toEqual([CC.FAIR, [null, CC.ONLINE]])
  if (d.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`)
  await post(page, `/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }, { lineNo: 2, qty: 1 }] }) // a part of it
  await enter(page, 'arjun'); await open(page, { kind: 'po', id: po.id }); await page.getByTestId('po-bill').click()
  await expect(blank(page, 'bill-cc')).toContainText('Default: Trade fair'); await page.getByTestId('bill-ref').fill(`INV-${n}`); await pic(page, '11-bill-for-order', 'bill-cc')
  await page.getByTestId('bill-cc-lines-open').click(); await expect(page.getByTestId('bill-cc-lines')).toContainText(STK); await shot(page, 'desktop-11b-bill-for-order-lines'); await page.keyboard.press('Escape')
  await save(page); await submit(page, 'bill', '/purchase-bills?limit=50'); await expect(page.getByTestId('bill-cc-view')).toBeVisible()
})

test('a bill for items and an expense bill; a direct return keeps its own', async ({ page }) => {
  await enter(page, 'arjun')
  await start(page, 'bill'); await page.getByTestId('bill-mode-items').click(); await page.getByTestId('bill-items-supplier').selectOption(sup.id); await page.getByTestId('bill-wh').selectOption(WH)
  await page.getByTestId('bill-ref').fill(`ITM-${n}`); await addItem(page, 'LED-12'); await addItem(page, STK); await page.getByTestId('bill-cc').selectOption(CC.FAIR); await byLine(page, 'bill-cc', 1, CC.ONLINE); await pic(page, '12-bill-for-items', 'bill-cc')
  const b = await post(page, '/purchase-bills', { supplierId: sup.id, supplierInvoiceNo: `EXP-${n}`, branchId: 'BR-SHJ', costCentre: CC.FAIR, lines: [{ account: '6100', description: 'Stand hire', unitPrice: 700 }, { account: '6300', description: 'Web hosting', unitPrice: 300, costCentre: CC.ONLINE }] })
  await open(page, { kind: 'bill', id: b.id }); await expect(page.getByTestId('bill-cc-view')).toContainText('Trade fair'); await expect(page.getByTestId('bill-cc-view')).toContainText('1 by line'); await pic(page, '13-expense-bill', 'bill-cc-view')
  await enter(page, 'layla'); await start(page, 'srn', cust.id); await page.getByTestId('ret-wh').selectOption(SHJ); await page.getByTestId('ret-reason').fill('Surplus'); await page.getByTestId('ret-cc').selectOption(CC.ONLINE)
  await addItem(page, 'LED-12'); await pic(page, '14-sales-return', 'ret-cc'); await save(page); await submit(page, 'srn', '/credit-notes')
  await expect(page.getByTestId('srn-cc-view')).toContainText('Online shop'); await pic(page, '14b-sales-return-posted', 'srn-cc-view')
  await page.locator('.drawer-head').last().getByTestId('doc-copy').click(); await expect(page.getByTestId('copied-from')).toBeVisible(); await expect(page.getByTestId('ret-cc')).toHaveValue(CC.ONLINE)
})

test('a delivery note without an order, from another branch', async ({ page }) => {
  await enter(page, 'layla'); await start(page, 'dn', cust.id); await page.getByTestId('dn-wh').selectOption(SHJ)
  await addItem(page, 'LED-12'); await page.getByTestId('dn-cc').selectOption(CC.FAIR); await pic(page, '15-delivery-note', 'dn-cc'); await save(page); const dn = await submit(page, 'dn', '/delivery-notes'); const so = (await get(page, `/delivery-notes/${dn.id}`)).lines[0].soId
  await open(page, { kind: 'so', id: so }); await expect(page.getByTestId('so-cc-view')).toContainText('Trade fair')
})

test('a journal split between cost centres, kept as a draft, posted and reported', async ({ page }) => {
  await enter(page, 'arjun'); await page.goto('/#/finance/journal'); await page.getByTestId('journal-new').click()
  await page.getByTestId('jv-memo').fill(`Rent shared ${n}`); await page.locator('.drawer').last().getByRole('button', { name: 'Add line' }).click()
  for (const [i, [acc, dr, cr]] of [['6100', '6000', ''], ['6100', '4000', ''], ['1110', '', '10000']].entries()) {
    await page.getByLabel(`Account line ${i + 1}`, { exact: true }).selectOption(acc!); if (dr) await page.getByTestId(`jv-dr-${i}`).fill(dr); if (cr) await page.getByTestId(`jv-cr-${i}`).fill(cr)
  }
  await page.getByTestId('jv-cc').selectOption(CC.FAIR); await byLine(page, 'jv-cc', 1, CC.ONLINE, '16-journal-by-line'); await pic(page, '17-journal-form', 'jv-cc')
  await page.setViewportSize(PHONE); await page.getByTestId('jv-cc-lines-open').click(); await expect(page.getByTestId('jv-cc-lines')).toBeVisible(); await fits(page, 'journal lines'); await shot(page, 'phone-16-journal-by-line'); await page.keyboard.press('Escape'); await page.setViewportSize(DESK)
  await save(page); await submit(page, 'journal', '/journals?limit=50'); await expect(page.getByTestId('jv-cc-view').last()).toHaveText('By line'); await pic(page, '18-journal-posted', 'jv-cc-view')
  await page.goto('/#/finance/cost-centres'); await page.reload(); await page.getByTestId('cc-view-centre').click()
  await expect(page.getByTestId('cc-table').locator('thead')).toContainText('Trade fair'); await expect(page.getByTestId('cc-table').locator('thead')).toContainText('Online shop'); await pic(page, '19-profit-by-cost-centre')
})

test('the registers filter by salesperson and cost centre; Arabic', async ({ page }) => {
  await enter(page, 'layla')
  for (const [menu, name] of [['sales', '20-sales-register'], ['procurement', '21-purchase-register']] as const) {
    await page.goto(`/#/${menu}/register/all`); await page.reload(); await ready(page)
    await summaryView(page); await page.getByTestId('reg-cc').selectOption(CC.FAIR)
    // the filtered answer comes from the server: the rows shown before it are still there for a moment
    const shown = () => page.getByTestId('reg-table').locator('tbody tr:has(td:nth-child(3))').allInnerTexts()
    await expect.poll(async () => { const r = await shown(); return r.length > 0 && r.every(x => x.includes('Trade fair')) }).toBe(true)
    await pic(page, name, 'reg-cc')
  }
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await start(page, 'invoice', cust.id); await addItem(page, 'LED-12'); await expect(page.getByTestId('so-cc-lines-open')).toContainText('حسب السطر')
  await page.getByTestId('so-cc').selectOption(CC.FAIR); await page.getByTestId('so-cc-lines-open').click(); await expect(blank(page, 'so-cc-line-0')).toContainText('مثل المستند'); await pic(page, '22-arabic', 'so-cc-lines')
})
