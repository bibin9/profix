import { readFileSync } from 'node:fs'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* 31 Dec (client): Settings, Print Templates. The owner designs the company's documents on a computer and a phone: drags the logo,
   chooses the fields, columns, font and words, and picks a template for each document type. Every ready-made page is checked with
   all thirty document types. The documents themselves, as each role, are in zzzzzz-print-templates-documents. Screenshots to
   SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const LOGO = `data:image/png;base64,${readFileSync(new URL('../server/assets/delmon-logo.png', import.meta.url)).toString('base64')}`
const shot = async (page: Page, name: string, fullPage = false) => { if (SHOTS) { await page.locator('.toast').first().waitFor({ state: 'hidden', timeout: 9000 }).catch(() => {}); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const send = async (page: Page, method: 'post' | 'put', path: string, data: object = {}) => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const templates = async (page: Page) => { await page.goto('about:blank'); await page.goto('/#/settings/print-templates'); await expect(page.getByTestId('tp-cards')).toBeVisible({ timeout: 20_000 }) }
const box = async (l: Locator) => (await l.boundingBox())!
/** Nothing on the page is wider than the paper, and no part lies over another. */
const neat = async (sheet: Locator, what = '') => {
  const wrong = await sheet.evaluate(h => { const r = h.shadowRoot!, pp = r.querySelector('.pp')!.getBoundingClientRect(), all = Array.from(r.querySelectorAll<HTMLElement>('[data-b]')).filter(e => e.getClientRects().length).map(e => ({ id: e.dataset.b!, b: e.getBoundingClientRect() }))
    const out = all.filter(x => x.b.right > pp.right + 1 || x.b.left < pp.left - 1).map(x => `${x.id} leaves the page`)
    for (const e of Array.from(r.querySelectorAll<HTMLElement>('.pt-b, .pt-b td, .pt-b dd'))) if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth) out.push(`${e.className || e.tagName} spills: ${e.textContent!.slice(0, 40)}`)
    for (const [i, a] of all.entries()) for (const c of all.slice(i + 1)) if (Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left) > 1 && Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top) > 1) out.push(`${a.id} over ${c.id}`)
    return out })
  expect.soft(wrong, what).toEqual([])
}
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)

test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 10_000 })
test.beforeEach(({ page }) => { forgetBranches(); page.on('pageerror', e => { throw e }) })

test('setup (owner): the company has a logo and an address', async ({ page }) => {
  await signIn(page, 'layla'); const c = await get(page, '/company')
  await send(page, 'put', '/company', { version: c.version, name: c.name, legalName: c.legalName, trn: c.trn, address: 'Warehouse 12, Al Quoz Industrial 3, Dubai', phone: '+971 4 555 0100', email: 'accounts@marwacoast.example', printBank: 'Emirates NBD\nIBAN AE07 0331 2345 6789 0123 456', printNotes: 'Goods sold are not taken back after 7 days.', logoUrl: LOGO })
})

