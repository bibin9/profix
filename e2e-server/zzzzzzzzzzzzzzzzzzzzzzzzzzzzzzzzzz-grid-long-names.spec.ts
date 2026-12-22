import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { pickFirst } from './first-party'

/* UAT feedback, 16 Dec evening: in grid rows too, a long name in a dropdown was cut off. Now every dropdown in a line
   table shows a long choice in full on more lines inside its own cell; the row grows taller, the other cells of the row
   stay lined up and the columns keep their place. Checked on the journal, payment, receipt, sales invoice and purchase
   bill as Finance and the Owner, at a laptop and a wide screen. */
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
const top = (page: Page) => page.locator('.drawer').last()
/** A voucher key opens its form; just after a page load the key can come before the app listens, so press again until it opens. */
const press = async (page: Page, key: string) => { await expect(async () => { if (!await page.locator('.drawer').count()) await page.keyboard.press(key); await expect(page.locator('.drawer').last()).toBeVisible({ timeout: 1500 }) }).toPass({ timeout: 15_000 }) }

/** In the open form, pick the longest choice in every dropdown of a table row, then check that each one is readable:
 *  the box is wide enough, or the full text shows over it inside the cell. Returns how many were checked and wrapped. */
async function auditGrid(page: Page) {
  const sels = top(page).locator('tbody td select:visible')
  const n = await sels.count()
  let wrapped = 0
  for (let i = 0; i < n; i++) {
    // a choice can add or take away dropdowns in the row (client notes 17 Dec: a receivable account adds the customer,
    // a non-expense account drops the tax code), so the list is counted again before each one
    if (i >= await sels.count()) break
    const s = sels.nth(i)
    if (await s.isDisabled()) continue
    const v = await s.evaluate(e => {
      const o = [...(e as HTMLSelectElement).options].filter(x => x.value && !x.value.startsWith('__') && !x.disabled)
      return o.sort((a, b) => b.text.length - a.text.length)[0]?.value ?? ''
    })
    if (v) await s.selectOption(v)
  }
  await page.waitForTimeout(150)
  const bad = await top(page).locator('tbody td select:visible').evaluateAll(list => list.map(e => {
    const s = e as HTMLSelectElement, cs = getComputedStyle(s)
    const c = document.createElement('canvas').getContext('2d')!
    c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    const text = s.selectedOptions[0]?.text ?? ''
    const fits = c.measureText(text).width <= s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 18 + 0.5
    const ov = [...(s.parentElement?.children ?? [])].find(x => x.classList.contains('wrap-sel-text') || x.classList.contains('ms-sel-text')) as HTMLElement | undefined
    if (fits) return null
    if (!ov) return `${s.getAttribute('aria-label') ?? s.dataset.testid}: "${text}" cut off, no full text`
    const r = ov.getBoundingClientRect(), b = s.getBoundingClientRect(), td = s.closest('td')!.getBoundingClientRect()
    if (ov.textContent !== text) return `${s.getAttribute('aria-label')}: shows "${ov.textContent}" not "${text}"`
    if (r.right > td.right + 1 || r.left < td.left - 1) return `${s.getAttribute('aria-label')}: full text spills out of its cell`
    if (r.bottom > b.bottom + 1) return `${s.getAttribute('aria-label')}: full text taller than its box`
    return 'wrapped'
  }))
  wrapped = bad.filter(x => x === 'wrapped').length
  expect(bad.filter(x => x && x !== 'wrapped')).toEqual([])
  // the row's cells stay in their columns: every cell of a row starts at the same top
  const rowsOk = await top(page).locator('tbody tr:visible').evaluateAll(rows => rows.every(r => {
    const tops = [...r.children].map(c => Math.round((c as HTMLElement).getBoundingClientRect().top))
    return tops.every(t => Math.abs(t - tops[0]) <= 1)
  }))
  expect(rowsOk).toBe(true)
  return { n, wrapped }
}

const FORMS: [string, string, (p: Page) => Promise<void>, string?][] = [
  ['journal', 'F7', async () => {}],
  ['payment', 'F5', async () => {}],
  ['receipt', 'F6', async () => {}],
  ['sales invoice', 'F8', async p => { await top(p).getByTestId('line-add-item').selectOption('LED-12') }, 'layla'], // Finance does not raise sales invoices
  ['purchase bill (items)', 'F9', async p => { await top(p).getByTestId('bill-mode-items').click(); await top(p).getByTestId('line-add-item').selectOption('LED-12') }],
  ['purchase bill (expense)', 'F9', async () => {}],
]

