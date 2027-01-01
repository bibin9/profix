import { expect, type Page } from '@playwright/test'

/** Since 1 Jan a register opens by line. A test of its documents presses Summary first, as the user does; it stands behind Filters. */
export const summaryView = async (page: Page) => {
  const b = page.getByTestId(/^(reg-summary|preg-summary|greg-summary)$/).first()
  await expect(b).toBeAttached({ timeout: 20_000 })
  const shut = !await b.isVisible(), filters = page.locator('.rf-btn').locator('visible=true').first()
  if (shut) await filters.click()
  await b.click(); await expect(b).toHaveAttribute('aria-selected', 'true')
  if (shut) await filters.click()
}
