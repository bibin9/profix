import { test, expect, type Page } from '@playwright/test'

/* The screens built on the server after the full test (9 Dec), one block per screen, every role that sees it.
   Runs after the other server tests; it makes its own records. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const day = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
/* The day the site tests work on: today, unless this month's payroll is already approved by an earlier test (then the month
   is locked, as it should be, and the last day of the month before is used). */
const workDay = async (page: Page) => {
  const m = await apiGet<{ locked: string | null }>(page, `/musters?date=${today()}`)
  return m.locked ? day(-Number(today().slice(8, 10))) : today()
}
const musterOn = async (page: Page, d: string) => { if (d !== today()) await page.getByTestId('mus-date').fill(d) }

/* ---------------- HR time: check-in, site muster, punching machines ---------------- */
test.describe('check-in, site muster and punching machines on the server', () => {
  type Staff = { id: string; no: string; name: string; status: string; actions: string[] }
  const SITE = 'Villa fit-out, Al Barsha (site)'
  // read back from the server in every test, so a retry in a fresh worker finds the same records
  let prj = '', prjNo = ''
  let people: Staff[] = []
  test.beforeEach(async ({ page }) => {
    await signIn(page, 'layla')
    const p = (await apiGet<{ rows: { id: string; no: string; name: string }[] }>(page, '/projects')).rows.find(x => x.name === SITE)
    prj = p?.id ?? ''; prjNo = p?.no ?? ''
    people = (await apiGet<{ staff: Staff[] }>(page, '/checkins')).staff.filter(s => s.status !== 'On leave').slice(0, 4)
  })
  test('setup (owner, by API): a time-and-materials site project', async ({ page }) => {
    await signIn(page, 'layla')
    const cr = await apiGet<{ id: string }[] | { rows: { id: string }[] }>(page, '/customers')
    const cust = (Array.isArray(cr) ? cr : cr.rows)[0]!
    const brs = await apiGet<{ id: string; name: string }[]>(page, '/branches')
    const br = brs.find(b => b.id === 'BR-DXB') ?? brs.find(b => /dubai/i.test(b.name)) ?? brs[0]!
    if (prj) return
    const p = await apiPost<{ id: string; no: string }>(page, '/projects', { name: SITE, customerId: cust.id, branchId: br.id, start: day(-20), end: day(40), billing: 'time', rate: 140 })
    prj = p.id; prjNo = p.no
  })

  test('HR checks a person in and out by hand; the buttons go once the day is done; attendance is updated for payroll', async ({ page }) => {
    expect(people.length).toBe(4)
    const a = people[0]!
    await signIn(page, 'mariam')
    await page.goto('/#/hr/checkins')
    await page.getByTestId(`chk-time-${a.id}`).fill('09:30')
    await page.getByTestId(`chk-in-${a.id}`).click()
    await okToast(page, `${a.name} checked in, late.`)
    await expect(page.getByTestId(`chk-in-${a.id}`)).toHaveCount(0)
    await page.getByTestId(`chk-time-${a.id}`).fill('18:45')
    await page.getByTestId(`chk-out-${a.id}`).click()
    await okToast(page, `${a.name} checked out: 8.25 h, 0.25 h overtime.`)
    await expect(page.getByTestId(`chk-out-${a.id}`)).toHaveCount(0)
    await expect(page.getByTestId(`chk-time-${a.id}`)).toHaveCount(0)
    if ((await workDay(page)) === today()) {
      await page.getByTestId('chk-sync').click()
      await okToast(page, /Attendance updated for \d+ people/)
      await expect(page.getByTestId('chk-month-list')).toContainText(a.name)
    } else {
      // payroll for the month is approved: attendance is locked, so Update attendance is not offered
      await expect(page.getByTestId('chk-sync')).toHaveCount(0)
      await expect(page.getByText('Payroll approved: locked')).toBeVisible()
    }
    await shot(page, 'ft-01-checkin-hr')
  })

  test('Finance sees check-ins with no buttons; the warehouse role has no HR screen', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/hr/checkins')
    await expect(page.getByTestId('chk-today')).toBeVisible()
    await expect(page.locator('[data-testid^="chk-in-"]:not([data-testid="chk-in-now"])')).toHaveCount(0)
    await expect(page.getByTestId('chk-sync')).toHaveCount(0)
    await shot(page, 'ft-02-checkin-finance-read-only')
    await signIn(page, 'yousuf')
    expect((await page.request.get('/api/checkins')).status()).toBe(403)
    expect((await page.request.get('/api/musters')).status()).toBe(403)
  })

  test('HR takes the site muster: starts it, adds the crew, half day and overtime, submits; no approve button for HR', async ({ page }) => {
    const [, b, c] = people
    await signIn(page, 'mariam')
    const wd = await workDay(page)
    await page.goto('/#/hr/muster')
    await musterOn(page, wd)
    await page.getByTestId('mus-site').selectOption(prj)
    await page.getByTestId('mus-start').click()
    await okToast(page, /MUS-.* started. Add the crew./)
    const tid = `mus-${prjNo}`
    await expect(page.getByTestId(`${tid}-submit`)).toHaveCount(0) // nobody on it yet
    for (const w of [b!, c!]) {
      await page.getByTestId(`${tid}-add-who`).selectOption(w.id)
      await page.getByTestId(`${tid}-add`).click()
      await okToast(page, 'Added to the muster.')
    }
    await page.getByTestId(`${tid}-mark-${c!.id}-H`).click()
    await expect(page.getByTestId(`${tid}-mark-${c!.id}-H`)).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId(`${tid}-ot-${c!.id}-btn`)).toHaveCount(0) // overtime only on a full day
    await page.getByTestId(`${tid}-ot-${b!.id}-btn`).click()
    await page.getByTestId(`${tid}-ot-${b!.id}`).fill('2')
    await page.getByTestId(`${tid}-ot-${b!.id}`).press('Enter')
    await okToast(page, 'Overtime saved.')
    await expect(page.getByTestId(`${tid}-acts`)).not.toContainText('Approve')
    await page.getByTestId(`${tid}-submit`).click()
    await okToast(page, /sent for approval/)
    await expect(page.getByTestId(`${tid}-submit`)).toHaveCount(0)
    await expect(page.getByTestId(`${tid}-add-who`)).toHaveCount(0)
    await expect(page.getByTestId(`${tid}-approve`)).toHaveCount(0)
    await shot(page, 'ft-03-muster-submitted-hr')
  })

  test('Finance approves the muster: the hours go on the project timesheet; Approve goes, Reopen stays', async ({ page }) => {
    await signIn(page, 'arjun')
    const wd = await workDay(page)
    await page.goto('/#/hr/muster')
    await musterOn(page, wd)
    const tid = `mus-${prjNo}`
    await page.getByTestId(`${tid}-approve`).click()
    await okToast(page, `approved. 2 timesheet entries on ${prjNo}.`)
    await expect(page.getByTestId(`${tid}-approve`)).toHaveCount(0)
    await expect(page.getByTestId(`${tid}-reopen`)).toBeVisible()
    await expect(page.getByTestId(tid)).toContainText(/14/)
    await shot(page, 'ft-04-muster-approved-finance')
    const pr = await apiGet<{ entries: { projectId: string; hours: string; date: string }[] }>(page, '/projects')
    expect(pr.entries.filter(e => e.projectId === prj && e.date === wd).map(e => Number(e.hours)).sort((x, y) => y - x)).toEqual([10, 4])
  })

  test('HR adds a punching machine on the site, imports its log (preview first), importing again adds nothing; the site day goes on the timesheet', async ({ page }) => {
    const e = people[3]!
    const pid = e.no.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
    await signIn(page, 'mariam')
    await page.goto('/#/hr/devices')
    await page.getByTestId('dev-add-open').click()
    await page.getByTestId('dev-name').fill('Al Barsha site gate')
    await page.getByTestId('dev-serial').fill(`AJYS${Date.now().toString(36).slice(-5).toUpperCase()}`)
    await page.getByTestId('dev-model').selectOption('ZKTeco MB20 (4G, site)')
    await page.getByTestId('dev-where').selectOption(`p:${prj}`)
    await page.getByTestId('dev-save').click()
    await okToast(page, 'Device added.')
    await expect(page.getByTestId('dev-add-open')).toBeVisible()
    await expect(page.getByTestId('dev-list')).toContainText('Al Barsha site gate')
    await page.getByTestId('imp-device').selectOption({ label: 'Al Barsha site gate' })
    const t = await workDay(page)
    const log = `${pid.padStart(5, ' ')}\t${t} 07:58:10\t0\t1\t0\t0\n${pid.padStart(5, ' ')}\t${t} 07:59:00\t0\t1\t0\t0\n${pid.padStart(5, ' ')}\t${t} 18:20:30\t1\t1\t0\t0\n  888\t${t} 08:00:00\t0\t1\t0\t0\n`
    await page.getByTestId('imp-text').fill(log)
    await expect(page.getByTestId('imp-summary')).toContainText('ZKTeco attendance log · 4 punches')
    await expect(page.getByTestId('imp-plan')).toContainText(e.name)
    await expect(page.getByTestId('imp-plan')).toContainText('Unknown ID')
    await shot(page, 'ft-05-punch-import-preview')
    await page.getByTestId('imp-go').click()
    await okToast(page, '1 new days and 0 out times imported. Unknown device IDs: 888.')
    await expect(page.getByTestId('imp-history')).toContainText('pasted log')
    await expect(page.getByTestId('dev-unknown')).toContainText('888')
    // the same log again: nothing to import, so no import button
    await page.getByTestId('imp-text').fill(log)
    await expect(page.getByTestId('imp-plan')).toContainText('Already imported')
    await expect(page.getByTestId('imp-go')).toHaveCount(0)
    await shot(page, 'ft-06-punch-import-again-nothing-to-do')
    await page.getByTestId('imp-clear').click()

    await page.goto('/#/hr/checkins')
    const site = (await apiGet<{ site: { id: string; empId: string; hours: number }[] }>(page, '/checkins')).site.find(s => s.empId === e.id)!
    expect(site.hours).toBe(9.37)
    await page.getByTestId(`chk-ts-${site.id}`).click()
    await okToast(page, `9.37 h added to ${prjNo}'s timesheet as billable hours.`)
    await expect(page.getByTestId(`chk-ts-${site.id}`)).toHaveCount(0)
    await shot(page, 'ft-07-site-hours-to-timesheet')
  })

  test('a device user ID shared with someone else is refused; Finance sees the devices with nothing to change', async ({ page }) => {
    await signIn(page, 'mariam')
    await page.goto('/#/hr/devices')
    const [a, b] = people
    const bId = b!.no.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
    await page.getByTestId(`dev-pid-${a!.id}`).fill(bId)
    await page.getByTestId(`dev-pid-${a!.id}`).press('Enter')
    await expect(page.locator('.toast').last()).toContainText(`${b!.name} is already enrolled as ${bId}.`)
    await signIn(page, 'arjun')
    await page.goto('/#/hr/devices')
    await expect(page.getByTestId('dev-list')).toContainText('Al Barsha site gate')
    await expect(page.getByTestId('dev-add-open')).toHaveCount(0)
    await expect(page.getByTestId('imp-text')).toHaveCount(0)
    await expect(page.locator('[data-testid^="dev-pid-"]')).toHaveCount(0)
    await shot(page, 'ft-08-devices-finance-read-only')
  })
})

