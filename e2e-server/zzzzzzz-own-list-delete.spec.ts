import { test, expect, type Page } from '@playwright/test'

/* 15 Dec: Settings › Your Own Lists. Delete on each list and on each value, offered to the Owner. A value an item or a
   customer holds, and a list with such a value, say what holds them instead of deleting. A value of a switched-off list
   can still be deleted. Other roles see no Delete there. */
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
const toast = (page: Page) => page.locator('.toast').last()
const api = async (page: Page, method: 'post' | 'put', path: string, data: object) => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }

test('own lists: delete a list and a value, blocked while in use; owner only', async ({ page }) => {
  await signIn(page, 'layla')
  // as in the client's screenshot: CUSTOMER/VENDOR (2 values, one on an item), Einvoicing (no values), test34 (1 value)
  await api(page, 'post', '/list-defs', { label: 'CUSTOMER/VENDOR', appliesTo: ['item', 'customer', 'supplier'] })
  await api(page, 'post', '/list-defs', { label: 'Einvoicing', appliesTo: ['customer'] })
  await api(page, 'post', '/list-defs', { label: 'test34', appliesTo: [] })
  await api(page, 'post', '/lists/u_customer_vendor', { name: '345' })
  await api(page, 'post', '/lists/u_customer_vendor', { name: 'Trade' })
  await api(page, 'post', '/lists/u_test34', { name: 'abc' })
  await api(page, 'post', '/items', { brand: 'Generic', sku: 'OL-DEL-1', name: 'Own list test lamp', uom: 'PCS', attrs: { u_customer_vendor: 'Trade' } })
  const lists = await (await page.request.get('/api/lists')).json() as { list: string; label: string; appliesTo: string[]; version: number }[]
  for (const l of lists.filter(x => x.list.startsWith('u_'))) await api(page, 'put', `/list-defs/${l.list}`, { label: l.label, appliesTo: l.appliesTo, active: false, version: l.version })

  await page.goto('/#/settings/lists')
  const table = page.getByTestId('ol-list')
  for (const l of ['u_customer_vendor', 'u_einvoicing', 'u_test34']) await expect(table.getByTestId(`rec-del-${l}`)).toBeVisible()
  await shot(page, 'ol-01-delete-on-each-list')

  // values of a switched-off list: Delete is there
  const vals = page.getByTestId('lm-u_customer_vendor')
  await expect(vals.getByTestId('rec-del-345')).toBeVisible()
  await expect(vals.getByTestId('rec-del-Trade')).toBeVisible()
  await vals.scrollIntoViewIfNeeded()
  await shot(page, 'ol-02-delete-on-each-value')

  // a value on an item: says what holds it, nothing deleted
  await vals.getByTestId('rec-del-Trade').click()
  await expect(page.getByTestId('rec-delete-why')).toContainText('OL-DEL-1')
  await expect(page.getByTestId('rec-delete-yes')).toHaveCount(0)
  await shot(page, 'ol-03-value-in-use-refused')
  await page.getByTestId('rec-delete-ok').click()

  // an unused value: asks once, then goes
  await vals.getByTestId('rec-del-345').click()
  await expect(page.locator('.modal')).toContainText('Nothing uses')
  await shot(page, 'ol-04-value-unused-confirm')
  await page.getByTestId('rec-delete-yes').click()
  await expect(toast(page)).toContainText('deleted')
  await expect(vals.getByTestId('rec-del-345')).toHaveCount(0)
  await shot(page, 'ol-05-value-deleted')

  // the list with a value on an item: refused, names the item
  await table.getByTestId('rec-del-u_customer_vendor').click()
  await expect(page.getByTestId('rec-delete-why')).toContainText('OL-DEL-1')
  await expect(page.getByTestId('rec-delete-yes')).toHaveCount(0)
  await shot(page, 'ol-06-list-in-use-refused')
  await page.getByTestId('rec-delete-ok').click()

  // an unused list with a value: goes with its value
  await table.getByTestId('rec-del-u_test34').click()
  await expect(page.locator('.modal')).toContainText('Nothing uses')
  await page.getByTestId('rec-delete-yes').click()
  await expect(toast(page)).toContainText('deleted')
  await expect(table).not.toContainText('test34')
  // an empty list
  await table.getByTestId('rec-del-u_einvoicing').click()
  await page.getByTestId('rec-delete-yes').click()
  await expect(table).not.toContainText('Einvoicing')
  await expect(table).toContainText('CUSTOMER/VENDOR')
  await shot(page, 'ol-07-lists-deleted')

  // the rest of the row still works: switch on, show on, then the value's other actions come back
  await page.getByTestId('ol-u_customer_vendor-toggle').click()
  await expect(toast(page)).toContainText('switched on')
  await expect(vals.getByTestId('lm-u_customer_vendor-trade-edit')).toBeVisible()
  await expect(vals.getByTestId('rec-del-Trade')).toBeVisible()
  await shot(page, 'ol-08-switched-on-all-actions')

  // the item still shows its value
  const item = await (await page.request.get('/api/items/OL-DEL-1')).json() as { attrs: Record<string, string> }
  expect(item.attrs.u_customer_vendor).toBe('Trade')

  // other roles: no Delete on lists (Settings is not theirs, or the page offers no actions)
  for (const who of ['arjun', 'aisha', 'yousuf']) {
    await signIn(page, who)
    await page.goto('/#/settings/lists')
    await page.waitForTimeout(800)
    await expect(page.locator('[data-testid^="rec-del-u_"]')).toHaveCount(0)
    await shot(page, `ol-09-${who}-no-list-delete`)
  }
})
