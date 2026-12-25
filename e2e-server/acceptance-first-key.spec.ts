import { test, expect } from '@playwright/test'
import { addItem } from './add-item'
import { go, shot, signIn } from './acceptance-helpers'

/* The first thing typed in a form is kept, even when a refresh finishes at that very moment (25 Dec).
   The panel notes that something was typed. It did so before the field had taken the value, and when refreshed books were
   waiting to be drawn, both were drawn at once with the old value: a draft's quantity of 6 went back to 7 and was saved so.
   Here React's own timer is held back, so the refreshed books are always still waiting when the key is pressed. */
test('Owner: a quantity typed on a draft just as a refresh finishes is kept and saved', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    const w = window as unknown as { hold?: boolean; held: (() => void)[]; letGo: () => void }
    w.held = []; w.letGo = () => { w.hold = false; w.held.splice(0).forEach(f => f()) }
    const post = MessagePort.prototype.postMessage
    MessagePort.prototype.postMessage = function (this: MessagePort, ...a: unknown[]) { const go = () => (post as (...x: unknown[]) => void).apply(this, a); if (w.hold) w.held.push(go); else go() }
  })
  await signIn(page, 'layla'); await go(page, '/#/sales/invoices'); await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ index: 2 }); await addItem(page, 'LED-12'); await page.getByTestId('qty-LED-12').fill('7')
  await page.getByTestId('inv-save').click(); await expect(page.getByTestId('pdraft-view')).toBeVisible()

  let answered = 0
  await page.route(/\/api\/books/, async r => { await new Promise(d => setTimeout(d, 2500)); await r.continue().catch(() => undefined); answered++ })
  await page.getByTestId('panel-refresh').click(); await page.getByTestId('pdraft-edit').click()
  const qty = page.getByTestId('qty-LED-12'); await expect(qty).toHaveValue('7')
  await page.evaluate(() => { (window as unknown as { hold: boolean }).hold = true })
  await expect.poll(() => answered, { timeout: 20_000 }).toBeGreaterThan(0)
  await page.waitForTimeout(3000)
  expect(await page.evaluate(() => (window as unknown as { held: unknown[] }).held.length), 'the refreshed books are waiting').toBeGreaterThan(0)
  await qty.click(); await page.keyboard.type('6') // a click selects the number, so the key replaces it
  await page.evaluate(() => (window as unknown as { letGo: () => void }).letGo())
  await expect(qty).toHaveValue('6'); await shot(page, 'draft-quantity-after-6-kept')
  await page.getByTestId('inv-save').click(); await expect(page.getByTestId('pdraft-view')).toBeVisible()
  await page.getByTestId('pdraft-edit').click(); await expect(qty).toHaveValue('6')
})
