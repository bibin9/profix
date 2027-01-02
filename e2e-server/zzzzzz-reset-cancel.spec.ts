import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* 9 Dec request: every screen that creates a transaction has Reset and Cancel beside Save.
   Reset clears what was entered (asking first) and keeps the form open; Cancel closes it without saving.
   Screens that only show a saved document, and the "+ New" master popups, do not get them.
   Runs for every role that may create each document, with each role's own branches. */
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
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Record<string, unknown>> }
const top = (page: Page) => page.locator('aside.drawer').last()
const MARK = 'Reset check 4417'
const NUM = '4417.25'
/** The first box on the form a user types into: free text, else an amount (a payment has only amounts and lists). */
const textBox = async (page: Page) => {
  const body = top(page).locator('.drawer-body')
  const txt = body.locator('input:not([type]):visible:enabled:not([readonly]), input[type=text]:visible:enabled:not([readonly]), textarea:visible:enabled').first()
  if (await txt.count()) return { box: txt, v: MARK }
  const num = body.locator('input[type=number]:visible:enabled:not([readonly])').first()
  // 17 Dec: a quotation's only free text box was the scan box, now gone; add a line and type in its quantity instead
  if (!(await num.count()) && await top(page).getByTestId('line-add-item').count()) {
    await addItem(top(page), 'LED-12')
    // the line's quantity box takes whole units here
    return { box: top(page).getByTestId('qty-LED-12'), v: '44' }
  }
  return { box: num, v: NUM }
}
const anyHas = (page: Page, v: string) => page.evaluate(v => [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('aside.drawer input, aside.drawer textarea, main input, main textarea')].some(e => e.value === v), v)

// [role, screen, entry button, shot name]: each role that may create the document (from the 9 Dec UI audit)
const PANELS: [string, string, string, string][] = [
  ['layla', 'sales/enquiries', 'New enquiry', 'enquiry-owner'], ['aisha', 'sales/enquiries', 'New enquiry', 'enquiry-sales'],
  ['layla', 'sales/quotations', 'New quotation', 'quotation-owner'], ['aisha', 'sales/quotations', 'New quotation', 'quotation-sales'],
  ['layla', 'sales/orders', 'New sales order', 'sales-order-owner'], ['aisha', 'sales/orders', 'New sales order', 'sales-order-sales'],
  ['layla', 'sales/invoices', 'New invoice', 'invoice-owner'], ['aisha', 'sales/invoices', 'New invoice', 'invoice-sales'],
  ['layla', 'sales/returns', 'New sales return', 'sales-return-owner'], ['arjun', 'sales/returns', 'New sales return', 'sales-return-finance'],
  ['layla', 'crm/pipeline', 'New deal', 'deal-owner'], ['aisha', 'crm/pipeline', 'New deal', 'deal-sales'],
  ['layla', 'crm/leads', 'New lead', 'lead-owner'], ['aisha', 'crm/leads', 'New lead', 'lead-sales'],
  ['layla', 'crm/activities', 'New task', 'task-owner'], ['aisha', 'crm/activities', 'New task', 'task-sales'],
  ['layla', 'crm/complaints', 'New complaint', 'complaint-owner'], ['aisha', 'crm/complaints', 'New complaint', 'complaint-sales'],
  ['layla', 'procurement/orders', 'New purchase order', 'po-owner'], ['arjun', 'procurement/orders', 'New purchase order', 'po-finance'],
  ['layla', 'procurement/returns', 'New purchase return', 'purchase-return-owner'], ['yousuf', 'procurement/returns', 'New purchase return', 'purchase-return-warehouse'],
  ['layla', 'finance/bills', 'New bill', 'bill-owner'], ['arjun', 'finance/bills', 'New bill', 'bill-finance'],
  ['layla', 'finance/receipts', 'New receipt', 'receipt-owner'], ['arjun', 'finance/receipts', 'New receipt', 'receipt-finance'],
  ['layla', 'finance/supplier-payments', 'Pay supplier', 'supplier-payment-owner'], ['arjun', 'finance/supplier-payments', 'Pay supplier', 'supplier-payment-finance'],
  ['layla', 'finance/journal', 'New journal entry', 'journal-owner'], ['arjun', 'finance/journal', 'New journal entry', 'journal-finance'],
  ['layla', 'finance/cheques', 'Receive cheque', 'pdc-owner'], ['arjun', 'finance/cheques', 'Receive cheque', 'pdc-finance'],
  ['layla', 'finance/assets', 'Add asset', 'asset-owner'], ['arjun', 'finance/assets', 'Add asset', 'asset-finance'],
  ['layla', 'inventory/transfers', 'New transfer', 'transfer-owner'], ['yousuf', 'inventory/transfers', 'New transfer', 'transfer-warehouse'],
  ['layla', 'inventory/entries', 'Material issue', 'material-issue-owner'], ['yousuf', 'inventory/entries', 'Material issue', 'material-issue-warehouse'],
  ['layla', 'inventory/damage', 'New damage entry', 'damage-owner'], ['yousuf', 'inventory/damage', 'New damage entry', 'damage-warehouse'],
  ['layla', 'projects/list', 'New project', 'project-owner'], ['layla', 'projects/service', 'New service call', 'service-call-owner'],
]

