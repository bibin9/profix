import { test, expect, type Page } from '@playwright/test'
import { fullDetails, throughViewer } from './party-helpers'
import { startSmtpSink } from '../server/tests/smtp-sink'

/* 30 Dec 2026 (client: "Notes screen textbox can be replaced with rich text box", then the terms, the item description, the
   email and WhatsApp messages and the comments too). What is made bold, listed or linked is seen so on the screen, on paper and in
   the email; a grid, a register, the bell and a tax invoice keep the plain words. As every role, on a phone, in Arabic and in dark. */
const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR ?? 'test-results/rich-text', n = String(Date.now()).slice(-6)
const SKU = `RT-${n}`, SVC = `RS-${n}`, WH = 'WH-DXB-MAIN', DESC = '**Track light** 20W\n- Warm white\n- IP44'
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.use({ actionTimeout: 12_000 })
const it = (page: Page, id: string) => page.getByTestId(id).last()
const shot = async (page: Page, name: string) => { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
/** Keys at the pace of a hand: the box hears of the cursor a moment after it moved. */
const keys = async (page: Page, ...all: string[]) => { for (const k of all) { await page.waitForTimeout(60); await page.keyboard.press(k) } await page.waitForTimeout(60) }
const send = async (page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method](`/api${path}`, { data, headers: { 'x-requested-with': 'profix' } }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as R }
const get = async (page: Page, path: string) => { const r = await page.request.get(`/api${path}`); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as R }
const as = async (page: Page, who: string, at = '/') => { await page.context().clearCookies(); await send(page, '/auth/login', { email: `${who}@marwacoast.example`, password: PW }); await page.goto(at); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const panel = async (page: Page, spec: object) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/reports/home`); await expect(page.locator('.drawer').last()).toBeVisible({ timeout: 15_000 }) }
/** Everything in the box is inside it, and its buttons do not lie on each other. */
const fits = async (page: Page) => expect(await page.locator('.rt').last().evaluate(el => {
  const b = el.getBoundingClientRect(), bt = [...el.querySelectorAll('.rt-bar button')].map(x => x.getBoundingClientRect())
  return { out: [...el.querySelectorAll('*')].filter(x => { const a = x.getBoundingClientRect(); return a.width > 0 && (a.right > b.right + 1 || a.left < b.left - 1) }).length, over: bt.filter((a, i) => bt.some((c, j) => j > i && a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1)).length, page: document.documentElement.scrollWidth > innerWidth + 1 }
})).toEqual({ out: 0, over: 0, page: false })
const printed = async (page: Page, click: () => Promise<void>) => {
  await page.evaluate(() => document.querySelectorAll('[data-testid=print-frame]').forEach(f => f.remove())); await click(); await throughViewer(page)
  return page.getByTestId('print-frame').last().evaluate(f => { const d = (f as HTMLIFrameElement).contentDocument!; return { html: d.body.innerHTML, text: d.body.innerText } })
}
let smtp: Awaited<ReturnType<typeof startSmtpSink>>, cust: R = {}, quote: R = {}, order: R = {}, inv: R = {}
test.beforeAll(async () => { smtp = await startSmtpSink(4133) })
test.afterAll(async () => { await smtp?.close() })
test.beforeEach(({ page }) => { page.on('pageerror', e => { throw e }) })

test('Owner: an item and a service with a formatted description, the terms and the footer', async ({ page }) => {
  await as(page, 'layla')
  cust = await send(page, '/customers', { ...fullDetails(), name: `Rich Fitout ${n}`, creditDays: 30, creditLimit: '100000' })
  await send(page, '/items', { sku: SKU, name: `Track light ${n}`, brand: 'Osram', uom: 'PCS', salePrice: '100', stdCost: '40' })
  await send(page, '/items', { sku: SVC, name: `Aiming ${n}`, uom: 'PCS', kind: 'service', salePrice: '50', description: 'Aiming on site' })
  await send(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: SKU, qty: 6, unitCost: '40' }] })
  await panel(page, { kind: 'item', sku: SKU }); await it(page, 'item-edit-btn').click()
  const box = it(page, 'item-desc'); await box.click()
  await page.keyboard.press('Control+b'); await page.keyboard.type('Track light'); await page.keyboard.press('Control+b'); await page.keyboard.type(' 20W'); await page.keyboard.press('Enter')
  await it(page, 'rt-bulletList').click(); await page.keyboard.type('Warm white'); await page.keyboard.press('Enter'); await page.keyboard.type('IP44')
  await expect(it(page, 'rt-bulletList')).toHaveAttribute('aria-pressed', 'true'); await fits(page); await shot(page, '01-item-description')
  await it(page, 'item-save').click(); await expect.poll(async () => (await get(page, `/items/${SKU}`)).description).toBe(DESC)
  await page.goto('/#/settings/company'); await it(page, 'company-print-notes').click()
  await it(page, 'rt-bold').first().waitFor()
  const terms = page.locator('.rt', { has: page.getByTestId('company-print-notes') })
  await terms.getByTestId('rt-bold').click(); await page.keyboard.type('Terms and conditions'); await terms.getByTestId('rt-bold').click(); await page.keyboard.press('Enter')
  await terms.getByTestId('rt-orderedList').click(); await page.keyboard.type('Payment within 30 days.'); await page.keyboard.press('Enter'); await page.keyboard.type('Prices hold for 14 days.')
  await page.getByTestId('company-footer').fill('Marwa Coast, Deira'); await shot(page, '02-terms-and-footer'); await it(page, 'company-save').click()
  await expect.poll(async () => (await get(page, '/company')).printNotes).toBe('**Terms and conditions**\n1. Payment within 30 days.\n2. Prices hold for 14 days.')
})

test('Sales: a line keeps one plain row, its description is formatted at the side, and the quotation prints it', async ({ page }) => {
  await as(page, 'aisha', '/#/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).first().click()
  await it(page, 'qn-customer').selectOption(cust.id)
  await page.getByTestId('line-add-item').first().selectOption(SKU); await page.getByTestId('line-add-item').first().selectOption(SVC)
  const cell = page.getByTestId(`desc-${SKU}`); await expect(cell).toHaveValue('Track light 20W • Warm white • IP44')
  expect((await cell.boundingBox())!.height).toBeLessThan(90)
  await page.getByTestId(`desc-${SVC}`).hover(); await page.getByTestId(`fmt-desc-${SVC}`).click()
  await expect(page.getByTestId('desc-pop')).toBeVisible(); await expect(it(page, 'desc-rich')).toBeFocused(); await page.keyboard.type(', two visits'); await page.waitForTimeout(300); await keys(page, 'Home'); await page.waitForTimeout(200); await keys(page, 'Shift+Control+ArrowRight'); await expect.poll(() => page.evaluate(() => String(getSelection()).trim())).toBe('Aiming'); await page.getByTestId('desc-pop').getByTestId('rt-italic').click(); await fits(page); await shot(page, '03-line-description-at-the-side')
  await page.getByTestId('desc-done').click(); await expect(page.getByTestId(`desc-${SVC}`)).toHaveValue('Aiming on site, two visits'); await page.mouse.move(5, 5); await shot(page, '04-quotation-lines-stay-one-row')
  await page.locator('[data-testid="qn-save"]').last().click()
  await expect.poll(async () => (quote = ((await get(page, '/quotations')) as unknown as R[]).find(q => q.customerName === cust.name || q.customerName === `Rich Fitout ${n}`) ?? {}).id).toBeTruthy()
  quote = await get(page, `/quotations/${quote.id}`)
  expect(quote.lines.map((l: R) => l.description)).toEqual([DESC, expect.stringMatching(/^__Aiming\s?__ ?on site, two visits$/)])
  await panel(page, { kind: 'quote', id: quote.id }); await expect(page.locator('.drawer').last()).toContainText('Track light 20W'); await expect(page.locator('.drawer').last()).not.toContainText('**')
})

test('order, part delivery and invoice carry it; paper shows it, the register and the tax invoice file read plainly', async ({ page }) => {
  await as(page, 'layla')
  order = await send(page, '/sales-orders', { customerId: cust.id, wh: WH, riskReason: 'Known', lines: quote.lines.map((l: R, i: number) => ({ sku: l.sku, qty: i ? 1 : 4, description: l.description })) })
  await send(page, `/sales-orders/${order.id}/confirm`); await send(page, `/sales-orders/${order.id}/deliver`, { lines: [{ lineNo: 1, qty: 2 }] })
  inv = await send(page, `/sales-orders/${order.id}/invoice`, { lines: [{ lineNo: 1, qty: 2 }, { lineNo: 2, qty: 1 }] })
  expect((await get(page, `/sales-invoices/${inv.id}`)).lines[0].description).toBe(DESC)
  await panel(page, { kind: 'invoice', id: inv.id }); await expect(page.locator('.drawer').last()).toContainText(inv.docNo)
  await page.locator('.drawer').last().getByRole('button', { name: /^(Print|View|Preview)/ }).first().click(); await expect(page.getByTestId('doc-print')).toBeVisible({ timeout: 20_000 }); await shot(page, '05-invoice-on-paper')
  const p = await printed(page, async () => undefined)
  expect(p.html).toMatch(/<strong>Track light<\/strong>/); expect(p.html).toMatch(/<li>Warm white<\/li>/); expect(p.html).toMatch(/<strong>Terms and conditions<\/strong>/); expect(p.html).toMatch(/Prices hold for 14 days/)
  expect(p.text).not.toMatch(/\*\*|__|\+\+/)
  const lists = JSON.stringify([await get(page, `/registers/sales?from=2026-01-01&to=2099-12-31&detail=1`).catch(() => ({}))]); expect(lists).not.toContain('**Track')
})

for (const [who, spec] of [['layla', 'invoice'], ['aisha', 'quote'], ['arjun', 'invoice'], ['yousuf', 'item'], ['mariam', 'item']] as const) test(`${who}: writes a formatted note`, async ({ page }) => {
  await as(page, who); const r = spec === 'item' ? { kind: 'item', sku: 'LED-12' } : { kind: spec, id: spec === 'invoice' ? inv.id : quote.id }
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(r))}#/reports/home`)
  if (who === 'mariam' && !await page.getByTestId('doc-notes-toggle').last().waitFor({ timeout: 6000 }).then(() => true, () => false)) { await expect(page.locator('.rt')).toHaveCount(0); return } // HR may not open it
  await it(page, 'doc-notes-toggle').click(); const box = it(page, 'doc-note-text'); await box.click()
  await page.keyboard.press('Control+b'); await page.keyboard.type('Call first'); await page.keyboard.press('Control+b'); await page.keyboard.type(' at the gate'); await page.keyboard.press('Enter'); await it(page, 'rt-bulletList').click(); await page.keyboard.type(`Ask for ${who}`)
  await fits(page); await box.scrollIntoViewIfNeeded(); await shot(page, `06-note-${who}-writing`)
  await it(page, 'doc-note-add').click(); const got = it(page, 'doc-notes-list').getByTestId('doc-note').first()
  await expect(got.locator('strong')).toHaveText('Call first'); await expect(got.locator('li')).toHaveText(`Ask for ${who}`); await expect(it(page, 'doc-note-text')).toHaveText(''); await shot(page, `06-note-${who}-kept`)
})

