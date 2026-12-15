import { type Locator } from '@playwright/test'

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
  const trn = dr.getByTestId('party-trn')
  if (await trn.count() && !(await trn.inputValue()).trim()) await trn.fill(freshTrn())
  const addr = dr.getByTestId('party-address')
  if (await addr.count() && !(await addr.inputValue()).trim()) await addr.fill(address)
  const st = dr.getByTestId('party-state')
  if (await st.count() && !(await st.inputValue()) && await st.evaluate(e => e.tagName === 'SELECT')) await st.selectOption('Dubai')
  const tl = dr.getByTestId('party-trade-licence')
  if (await tl.count() && await tl.isVisible() && !(await tl.inputValue()).trim()) await tl.fill(`TL-${Date.now() % 1000000}`)
}
