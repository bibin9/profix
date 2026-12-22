import { test, expect, type Page } from '@playwright/test'

/* UAT feedback, 16 Dec evening, on the purchase bill (Items, no PO): long supplier and store names were cut off, the item
   lines were not aligned, and the bill had an Open link the PO and SO forms do not need. Now the supplier and store take
   half a row each and a long name wraps to show in full; the lines use the same line editor as the PO; no Open link.
   Checked as Finance and the Owner, at a laptop and a wide screen, and the bill still saves and receives the stock. */
// saved bills land on their list here, as for a user (no older-test setting)
// written before Save then Submit (BR-104 stage 3): Save and Submit in one step, as before; no other saved settings
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://localhost:4100', localStorage: [{ name: 'profix.e2e.submitDrafts', value: '1' }] }] } })
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 })
}
const LONG_SUP = 'Brightway Lighting Manufacturing Co.'
const LONG_WH = 'Abu Dhabi Mussafah Warehouse'
const stock = async (page: Page) => Number(((await (await page.request.get('/api/stock?sku=LED-12')).json()) as { wh: string; onHand: string }[]).find(r => r.wh === 'WH-AUH-MUS')?.onHand ?? 0)

for (const [who, w] of [['arjun', 1280], ['layla', 1440], ['arjun', 1920]] as const) test(`purchase bill, items with no PO, ${who} at ${w}px: long supplier and store names show in full, PO-style lines, no Open link; it saves`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 900 })
  await signIn(page, who)
  const before = await stock(page)
  await page.keyboard.press('F9')
  await page.getByTestId('bill-mode-items').click()
  const sup = page.getByTestId('bill-items-supplier'), wh = page.getByTestId('bill-wh')
  await sup.selectOption({ label: LONG_SUP })
  await wh.selectOption({ label: LONG_WH })
  // no Open link beside them, as on the PO and SO
  await expect(page.getByTestId('bill-items-supplier-open')).toHaveCount(0)
  await expect(page.getByTestId('bill-wh-open')).toHaveCount(0)
  // each name is readable in full: either the box is wide enough, or the full name shows over it on more lines
  for (const [box, name] of [[sup, LONG_SUP], [wh, LONG_WH]] as const) {
    const fits = await box.evaluate(e => { const s = e as HTMLSelectElement; const c = document.createElement('canvas').getContext('2d')!; const cs = getComputedStyle(s); c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return c.measureText(s.selectedOptions[0].text).width <= s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 18 + 0.5 })
    const full = page.getByTestId(`${await box.getAttribute('data-testid')}-full`)
    if (fits) await expect(full).toHaveCount(0)
    else { await expect(full).toHaveText(name); const f = (await full.boundingBox())!, b = (await box.boundingBox())!; expect(f.x + f.width).toBeLessThanOrEqual(b.x + b.width - 18) }
  }
  // the lines: the PO's line editor, quantity, price and amount on one row
  await page.getByTestId('line-add-item').selectOption('LED-12')
  await page.getByTestId('qty-LED-12').fill('4')
  await page.getByTestId('amt-LED-12').fill('7.25')
  const mid = async (id: string) => { const b = (await page.getByTestId(id).boundingBox())!; return b.y + b.height / 2 }
  expect(Math.abs(await mid('qty-LED-12') - await mid('amt-LED-12'))).toBeLessThanOrEqual(2)
  await expect(page.getByTestId('bill-items-total')).toContainText('29.00')
  // UAT 16 Dec: each line's net, and the sum, VAT and total in a panel, as on the sales order
  await expect(page.getByTestId('net-LED-12')).toContainText('29.00')
  // Brightway is an overseas supplier: reverse charge, so no VAT is added to the bill
  await expect(page.getByTestId('bill-items-vat')).toContainText('0.00')
  await expect(page.getByTestId('bill-items-grand')).toContainText('29.00')
  await page.getByTestId('bill-ref').fill(`LN-${who}-${w}-${Date.now() % 100000}`)
  await page.getByTestId('bill-wh').scrollIntoViewIfNeeded()
  await shot(page, `bill-long-names-${who}-${w}`)
  await page.getByTestId('bill-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Bill .+ recorded/)
  // and the saved bill stays open in place of its form (UAT 21 Dec; it landed on the bills list from 17 Dec)
  await expect(page.locator('.drawer')).toHaveCount(1)
  await expect(page.locator('.drawer h2')).toContainText((await page.locator('.toast').last().innerText()).match(/[A-Z]+-\d{4}-\d{5}/)![0])
  await expect.poll(() => stock(page)).toBe(before + 4)
})
