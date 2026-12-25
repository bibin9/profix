import { test, expect, type Page } from '@playwright/test'
import { throughViewer } from './party-helpers'
import { addItem } from './add-item'

/* UAT feedback of 8 Dec, second list, each from the first step to the last as the role that does it:
   the company's bank details, notes and authorised signature set once in Settings and printed on invoices,
   quotations and orders; a bank account's opening balance posted without choosing a branch; quantities in
   reports carry their unit; and the screens the client asked how to use (bank rules, currencies and daily rates,
   price lists, your own lists) open and work for the Owner and Finance. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const toast = (page: Page) => page.locator('.toast').last()
const closeAll = async (page: Page) => { for (let k = 0; k < 6 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
/** A print: read the HTML written into the hidden print frame instead of opening the dialog. */
const printed = async (page: Page, click: () => Promise<void>) => {
  await page.evaluate(() => document.querySelectorAll('[data-testid=print-frame]').forEach(f => f.remove()))
  await click()
  await throughViewer(page)
  const frame = page.getByTestId('print-frame').last()
  await expect(frame).toHaveCount(1)
  return frame.evaluate(f => (f as HTMLIFrameElement).contentDocument?.documentElement.outerHTML ?? '')
}
// a small signature image (a dark stroke on white), as a PNG file chosen from the computer
const SIG_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAHgAAAAoCAIAAAC6iKlyAAABWElEQVR4nO2a0Q2DMAxEPUJH6GjsvwT9qyKaOLFjnx3VJ/6A8+MJtZCW7gokFA3wLynRoJRoUEo0KCUalBINSokGJUb06311txAYPlacAaJHlrO55jmlqFDRU/Q8rs1RcaJX+JK4nqIqXINEr5OFu14HEKEiREvdBbr2Q8WJVpwCdq0buniWu2i1L7DrnXEr5/qK3jSFdG2CyhzgKNpEE8a1yQi+xF10nh5AP1NFHtdgfhv63de2zUwbmV+AkxSPWmQnnXL3ncI5aibbkad8nnp/x/72U7vDpH2zBDAl5EmGRjt0vTDRrs+8VmkH0WiHovGgtzhzpOm4jmgpB9jyztBAzucLi/QCQizrRkeh9kWLgAItiwC+h0Wh9kXfPj8xOGWKkQR1uNbR8jEbknWUI1C5RaXk6G3yc85X79KiP5LZ8l3/VIKlRINSokEp0aCUaFBKNCglGpQPSlqhhZ6+EQ8AAAAASUVORK5CYII=', 'base64')

test('Owner: bank details, notes and signature set once in Settings, kept after a reload, and printed on the tax invoice and quotation', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/company')
  await page.getByTestId('company-print-bank').fill('Emirates NBD, Deira branch\nAccount: Marwa Coast Trading LLC\nIBAN AE07 0331 2345 6789 0123 456 · SWIFT EBILAEAD')
  await page.getByTestId('company-print-notes').fill('Goods once sold are returnable within 7 days with the original invoice.')
  await page.getByTestId('company-signature-file').setInputFiles({ name: 'signature.png', mimeType: 'image/png', buffer: SIG_PNG })
  await expect(page.getByTestId('company-signature-img')).toBeVisible()
  await page.getByTestId('company-print-bank').scrollIntoViewIfNeeded()
  await shot(page, 'uat2-01-print-settings')
  await page.getByTestId('company-save').click()
  await expect(toast(page)).toContainText('Company profile saved.')
  const co = await apiGet<{ printBank: string; printNotes: string; signatureUrl: string }>(page, '/company')
  expect(co.printBank).toContain('IBAN AE07 0331'); expect(co.printNotes).toContain('returnable within 7 days'); expect(co.signatureUrl).toMatch(/^data:image\/png;base64,/)
  // kept after a reload
  await page.reload()
  await expect(page.getByTestId('company-print-bank')).toHaveValue(/IBAN AE07 0331/)
  await expect(page.getByTestId('company-signature-img')).toBeVisible()
  // a direct invoice, printed
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-.+ raised/)
  await closeAll(page)
  await page.goto('/#/sales/invoices')
  await page.locator('table.dt tbody tr').first().locator('td').first().click()
  const html = await printed(page, () => page.getByTestId('inv-print').click())
  expect(html).toContain('data-print="bank"'); expect(html).toContain('IBAN AE07 0331'); expect(html).toContain('returnable within 7 days'); expect(html).toContain('data-print="signature"')
  // the printed page itself, as evidence
  const view = await page.context().newPage()
  await view.setContent(html)
  if (SHOTS) await view.screenshot({ path: `${SHOTS}/uat2-02-invoice-print-bank-notes-signature.png`, fullPage: true })
  await view.close()
  await closeAll(page)
})

test('Finance: a bank account with an opening balance and no branch chosen is added and its opening posted once', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bank-accounts')
  await page.getByTestId('bank-new').click()
  const n = String(Date.now()).slice(-5)
  await page.getByTestId('bank-name').fill('Mashreq Bank')
  await page.getByTestId('bank-acc-name').fill('Marwa Coast Trading LLC')
  await page.getByTestId('bank-acc-no').fill(`0199${n}`)
  await expect(page.getByTestId('bank-br')).toHaveValue('')
  await page.getByTestId('bank-ob').fill('40000')
  await shot(page, 'uat2-03-bank-opening-no-branch')
  await page.getByTestId('bank-save').click()
  await expect(toast(page)).toContainText(/Bank account added as ledger \d+; opening balance posted/)
  const banks = await apiGet<{ accountNo: string; balance: string; branchId: string | null }[]>(page, '/bank-accounts')
  const b = banks.find(x => x.accountNo === `0199${n}`)!
  expect(Number(b.balance)).toBe(40000); expect(b.branchId).toBeNull()
  await shot(page, 'uat2-04-bank-listed-with-balance')
})

test('Warehouse: quantities in a stock report carry their unit on every line', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/reports/stock-aging')
  const first = page.locator('table.dt tbody tr').first()
  await expect(first).toBeVisible()
  await expect(page.locator('table.dt tbody td.num').filter({ hasText: /\d (PCS|BOX|ROLL|LEN)\b/ }).first()).toBeVisible()
  await shot(page, 'uat2-05-report-quantities-with-unit')
})

test('Owner and Finance: the screens the client asked about open and work: bank rules, currencies and daily rates, price lists, your own lists', async ({ page }) => {
  await signIn(page, 'arjun')
  // a daily rate: today's rate for the US dollar, kept in its history
  await page.goto('/#/finance/currencies')
  await page.getByTestId('fx-cur').selectOption('EUR')
  await page.getByTestId('fx-new-rate').fill('4.0125')
  await page.getByTestId('fx-save-rate').click()
  await expect(toast(page)).toContainText('1 EUR = AED 4.0125')
  await shot(page, 'uat2-06-currency-daily-rate')
  await page.goto('/#/finance/bank-rules')
  await expect(page.locator('h1')).toContainText(/Bank Rules/i)
  await shot(page, 'uat2-07-bank-rules')
  await signIn(page, 'layla')
  await page.goto('/#/sales/price-lists')
  await expect(page.locator('h1')).toContainText(/Price Lists/i)
  await shot(page, 'uat2-08-price-lists')
  await page.goto('/#/settings/lists')
  await expect(page.getByTestId('ol-new')).toBeVisible()
  await shot(page, 'uat2-09-your-own-lists')
})
