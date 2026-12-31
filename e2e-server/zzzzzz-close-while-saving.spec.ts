import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* 31 Dec (combined regression): Close pressed while a form is still being saved. Once it is saved nothing is asked any more and the
   form closes: that form only, so the document under a "+ New" popup stays. A refused save still asks. Screenshots to SHOTS_DIR. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/'); await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill('Profix-e2e-2026'); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const n = String(Date.now()).slice(-6)
const slow = (page: Page, path: RegExp, refuse = false) => page.route(path, async r => { if (r.request().method() === 'GET') return r.continue(); await new Promise(d => setTimeout(d, 1200)); if (refuse) await r.fulfill({ status: 500, json: { error: 'x', message: 'Try again later.' } }); else await r.continue() })
const top = (page: Page) => page.locator('.drawer').last()
const fillSupplier = async (page: Page, name: string, trn: string) => {
  const d = top(page); await d.getByTestId('party-name').fill(name); await d.getByTestId('party-phone').fill('501112255'); await d.getByTestId('party-trn').fill(trn); await d.getByTestId('party-licence-expiry').fill('2099-06-30')
  await d.getByTestId('party-address').fill('Al Quoz 3'); await d.getByTestId('party-state').selectOption('Dubai'); await d.getByTestId('party-city').selectOption('Dubai')
}
test.use({ actionTimeout: 10_000 })
test.beforeEach(({ page }) => { forgetBranches(); page.on('pageerror', e => { throw e }) })

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  const at = size.width < 800 ? 'phone' : 'desktop', no = size.width < 800 ? '7' : '6'
  test(`${at}: closing a "+ New supplier" popup while it saves closes the popup only; the order keeps the new supplier`, async ({ page }) => {
    await page.setViewportSize(size); await signIn(page, 'layla'); await page.goto('/#/procurement/orders'); await page.getByRole('button', { name: /New purchase order/ }).first().click()
    await page.getByTestId('po-supplier').selectOption('__new__'); await expect(top(page).getByTestId('party-name')).toBeVisible(); await fillSupplier(page, `Quick Close ${at} ${n}`, `1${n}${no}5550003`.slice(0, 15).padEnd(15, '3'))
    await slow(page, /\/api\/suppliers$/); await top(page).getByTestId('party-save').click(); await top(page).getByTestId('drawer-close').click(); await shot(page, `${at}-90-closing-while-saving`)
    await expect(page.locator('.drawer-quick')).toHaveCount(0); await expect(page.getByTestId('discard-yes')).toHaveCount(0)
    await page.waitForTimeout(700) // the moment in which the form under it could have closed too
    await expect(page.locator('.drawer')).toHaveCount(1); await expect(page.getByTestId('po-supplier').locator('option:checked')).toContainText(`Quick Close ${at} ${n}`); await shot(page, `${at}-91-order-kept`)
  })
}
test('"Save and add another": closed while it saves, the supplier is saved and the form closes without asking', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/procurement/suppliers'); await page.getByRole('button', { name: /New supplier/ }).first().click(); await expect(page.getByTestId('party-name')).toBeVisible({ timeout: 20_000 })
  await fillSupplier(page, `Another Close ${n}`, `1${n}85550003`.padEnd(15, '3')); await top(page).getByTestId('party-contact-title').selectOption('Mr'); await top(page).getByTestId('party-contact').fill('Test Contact'); await top(page).getByTestId('party-email').fill('contact@supplier.example')
  await slow(page, /\/api\/suppliers$/); await top(page).getByTestId('party-save-again').click(); await top(page).getByTestId('drawer-close').click(); await expect(page.locator('.toast').first()).toContainText(`Another Close ${n}`, { timeout: 8000 }); await page.waitForTimeout(600); await shot(page, 'desktop-92-add-another-closed')
  await expect(page.getByTestId('discard-yes')).toHaveCount(0); await expect(page.locator('.drawer')).toHaveCount(0)
})
test('a branch being edited: closed while it saves, it is saved and closed; a refused save still asks', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/branches/locations'); await page.locator('[data-testid^=branch-edit-]').first().click(); const name = await page.getByTestId('br-edit-name').inputValue(); await top(page).getByTestId('drawer-close').click()
  const open = async () => { await page.locator('[data-testid^=branch-edit-]').first().click(); await expect(page.getByTestId('br-edit-name')).toBeVisible({ timeout: 20_000 }) }
  await open(); await slow(page, /\/api\/branches\//); await page.getByTestId('br-edit-name').press('End'); await page.getByTestId('br-edit-name').pressSequentially(' A'); await page.getByTestId('br-edit-save').click(); await top(page).getByTestId('drawer-close').click()
  await expect(page.locator('.drawer')).toHaveCount(0); await expect(page.getByTestId('discard-yes')).toHaveCount(0)
  await open(); await expect(page.getByTestId('br-edit-name')).toHaveValue(`${name} A`); await page.unrouteAll(); await slow(page, /\/api\/branches\//, true)
  await page.getByTestId('br-edit-name').press('End'); await page.getByTestId('br-edit-name').pressSequentially('B'); await page.getByTestId('br-edit-save').click(); await top(page).getByTestId('drawer-close').click(); await expect(page.locator('.toast').last()).toContainText('Try again later.')
  await expect(page.getByTestId('discard-yes')).toBeVisible(); await page.getByTestId('discard-keep').click(); await expect(page.getByTestId('br-edit-name')).toHaveValue(`${name} AB`)
})