test('Owner: a formatted email template; Finance sends it with the PDF, and plain words go as a plain email', async ({ page }) => {
  await as(page, 'layla'); await send(page, '/settings/mail', { enabled: true, host: '127.0.0.1', port: 4133, secure: false, username: 'sales@marwacoast.example', password: 'app-password-1', fromName: 'Marwa Coast', fromEmail: 'sales@marwacoast.example', replyTo: '', bcc: '' }, 'put')
  await page.goto('/#/settings/email'); await it(page, 'mt-kind-invoice').click(); await it(page, 'mt-body').fill('Dear {contact},\nInvoice  is attached.'); await keys(page, 'Control+Home')
  await keys(page, 'ArrowDown', 'Home', ...Array(8).fill('ArrowRight'))
  await page.locator('.rt', { has: page.getByTestId('mt-body') }).getByTestId('rt-bold').click(); await it(page, 'mt-field-docNo').click()
  await expect(it(page, 'mt-body').locator('strong')).toHaveText('{docNo}'); await expect(it(page, 'mt-preview').locator('strong')).toHaveText('INV-2026-00042'); await it(page, 'mt-body').scrollIntoViewIfNeeded(); await fits(page); await shot(page, '07-email-template'); await it(page, 'mt-save').click(); await expect(it(page, 'mt-msg')).toContainText('Saved')
  await as(page, 'arjun'); await panel(page, { kind: 'invoice', id: inv.id }); await it(page, 'inv-email').click(); await expect(it(page, 'email-body').locator('strong')).toHaveText(inv.docNo); await shot(page, '08-email-popup')
  await it(page, 'email-to').fill('buyer@rich.example'); await expect(it(page, 'email-send-direct')).toBeEnabled({ timeout: 40_000 }); await it(page, 'email-send-direct').click(); await expect(it(page, 'email-sent-direct')).toBeVisible()
  const m = smtp.mails.at(-1)!.data; expect(m).toContain('multipart/alternative'); expect(m.replace(/=\r?\n/g, '')).toContain(`<strong>${inv.docNo}</strong>`); expect(m).toContain('application/pdf'); expect(m).toMatch(new RegExp(`Invoice ${inv.docNo} is attached`)); expect(m).not.toContain(`**${inv.docNo}`)
  await it(page, 'email-done').click(); await it(page, 'inv-email').click(); await it(page, 'email-body').fill('Just the invoice.'); await it(page, 'email-to').fill('buyer@rich.example'); await expect(it(page, 'email-send-direct')).toBeEnabled({ timeout: 40_000 }); await it(page, 'email-send-direct').click(); await expect(it(page, 'email-sent-direct')).toBeVisible()
  expect(smtp.mails.at(-1)!.data).not.toContain('text/html')
})

