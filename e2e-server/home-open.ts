import { expect, type Page } from '@playwright/test'

/** Home opens with four figures and four charts (26 Dec); this opens the rest, as a person does with the two buttons. */
export async function showAllHome(page: Page) {
  await expect(page.locator('[data-testid="home-widgets"] > section').first()).toBeVisible({ timeout: 20_000 })
  for (const id of ['home-fold-kpis', 'home-fold-widgets']) {
    const b = page.getByTestId(id)
    if (await b.count() && await b.getAttribute('aria-expanded') === 'false') { await b.click(); await expect(b).toHaveAttribute('aria-expanded', 'true') }
  }
}