for (const [who, w] of [['arjun', 1280], ['layla', 1440], ['arjun', 1920]] as const) test(`grid dropdowns, ${who} at ${w}px: a long choice in a line shows in full inside its cell and the row stays aligned`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 900 })
  await signIn(page, who)
  let checked = 0
  for (const [name, key, prep, only] of FORMS) {
    if (only && only !== who) continue
    await page.goto('/')
    await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 30_000 })
    await press(page, key)
    await expect(top(page)).toBeVisible()
    await prep(page)
    const r = await auditGrid(page)
    checked += r.n
    await shot(page, `grid-long-names-${name.replace(/\W+/g, '-')}-${who}-${w}`)
    test.info().annotations.push({ type: name, description: `${r.n} grid dropdowns, ${r.wrapped} wrapped` })
  }
  expect(checked).toBeGreaterThan(0)
})

const LONG_ACC = 'Staff Accommodation, Transport and Visa Renewal Charges for the Abu Dhabi Mussafah Labour Camp'

for (const w of [1024, 1280, 1920]) test(`journal at ${w}px: a long account name in a line shows in full inside its cell, the amounts stay on the same row, and it posts`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 900 })
  await signIn(page, 'arjun')
  const name = `${LONG_ACC} ${w}`
  const r = await page.request.post('/api/accounts', { data: { name, type: 'Expense', groupId: 'g-indirect-exp' } })
  expect(r.ok()).toBe(true)
  const { code } = await r.json() as { code: string }
  await page.goto('/')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 30_000 })
  await press(page, 'F7')
  const acc = (i: number) => page.getByRole('combobox', { name: `Account line ${i}` })
  await page.getByTestId('jv-memo').fill(`Camp charges ${w} ${Date.now() % 100000}`)
  await acc(1).selectOption(code)
  await page.getByTestId('jv-dr-0').fill('10')
  await acc(2).selectOption('1110')
  await page.getByTestId('jv-cr-1').fill('10')
  // the dropdown fills its column, and the long name is readable in full inside the cell
  const cell = acc(1).locator('xpath=ancestor::td[1]')
  const cb = (await cell.boundingBox())!, sb = (await acc(1).boundingBox())!
  expect(sb.width).toBeGreaterThan(cb.width - 40)
  const full = cell.locator('.ms-sel-text')
  const fits = await acc(1).evaluate(e => { const s = e as HTMLSelectElement; const c = document.createElement('canvas').getContext('2d')!; const cs = getComputedStyle(s); c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return c.measureText(s.selectedOptions[0].text).width <= s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 18 + 0.5 })
  if (fits) await expect(full).toHaveCount(0)
  else { await expect(full).toHaveText(`${code} · ${name}`); const f = (await full.boundingBox())!; expect(f.x + f.width).toBeLessThanOrEqual(cb.x + cb.width + 1) }
  // the debit and credit boxes stay in the same row as the account
  const row = (await page.locator('.jv-table tbody tr').first().boundingBox())!
  for (const id of ['jv-dr-0']) { const b = (await page.getByTestId(id).boundingBox())!; expect(b.y).toBeGreaterThanOrEqual(row.y - 1); expect(b.y + b.height).toBeLessThanOrEqual(row.y + row.height + 1) }
  await shot(page, `grid-long-names-journal-long-account-${w}`)
  if (await page.getByTestId('jv-branch').count()) await page.getByTestId('jv-branch').selectOption({ label: 'Dubai' })
  await page.getByTestId('jv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Journal .+ posted/)
})

/* UAT 16 Dec: a click on a number box that already holds a number selects it, so typing replaces it with no backspace */
test('number boxes in lines: a click selects the number, typing replaces it (bill quantity and price, journal debit)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await press(page, 'F9')
  await page.getByTestId('bill-mode-items').click()
  await pickFirst(page, 'bill-items-supplier')
  await page.getByTestId('line-add-item').selectOption('LED-12')
  for (const [id, typed] of [['qty-LED-12', '4'], ['amt-LED-12', '7.25']] as const) {
    const box = page.getByTestId(id)
    await expect(box).not.toHaveValue('')
    await box.click()
    await page.waitForTimeout(50)
    await page.keyboard.type(typed)
    await expect(box).toHaveValue(typed)
  }
  await expect(page.getByTestId('bill-items-total')).toContainText('29.00')
  // a UAE VAT-registered supplier: 5% VAT on the standard-rated item, shown in the totals panel before saving
  await page.getByTestId('bill-items-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await expect(page.getByTestId('bill-items-vat')).toContainText('1.45')
  await expect(page.getByTestId('bill-items-grand')).toContainText('30.45')
  await shot(page, 'number-box-click-replaces-bill')
  // it saves for that total and the saved bill stays open (UAT 21 Dec; it landed on the bills list from 17 Dec)
  await page.getByTestId('bill-ref').fill(`NB-${Date.now() % 100000}`)
  await page.getByTestId('bill-wh').selectOption({ index: 0 })
  await page.getByTestId('bill-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Bill .+ recorded/)
  await expect(page.locator('.drawer')).toHaveCount(1)
  await expect(page.locator('.drawer h2')).toContainText((await page.locator('.toast').last().innerText()).match(/[A-Z]+-\d{4}-\d{5}/)![0])
  await shot(page, 'bill-saved-stays-on-bill')
  await page.goto('/')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 30_000 })
  await press(page, 'F7')
  const dr = page.getByTestId('jv-dr-0')
  await dr.fill('100'); await page.getByTestId('jv-memo').click()
  await dr.click(); await page.waitForTimeout(50); await page.keyboard.type('250')
  await expect(dr).toHaveValue('250')
})

