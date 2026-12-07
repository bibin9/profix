/* Packages and shipments, in the spirit of Zoho Inventory (ideas only, the code is our own). Stock leaves the warehouse
   when a delivery is posted; packing and shipping then track what happens to those goods on the way to the customer:
   Packed (boxes, weight, package slip) → Shipped (carrier, tracking number, shipping charge) → Delivered (who signed). */
import type { Data, SalesOrder, SODelivery } from './types'
import { PostingError, nextNo } from './engine'
import { audit } from './approvals'
import { round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }
export const CARRIERS = ['Own van', 'Aramex', 'DHL Express', 'FedEx', 'Emirates Post', 'SMSA Express', 'Customer collects'] as const
export type Carrier = typeof CARRIERS[number]
export type PackageStatus = 'Packed' | 'Shipped' | 'Delivered'
export interface Package {
  id: string; no: string; date: string; soId: string; deliveryId: string; customerId: string; wh: string
  lines: { sku: string; qty: number }[]; boxes: number; weightKg: number; dims: string; notes: string; status: PackageStatus; by: string
  shipment?: { no: string; date: string; carrier: Carrier; tracking: string; charge: number; expected: string; driver?: string }
  delivered?: { date: string; receivedBy: string; note: string }
}
export const packages = (d: Data) => d.packages ?? []
const deliveriesOf = (so: SalesOrder): SODelivery[] => so.deliveries?.length ? so.deliveries : so.delivery && so.invoiceId ? [{ event: so.delivery, invoiceId: so.invoiceId }] : []
/** Deliveries posted but not packed yet: the packing queue. */
export function toPack(d: Data) {
  const packed = new Set(packages(d).map(p => p.deliveryId))
  return d.salesOrders.flatMap(so => deliveriesOf(so).filter(x => !packed.has(x.event.id)).map(x => ({ so, del: x.event, invoiceId: x.invoiceId })))
    .filter(x => x.so.customerId !== 'c-walkin').sort((a, b) => b.del.date.localeCompare(a.del.date))
}
export const trackingUrl = (c: Carrier, t: string) =>
  !t ? '' : c === 'Aramex' ? `https://www.aramex.com/track/results?ShipmentNumber=${encodeURIComponent(t)}` : c === 'DHL Express' ? `https://www.dhl.com/ae-en/home/tracking.html?tracking-id=${encodeURIComponent(t)}`
    : c === 'FedEx' ? `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(t)}` : ''

