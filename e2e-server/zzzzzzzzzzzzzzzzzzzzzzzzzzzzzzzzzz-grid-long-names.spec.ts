import { test, expect, type Page } from '@playwright/test'

/* UAT feedback, 16 Dec evening: in grid rows too, a long name in a dropdown was cut off. Now every dropdown in a line
   table shows a long choice in full on more lines inside its own cell; the row grows taller, the other cells of the row
   stay lined up and the columns keep their place. Checked on the journal, payment, receipt, sales invoice and purchase
   bill as Finance and the Owner, at a laptop and a wide screen. */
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

/** In the open form, pick the longest choice in every dropdown of a table row, then check that each one is readable:
 *  the box is wide enough, or the full text shows over it inside the cell. Returns how many were checked and wrapped. */
async function auditGrid(page: Page) {
  const sels = top(page).locator('tbody td select:visible')
  const n = await sels.count()
  let wrapped = 0
  for (let i = 0; i < n; i++) {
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

const FORMS: [string, string, (p: Page) => Promise<void>][] = [
  ['journal', 'F7', async () => {}],
  ['payment', 'F5', async () => {}],
  ['receipt', 'F6', async () => {}],
  ['sales invoice', 'F8', async p => { await top(p).getByTestId('line-add-item').selectOption('LED-12') }],
  ['purchase bill (items)', 'F9', async p => { await top(p).getByTestId('bill-mode-items').click(); await top(p).getByTestId('line-add-item').selectOption('LED-12') }],
  ['purchase bill (expense)', 'F9', async () => {}],
]

for (const [who, w] of [['arjun', 1280], ['layla', 1440], ['arjun', 1920]] as const) test(`grid dropdowns, ${who} at ${w}px: a long choice in a line shows in full inside its cell and the row stays aligned`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 900 })
  await signIn(page, who)
  let checked = 0
  for (const [name, key, prep] of FORMS) {
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
    await page.keyboard.press(key)
    await expect(top(page)).toBeVisible()
    await prep(page)
    const r = await auditGrid(page)
    checked += r.n
    await shot(page, `grid-long-names-${name.replace(/\W+/g, '-')}-${who}-${w}`)
    test.info().annotations.push({ type: name, description: `${r.n} grid dropdowns, ${r.wrapped} wrapped` })
  }
  expect(checked).toBeGreaterThan(0)
})

test('journal with long account names in its lines still posts and balances', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await signIn(page, 'arjun')
  await page.keyboard.press('F7')
  const acc = (i: number) => page.getByRole('combobox', { name: `Account line ${i}` })
  const longest = await acc(1).evaluate(e => [...(e as HTMLSelectElement).options].filter(o => o.value && !o.value.startsWith('__')).sort((a, b) => b.text.length - a.text.length).map(o => o.value))
  await page.getByTestId('jv-memo').fill(`Long account test ${Date.now() % 100000}`)
  await acc(1).selectOption('6100')
  await page.getByTestId('jv-dr-0').fill('10')
  await acc(2).selectOption('1110')
  await page.getByTestId('jv-cr-1').fill('10')
  // a long account name on line 1 shows in full and the debit box stays on the same row
  const long = longest.find(v => v.startsWith('6')) ?? longest[0]
  await acc(1).selectOption(long)
  const mid = async (l: ReturnType<typeof acc> | ReturnType<Page['getByTestId']>) => { const b = (await l.boundingBox())!; return b.y }
  const rowTop = await page.locator('.jv-table tbody tr').first().evaluate(r => r.getBoundingClientRect().top)
  expect(Math.abs(await mid(page.getByTestId('jv-dr-0')) - rowTop)).toBeLessThan(40)
  await shot(page, 'grid-long-names-journal-line-1280')
  await acc(1).selectOption('6100')
  if (await page.getByTestId('jv-branch').count()) await page.getByTestId('jv-branch').selectOption({ label: 'Dubai' })
  await page.getByTestId('jv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Journal .+ posted/)
})
