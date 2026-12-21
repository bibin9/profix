import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/* Item pictures (BRD v1.2, BR-59 to BR-61), each scenario from the first step to the last, as each role: pictures off by
   default with no picture column and no picture fetched; add a picture on the item form (a large photo made smaller in the
   browser), see it on the item and open the larger preview; wrong files refused with the item untouched; replace and
   remove; a new item saved with its picture in one go; a variant showing its family's picture; the administrator switching
   pictures on, with thumbnails on Items, the stock report (totals unchanged, none on group rows) and the sales reports;
   Sales sees them but cannot add or switch them; the warehouse adds one; switched off again, the column and the image
   requests are gone and the pictures stay on the items. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'pictures')
const fx = (f: string) => path.join(FIX, f)
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const toast = (page: Page) => page.locator('.toast').last()
const api = async <T,>(page: Page, p: string) => (await page.request.get('/api' + p)).json() as Promise<T>
const n = String(Date.now()).slice(-5)
const openItem = async (page: Page, sku: string) => {
  await page.goto('/#/inventory/items')
  await page.getByTestId('grid-search').fill(sku)
  await page.getByRole('button', { name: `Open ${sku}`, exact: true }).click()
  await expect(page.locator('.drawer').last()).toContainText(sku)
}
const itemRow = (page: Page, sku: string) => page.locator('tbody tr').filter({ has: page.getByRole('button', { name: `Open ${sku}`, exact: true }) })
const editItem = async (page: Page, sku: string) => {
  await openItem(page, sku)
  await page.locator('.drawer').last().getByRole('button', { name: 'Edit item' }).click()
  // the picture is on the More tab of the item form (13 Dec)
  await page.locator('.drawer').last().getByTestId('item-form-tab-more').click()
  await expect(page.locator('.drawer').last().getByTestId('item-picture')).toBeVisible()
  return page.locator('.drawer').last()
}
const setPictures = async (page: Page, on: boolean) => {
  await page.goto('/#/settings/company')
  const box = page.getByTestId('company-item-pictures')
  await box.scrollIntoViewIfNeeded()
  if ((await box.isChecked()) !== on) { await box.click(); await expect(toast(page)).toContainText(on ? 'now show' : 'no longer shown') }
  await expect(box).toBeChecked({ checked: on })
}
test.describe.configure({ mode: 'serial' })

test('Owner: pictures in reports are off by default: no picture column and no picture fetched', async ({ page }) => {
  await signIn(page, 'layla')
  const pics: string[] = []
  page.on('request', r => { if (r.url().includes('/api/item-pictures/')) pics.push(r.url()) })
  await page.goto('/#/settings/company')
  const box = page.getByTestId('company-item-pictures')
  await box.scrollIntoViewIfNeeded()
  await expect(box).not.toBeChecked()
  await expect(box).toBeEnabled()
  await shot(page, 'pic-01-setting-off-by-default')
  await page.goto('/#/inventory/items')
  await expect(itemRow(page, 'LED-12')).toBeVisible()
  await expect(page.locator('th.pic-col')).toHaveCount(0)
  await page.goto('/#/reports/stock-valuation')
  await expect(page.locator('table.dt tbody tr').first()).toBeVisible()
  await expect(page.locator('th.pic-col')).toHaveCount(0)
  expect(pics).toEqual([])
  await shot(page, 'pic-02-stock-report-no-pictures')
})

test('Owner: add a picture on the item form, see it on the item, open the larger preview', async ({ page }) => {
  await signIn(page, 'layla')
  const dr = await editItem(page, 'LED-12')
  await expect(dr.getByTestId('item-picture-status')).toContainText('No picture yet')
  await expect(dr.getByTestId('item-picture-remove')).toHaveCount(0)
  await dr.getByTestId('item-picture-file').setInputFiles(fx('led-panel-photo.jpg'))
  await expect(dr.getByTestId('item-picture-status')).toContainText('New picture, saved with the item')
  await expect(dr.getByTestId('item-picture-undo')).toBeVisible()
  await dr.getByTestId('item-picture').scrollIntoViewIfNeeded()
  await shot(page, 'pic-03-picture-picked-on-form')
  await dr.getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
  const it = await api<{ pictureId: string | null }>(page, '/items/LED-12')
  expect(it.pictureId).toBeTruthy()
  // the photo of 2400 × 1800 was made 1600 × 1200 in the browser before it was sent
  const full = await page.request.get(`/api/item-pictures/${it.pictureId}`)
  expect(full.headers()['content-type']).toBe('image/jpeg')
  const view = page.locator('.drawer').last()
  await expect(view.getByTestId('item-view-picture').locator('img')).toBeVisible()
  expect(await view.getByTestId('item-view-picture').locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
  await shot(page, 'pic-04-item-view-shows-picture')
  await view.getByTestId('item-thumb').click()
  await expect(page.getByTestId('pic-preview').locator('img')).toBeVisible()
  expect(await page.getByTestId('pic-preview').locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1600)
  await shot(page, 'pic-05-larger-preview')
  await page.getByTestId('pic-preview-close').click()
  await expect(page.getByTestId('pic-preview')).toHaveCount(0)
})

test('Owner: wrong files are refused and nothing changes; replace with a WebP, undo, then remove', async ({ page }) => {
  await signIn(page, 'layla')
  const before = (await api<{ pictureId: string }>(page, '/items/LED-12')).pictureId
  let dr = await editItem(page, 'LED-12')
  await expect(dr.getByTestId('item-picture-pick')).toContainText('Replace picture')
  await dr.getByTestId('item-picture-file').setInputFiles(fx('drawing.gif'))
  await expect(toast(page)).toContainText('Choose a JPG, PNG or WebP picture')
  await shot(page, 'pic-06-gif-refused')
  await dr.getByTestId('item-picture-file').setInputFiles(fx('not-a-picture.png'))
  await expect(toast(page)).toContainText('could not be read as a picture')
  await shot(page, 'pic-07-renamed-text-file-refused')
  await expect(dr.getByTestId('item-picture-undo')).toHaveCount(0)
  // the server refuses a disguised file too, whoever sends it
  const bad = await page.request.post('/api/items/LED-12/picture', { data: { fileName: 'x.png', picture: 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64'), thumb: 'data:image/png;base64,AAAA' } })
  expect(bad.status()).toBe(400)
  expect((await api<{ pictureId: string }>(page, '/items/LED-12')).pictureId).toBe(before)
  // replace, then undo before saving: the picture stays as it was
  await dr.getByTestId('item-picture-file').setInputFiles(fx('pen-red.webp'))
  await expect(dr.getByTestId('item-picture-status')).toContainText('New picture')
  await dr.getByTestId('item-picture-undo').click()
  await expect(dr.getByTestId('item-picture-status')).toHaveCount(0)
  // replace for real
  await dr.getByTestId('item-picture-file').setInputFiles(fx('pen-red.webp'))
  await dr.getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
  const after = (await api<{ pictureId: string }>(page, '/items/LED-12')).pictureId
  expect(after).toBeTruthy(); expect(after).not.toBe(before)
  expect((await page.request.get(`/api/item-pictures/${before}?size=thumb`)).status()).toBe(404)
  await shot(page, 'pic-08-replaced')
  // remove: the button goes once it is chosen, and the item shows no picture after saving
  dr = await editItem(page, 'LED-12')
  await dr.getByTestId('item-picture-remove').click()
  await expect(dr.getByTestId('item-picture-status')).toContainText('will be removed when you save')
  await expect(dr.getByTestId('item-picture-remove')).toHaveCount(0)
  await expect(dr.getByTestId('item-picture-pick')).toHaveCount(0)
  await shot(page, 'pic-09-remove-chosen')
  await dr.getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
  expect((await api<{ pictureId: string | null }>(page, '/items/LED-12')).pictureId).toBeNull()
  await expect(page.locator('.drawer').last().getByTestId('item-view-picture')).toHaveCount(0)
  await shot(page, 'pic-10-removed')
  // put one back for the report scenarios
  dr = await editItem(page, 'LED-12')
  await dr.getByTestId('item-picture-file').setInputFiles(fx('led-panel-photo.jpg'))
  await dr.getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
})

test('Owner: a new item saved with its picture in one go; a picture never blocks the item', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const dr = page.locator('.drawer').last()
  await dr.getByTestId('item-kind').selectOption('service').catch(async () => { await dr.locator('select', { has: page.locator('option[value="service"]') }).first().selectOption('service') })
  await dr.getByTestId('item-sku').fill(`SVC-PIC-${n}`)
  await dr.locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Installation service ${n}`)
  await dr.getByTestId('item-form-tab-more').click()
  await dr.getByTestId('item-picture-file').setInputFiles(fx('pen-family.png'))
  await expect(dr.getByTestId('item-picture-status')).toContainText('New picture')
  await shot(page, 'pic-11-new-item-with-picture')
  // round 7: "Save and add another" keeps the form for the next item (plain Save closes onto the list)
  await dr.getByTestId('item-save-again').click()
  await expect(toast(page)).toContainText(`Item SVC-PIC-${n} created`)
  // the form is ready for the next item, with no picture carried over
  await expect(dr.getByTestId('item-picture-status')).toContainText('No picture yet')
  expect((await api<{ pictureId: string | null }>(page, `/items/SVC-PIC-${n}`)).pictureId).toBeTruthy()
  // and an item saved with no picture at all is just as fine
  await dr.getByTestId('item-sku').fill(`SVC-NOPIC-${n}`)
  await dr.locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Survey visit ${n}`)
  await dr.getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item SVC-NOPIC-${n} created`)
  expect((await api<{ pictureId: string | null }>(page, `/items/SVC-NOPIC-${n}`)).pictureId).toBeNull()
})

test('Owner: a variant with no picture of its own shows its family\'s', async ({ page }) => {
  await signIn(page, 'layla')
  const fam = `PIC-FAM-${n}`
  const r = await page.request.post('/api/item-templates', { data: { sku: fam, name: `Pen family ${n}`, cost: '1', price: '2', attributes: [{ name: 'Colour', values: [{ value: 'Blue' }, { value: 'Red' }] }] } })
  expect(r.status(), await r.text()).toBe(200)
  const made = (await r.json()).made as string[]
  const png = (await import('node:fs')).readFileSync(fx('pen-family.png')).toString('base64')
  // the family's picture, with its thumbnail made as the browser makes it
  await page.goto('/#/inventory/items')
  const thumbs = await page.evaluate(async (src) => {
    const img = new Image(); img.src = src; await img.decode()
    const c = document.createElement('canvas'); c.width = 160; c.height = 160; c.getContext('2d')!.drawImage(img, 0, 0, 160, 160)
    return c.toDataURL('image/jpeg', 0.8)
  }, `data:image/png;base64,${png}`)
  expect((await page.request.post(`/api/items/${fam}/picture`, { data: { fileName: 'pen-family.png', picture: `data:image/png;base64,${png}`, thumb: thumbs } })).status()).toBe(200)
  await page.reload()
  await openItem(page, made[0]!)
  const view = page.locator('.drawer').last()
  await expect(view.getByTestId('item-view-picture')).toContainText('Product family picture')
  await expect(view.getByTestId('item-view-picture').locator('img')).toBeVisible()
  await shot(page, 'pic-12-variant-shows-family-picture')
  await view.getByRole('button', { name: 'Edit item' }).click()
  await expect(page.locator('.drawer').last().getByTestId('item-picture-status')).toContainText('product family')
  await shot(page, 'pic-13-variant-form-family-picture')
})

test('Owner switches pictures on: thumbnails on Items, the stock report (totals unchanged, none on group rows) and sales reports', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/stock-valuation')
  await expect(page.locator('table.dt tbody tr').first()).toBeVisible()
  const foot = async () => (await page.locator('table.dt tfoot').innerText()).replace(/\s+/g, ' ').trim()
  const footBefore = await foot()
  await setPictures(page, true)
  await shot(page, 'pic-14-setting-switched-on')
  await page.goto('/#/inventory/items')
  await expect(page.locator('th.pic-col')).toHaveCount(1)
  const led = itemRow(page, 'LED-12')
  await expect(led.getByTestId('item-thumb').locator('img')).toBeVisible()
  // items with no picture keep a blank place of the same size, so rows do not jump
  await expect(page.getByTestId('item-thumb-none').first()).toBeVisible()
  await shot(page, 'pic-15-items-list-thumbnails')
  await led.getByTestId('item-thumb').click()
  await expect(page.getByTestId('pic-preview')).toBeVisible()
  await shot(page, 'pic-16-preview-from-list')
  await page.getByTestId('pic-preview-close').click()
  await expect(page.locator('.drawer')).toHaveCount(0)
  // the stock report: the picture after the SKU, the same totals as before
  await page.goto('/#/reports/stock-valuation')
  await expect(page.locator('th.pic-col')).toHaveCount(1)
  const heads = await page.locator('table.dt thead th').allInnerTexts()
  expect(heads.findIndex(h => h.includes('Picture'))).toBe(heads.findIndex(h => h.includes('SKU')) + 1)
  expect(await foot()).toBe(footBefore)
  await shot(page, 'pic-17-stock-report-thumbnails')
  // grouped by category: the group rows carry no picture
  await page.locator('select', { has: page.locator('option', { hasText: 'No grouping' }) }).first().selectOption('category')
  await expect(page.locator('tr.group-row').first()).toBeVisible()
  await expect(page.locator('tr.group-row').first().getByTestId('item-thumb')).toHaveCount(0)
  await expect(page.locator('tr.group-row').first().getByTestId('item-thumb-none')).toHaveCount(0)
  await shot(page, 'pic-18-grouped-no-picture-on-group-rows')
  await page.locator('select', { has: page.locator('option', { hasText: 'No grouping' }) }).first().selectOption('')
  // not exported: the column chooser says so
  await page.getByRole('button', { name: 'Columns' }).click()
  await expect(page.locator('label', { hasText: 'Picture' })).toContainText('not exported')
  // the sales reports: a picture beside each item line (one invoice for an item with a picture, one line without)
  const cust = (await api<{ rows: { id: string }[] }>(page, '/customers?limit=1')).rows[0]!.id
  const other = (await api<{ rows: { sku: string; pictureId: string | null; kind: string | null }[] }>(page, '/items?q=LED')).rows.find(r => !r.pictureId && r.kind !== 'service' && r.kind !== 'nonstock' && r.sku !== 'LED-12')!.sku
  const inv = await page.request.post('/api/sales-invoices', { data: { customerId: cust, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }, { sku: other, qty: 1, unitPrice: '50' }] } })
  expect(inv.status(), await inv.text()).toBe(200)
  await page.goto('/#/reports/sales-reports')
  await page.reload()
  await page.getByTestId('sr-sales-cost').check()
  await page.getByTestId('sr-from').fill('2020-01-01')
  await expect(page.getByTestId('sr-table').locator('th.pic-col')).toHaveCount(1)
  await expect(page.getByTestId('sr-table').getByTestId('item-thumb').first()).toBeVisible()
  await expect(page.getByTestId('sr-table').getByTestId('item-thumb-none').first()).toBeVisible()
  await shot(page, 'pic-19-sales-report-thumbnails')
})

test('Sales sees the pictures but cannot add one or switch them; the warehouse adds one; HR sees none', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/inventory/items')
  await expect(itemRow(page, 'LED-12').getByTestId('item-thumb').locator('img')).toBeVisible()
  await shot(page, 'pic-20-sales-sees-thumbnails')
  await page.getByRole('button', { name: 'Open LED-12', exact: true }).click()
  await expect(page.locator('.drawer').last().getByTestId('item-view-picture')).toBeVisible()
  expect((await page.request.post('/api/items/LED-12/picture/remove', { data: {} })).status()).toBe(403)
  expect((await page.request.put('/api/company/item-pictures', { data: { inReports: false } })).status()).toBe(403)
  await shot(page, 'pic-21-sales-item-view-read-only')
  await page.context().clearCookies()
  await signIn(page, 'yousuf')
  const dr = await editItem(page, 'LED-12')
  await dr.getByTestId('item-picture-file').setInputFiles(fx('pen-red.webp'))
  await dr.getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
  await shot(page, 'pic-22-warehouse-added-picture')
  await page.context().clearCookies()
  await signIn(page, 'mariam')
  const id = (await page.request.get('/api/items/LED-12')).status()
  expect(id).toBe(403)
})

test('Owner switches pictures off: the column and the image requests are gone, the pictures stay on the items', async ({ page }) => {
  await signIn(page, 'layla')
  await setPictures(page, false)
  const pics: string[] = []
  page.on('request', r => { if (r.url().includes('/api/item-pictures/')) pics.push(r.url()) })
  await page.goto('/#/inventory/items')
  await expect(itemRow(page, 'LED-12')).toBeVisible()
  await expect(page.locator('th.pic-col')).toHaveCount(0)
  await page.goto('/#/reports/stock-valuation')
  await expect(page.locator('table.dt tbody tr').first()).toBeVisible()
  await expect(page.locator('th.pic-col')).toHaveCount(0)
  expect(pics).toEqual([])
  await shot(page, 'pic-23-switched-off-no-column')
  expect((await api<{ pictureId: string | null }>(page, '/items/LED-12')).pictureId).toBeTruthy()
  // the item itself still shows its picture
  await openItem(page, 'LED-12')
  await expect(page.locator('.drawer').last().getByTestId('item-view-picture')).toBeVisible()
  await shot(page, 'pic-24-item-keeps-picture-when-off')
})