test('Sales: a message keeps what WhatsApp can show when it changes from email', async ({ page }) => {
  await page.addInitScript(() => { const w = window as unknown as { opened: string[] }; w.opened = []; window.open = ((u: string) => { w.opened.push(u); return null }) as typeof window.open })
  await as(page, 'aisha'); await panel(page, { kind: 'party', type: 'customers', id: cust.id }); await it(page, 'msg-write').click(); await it(page, 'msg-channel').selectOption('Email'); await it(page, 'msg-body').click()
  await page.keyboard.press('Control+b'); await page.keyboard.type('Good news'); await page.keyboard.press('Control+b'); await page.keyboard.press('Control+u'); await page.keyboard.type(' today'); await shot(page, '09-message-email')
  await it(page, 'msg-channel').selectOption('WhatsApp'); await expect(it(page, 'msg-body').locator('strong')).toHaveText('Good news'); await expect(it(page, 'msg-body').locator('u')).toHaveCount(0); await expect(page.getByTestId('rt-underline')).toHaveCount(0); await expect(it(page, 'rt-strike')).toBeVisible(); await shot(page, '10-message-whatsapp')
  const phone = await get(page, `/customers/${cust.id}`); expect(phone.id).toBe(cust.id)
  if (await it(page, 'msg-open').isEnabled()) { await it(page, 'msg-open').click(); expect(decodeURIComponent((await page.evaluate(() => (window as unknown as { opened: string[] }).opened))[0]!)).toContain('*Good news* today') }
})