test('owner: makes an invoice template, moves the logo by dragging, changes fields, columns, font and words, and saves it', async ({ page }) => {
  test.setTimeout(150_000); await signIn(page, 'layla')
  // from the menu, one place only
  await page.goto('/#/reports/home'); await page.getByRole('button', { name: /^Settings/ }).first().click()
  await page.getByTestId('snav-rules').click(); await shot(page, '01-menu'); await page.getByRole('menuitem', { name: /Print Templates/ }).or(page.getByRole('button', { name: /^Print Templates/ })).first().click()
  await expect(page.getByRole('heading', { name: 'Print Templates' })).toBeVisible(); await expect(page.getByTestId('tp-use-all')).toHaveValue(''); await shot(page, '02-print-templates', true)
  await page.getByTestId('tp-new').click(); await page.getByTestId('tp-new-save').click(); await expect(page.getByTestId('tp-new-popup')).toContainText('Enter a name for the template.')
  await page.getByTestId('tp-new-name').fill('Invoice, logo on the right'); await page.getByTestId('tp-preset-logo-left').check(); await page.getByTestId('tp-kind-tax-invoice').check(); await page.getByTestId('tp-kind-credit-note').check(); await shot(page, '03-new-template')
  await page.getByTestId('tp-new-save').click()
  const sheet = page.getByTestId('td-page'), part = (id: string) => sheet.locator(`[data-b="${id}"]`)
  await expect(sheet).toContainText('Tax Invoice'); await expect(page.getByTestId('td-save')).toBeDisabled(); await expect(page.getByTestId('td-undo')).toBeDisabled(); await shot(page, '04-designer')
  // the logo starts on the left; it is dragged to the right of the title
  const mid = async () => { const s = await box(sheet); return s.x + s.width / 2 }
  expect((await box(part('logo').locator('img'))).x).toBeLessThan(await mid())
  const a = await box(part('logo')), t = await box(part('title'))
  await page.mouse.move(a.x + 40, a.y + 25); await page.mouse.down(); await page.mouse.move(a.x + 80, a.y + 40, { steps: 4 }); await page.mouse.move(t.x + t.width - 8, t.y + t.height / 2, { steps: 6 }); await expect(page.locator('.td-drop')).toBeVisible(); await shot(page, '05-dragging-the-logo'); await page.mouse.up()
  await page.getByTestId('td-align-right').click()
  expect((await box(part('logo').locator('img'))).x).toBeGreaterThan(await mid()); await expect(page.getByTestId('td-part')).toContainText('Company logo'); await shot(page, '06-logo-moved')
  await page.getByTestId('td-undo').click(); await page.getByTestId('td-undo').click(); expect((await box(part('logo').locator('img'))).x).toBeLessThan(await mid()); await page.getByTestId('td-redo').click(); await page.getByTestId('td-redo').click()
  expect((await box(part('logo').locator('img'))).x).toBeGreaterThan(await mid())
  // fields
  await part('party').click(); await page.getByTestId('td-on-party:email').uncheck(); await page.getByTestId('td-label-party:label').fill('Sold to'); await expect(part('party')).toContainText('Sold to'); await expect(part('party')).not.toContainText('Email'); await shot(page, '07-customer-fields')
  await part('facts').click(); await page.getByTestId('td-up-facts:Due date').click(); await page.getByTestId('td-label-facts:Due date').fill('Pay by'); await expect(part('facts').locator('dt').nth(1)).toContainText('Pay by')
  // own words with a field of the document
  await page.getByTestId('td-back').click(); await page.getByTestId('td-add-text').click(); await page.getByTestId('td-text').click(); await page.keyboard.type('Quote '); await page.getByTestId('td-insert-Number').click(); await page.keyboard.type(' when you pay.'); await expect(part('text1')).toContainText('Quote INV-0001 when you pay.'); await shot(page, '08-own-text')
  // columns and page
  await page.getByTestId('td-tab-columns').click(); await expect(page.getByTestId('td-col-rate')).toBeDisabled(); await page.getByTestId('td-col-origin').uncheck(); await page.getByTestId('td-label-col:qty').fill('Quantity'); await page.getByTestId('td-col-width-qty').fill('28'); await page.getByTestId('td-col-up-vat').click(); await expect(sheet.locator('th').nth(2)).toContainText('Quantity'); await expect(sheet).not.toContainText('HS 85'); await shot(page, '09-columns')
  await page.getByTestId('td-tab-page').click(); await page.getByTestId('td-font').selectOption('roboto'); await page.getByTestId('td-colour-1f3a5f').click(); await page.getByTestId('td-table-stripes').or(page.getByTestId('td-top')).first().focus(); await shot(page, '10-page')
  expect(await sheet.evaluate(h => getComputedStyle(h.shadowRoot!.querySelector('.pp')!).fontFamily)).toContain('Roboto')
  await neat(sheet)
  // what the law asks for is said when it is taken off
  await page.getByTestId('td-tab-parts').click(); await page.getByTestId('td-part-number').click(); await page.getByTestId('td-remove').click(); await expect(page.getByTestId('td-tax')).toContainText('the document number'); await shot(page, '11-tax-invoice-warning'); await page.getByTestId('td-undo').click(); await expect(page.getByTestId('td-tax')).toHaveCount(0)
  // leaving with changes asks first
  await page.getByTestId('doc-close').click(); await expect(page.getByTestId('td-leave')).toBeVisible(); await shot(page, '12-leaving-asks'); await page.getByTestId('td-leave-stay').click()
  await page.getByTestId('td-save').click(); await expect(page.locator('.toast').first()).toContainText('Invoice, logo on the right saved.'); await page.getByTestId('doc-close').click(); await expect(page.getByTestId('td')).toHaveCount(0)
  await expect(page.getByTestId('tp-use-tax-invoice').locator('option:checked')).toHaveText('Invoice, logo on the right')
})

