import { expect, type Page } from '@playwright/test'
/** The every-module menus are the default since 13 Dec; the four menus are still a choice under Edit menu. Tests of the
 *  four-menu Transactions areas switch to them first (and back to the default after, so later tests see the default). */
export async function switchToFourMenus(page: Page, on = true) {
  await expect(page.locator('nav.topnav')).toBeVisible()
  const full = await page.locator('nav.topnav.tn-full').count() > 0
  if (full !== on) return
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('menu-mode').click()
  await page.getByTestId('menu-edit').click()
  await expect(page.locator('nav.topnav.tn-full')).toHaveCount(on ? 0 : 1)
}