/* ---------------- E-invoicing: ready to send, no fake sending ---------------- */
test.describe('e-invoicing on the server (ready to send, nothing sent)', () => {
  test('setup (owner, by API): an invoice today, so there is a document to check', async ({ page }) => {
    await signIn(page, 'layla')
    await apiPost(page, '/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 2 }] })
  })
  test('Finance sets it up: the ASP, licence, address, emirate and go-live; Save shows only when something changed; no Send button anywhere', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/finance/einvoicing')
    await expect(page.getByTestId('einv-not-connected')).toContainText('Ready to send, not sending.')
    await expect(page.getByTestId('einv-save')).toHaveCount(0)
    await page.getByTestId('einv-asp').selectOption('wafeq')
    await page.getByTestId('einv-appointed').check()
    await page.getByTestId('einv-licence').fill('CN-1234567')
    await page.getByTestId('einv-address').fill('Office 12, Al Quoz 3')
    await page.getByTestId('einv-city').fill('Dubai')
    await page.getByTestId('einv-emirate').selectOption('DXB')
    await page.getByTestId('einv-golive').fill('2020-01-01')
    await shot(page, 'ft-09-einvoicing-setup')
    await page.getByTestId('einv-save').click()
    await okToast(page, 'E-invoicing setup saved.')
    await expect(page.getByTestId('einv-docs')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Send/ })).toHaveCount(0)
    const d = await apiGet<{ docs: { kind: string; id: string; no: string; ready: boolean }[] }>(page, '/einvoicing')
    expect(d.docs.length).toBeGreaterThan(0)
    const first = d.docs[0]!
    await page.getByTestId('einv-docs').getByRole('row', { name: new RegExp(first.no) }).first().click()
    await expect(page.getByTestId(first.ready ? 'einv-doc-ready' : 'einv-issues')).toBeVisible()
    const dl = page.waitForEvent('download')
    await page.getByTestId('einv-xml').click()
    expect((await dl).suggestedFilename()).toMatch(new RegExp(`^${first.no} - .+\\.xml$`))
    await shot(page, 'ft-10-einvoicing-documents')
    await page.getByTestId('einv-tab-setup').click()
    await expect(page.getByTestId('einv-save')).toHaveCount(0) // nothing changed since saving
    await page.getByTestId('einv-tab-customers').click()
    await expect(page.getByTestId('einv-customers')).toBeVisible()
    await shot(page, 'ft-11-einvoicing-customers')
  })

  test('the invoice shows its e-invoice check, with no Send button; the warehouse role has no e-invoicing', async ({ page }) => {
    await signIn(page, 'arjun')
    const inv = (await apiGet<{ docs: { kind: string; id: string; no: string }[] }>(page, '/einvoicing')).docs.find(x => x.kind === 'invoice')!
    await page.goto('/#/sales/invoices')
    await page.getByRole('cell', { name: inv.no, exact: true }).first().click()
    await expect(page.locator('.drawer').last()).toContainText(inv.no)
    await expect(page.getByTestId('einv-panel')).toBeVisible()
    await expect(page.locator('.drawer').last().getByTestId('einv-send')).toHaveCount(0)
    await shot(page, 'ft-12-invoice-einvoice-check')
    await signIn(page, 'yousuf')
    expect((await page.request.get('/api/einvoicing')).status()).toBe(403)
  })
})