test('owner: Close pressed at once after Save closes the designer; a save that is refused asks', async ({ page }) => {
  await signIn(page, 'layla'); await templates(page); const card = page.locator('.tp-card', { hasText: 'Invoice, logo on the right' }), save = page.getByTestId('td-save'), size = page.getByTestId('td-top')
  let answer: 'slow' | 'refuse' = 'slow'
  await page.route('**/api/company/print-templates/*', async r => { await new Promise(d => setTimeout(d, 900)); if (answer === 'refuse') await r.fulfill({ status: 500, json: { error: 'x', message: 'Try again later.' } }); else await r.continue() })
  const open = async () => { await card.locator('.tp-mini').click(); await page.getByTestId('td-tab-page').click() }
  // Close while the save is on its way: nothing is asked, it closes once saved, and the change is kept
  await open(); await size.fill('12'); await save.click(); await page.getByTestId('doc-close').click(); await expect(page.getByTestId('td-leave')).toHaveCount(0); await expect(page.getByTestId('td')).toHaveCount(0)
  await open(); await expect(size).toHaveValue('12')
  // what is changed while it is being saved stays on the screen, still to be saved
  await size.fill('14'); await save.click(); await size.fill('16'); await expect(page.locator('.toast').first()).toContainText('saved.'); await expect(size).toHaveValue('16'); await expect(save).toBeEnabled()
  // a save that is refused: the designer asks, nothing is lost
  answer = 'refuse'; await save.click(); await page.getByTestId('doc-close').click(); await expect(page.getByTestId('td-leave')).toBeVisible(); await shot(page, '12b-refused-save-asks'); await page.getByTestId('td-leave-stay').click(); await expect(size).toHaveValue('16')
  answer = 'slow'; await size.fill('0'); await save.click(); await page.keyboard.press('Escape'); await expect(page.getByTestId('td')).toHaveCount(0)
})

test('owner: a second template for the quotation with the logo in the centre, and one for the office and the store', async ({ page }) => {
  test.setTimeout(90_000); await signIn(page, 'layla'); await templates(page)
  const make = async (name: string, preset: string, kinds: string[]) => { await page.getByTestId('tp-new').click(); await page.getByTestId('tp-new-name').fill(name); await page.getByTestId(`tp-preset-${preset}`).check(); for (const k of kinds) await page.getByTestId(`tp-kind-${k}`).check(); await page.getByTestId('tp-new-save').click(); await expect(page.getByTestId('td')).toBeVisible(); await neat(page.getByTestId('td-page')); await page.getByTestId('doc-close').click(); await expect(page.getByTestId('td')).toHaveCount(0) }
  await make('Quotation, centred', 'centre', ['quotation']); await make('Store and buying', 'boxed', ['delivery-note', 'pick-list', 'transfer-note', 'purchase-order', 'payslip', 'receipt'])
  // the same name is refused; a copy gets a name of its own
  await page.getByTestId('tp-new').click(); await page.getByTestId('tp-new-name').fill('store and buying'); await page.getByTestId('tp-new-save').click(); await expect(page.getByTestId('tp-new-popup')).toContainText('Another template has this name.'); await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByTestId('tp-use-statement').selectOption({ label: 'Quotation, centred' }); await expect(page.locator('.toast').first()).toContainText('Statement of Account now uses Quotation, centred.')
  await shot(page, '13-templates-in-use', true)
  await page.getByTestId('tp-look-purchase-order').click(); await expect(page.getByTestId('tp-look')).toContainText('Purchase Order'); await shot(page, '14-look-purchase-order'); await page.getByRole('button', { name: 'Close' }).last().click()
})