for (const [who, path, entry, name] of PANELS) {
  test(`${who}: ${entry} has Reset and Cancel beside Save; Reset clears and stays, Cancel closes`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/#/' + path)
    await page.locator('main').getByRole('button', { name: entry, exact: true }).first().click()
    // returns start from the invoice or order they return: pick the first one offered
    const pick = page.getByTestId('pick-list')
    const picker = top(page).getByTestId('pick-filter')
    if (await picker.isVisible({ timeout: 1500 }).catch(() => false)) {
      await picker.fill('×') // every document with something to take back: none is listed before a party or a filter (owner, 28 Dec)
      if (!(await pick.isVisible())) {
        // nothing to return yet in this database: the Owner posts a delivered invoice, or receives a Sharjah PO, then the role opens the return again
        await signIn(page, 'layla')
        if (path === 'sales/returns') await post(page, '/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'LED-12', qty: 2 }] })
        else { const po = await post(page, '/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'LED-18', qty: 5, unitPrice: '29' }] }); await post(page, `/purchase-orders/${po.id}/confirm`, {}); await post(page, `/purchase-orders/${po.id}/receive`, {}) }
        await signIn(page, who)
        await page.goto('/#/' + path)
        await page.locator('main').getByRole('button', { name: entry, exact: true }).first().click()
        await picker.fill('×')
      }
      await expect(pick).toBeVisible()
      await pick.locator('tbody tr').first().click()
    }
    const foot = top(page).locator('.drawer-foot')
    await expect(foot.getByTestId('form-reset')).toBeVisible()
    await expect(foot.getByTestId('form-cancel')).toBeVisible()
    // they sit after the screen's own Save, in the same row
    const btns = await foot.locator('button').allInnerTexts()
    expect(btns.slice(-2)).toEqual(['Reset', 'Cancel'])
    // type, then Reset: it asks, clears, and the form stays open
    const { box, v } = await textBox(page)
    await box.fill(v)
    await shot(page, `rc-${name}-1-filled`)
    await foot.getByTestId('form-reset').click()
    await expect(page.locator('.modal')).toContainText('Clear what you entered?')
    await shot(page, `rc-${name}-2-reset-asks`)
    await page.getByTestId('reset-yes').click()
    await expect(page.locator('.modal')).toHaveCount(0)
    await expect(top(page).getByTestId('form-reset')).toBeVisible()
    expect(await anyHas(page, v)).toBe(false)
    await shot(page, `rc-${name}-3-after-reset`)
    // Keep editing on the question keeps what was typed
    await (await textBox(page)).box.fill(v)
    await top(page).getByTestId('form-reset').click()
    await page.getByTestId('reset-keep').click()
    expect(await anyHas(page, v)).toBe(true)
    // Cancel with something typed asks before throwing it away, as Esc and Close always did
    await top(page).getByTestId('form-cancel').click()
    await expect(page.locator('.modal')).toContainText('Discard what you entered?')
    await page.getByTestId('discard-yes').click()
    await expect(page.locator('aside.drawer')).toHaveCount(0)
    await expect(page.locator('main')).toBeVisible()
    await shot(page, `rc-${name}-4-cancelled`)
    // Cancel on an untouched form closes straight away
    await page.locator('main').getByRole('button', { name: entry, exact: true }).first().click()
    if (await picker.waitFor({ timeout: 1500 }).then(() => true, () => false)) { await picker.fill('×'); await pick.locator('tbody tr').first().click() }
    await top(page).getByTestId('form-cancel').click()
    await expect(page.locator('aside.drawer')).toHaveCount(0)
  })
}

test('owner, then HR: Log time has Reset and Cancel once there is an open project to log against', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/projects/list')
  await page.getByTestId('project-new').click()
  await page.getByTestId('project-name').fill('Reset check fit-out')
  await page.getByTestId('project-customer').selectOption({ index: 2 })
  await page.getByTestId('project-value').fill('12000')
  await page.getByTestId('project-save').click()
  await expect(page.locator('.toast').last()).not.toHaveClass(/err/)
  await page.keyboard.press('Escape')
  for (const who of ['layla', 'mariam']) {
    await signIn(page, who)
    await page.goto('/#/projects/timesheets')
    await page.getByTestId('time-new').click()
    const foot = top(page).locator('.drawer-foot')
    expect((await foot.locator('button').allInnerTexts()).slice(-3)).toEqual(['Save', 'Reset', 'Cancel'])
    await top(page).getByTestId('time-hours').fill('3')
    await shot(page, `rc-timesheet-${who}-filled`)
    await foot.getByTestId('form-reset').click()
    await page.getByTestId('reset-yes').click()
    await expect(top(page).getByTestId('time-hours')).toHaveValue('8') // back to the form's starting value
    await top(page).getByTestId('form-cancel').click()
    await expect(page.locator('aside.drawer')).toHaveCount(0)
  }
})

test('saved documents and "+ New" master popups do not get Reset or Cancel', async ({ page }) => {
  await signIn(page, 'layla')
  // fill an enquiry, Reset it, fill it again and save: the save still works after a reset, and the saved enquiry opens
  await page.goto('/#/sales/enquiries')
  await page.getByTestId('enq-new').click()
  await page.getByTestId('enq-customer').selectOption('c3')
  await page.getByTestId('enq-subject').fill('Wrong subject typed first')
  await page.getByTestId('form-reset').click()
  await page.getByTestId('reset-yes').click()
  await expect(page.getByTestId('enq-subject')).toHaveValue('')
  await page.getByTestId('enq-customer').selectOption('c3')
  await page.getByTestId('enq-subject').fill('Reset check: LED panels after a reset')
  await addItem(page, 'LED-12')
  await page.getByTestId('enq-save').click()
  await page.getByTestId('enq-submit').click() // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(page.locator('.toast').last()).toContainText(/Enquiry ENQ-.+ submitted/)
  await expect(top(page)).toContainText('Reset check: LED panels after a reset')
  await expect(page.getByTestId('form-reset')).toHaveCount(0)
  await expect(page.getByTestId('form-cancel')).toHaveCount(0)
  await shot(page, 'rc-90-invoice-view-none')
  await page.keyboard.press('Escape')
  await expect(page.locator('aside.drawer')).toHaveCount(0)
  await page.goto('/#/sales/invoices')
  // the popup over a new invoice has its own Save only; the invoice underneath keeps its Reset and Cancel
  await page.locator('main').getByRole('button', { name: 'New invoice', exact: true }).first().click()
  // BR-07: customers are picked, not created, on documents; the new item popup is the full-form popup to check
  await page.getByTestId('line-add-item').selectOption('__new__')
  await expect(page.locator('aside.drawer')).toHaveCount(2)
  await expect(top(page).getByTestId('form-reset')).toHaveCount(0)
  await shot(page, 'rc-91-new-item-popup-none')
  await page.keyboard.press('Escape')
  await expect(page.locator('aside.drawer')).toHaveCount(1)
  await expect(top(page).getByTestId('form-reset')).toBeVisible()
})

test('warehouse: a new material request has Reset and Cancel beside Send for approval', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/requests')
  await page.getByTestId('mr-new').click()
  const row = page.getByTestId('mr-save').locator('..')
  await expect(row.getByTestId('form-reset')).toBeVisible()
  await expect(row.getByTestId('form-cancel')).toBeVisible()
  await page.getByTestId('mr-purpose').fill(MARK)
  await shot(page, 'rc-20-mr-filled')
  await row.getByTestId('form-reset').click()
  await page.getByTestId('reset-yes').click()
  await expect(page.getByTestId('mr-purpose')).toHaveValue('')
  await shot(page, 'rc-21-mr-after-reset')
  await row.getByTestId('form-cancel').click()
  await expect(page.getByTestId('mr-save')).toHaveCount(0)
  await expect(page.getByTestId('mr-new')).toBeVisible()
})

