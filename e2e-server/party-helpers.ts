import { type Locator, type Page } from '@playwright/test'

/* Customer and supplier form, round 3 (13 Dec, owner's approved list): helpers for test scripts written before it.
   BRD v1.3 (BR-75): the form is one page in segments (information with the address, Tax / E-Invoice, Finance, More) with
   a jump bar at the top; a UAE company that is VAT registered needs its TRN, address line 1 and emirate; a party outside
   the UAE needs address line 1. */
let seq = 0
/** A TRN no other party has: 15 digits starting with 1. */
export const freshTrn = () => `1${String(Date.now()).slice(-9)}${String(++seq % 100000).padStart(5, '0')}`
/** Go to one of the form's segments with the jump bar: basic, tax, finance or more ('address' is under the name, in basic). */
export const partyTab = (dr: Locator, k: 'basic' | 'address' | 'tax' | 'finance' | 'more') => dr.getByTestId(`party-jump-${k === 'address' ? 'basic' : k}`).click()
/** Fill what the VAT status still needs (TRN, address line 1, emirate, trade licence), leaving anything already there. */
export async function completeTax(dr: Locator, address = 'Office 1, Test Building') {
  // the "+ New" popup over a document has no jump bar
  if (await dr.getByTestId('party-jump-basic').count()) await partyTab(dr, 'basic')
  // 25 Dec: a customer also gives a contact person and an email, printed on every document to them
  for (const [id, v] of [['party-contact', 'Test Contact'], ['party-email', 'contact@customer.example']]) {
    const b = dr.getByTestId(id)
    if (await b.count() && await b.isVisible() && !(await b.inputValue()).trim()) await b.fill(v)
  }
  const trn = dr.getByTestId('party-trn')
  if (await trn.count() && !(await trn.inputValue()).trim()) await trn.fill(freshTrn())
  const addr = dr.getByTestId('party-address')
  if (await addr.count() && !(await addr.inputValue()).trim()) await addr.fill(address)
  const st = dr.getByTestId('party-state')
  if (await st.count() && !(await st.inputValue()) && await st.evaluate(e => e.tagName === 'SELECT')) await st.selectOption('Dubai')
  const tl = dr.getByTestId('party-trade-licence')
  if (await tl.count() && await tl.isVisible() && !(await tl.inputValue()).trim()) await tl.fill(`TL-${Date.now() % 1000000}`)
  // 26 Dec: a UAE company also gives the day its trade licence runs out
  const le = dr.getByTestId('party-licence-expiry')
  if (await le.count() && await le.isVisible() && !(await le.inputValue())) await le.fill('2099-06-30')
}

/** The details a document prints about its customer, for customers made straight through the API (25 Dec: a document does
 *  not go out while one is missing). */
export const fullDetails = () => ({ contact: 'Test Contact', phone: '+971 4 555 0199', email: 'contact@customer.example', address: 'Office 1, Test Building', city: 'Dubai', state: 'Dubai', trn: freshTrn() })

/** A customer document opens in the full-screen viewer first (25 Dec): Print there writes the page the test reads. Anything
 *  else (a purchase order, a report) still prints straight away. */
export async function throughViewer(page: Page) {
  const view = page.getByTestId('doc-print'), frame = page.getByTestId('print-frame')
  await view.or(frame).first().waitFor({ state: 'attached', timeout: 15_000 })
  if (!await view.count()) return
  await view.click()
  await frame.last().waitFor({ state: 'attached' })
  await page.getByTestId('doc-close').click()
}
