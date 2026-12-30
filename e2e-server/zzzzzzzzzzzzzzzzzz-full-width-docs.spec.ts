import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* BR-90 and BR-93 (client list, 15 Dec): every sales, purchase, stock and finance document opens at the full window width,
   when it is made and when it is opened saved, and its line table takes the extra width; "+ New" popups stay popups.
   The saved sales order has Edit and Print side by side at the top; Edit shows only while the order can still be changed.
   Checked at 1440 and 1920 px, as Owner, Sales, Finance and Warehouse, and on a phone. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const top = (page: Page) => page.locator('.drawer').last()
/* Since 14 Dec each user's last branch is kept with their account. Sales (Dubai and Abu Dhabi) starts in Abu Dhabi when
   nothing is kept, so the Dubai orders below are opened after Sales was last in Dubai, whatever ran before this file. */
const lastIn = async (page: Page, who: string, branch: string) => {
  await page.context().clearCookies()
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.ok(), await r.text()).toBeTruthy()
  const b = await page.request.put('/api/auth/branch', { data: { branch } })
  expect(b.ok(), await b.text()).toBeTruthy()
}
test.afterAll(() => forgetBranches())
const api = async <T,>(page: Page, path: string, data?: unknown) => {
  const r = await page.request.post(`/api${path}`, { data: data ?? {} })
  expect(r.ok(), `POST ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

/** The top panel fills the window: no centred column, no side panel. */
const fillsWindow = async (page: Page, what: string) => {
  const d = top(page)
  await expect(d, what).toHaveClass(/drawer-txn/)
  const m = await d.evaluate(el => {
    const body = el.querySelector('.drawer-body') as HTMLElement
    return { w: el.getBoundingClientRect().width, vw: window.innerWidth, pad: parseFloat(getComputedStyle(body).paddingLeft), bodyW: body.getBoundingClientRect().width }
  })
  expect(Math.abs(m.w - m.vw), `${what}: panel is ${m.w}px in a ${m.vw}px window`).toBeLessThanOrEqual(1)
  expect(m.pad, `${what}: content held to a column (left padding ${m.pad}px)`).toBeLessThanOrEqual(18)
  // the line table, where the document has one, takes the extra width
  const tbl = d.locator('table.dt').first()
  if (await tbl.count() && await tbl.isVisible()) {
    const tw = (await tbl.boundingBox())!.width
    expect(tw, `${what}: line table is ${tw}px of ${m.vw}px`).toBeGreaterThan(m.vw * 0.6)
  }
}
const closeAll = async (page: Page) => {
  for (let i = 0; i < 4 && await page.locator('.drawer').count(); i++) {
    await page.keyboard.press('Escape')
    const yes = page.getByTestId('discard-yes')
    if (await yes.isVisible({ timeout: 500 }).catch(() => false)) await yes.click()
  }
  await expect(page.locator('.drawer')).toHaveCount(0)
}

/** list screen, its New button, and the roles that use it */
/** inline: the entry form sits on its list page (server material request), already the page's full width.
 *  noView: the list's rows open their source documents (journal), checked on those screens. */
const SCREENS: { route: string; label: string; make: string | RegExp; roles: string[]; inline?: boolean; noView?: boolean }[] = [
  { route: 'sales/enquiries', label: 'enquiry', make: 'enq-new', roles: ['layla', 'aisha'] },
  { route: 'sales/quotations', label: 'quotation', make: 'quote-new', roles: ['layla', 'aisha'] },
  { route: 'sales/orders', label: 'sales-order', make: /^New sales order$/, roles: ['layla', 'aisha'] },
  { route: 'sales/invoices', label: 'invoice', make: 'inv-new', roles: ['layla', 'aisha'] },
  { route: 'sales/returns', label: 'sales-return', make: 'srn-new', roles: ['layla'] },
  { route: 'procurement/requests', label: 'material-request', make: 'mr-new', roles: ['layla'], inline: true },
  { route: 'procurement/orders', label: 'purchase-order', make: /^New purchase order$/, roles: ['layla'] },
  { route: 'procurement/receipts', label: 'goods-receipt', make: 'grn-new', roles: ['layla', 'yousuf'] },
  { route: 'procurement/returns', label: 'purchase-return', make: 'prn-new', roles: ['layla'] },
  { route: 'finance/bills', label: 'purchase-bill', make: 'bill-new', roles: ['layla', 'arjun'] },
  { route: 'finance/receipts', label: 'customer-receipt', make: 'rcpt-new', roles: ['layla', 'arjun'] },
  { route: 'finance/supplier-payments', label: 'supplier-payment', make: 'pay-new', roles: ['layla', 'arjun'] },
  { route: 'finance/journal', label: 'journal', make: 'journal-new', roles: ['layla', 'arjun'], noView: true },
  { route: 'inventory/transfers', label: 'transfer', make: 'new-transfer', roles: ['layla', 'yousuf'] },
]

for (const width of [1440, 1920]) {
  for (const who of ['layla', 'aisha', 'arjun', 'yousuf']) {
    const mine = SCREENS.filter(s => s.roles.includes(who))
    test(`BR-90 at ${width}px as ${who}: ${mine.length} document screens fill the window, new and saved`, async ({ page }) => {
      test.setTimeout(240_000)
      await page.setViewportSize({ width, height: 900 })
      await signIn(page, who)
      for (const s of mine) {
        await page.goto(`/#/${s.route}`)
        const make = typeof s.make === 'string' ? page.getByTestId(s.make) : page.getByRole('button', { name: s.make })
        await expect(make.first(), `${s.route}: New button`).toBeVisible()
        await make.first().click()
        if (s.inline) {
          // the form opens on the page itself and uses the page's whole width
          const main = (await page.locator('#main').boundingBox())!, form = (await page.locator('#main .card').first().boundingBox())!
          expect(form.width, `${s.label}: inline form width`).toBeGreaterThan(main.width * 0.9)
          await shot(page, `br90-${width}-${who}-${s.label}-new-inline`)
          continue
        }
        // a chooser may come first (which document to start from); the entry screen is the top panel either way
        await expect(top(page)).toBeVisible()
        await fillsWindow(page, `new ${s.label}`)
        await shot(page, `br90-${width}-${who}-${s.label}-new`)
        await closeAll(page)
        const first = page.locator('.table-card .dt tbody tr').first()
        if (!s.noView && await first.count() && !(await first.locator('.empty-cell').count())) {
          await first.click()
          await expect(top(page)).toBeVisible()
          await fillsWindow(page, `saved ${s.label}`)
          await shot(page, `br90-${width}-${who}-${s.label}-saved`)
          await closeAll(page)
        }
      }
    })
  }
}