for (const who of ['layla', 'arjun']) {
  test(`${who}: a new request for quotation has Reset and Cancel; Reset puts the suppliers back`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/#/procurement/rfqs')
    await page.getByTestId('rfq-new').click()
    // UAT 21 Dec: suppliers start unticked, so tick two and check Reset clears them again.
    const chips = page.getByTestId('rfq-sups').locator('input:checked')
    await expect(chips).toHaveCount(0)
    const boxes = page.getByTestId('rfq-sups').locator('input[type=checkbox]')
    await boxes.nth(0).check()
    await boxes.nth(1).check()
    await expect(chips).toHaveCount(2)
    await page.getByTestId('form-reset').click()
    await page.getByTestId('reset-yes').click()
    await expect(chips).toHaveCount(0)
    await shot(page, `rc-22-rfq-${who}`)
    await page.getByTestId('form-cancel').click()
    await expect(page.getByTestId('rfq-save')).toHaveCount(0)
  })
  test(`${who}: opening an LC has Reset and Cancel`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/#/procurement/lcs')
    await page.getByTestId('lc-new').click()
    await page.getByTestId('lcf-ref').fill(MARK)
    await page.getByTestId('lcf-amount').fill('5000')
    await shot(page, `rc-23-lc-${who}-filled`)
    await page.getByTestId('form-reset').click()
    await page.getByTestId('reset-yes').click()
    await expect(page.getByTestId('lcf-ref')).toHaveValue('')
    await expect(page.getByTestId('lcf-amount')).toHaveValue('')
    await page.getByTestId('form-cancel').click()
    await expect(page.getByTestId('lcf-save')).toHaveCount(0)
  })
}