test('every ready-made page is neat for every document type', async ({ page }) => {
  test.setTimeout(170_000); await signIn(page, 'layla'); await templates(page)
  for (const p of ['logo-left', 'logo-right', 'centre', 'band', 'boxed', 'printed']) {
    await page.getByTestId('tp-new').click(); await page.getByTestId('tp-new-name').fill(`Check ${p}`); await page.getByTestId(`tp-preset-${p}`).check(); await page.getByTestId('tp-new-save').click(); await expect(page.getByTestId('td-page')).toBeVisible()
    const kinds = await page.getByTestId('td-kind').locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value)); expect(kinds.length).toBe(30)
    for (const k of kinds) { await page.getByTestId('td-kind').selectOption(k); await expect(page.getByTestId('td-page').locator(`.pp[data-doc="${k}"]`)).toHaveCount(1); await neat(page.getByTestId('td-page'), `${p} ${k}`); if (p === 'band' && ['statement', 'payslip', 'purchase-order'].includes(k)) await shot(page, `15-band-${k}`) }
    await page.getByTestId('doc-close').click()
    await page.locator('.tp-card', { hasText: `Check ${p}` }).getByRole('button', { name: /^Delete/ }).click(); await page.getByTestId('tp-delete-yes').click(); await expect(page.locator('.tp-card', { hasText: `Check ${p}` })).toHaveCount(0)
  }
})

test('owner on a phone: the list, a new template and the designer with its buttons', async ({ page }) => {
  test.setTimeout(120_000); await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'layla'); for (const h of ['#/reports/home', '#/settings/print-templates']) await page.evaluate(x => { location.hash = x }, h); await expect(page.getByTestId('tp-cards')).toBeVisible(); await noSideScroll(page); await shot(page, 'phone-60-print-templates', true)
  await page.getByTestId('tp-new').click(); await noSideScroll(page); await shot(page, 'phone-61-new-template'); await page.getByTestId('tp-new-name').fill('Phone template'); await page.getByTestId('tp-new-save').click(); await expect(page.getByTestId('td')).toBeVisible(); await noSideScroll(page); await shot(page, 'phone-62-designer')
  await page.getByTestId('td-part-logo').click(); await shot(page, 'phone-63-logo'); const mid = async () => { const s = await box(page.getByTestId('td-page')); return s.x + s.width / 2 }, logo = page.getByTestId('td-page').locator('[data-b=logo] img')
  await page.getByTestId('td-move-up').click(); await page.getByTestId('td-align-right').click(); expect((await box(logo)).x).toBeGreaterThan(await mid()); await shot(page, 'phone-64-logo-moved')
  await page.getByTestId('td-tab-columns').click(); await shot(page, 'phone-65-columns'); await page.getByTestId('td-tab-page').click(); await shot(page, 'phone-66-page')
  // the phone's back asks before the changes are lost
  await page.goBack(); await expect(page.getByTestId('td-leave')).toBeVisible(); await shot(page, 'phone-67-leaving-asks'); await page.getByTestId('td-leave-save').click(); await expect(page.getByTestId('td')).toHaveCount(0); await expect(page.locator('.tp-card', { hasText: 'Phone template' })).toContainText('Not used yet')
})

test('Arabic: the list and the designer', async ({ page }) => {
  await signIn(page, 'layla'); await page.evaluate(() => localStorage.setItem('profix.lang', 'ar')); await templates(page)
  if (!(await page.getByRole('heading', { name: 'قوالب الطباعة' }).count())) { await page.getByTestId('lang-toggle').first().click(); await expect(page.getByRole('heading', { name: 'قوالب الطباعة' })).toBeVisible() }
  await shot(page, '70-arabic-list'); await page.locator('.tp-card', { hasText: 'Quotation, centred' }).locator('.tp-mini').click(); await expect(page.getByTestId('td')).toBeVisible(); await page.getByTestId('td-page').locator('[data-b=party]').click(); await shot(page, '71-arabic-designer'); await page.getByTestId('doc-close').click()
})

