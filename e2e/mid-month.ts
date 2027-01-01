import type { Page } from '@playwright/test'

/* The sample data is dated back from today, so in the first days of a month "this month" has no sales yet and a report that
   opens on it is rightly empty. Tests that read this month's figures set the page's clock to the 20th: of this month, or of
   the last one when the 20th has not come yet. */
export async function midMonth({ page }: { page: Page }) {
  const now = new Date()
  const day = new Date(now.getFullYear(), now.getMonth() - (now.getDate() < 20 ? 1 : 0), 20, 10)
  await page.clock.setSystemTime(day)
}