export function packDelivery(d: Data, p: { deliveryId: string; boxes: number; weightKg: number; dims?: string; notes?: string; date?: string }, by: string): Package {
  const hit = d.salesOrders.flatMap(so => deliveriesOf(so).map(x => ({ so, del: x.event }))).find(x => x.del.id === p.deliveryId) ?? fail('Delivery not found.')
  if (packages(d).some(x => x.deliveryId === p.deliveryId)) fail(`${hit.del.no} is already packed.`)
  if (!(p.boxes >= 1) || !Number.isInteger(p.boxes)) fail('Enter the number of boxes or pallets: a whole number, 1 or more.')
  if (!(p.weightKg > 0)) fail('Enter the total weight in kg.')
  const date = p.date ?? today()
  if (date < hit.del.date) fail(`Packing cannot be before the delivery date (${hit.del.date}).`)
  const pk: Package = { id: uid('pkg'), no: nextNo(d, 'PKG'), date, soId: hit.so.id, deliveryId: hit.del.id, customerId: hit.so.customerId, wh: hit.del.wh ?? hit.so.wh,
    lines: hit.del.lines.map(l => ({ sku: l.sku, qty: l.qty })), boxes: p.boxes, weightKg: round2(p.weightKg), dims: (p.dims ?? '').trim(), notes: (p.notes ?? '').trim(), status: 'Packed', by }
  ;(d.packages ??= []).push(pk)
  audit(d, by, pk.id, pk.no, 'Packed', `${hit.del.no} for ${hit.so.no}: ${pk.boxes} box${pk.boxes > 1 ? 'es' : ''}, ${pk.weightKg} kg`)
  return pk
}
export function shipPackage(d: Data, id: string, p: { carrier: Carrier; tracking?: string; charge?: number; expected?: string; driver?: string; date?: string }, by: string) {
  const pk = packages(d).find(x => x.id === id) ?? fail('Package not found.')
  if (pk.status !== 'Packed') fail(`${pk.no} is already ${pk.status.toLowerCase()}.`)
  if (!CARRIERS.includes(p.carrier)) fail('Choose the carrier.')
  const courier = !['Own van', 'Customer collects'].includes(p.carrier)
  if (courier && !(p.tracking ?? '').trim()) fail(`Enter the ${p.carrier} tracking (airway bill) number.`)
  if (p.carrier === 'Own van' && !(p.driver ?? '').trim()) fail('Enter the driver or van number.')
  if ((p.charge ?? 0) < 0) fail('The shipping charge cannot be negative.')
  const date = p.date ?? today()
  if (date < pk.date) fail(`Shipping cannot be before packing (${pk.date}).`)
  const expected = p.expected || date
  if (expected < date) fail('The expected delivery date is before the ship date.')
  pk.shipment = { no: nextNo(d, 'SHP'), date, carrier: p.carrier, tracking: (p.tracking ?? '').trim(), charge: round2(p.charge ?? 0), expected, driver: (p.driver ?? '').trim() || undefined }
  pk.status = 'Shipped'
  audit(d, by, pk.id, pk.no, 'Shipped', `${pk.shipment.no} by ${p.carrier}${pk.shipment.tracking ? ` · ${pk.shipment.tracking}` : ''}`)
  return pk.shipment
}
export function markDelivered(d: Data, id: string, p: { receivedBy: string; note?: string; date?: string }, by: string) {
  const pk = packages(d).find(x => x.id === id) ?? fail('Package not found.')
  if (pk.status === 'Packed') fail(`Ship ${pk.no} first.`)
  if (pk.status === 'Delivered') fail(`${pk.no} is already delivered.`)
  if (!p.receivedBy.trim()) fail('Enter who received the goods, as on the signed delivery note.')
  const date = p.date ?? today()
  if (date < pk.shipment!.date) fail(`Delivery cannot be before the ship date (${pk.shipment!.date}).`)
  pk.delivered = { date, receivedBy: p.receivedBy.trim(), note: (p.note ?? '').trim() }
  pk.status = 'Delivered'
  audit(d, by, pk.id, pk.no, 'Delivered', `Received by ${pk.delivered.receivedBy}`)
}
/** Undo a packing that was wrong (before it ships). */
export function unpack(d: Data, id: string, by: string) {
  const pk = packages(d).find(x => x.id === id) ?? fail('Package not found.')
  if (pk.status !== 'Packed') fail(`${pk.no} has shipped. It cannot be unpacked.`)
  d.packages = packages(d).filter(x => x.id !== id)
  audit(d, by, pk.id, pk.no, 'Packing cancelled')
}
export const lateShipment = (pk: Package, on = today()) => pk.status === 'Shipped' && !!pk.shipment && pk.shipment.expected < on

export function seedShipping(d: Data, T: string) {
  const queue = toPack(d).filter(x => x.del.date <= T).slice(0, 9)
  const plan: [PackageStatus, Carrier][] = [['Delivered', 'Own van'], ['Delivered', 'Aramex'], ['Shipped', 'DHL Express'], ['Shipped', 'Own van'], ['Shipped', 'Aramex'], ['Packed', 'Own van']]
  queue.slice(3, 3 + plan.length).forEach((x, i) => {
    const [status, carrier] = plan[i]
    const pk = packDelivery(d, { deliveryId: x.del.id, boxes: 1 + (i % 4), weightKg: 6 + i * 3.5, dims: i % 2 ? '60×40×40 cm' : '120×80 pallet', date: x.del.date }, 'u3')
    if (status === 'Packed') return
    shipPackage(d, pk.id, { carrier, tracking: carrier === 'Own van' ? '' : carrier === 'Aramex' ? `3452${71820 + i}` : `JD01460000${3311 + i}`, driver: carrier === 'Own van' ? 'Van 3 · Suresh' : undefined, charge: carrier === 'Own van' ? 0 : 45 + i * 10, expected: i === 4 ? x.del.date : T, date: x.del.date }, 'u3')
    if (status === 'Delivered') markDelivered(d, pk.id, { receivedBy: i ? 'Store keeper, site office' : 'Mr. Anwar (purchase)', date: x.del.date }, 'u3')
  })
}
