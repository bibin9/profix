import { test, expect, type Page } from '@playwright/test'

/*
 * UAT check of PR 12 (11 Dec): two follow-ups. Reads only, saves nothing.
 * 1. Customer Receipts must fit a 1440 screen with the new To advance column, with no sideways scroll.
 * 2. Home must not leave a chart's label text ("Abu Dhabi") readable at the end of the page.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}

test('Customer Receipts with To advance fits a 1440 screen without sideways scroll (finance)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'arjun')
  await page.goto('/#/finance/receipts')
  const head = page.locator('.dt thead')
  await expect(head).toContainText('To advance')
  await expect(head).toContainText('Amount')
  const wrap = page.locator('.table-card .table-wrap').first()
  const over = await wrap.evaluate(el => el.scrollWidth - el.clientWidth)
  expect(over, 'the receipts table scrolls sideways').toBeLessThanOrEqual(1)
  // the last column is on screen, not cut
  const box = await page.locator('.dt thead th').last().boundingBox()
  expect(box && box.x + box.width).toBeLessThanOrEqual(1440)
  await shot(page, 'pf-01-receipts-1440')
})

test('Home leaves no chart label text readable outside the page, and none follows to the next screen (owner)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await expect(page.getByTestId('home-kpi-sales')).toBeVisible()
  await page.waitForTimeout(800) // let the charts draw and measure their labels
  const stray = async () => page.evaluate(() => {
    const span = document.getElementById('recharts_measurement_span')
    const hidden = !span || getComputedStyle(span).visibility === 'hidden'
    // visible text sitting directly in <body>, outside the app's root and its popups
    const loose = [...document.body.children].filter(el => el.id !== 'root' && !el.matches('script,style,noscript') && el.id !== 'recharts_measurement_span'
      && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none' && (el.textContent ?? '').trim() && !el.querySelector('[role=dialog],[role=listbox],[role=menu]'))
      .map(el => (el.textContent ?? '').trim().slice(0, 40))
    return { hidden, text: span?.textContent ?? '', loose }
  })
  const home = await stray()
  expect(home.hidden, 'the label measuring span shows').toBe(true)
  expect(home.loose).toEqual([])
  await shot(page, 'pf-02-home-1440')
  await page.goto('/#/finance/receipts')
  await expect(page.locator('.dt thead')).toBeVisible()
  const next = await stray()
  expect(next.hidden).toBe(true)
  expect(next.loose).toEqual([])
})
