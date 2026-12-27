import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { go, openRow, post, shot, signIn, uniq, type Row } from './acceptance-helpers'
import { fullDetails } from './party-helpers'

/* Client, 27 Dec ("still some popup screen got cropping the text boxes"): the button bar of the small popups sat 20px too high,
   over the bottom of the last text box, with an empty strip under it. Every text box is whole, on a desktop and a phone, also
   when the popup is taller than the screen and scrolls. */
test.describe.configure({ mode: 'serial', timeout: 120_000 })
test.use({ actionTimeout: 8_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), NAME = `Popup Check ${n}`
// the desktop comes last: its popup is the one filled in
const SIZES = { phone: { width: 390, height: 844 }, 'low-window': { width: 1024, height: 330 }, desktop: { width: 1440, height: 900 } }
let cust: Row

/** Opens the popup at each size (a phone folds the page's buttons): its button bar ends where the popup ends, and no box is
 *  under the bar once scrolled to. The last one stays open. */
const whole = async (page: Page, name: string, open: () => Promise<void>) => {
  for (const [size, box] of Object.entries(SIZES)) {
    // the low window is made low once the popup is open: the page's own buttons need the room
    await page.setViewportSize(size === 'phone' ? box : SIZES.desktop); await open(); await page.setViewportSize(box)
    const pop = page.locator('.modal').last(); await expect(pop).toBeVisible()
    const r = await pop.evaluate(e => {
      e.scrollTop = e.scrollHeight
      const bar = e.querySelector(':scope > .modal-actions')!.getBoundingClientRect(), end = e.getBoundingClientRect().bottom
      const fields = [...e.querySelectorAll('.modal-body input, .modal-body select, .modal-body textarea')].filter(f => f.getClientRects().length)
      return { empty: Math.abs(end - bar.bottom), fields: fields.length, covered: Math.max(...fields.map(f => f.getBoundingClientRect().bottom - bar.top)), sideways: e.scrollWidth - e.clientWidth }
    })
    // a box reached with Tab scrolls clear of the bar
    expect(await pop.evaluate(e => { const bar = e.querySelector(':scope > .modal-actions')!; return Math.max(...[...e.querySelectorAll<HTMLElement>('.modal-body input, .modal-body select, .modal-body textarea')].filter(f => f.getClientRects().length).map(f => { e.scrollTop = 0; f.focus(); f.scrollIntoView({ block: 'nearest' }); return f.getBoundingClientRect().bottom - bar.getBoundingClientRect().top })) }), `${name} ${size}: under the bar when tabbed to`).toBeLessThanOrEqual(0)
    // nothing of the page is drawn over the popup's boxes and buttons
    expect(await pop.evaluate(e => [...e.querySelectorAll('input, select, textarea, .modal-actions button')].filter(f => { f.scrollIntoView({ block: 'nearest' }); const b = f.getBoundingClientRect(), t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return b.width > 0 && !e.contains(t) && !t?.closest('.toast') }).map(f => f.getAttribute('data-testid') ?? f.textContent)), `${name} ${size}: hidden behind the page`).toEqual([])
    expect(r.fields, `${name} ${size}`).toBeGreaterThan(0)
    expect(r.empty, `${name} ${size}: empty strip under the buttons`).toBeLessThanOrEqual(1)
    expect(r.covered, `${name} ${size}: a box under the button bar`).toBeLessThanOrEqual(0)
    expect(r.sideways, `${name} ${size}: runs off the side`).toBeLessThanOrEqual(1)
    await shot(page, `${name}-${size}`)
    if (size !== 'desktop') { await pop.getByRole('button', { name: 'Cancel' }).click(); await expect(page.locator('.modal')).toHaveCount(0) }
  }
}
/** On a phone the page's buttons may be folded under More. */
const press = async (page: Page, testid: string) => {
  const b = page.getByTestId(testid).first()
  await expect(b).toBeAttached()
  if (!(await b.isVisible())) await page.locator('.drawer-foot').last().getByRole('button', { name: /^More/ }).click()
  await b.click()
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  cust = await post(page, '/customers', { name: NAME, ...fullDetails(), country: 'AE', vatStatus: 'registered', vatTreatment: 'standard', tradeLicenceExpiry: '2099-06-30', creditDays: 30 })
  await page.close()
})

for (const who of ['layla', 'arjun']) test(`${who}: Freeze and Unlock show the whole Reason box, and still save`, async ({ page }) => {
  await signIn(page, who); await openRow(page, '/#/sales/customers', NAME)
  await whole(page, `freeze-${who}`, () => press(page, 'profile-freeze'))
  await page.getByTestId('freeze-reason').fill('Cheque returned'); await page.getByTestId('freeze-save').click()
  await expect(page.getByTestId('frozen-banner').first()).toBeVisible()
  await whole(page, `unlock-${who}`, () => press(page, 'frozen-unlock'))
  await page.getByTestId('freeze-reason').fill('Cheque received'); await page.getByTestId('freeze-save').click()
  await expect(page.getByTestId('unlocked-banner')).toBeVisible()
})

test('Sales: asking to unlock shows the whole Reason box', async ({ page }) => {
  await signIn(page, 'layla'); await post(page, `/customer-freeze/${cust.id}/freeze`, { reason: 'Cheque returned' })
  await signIn(page, 'aisha'); await openRow(page, '/#/sales/customers', NAME)
  await whole(page, 'ask-unlock-aisha', () => press(page, 'frozen-ask'))
})

test('Lists: New brand, on the item form', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/inventory/items')
  await page.getByRole('button', { name: /New item/ }).first().click()
  const brand = page.locator('.drawer').last().locator('select[data-testid*="brand"]').first()
  await whole(page, 'new-brand', async () => { await brand.selectOption('__new__') })
  await page.getByTestId('item-brand-new-name').fill(`Brand ${n}`); await page.locator('.modal .btn-primary').last().click()
  await expect(page.locator('.modal')).toHaveCount(0); await expect(brand.locator('option:checked')).toHaveText(new RegExp(`Brand ${n}`))
})

/** Report Library, on its Saved reports tab. */
async function savedTab(page: Page, phone: boolean) {
  await page.goto('/#/reports/library')
  await expect(page.getByTestId('report-hub')).toBeVisible({ timeout: 15_000 })
  if (phone) {
    const fold = page.getByTestId('hub-acc-saved')
    if (!(await fold.getAttribute('open') !== null)) await fold.locator('summary').click()
  } else await page.getByTestId('hub-cat-saved').click()
  await expect(page.getByTestId('lib-saved')).toBeVisible()
}

test('Reports: Rename folder shows the whole Folder name box, and still renames', async ({ page }) => {
  await signIn(page, 'layla'); await post(page, '/report-folders', { name: `Folder ${n}`, visibility: 'global' })
  await go(page, '/#/reports/library')
  await whole(page, 'rename-folder', async () => { await savedTab(page, page.viewportSize()!.width < 700); await press(page, `lib-folder-rename-Folder ${n}`) })
  await page.getByTestId('lib-rename-input').fill(`Folder ${n} new`); await page.getByTestId('lib-rename-save').click()
  await expect(page.getByTestId(`lib-folder-Folder ${n} new`)).toBeVisible()
})