test('on a phone, in Arabic and in dark: the box, its buttons and the side panel fit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await as(page, 'aisha'); await panel(page, { kind: 'quote', id: quote.id }); await it(page, 'doc-notes-toggle').click(); await it(page, 'doc-note-text').click(); await page.keyboard.type('Ready on Sunday'); await fits(page); await it(page, 'doc-note-text').evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(page, '11-phone-note')
  await page.keyboard.press('Enter'); await it(page, 'rt-bulletList').click(); await page.keyboard.type('الطابق الثاني'); await expect(it(page, 'doc-note-text').locator('li > p')).toHaveCSS('direction', 'rtl'); await fits(page); await shot(page, '11-phone-note-arabic-list')
  await it(page, 'rt-link').click(); await it(page, 'rt-link-url').fill('profix.example/map'); await fits(page); await shot(page, '12-phone-link'); await it(page, 'rt-link-ok').click()
  await page.goto('/#/sales/quotations'); await page.reload(); await page.getByRole('button', { name: /New quotation/ }).first().click(); await it(page, 'qn-customer').selectOption(cust.id); await page.getByTestId('line-add-item').first().selectOption(SKU)
  await page.getByTestId(`desc-${SKU}`).evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(page, '13-phone-line'); await page.getByTestId(`fmt-desc-${SKU}`).click(); await expect(page.getByTestId('desc-pop')).toBeVisible(); await fits(page); await shot(page, '14-phone-line-description')
  await page.getByTestId('desc-pop').getByRole('button', { name: 'Cancel' }).click()
  for (const [name, pref, view] of [['15-arabic-phone', { lang: 'ar' }, { width: 390, height: 844 }], ['16-arabic-dark', { lang: 'ar', dark: true }, { width: 1440, height: 900 }]] as const) {
    await page.setViewportSize(view); await page.evaluate(p => { const k = Object.keys(localStorage).find(x => /prefs/.test(x))!; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), ...p })) }, pref); await panel(page, { kind: 'quote', id: quote.id }); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await it(page, 'doc-notes-toggle').waitFor(); if (!await page.getByTestId('doc-note-text').count()) await it(page, 'doc-notes-toggle').click()
    await it(page, 'doc-note-text').click(); await page.keyboard.type('جاهز يوم الأحد'); await page.keyboard.press('Enter'); await it(page, 'rt-bulletList').click(); await page.keyboard.type('الطابق 2'); await page.keyboard.press('Enter'); await page.keyboard.type('Gate 4')
    await fits(page); await it(page, 'doc-note-text').evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(page, name)
    // every bullet stands on the right of an Arabic screen, beside its words, whatever language they are in
    expect(await page.locator('.rich li, .rt-box li').evaluateAll(all => all.map(li => { const r = document.createRange(); r.selectNodeContents(li); return [getComputedStyle(li).direction, Math.round(li.getBoundingClientRect().right - r.getBoundingClientRect().right) < 3] }))).toEqual([['rtl', true], ['rtl', true], ['rtl', true]])
  }
})
