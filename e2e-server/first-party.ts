import type { Page } from '@playwright/test'

/** UAT 21 Dec: a new document's customer or supplier box starts on "Choose…". Tests written before that relied on the
 *  first name being chosen for them: this picks it, skipping "Choose…" and "+ New …", so they run as they always did. */
export async function pickFirst(page: Page, testid: string) {
  const box = page.getByTestId(testid)
  const first = await box.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).find(v => v && v !== '__new__') ?? '')
  await box.selectOption(first)
}