for (const who of ['layla', 'mariam']) {
  test(`${who}: a new leave request has Reset and Cancel`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/#/hr/leave')
    await page.getByTestId('lv-new').click()
    await page.getByTestId('lv-type').selectOption('Sick')
    await page.getByTestId('lv-note').fill(MARK)
    await page.getByTestId('form-reset').click()
    await page.getByTestId('reset-yes').click()
    await expect(page.getByTestId('lv-type')).toHaveValue('Annual')
    await expect(page.getByTestId('lv-note')).toHaveValue('')
    await shot(page, `rc-24-leave-${who}`)
    await page.getByTestId('form-cancel').click()
    await expect(page.getByTestId('lv-save')).toHaveCount(0)
  })
}

test('warehouse: stock count offers Reset only once something is counted', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/count')
  await expect(page.getByTestId('count-post')).toBeVisible()
  await expect(page.getByTestId('form-reset')).toHaveCount(0)
  const first = page.locator('input.amt[data-testid^="count-"]').first()
  await first.fill('3')
  await expect(page.getByTestId('form-reset')).toBeVisible()
  await shot(page, 'rc-25-count-reset')
  await page.getByTestId('form-reset').click()
  await page.getByTestId('reset-yes').click()
  await expect(first).toHaveValue('')
  await expect(page.getByTestId('form-reset')).toHaveCount(0)
})

test('warehouse: packing a delivery has Reset and Cancel', async ({ page }) => {
  // a Sharjah delivery waiting to be packed, made here so the check never depends on what ran before
  await signIn(page, 'layla')
  const inv = await post(page, '/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'LED-12', qty: 1 }] }) as { delivery: { docNo: string } }
  await signIn(page, 'yousuf')
  await page.goto('/#/sales/packages')
  const pack = page.getByTestId(`pkg-pack-${inv.delivery.docNo}`)
  await expect(pack).toBeVisible()
  await pack.click()
  await page.getByTestId('pkg-notes').fill(MARK)
  await page.getByTestId('pkg-weight').fill('4')
  await page.getByTestId('form-reset').click()
  await page.getByTestId('reset-yes').click()
  await expect(page.getByTestId('pkg-notes')).toHaveValue('')
  await expect(page.getByTestId('pkg-boxes')).toHaveValue('1')
  await shot(page, 'rc-26-pack')
  await page.getByTestId('form-cancel').click()
  await expect(page.getByTestId('pkg-save')).toHaveCount(0)
})

test('owner: a new inter-company charge has Raise charge, Reset and Cancel in the same order as every panel', async ({ page }) => {
  await signIn(page, 'layla')
  // a sister company the Owner may post to, made here if the group has none yet
  const g = await (await page.request.get('/api/interco')).json() as { companies: { actions: string[] }[] }
  if (!g.companies.some(c => c.actions.includes('charge'))) await post(page, '/companies', { name: `Marwa Coast Logistics ${Date.now().toString(36).slice(-4)}`, branch: { code: 'jaf', name: 'Jebel Ali', city: 'Dubai' } })
  await page.goto('/#/finance/group')
  const nw = page.getByTestId('icx-new')
  await expect(nw).toBeVisible()
  await nw.click()
  await page.getByTestId('icx-memo').fill(MARK)
  await page.getByTestId('icx-net').fill('100')
  await expect(page.locator('.modal-actions').first().locator('button')).toHaveText(['Raise charge', 'Reset', 'Cancel']) // the same order as every side panel: Save, Reset, Cancel (9 Dec)
  await page.getByTestId('form-reset').click()
  await page.getByTestId('reset-yes').click()
  await expect(page.getByTestId('icx-memo')).toHaveValue('')
  await expect(page.getByTestId('icx-net')).toHaveValue('')
  await shot(page, 'rc-27-interco')
})
