import { test, expect, type Page } from '@playwright/test'

/* Every "+ New …" on every transaction screen, as every role (8 Dec: "when I click new supplier or items it goes out
   of that screen ... test each and every screen"). Each new-document screen is opened from Transactions; every list on
   it that offers "+ New …" is tried: a popup must open over the document, the document must stay in view underneath,
   and closing the popup must leave the user on the same document. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const closeAll = async (page: Page) => {
  for (let k = 0; k < 6 && (await page.locator('.drawer, .modal-wrap').count()); k++) {
    await page.keyboard.press('Escape')
    const d = page.getByRole('button', { name: /^Discard/ }); if (await d.count()) await d.first().click()
  }
}
const NEW = '__new__'

for (const who of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) {
  test(`${who}: every "+ New …" on every transaction screen opens a popup over the document and returns to it`, async ({ page }) => {
    test.setTimeout(300_000)
    await signIn(page, who)
    await page.goto('/#/transactions')
    await page.evaluate(() => { (window as unknown as { __noReload: number }).__noReload = 1 })
    if (who !== 'mariam') await expect(page.locator('[data-testid^="tx-new-"]').first()).toBeVisible()
    else await page.waitForTimeout(1500)
    const ids = (await page.locator('[data-testid^="tx-new-"]').evaluateAll(es => es.map(e => e.getAttribute('data-testid')!)))
    const seen: string[] = []
    for (const id of ids) {
      await page.evaluate(() => { location.hash = '#/home' }); await page.evaluate(() => { location.hash = '#/transactions' })
      await page.getByTestId(id).click()
      const doc = page.locator('.drawer').last()
      // some entries start on their own page (packages, pick lists …): no new-document form to check there
      if (!(await doc.waitFor({ timeout: 2500 }).then(() => true, () => false))) continue
      const title = (await doc.locator('h2').first().innerText()).trim()
      // a bill has three ways in, each with its own lists
      const tabs = id === 'tx-new-purchase-bill' ? ['Match a purchase order', 'Expense (no PO)', 'Items (no PO)'] : ['']
      for (const tab of tabs) {
        if (tab) await doc.getByRole('tab', { name: tab }).click() // round 15: the bill's three ways in are tabs
        const lists = doc.locator(`select:has(option[value="${NEW}"])`)
        const n = await lists.count()
        for (let i = 0; i < n; i++) {
          const sel = lists.nth(i)
          if (!(await sel.isVisible())) continue
          const what = (await sel.locator(`option[value="${NEW}"]`).innerText()).replace(/[+…]/g, '').trim()
          await sel.selectOption(NEW)
          const value = page.locator('.modal-wrap')
          if (await value.count()) {
            // a value list (category, cost centre …): a small popup inside the document
            await expect(value.last()).toBeVisible()
            await expect(doc).toBeVisible()
            await value.last().getByRole('button', { name: 'Cancel' }).click()
          } else {
            const pop = page.locator('.drawer.drawer-quick').last()
            await expect(pop, `${title}: ${what}`).toBeVisible()
            await expect(pop.locator('h2')).toHaveText(new RegExp(what.replace(/^New /, ''), 'i'))
            // the document is still there, underneath
            await expect(page.locator('[data-under] .drawer h2').first()).toHaveText(title)
            await expect(page.locator('[data-under] .drawer').first()).toBeVisible()
            const name = `qc-all-${who}-${id.replace('tx-new-', '')}${tab ? '-' + tab.split(' ')[0].toLowerCase() : ''}-${what.toLowerCase().replace(/\s+/g, '-')}`
            if (!seen.includes(name)) { seen.push(name); await shot(page, name) }
            await page.keyboard.press('Escape')
            await expect(page.locator('.drawer.drawer-quick')).toHaveCount(0)
            // the cursor is back on the list it came from
            await expect(sel, `${title}: ${what} focus`).toBeFocused()
          }
          // back on the same document
          await expect(page.locator('.drawer').last().locator('h2').first()).toHaveText(title)
        }
      }
      await closeAll(page)
    }
    // every screen was opened in the same page: it never reloaded
    expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload)).toBe(1)
    console.log(`${who}: ${ids.length} screens, ${seen.length} "+ New" popups`)
  })
}
