import { test, expect, type Page } from '@playwright/test'

/* 16 Dec: the top menu's panel is a named group of buttons, the Client Demo and Alerts buttons are named by the words on
   them, the totals of a report can be read on a phone, and the top bar shows the full PROfixs name from 1280px up. */
async function open(page: Page, prefs: Record<string, unknown>) {
  await page.addInitScript(() => sessionStorage.setItem('qanat.auth', 'u1'))
  await page.goto('/#/masters')
  await expect(page.getByTestId('masters-home')).toBeVisible()
  await page.evaluate(x => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...x })), prefs)
  await page.reload()
  await expect(page.getByTestId('masters-home')).toBeVisible()
}

for (const lang of ['en', 'ar']) {
  test(`top bar: full PROfixs name, nothing overlaps, every menu is a named group of buttons, ${lang}`, async ({ page }) => {
    await open(page, { menu: 'full', lang })
    const bar = page.locator('nav.topnav')
    await expect(bar.locator('.tn-logo .wordmark')).toBeVisible()
    await expect(bar.locator('.tn-logo .logo-mark')).toBeHidden()
    const overlap = await bar.evaluate(n => {
      const r = [...n.querySelectorAll('button')].map(b => b.getBoundingClientRect()).filter(b => b.width).sort((a, b) => a.left - b.left)
      return Math.max(...r.slice(1).map((b, i) => r[i]!.right - b.left))
    })
    expect(overlap).toBeLessThanOrEqual(0)
    for (const id of await bar.locator('[data-testid^="topnav-"]').evaluateAll(e => e.map(x => x.getAttribute('data-testid')!))) {
      const opener = page.getByTestId(id)
      await opener.click()
      await expect(opener).toHaveAttribute('aria-expanded', 'true')
      const panel = page.locator(`#${await opener.getAttribute('aria-controls')}`)
      await expect(panel).toHaveRole('group')
      await expect(panel).toHaveAccessibleName((await opener.innerText()).trim())
      await expect(panel.locator('[role="menuitem"]')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(panel).toBeHidden()
      await expect(opener).toBeFocused()
    }
  })
}

// 16 Dec, owner: the Client Demo button is gone from the top bar, so only Alerts is left to check here
test('Alerts is named by the words and number on it, and there is no Client Demo button', async ({ page }) => {
  await open(page, {})
  await expect(page.getByTestId('demo-guide')).toHaveCount(0)
  for (const id of ['notif-btn']) {
    const b = page.getByTestId(id)
    const words = (await b.evaluate(e => e.textContent ?? '')).replace(/\s+/g, ' ').trim()
    expect(words).toMatch(/\d/)
    await expect(b).toHaveAccessibleName(words)
  }
})

test('report totals on a phone are the text colour, not white on a light card', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => sessionStorage.setItem('qanat.auth', 'u1'))
  await page.goto('/#/reports/stock-valuation')
  const cell = page.locator('table tfoot td').filter({ hasText: /Total/ }).first()
  await expect(cell).toBeVisible()
  expect(await cell.evaluate(e => getComputedStyle(e).color)).toBe(await page.evaluate(() => {
    const s = document.createElement('span'); s.style.color = 'var(--text)'; document.body.append(s)
    const c = getComputedStyle(s).color; s.remove(); return c
  }))
})

/* 16 Dec: Client Demo covered the Edit menu button at some widths (1470, for one). The bar now fits itself to the room it has. */
for (const lang of ['en', 'ar']) for (const logo of [false, true]) {
  test(`top bar: nothing covers anything from a tablet to a wide screen, ${lang}${logo ? ', with a company logo' : ''}`, async ({ page }, info) => {
    test.skip(info.project.name !== '1440x900', 'sets its own widths')
    await open(page, { menu: 'full', lang })
    if (logo) {
      await page.goto('/#/settings/company')
      await page.getByTestId('company-logo-file').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') })
      await page.getByTestId('company-save').click()
      await expect(page.getByTestId('menu-company')).toBeVisible()
    }
    for (const editing of [false, true]) {
      if (editing) { await page.setViewportSize({ width: 1920, height: 800 }); await page.getByTestId('menu-edit').click() }
      for (const width of [820, 900, 1024, 1025, 1101, 1200, 1279, 1280, 1366, 1440, 1441, 1470, 1512, 1536, 1600, 1920]) {
        await page.setViewportSize({ width, height: 800 })
        await expect.poll(() => page.locator('nav.topnav').evaluate(n => {
          const r = [...n.querySelectorAll('button')].filter(b => !b.closest('.tn-menu')).map(b => b.getBoundingClientRect()).filter(b => b.width).sort((a, b) => a.left - b.left)
          return { covered: r.slice(1).some((b, i) => r[i]!.right > b.left + 0.5), outside: r.some(b => b.left < 0 || b.right > innerWidth) }
        }), `${width}px${editing ? ', editing the menu' : ''}`).toEqual({ covered: false, outside: false })
        // every menu keeps its name, and Edit menu keeps its accessible name when only its pencil shows
        await expect(page.locator('nav.topnav .tn-items .tn-btn[data-testid^="topnav-"]').first()).toHaveText(/\S/)
        await expect(page.getByTestId('menu-edit')).toHaveAccessibleName(/\S/)
      }
    }
  })
}
