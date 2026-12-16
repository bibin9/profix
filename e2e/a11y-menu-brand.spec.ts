import { test, expect, type Page } from '@playwright/test'

/* 16 Dec: the top menu's panel is a named group of buttons, the Client Demo and Alerts buttons are named by the words on
   them, the totals of a report can be read on a phone, and the top bar shows the full PROfix name from 1280px up. */
async function open(page: Page, prefs: Record<string, unknown>) {
  await page.addInitScript(() => sessionStorage.setItem('qanat.auth', 'u1'))
  await page.goto('/#/masters')
  await expect(page.getByTestId('masters-home')).toBeVisible()
  await page.evaluate(x => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...x })), prefs)
  await page.reload()
  await expect(page.getByTestId('masters-home')).toBeVisible()
}

for (const lang of ['en', 'ar']) {
  test(`top bar: full PROfix name, nothing overlaps, every menu is a named group of buttons, ${lang}`, async ({ page }) => {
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

test('Client Demo and Alerts are named by the words and number on them', async ({ page }) => {
  await open(page, {})
  for (const id of ['demo-guide', 'notif-btn']) {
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