test('BR-90: a "+ New warehouse" popup on a full-width sales order stays a popup over it, and the line typed stays', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: /^New sales order$/ }).click()
  await fillsWindow(page, 'new sales order')
  await page.getByTestId('so-customer').selectOption('c1')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(top(page), 'LED-12')
  await expect(top(page).getByTestId('qty-LED-12')).toBeVisible()
  await page.getByTestId('so-wh').selectOption('__new__')
  const pop = page.locator('.drawer.drawer-quick').last()
  await expect(pop).toBeVisible()
  await expect(pop).not.toHaveClass(/drawer-txn/)
  // client, 29 Dec: every popup is full screen; it still lies over the order, which stays open under it
  expect(Math.round((await pop.boundingBox())!.width)).toBe(1440)
  await expect(page.locator('[data-under] .drawer.drawer-txn')).toBeVisible()
  await shot(page, 'br90-new-warehouse-popup-over-order')
  await pop.getByTestId('drawer-back').click()
  await expect(page.locator('.drawer.drawer-quick')).toHaveCount(0)
  await expect(top(page).getByTestId('qty-LED-12')).toBeVisible()
  await fillsWindow(page, 'sales order after the popup')
  await closeAll(page)
})

test('BR-93: saved sales order shows Edit and Print side by side at the top; Edit goes once goods go out; sales and warehouse views', async ({ page }) => {
  await signIn(page, 'layla')
  const so = await api<{ id: string; docNo: string }>(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '38' }] })
  await api(page, `/sales-orders/${so.id}/confirm`)
  for (const who of ['layla', 'aisha']) {
    if (who === 'aisha') await lastIn(page, 'aisha', 'BR-DXB')
    await signIn(page, who)
    await page.goto('/#/sales/orders')
    await page.getByRole('cell', { name: so.docNo, exact: true }).click()
    const head = top(page).locator('.drawer-head')
    await fillsWindow(page, `saved sales order as ${who}`)
    await expect(head.getByTestId('so-amend')).toBeVisible()
    await expect(head.getByTestId('so-print')).toBeVisible()
    await expect(head.getByTestId('so-amend')).toHaveText('Edit')
    // side by side: one row; Edit holds the fixed place it has on every screen, to the right (client, 27 Dec)
    const a = (await head.getByTestId('so-amend').boundingBox())!, p = (await head.getByTestId('so-print').boundingBox())!
    expect(Math.abs(a.y - p.y)).toBeLessThan(4)
    expect(p.x + p.width).toBeLessThanOrEqual(a.x)
    // not repeated in the footer or its More list
    await expect(top(page).locator('.drawer-foot').getByTestId('so-amend')).toHaveCount(0)
    await expect(top(page).locator('.drawer-foot').getByTestId('so-print')).toHaveCount(0)
    await shot(page, `br93-so-edit-print-top-${who}`)
    await closeAll(page)
  }
  // Edit opens the order to change, on the same screen
  await page.goto('/#/sales/orders')
  await page.getByRole('cell', { name: so.docNo, exact: true }).click()
  await top(page).getByTestId('so-amend').click()
  await expect(top(page).getByTestId('so-amend-note')).toBeVisible()
  await fillsWindow(page, 'edit sales order')
  await shot(page, 'br93-so-edit-opened')
  await closeAll(page)
  // the warehouse sends the goods: Edit is no longer the valid next step; Print stays
  await signIn(page, 'layla')
  await api(page, `/sales-orders/${so.id}/deliver`, { date: today() })
  await page.goto('/#/sales/orders')
  await page.getByRole('cell', { name: so.docNo, exact: true }).click()
  await expect(top(page).getByTestId('so-print')).toBeVisible()
  await expect(top(page).getByTestId('so-amend')).toHaveCount(0)
  await shot(page, 'br93-so-after-delivery-no-edit')
  await closeAll(page)
})

