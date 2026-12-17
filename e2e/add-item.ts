import { expect, type Locator, type Page } from '@playwright/test'

/* 17 Dec: a document's lines have no separate scan box any more. A barcode or SKU is typed (or scanned) straight into the
   Add item list, which opens its search with what was typed; Enter adds the item, as the scan box did. */
export async function addItem(scope: Page | Locator, code: string) {
  const page = 'keyboard' in scope ? scope : scope.page()
  await scope.getByTestId('line-add-item').last().focus()
  await page.keyboard.type(code) // the way a keyboard-style scanner types it
  const box = page.getByTestId('select-search-input')
  await expect(box).toHaveValue(code)
  await box.press('Enter')
  await expect(box).toBeHidden()
}
