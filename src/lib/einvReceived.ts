/* The notification "supplier e-invoices received" opens E-Invoicing on its Received tab, whether that page is open or not. */
const EVENT = 'profix-einv-received'
let next = false
export const showReceivedEInvoices = () => { next = true; window.dispatchEvent(new Event(EVENT)) }
export function onReceivedEInvoices(show: () => void): () => void {
  const go = () => { if (next) { next = false; show() } }
  go()
  window.addEventListener(EVENT, go)
  return () => window.removeEventListener(EVENT, go)
}