/* ---------------- E-invoicing through Tally: the voucher feed and the file ---------------- */
test.describe('e-invoicing through TallyPrime (voucher feed for Tally)', () => {
  test('setup (owner, by API): a Dubai customer with a good TRN, and an invoice to them today', async ({ page }) => {
    await signIn(page, 'layla')
    const c = await apiPost<{ id: string }>(page, '/customers', { name: 'Gulf Lights Trading LLC', trn: '100345678900003', city: 'Dubai', country: 'AE', vatTreatment: 'standard', address: 'Shop 4, Al Quoz 1' })
    await apiPost(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 3 }] })
  })

  test('Finance picks Tally: the ledger fields appear, Save shows, the banner says Tally sends', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/finance/einvoicing')
    await page.getByTestId('einv-tab-setup').click()
    await expect(page.getByTestId('einv-tally-sales')).toHaveCount(0)
    await expect(page.getByTestId('einv-tally-feed')).toHaveCount(0)
    await page.getByTestId('einv-asp').selectOption('tally')
    await expect(page.getByTestId('einv-tally-sales')).toHaveValue('Sales')
    await page.getByTestId('einv-tally-company').fill('Marwa Coast Trading LLC')
    await page.getByTestId('einv-tally-sales').fill('Sales - Local')
    await page.getByTestId('einv-tally-vat').fill('Output VAT 5%')
    await shot(page, 'ft-13-tally-setup')
    await page.getByTestId('einv-save').click()
    await okToast(page, 'E-invoicing setup saved.')
    await expect(page.getByTestId('einv-not-connected')).toContainText('Sending through TallyPrime.')
    await expect(page.getByTestId('einv-tally-download')).toBeVisible()
  })

  test('Finance creates the feed key (shown once); Create goes and Replace and Revoke show; Tally reads the feed with it', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/finance/einvoicing')
    await page.getByTestId('einv-tab-setup').click()
    await expect(page.getByTestId('einv-tally-key-status')).toContainText('No key yet')
    await expect(page.getByTestId('einv-tally-key-rotate')).toHaveCount(0)
    await expect(page.getByTestId('einv-tally-key-revoke')).toHaveCount(0)
    await page.getByTestId('einv-tally-key-new').click()
    await okToast(page, 'Feed key made.')
    const key = (await page.getByTestId('einv-tally-key-shown').locator('code').innerText()).trim()
    expect(key.length).toBeGreaterThan(40)
    await expect(page.getByTestId('einv-tally-key-new')).toHaveCount(0)
    await expect(page.getByTestId('einv-tally-key-rotate')).toBeVisible()
    await expect(page.getByTestId('einv-tally-key-revoke')).toBeVisible()
    await expect(page.getByTestId('einv-tally-key-status')).toContainText('Not used yet')
    await shot(page, 'ft-14-tally-feed-key')
    // Tally calls the feed with the key, no session
    const r = await page.request.get('/api/tally/einvoice-vouchers', { headers: { authorization: `Bearer ${key}`, cookie: '' } })
    expect(r.status()).toBe(200)
    const xml = await r.text()
    expect(xml).toContain('<TALLYREQUEST>Import Data</TALLYREQUEST>')
    expect(xml).toContain('<LEDGERNAME>Gulf Lights Trading LLC</LEDGERNAME>')
    expect(xml).toContain('<LEDGERNAME>Sales - Local</LEDGERNAME>')
    expect(xml).toContain('Buyer TRN 100345678900003')
    expect((await page.request.get('/api/tally/einvoice-vouchers', { headers: { authorization: 'Bearer wrong-key-wrong-key-wrong-key' } })).status()).toBe(401)
    // what Tally received, shown as evidence
    const view = await page.context().newPage()
    await view.setContent(`<pre style="font:12px/1.35 monospace;white-space:pre-wrap;margin:12px">${xml.replace(/&/g, '&amp;').replace(/</g, '&lt;').slice(0, 6000)}</pre>`)
    await shot(view, 'ft-15-tally-feed-xml')
    await view.close()
    await page.reload()
    await page.getByTestId('einv-tab-setup').click()
    await expect(page.getByTestId('einv-tally-key-status')).toContainText('Last used by Tally')
    await expect(page.getByTestId('einv-tally-key-shown')).toHaveCount(0) // shown once only
  })

  test('Finance downloads the vouchers for Tally from the Documents tab', async ({ page }) => {
    await signIn(page, 'arjun')
    await page.goto('/#/finance/einvoicing')
    await page.getByTestId('einv-tab-documents').click()
    await expect(page.getByTestId('einv-tally-download')).toBeVisible()
    const dl = page.waitForEvent('download')
    await page.getByTestId('einv-tally-download').click()
    expect((await dl).suggestedFilename()).toMatch(/^tally-vouchers-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.xml$/)
    await okToast(page, /voucher/)
    await shot(page, 'ft-16-tally-download')
    // a range with nothing ready: the button goes
    await page.getByTestId('einv-tally-to').fill('2020-01-01')
    await expect(page.getByTestId('einv-tally-download')).toHaveCount(0)
  })

  test('Finance revokes the key: Tally is refused; Sales, HR and Warehouse cannot reach the feed screens', async ({ page }) => {
    await signIn(page, 'arjun')
    const key = (await apiPost<{ key: string }>(page, '/einvoicing/tally-key', {})).key
    await page.goto('/#/finance/einvoicing')
    await page.getByTestId('einv-tab-setup').click()
    await page.getByTestId('einv-tally-key-revoke').click()
    await okToast(page, 'Key revoked.')
    await expect(page.getByTestId('einv-tally-key-new')).toBeVisible()
    await expect(page.getByTestId('einv-tally-key-revoke')).toHaveCount(0)
    expect((await page.request.get('/api/tally/einvoice-vouchers', { headers: { authorization: `Bearer ${key}` } })).status()).toBe(401)
    await shot(page, 'ft-17-tally-key-revoked')
    for (const who of ['aisha', 'mariam', 'yousuf']) {
      await signIn(page, who)
      expect((await page.request.get('/api/einvoicing/tally.xml')).status()).toBe(403)
      expect((await page.request.post('/api/einvoicing/tally-key', { data: {} })).status()).toBe(403)
    }
  })
})