test('BR-93 uniformity: purchase order, invoice, quotation and enquiry print from the header; purchase order Edit until it is billed', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await api<{ id: string; docNo: string }>(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', date: today(), lines: [{ sku: 'CBL-25', qty: '4', unitPrice: '20' }] })
  await api(page, `/purchase-orders/${po.id}/confirm`)
  // one of each, so the lists below have a row even on a new database
  await api(page, '/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '38' }], deliver: true })
  await api(page, '/quotations', { customerId: 'c2', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] })
  await api(page, '/enquiries', { customerId: 'c2', subject: 'Full-width check', wh: 'WH-DXB-MAIN' })
  await page.goto('/#/procurement/orders')
  await page.getByRole('cell', { name: po.docNo, exact: true }).click()
  const head = top(page).locator('.drawer-head')
  await expect(head.getByTestId('po-amend')).toHaveText('Edit')
  await expect(head.getByTestId('po-print')).toBeVisible()
  await shot(page, 'br93-po-edit-print-top')
  await closeAll(page)
  await api(page, `/purchase-orders/${po.id}/receive`, { date: today() })
  await page.goto('/#/procurement/orders')
  await page.getByRole('cell', { name: po.docNo, exact: true }).click()
  // stream G (BR-98): an order can still be changed after receipt, within rules, until it is billed; Edit stays at the top
  await expect(top(page).locator('.drawer-head').getByTestId('po-amend')).toHaveText('Edit')
  await expect(top(page).locator('.drawer-head').getByTestId('po-print')).toBeVisible()
  await shot(page, 'br93-po-received-edit-print-top')
  await closeAll(page)
  await api(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `H-${Date.now()}`, poId: po.id, date: today(), lines: [{ poLineNo: 1, qty: '4' }] })
  await page.goto('/#/procurement/orders')
  await page.getByRole('cell', { name: po.docNo, exact: true }).click()
  await expect(top(page).getByTestId('po-amend')).toHaveCount(0)
  await expect(top(page).locator('.drawer-head').getByTestId('po-print')).toBeVisible()
  await shot(page, 'br93-po-billed-print-only')
  await closeAll(page)
  for (const [route, id] of [['sales/invoices', 'inv-print'], ['sales/quotations', 'quote-print'], ['sales/enquiries', 'enq-print']] as const) {
    await page.goto(`/#/${route}`)
    await page.locator('.table-card .dt tbody tr').first().click()
    await expect(top(page).locator('.drawer-head').getByTestId(id)).toBeVisible()
    await expect(top(page).locator('.drawer-foot').getByTestId(id)).toHaveCount(0)
    await shot(page, `br93-${route.split('/')[1]}-print-top`)
    await closeAll(page)
  }
})

test('BR-90 and BR-93 on a phone: the order fills the screen, Edit and Print sit on rows of their own, nothing scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await lastIn(page, 'aisha', 'BR-DXB')
  await signIn(page, 'aisha')
  const so = await api<{ id: string; docNo: string }>(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '38' }] })
  await api(page, `/sales-orders/${so.id}/confirm`)
  await page.goto('/#/sales/orders')
  await page.getByText(so.docNo, { exact: true }).first().click()
  const d = top(page)
  const w = (await d.boundingBox())!.width
  expect(Math.abs(w - 390)).toBeLessThanOrEqual(1)
  const acts = d.getByTestId('drawer-top-actions')
  await expect(d.locator('.drawer-head .ed-edit').getByTestId('so-amend')).toBeVisible()
  await expect(acts.getByTestId('so-print')).toBeVisible()
  const t = (await d.locator('.drawer-titles').boundingBox())!, a = (await acts.boundingBox())!, e = (await d.getByTestId('so-amend').boundingBox())!
  expect(e.y).toBeGreaterThanOrEqual(t.y + t.height - 2); expect(e.y >= a.y + a.height - 1 || a.y >= e.y + e.height - 1, 'Edit and Print do not overlap').toBe(true)
  expect(a.y).toBeGreaterThanOrEqual(t.y + t.height - 2)
  const sw = await d.evaluate(el => ({ sw: el.scrollWidth, cw: el.clientWidth }))
  expect(sw.sw).toBeLessThanOrEqual(sw.cw + 1)
  await shot(page, 'br93-phone-so')
  await closeAll(page)
})