/* UAT 16 Dec (screenshot of an order): the quantity box moved left or right from row to row, depending on whether the
   item had a unit dropdown (PKT, PCS) or a plain unit (CTN). Now the unit takes one fixed slot, so the quantity, unit and
   price boxes line up in columns on every line, on the sales invoice, the purchase order and the purchase bill. */
const U = String(Date.now()).slice(-5)
const PACKS = [`ALN-A-${U}`, `ALN-B-${U}`]
const lineX = (page: Page, prefix: string, skus: string[]) => Promise.all(skus.map(async s => { const b = (await top(page).getByTestId(`${prefix}-${s}`).boundingBox())!; return Math.round(b.x + b.width) }))
for (const w of [1100, 1280, 1440, 1920]) test(`line columns at ${w}px: quantity, unit and price boxes line up on every row (unit dropdown, plain unit, pack picked)`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 900 })
  await signIn(page, 'layla')
  for (const [i, sku] of PACKS.entries()) {
    const r = await page.request.post('/api/items', { data: { sku, name: i ? 'Post It Pad 3X4' : 'Bru Coffee Original 200 Grm', uom: 'PCS', brand: 'Philips', category: 'Accessories', stdCost: '7.5', salePrice: '13', units: i ? [{ uom: 'PKT', factor: '12' }, { uom: 'CTN', factor: '240' }] : [{ uom: 'BOX', factor: '10' }] } })
    expect([200, 201, 409], await r.text()).toContain(r.status())
  }
  const skus = [PACKS[1], PACKS[0], 'LED-12', 'SWT-1G']
  for (const [name, open] of [
    ['sales invoice', async () => { await press(page, 'F8') }],
    ['purchase bill', async () => { await press(page, 'F9'); await top(page).getByTestId('bill-mode-items').click() }],
  ] as const) {
    await page.goto('/')
    await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 30_000 })
    await open()
    for (const s of skus) { await addItem(top(page), s); await expect(top(page).getByTestId(`qty-${s}`)).toBeVisible() }
    await top(page).getByTestId(`uom-${PACKS[1]}`).selectOption('CTN')
    await top(page).locator('.line-table').scrollIntoViewIfNeeded()
    await shot(page, `line-columns-${name.replace(/\W+/g, '-')}-${w}`)
    for (const p of ['qty', 'amt']) {
      const xs = await lineX(page, p, skus)
      expect(Math.max(...xs) - Math.min(...xs), `${name}: ${p} boxes at ${xs.join(', ')}`).toBeLessThanOrEqual(1)
    }
    // UAT 17 Dec: a big line (over AED 1,000,000) shows its check note under the quantity; the box stays in its column
    await top(page).getByTestId('qty-LED-12').fill('100000')
    await top(page).getByTestId('amt-LED-12').fill('15')
    await expect(top(page).locator('.line-limit-note').first()).toBeVisible()
    await shot(page, `line-columns-big-line-${name.replace(/\W+/g, '-')}-${w}`)
    const xs2 = await lineX(page, 'qty', skus)
    expect(Math.max(...xs2) - Math.min(...xs2), `${name}: qty boxes with a note at ${xs2.join(', ')}`).toBeLessThanOrEqual(1)
    const q = (await top(page).getByTestId('qty-LED-12').boundingBox())!, note = (await top(page).locator('.line-limit-note').first().boundingBox())!
    expect(note.y).toBeGreaterThanOrEqual(q.y + q.height - 1)
    expect(await top(page).getByTestId('qty-LED-12').evaluate(e => (e as HTMLInputElement).scrollWidth <= (e as HTMLInputElement).clientWidth + 1)).toBe(true)
    // UAT 17 Dec: quantity heading and number are left-aligned; the price stays right-aligned
    const align = (el: Element) => getComputedStyle(el).textAlign
    expect(['start', 'left']).toContain(await top(page).getByTestId('qty-LED-12').evaluate(align))
    expect(['start', 'left']).toContain(await top(page).locator('th.lc-qty-h').first().evaluate(align))
    expect(['end', 'right']).toContain(await top(page).getByTestId('amt-LED-12').evaluate(align))
  }
})