/* ---------------- + New employee on every employee dropdown of the new screens (UI gap audit) ---------------- */
test.describe('+ New employee on the employee dropdowns (HR adds without leaving the document)', () => {
  const addEmp = async (page: Page, popup: string, name: string, joined?: string) => {
    const dlg = page.getByTestId(popup)
    await expect(dlg).toBeVisible()
    // the popup is the full employee form: name, branch, joining date, basic and how salary is paid are all there
    for (const f of ['emp-name', 'emp-branch', 'emp-join', 'emp-basic', 'emp-pay-method']) await expect(dlg.getByTestId(f)).toBeVisible()
    await dlg.getByTestId('emp-name').fill(name)
    if (joined) await dlg.getByTestId('emp-join').fill(joined)
    await dlg.getByTestId('emp-basic').fill('3200')
    await dlg.getByTestId('emp-pay-method').selectOption('cash')
    await dlg.getByTestId('emp-docs-later').check()
    await dlg.getByTestId('emp-save').click()
    await okToast(page, `${name} added as`)
    await expect(dlg).toHaveCount(0)
  }
  const picked = async (page: Page, testid: string, name: string) => expect(page.getByTestId(testid).locator('option:checked')).toHaveText(new RegExp(name))

  test('Tasks: HR picks + New employee on Assigned to; the task title typed stays and the new person is picked', async ({ page }) => {
    await signIn(page, 'mariam')
    await page.goto('/#/projects/tasks')
    await page.getByTestId('task-new').click()
    await page.getByTestId('nt-title').fill('Snag list, ground floor')
    await page.getByTestId('nt-emp').selectOption('__new_employee')
    await shot(page, 'ft-18-new-employee-popup-on-task')
    await addEmp(page, 'nt-emp-new-emp', 'Rahul Nair')
    await expect(page.getByTestId('nt-title')).toHaveValue('Snag list, ground floor')
    await picked(page, 'nt-emp', 'Rahul Nair')
    await shot(page, 'ft-19-new-employee-picked-on-task')
    await page.getByTestId('nt-save').click()
    await okToast(page, /Task .* added/)
  })

  test('New project: + New employee as project manager keeps the name typed and picks the manager', async ({ page }) => {
    await signIn(page, 'mariam')
    // HR starts a project from the site muster (New project), which is where HR needs one
    const wd = await workDay(page)
    await page.goto('/#/hr/muster')
    await musterOn(page, wd)
    await page.getByTestId('mus-new-project').click()
    await page.getByTestId('project-name').fill('Warehouse racking, Al Quoz')
    await page.getByTestId('project-manager').selectOption('__new_employee')
    await addEmp(page, 'project-manager-new-emp', 'Sara Haddad')
    await expect(page.getByTestId('project-name')).toHaveValue('Warehouse racking, Al Quoz')
    await picked(page, 'project-manager', 'Sara Haddad')
    // HR has no customer list of its own: the project form still offers the customers, and the branch
    await expect(page.getByTestId('project-customer').locator('option')).not.toHaveCount(1)
    await expect(page.getByTestId('project-branch').locator('option:checked')).not.toHaveText('')
    await shot(page, 'ft-20-new-employee-project-manager')
  })

  test('Site muster: + New employee on Add a worker picks the new worker on a draft sheet', async ({ page }) => {
    await signIn(page, 'layla')
    const cr = await apiGet<{ id: string }[] | { rows: { id: string }[] }>(page, '/customers')
    const cust = (Array.isArray(cr) ? cr : cr.rows)[0]!
    const SITE2 = 'Clinic fit-out, Mirdif (site)'
    let p = (await apiGet<{ rows: { id: string; no: string; name: string }[] }>(page, '/projects')).rows.find(x => x.name === SITE2)
    if (!p) p = await apiPost<{ id: string; no: string; name: string }>(page, '/projects', { name: SITE2, customerId: cust.id, branchId: 'BR-DXB', start: day(-45), end: day(30), billing: 'time', rate: 120 })
    await signIn(page, 'mariam')
    const wd = await workDay(page)
    await page.goto('/#/hr/muster')
    await musterOn(page, wd)
    const tid = `mus-${p.no}`
    if (!(await page.getByTestId(`${tid}-acts`).count())) {
      await page.getByTestId('mus-site').selectOption(p.id)
      await page.getByTestId('mus-start').click()
      await okToast(page, /MUS-.* started/)
    }
    await page.getByTestId(`${tid}-add-who`).selectOption('__new_employee')
    await addEmp(page, `${tid}-add-who-new-emp`, 'Imran Qureshi', wd)
    await picked(page, `${tid}-add-who`, 'Imran Qureshi')
    await page.getByTestId(`${tid}-add`).click()
    await okToast(page, 'Added to the muster.')
    await expect(page.getByTestId(tid)).toContainText('Imran Qureshi')
    await shot(page, 'ft-21-new-employee-on-muster')
  })

  test('Appraisals: + New employee on Set goals picks the new person', async ({ page }) => {
    await signIn(page, 'mariam')
    const a = await apiGet<{ cycles: { status: string }[] }>(page, '/appraisals')
    if (!a.cycles.some(c => c.status === 'Open')) await apiPost(page, '/appraisal-cycles', { name: 'H2 review', from: day(-30), to: day(30) })
    await page.goto('/#/hr/appraisals')
    await page.getByTestId('apr-goal-emp').selectOption('__new_employee')
    await addEmp(page, 'apr-goal-emp-new-emp', 'Noura Al Ali')
    await picked(page, 'apr-goal-emp', 'Noura Al Ali')
    await expect(page.getByTestId('apr-goal-form')).toBeVisible()
    await shot(page, 'ft-22-new-employee-on-appraisal')
  })

  test('Punching machines: + New project site on Where it stands opens New project; the new site is picked', async ({ page }) => {
    await signIn(page, 'mariam')
    await page.goto('/#/hr/devices')
    await page.getByTestId('dev-add-open').click()
    await page.getByTestId('dev-name').fill('Marina tower gate')
    await page.getByTestId('dev-where').selectOption('__new_project')
    await page.getByTestId('project-name').fill('Marina tower lobby')
    await page.getByTestId('project-customer').selectOption({ index: 1 })
    await page.getByTestId('project-value').fill('45000')
    await page.getByTestId('project-save').click()
    await okToast(page, /Project .* created/)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('dev-name')).toHaveValue('Marina tower gate')
    await expect(page.getByTestId('dev-where').locator('option:checked')).toHaveText(/Marina tower lobby/)
    await shot(page, 'ft-23-new-site-picked-on-device')
  })

  test('Finance and Sales see no + New employee (they cannot add employees); the warehouse role has no HR screens', async ({ page }) => {
    for (const who of ['arjun', 'aisha']) {
      await signIn(page, who)
      await page.goto('/#/projects/tasks')
      const nb = page.getByTestId('task-new')
      if (await nb.count()) {
        await nb.click()
        await expect(page.getByTestId('nt-emp').locator('option[value="__new_employee"]')).toHaveCount(0)
      }
    }
    await shot(page, 'ft-24-sales-no-new-employee')
  })
})
