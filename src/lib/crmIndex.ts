/* Finding a lead's or a deal's activities, a lead by its id and so on, without reading the whole list each time. A
   company with 50,000 leads and 100,000 activities would otherwise compare every lead with every activity.
   Only books that are being shown are indexed (lib/engine buildIndex marks them): they do not change afterwards, while a
   draft that a posting function is still changing is always read directly. */
import type { Activity, Lead } from './crm'
import type { Data, Deal, Party } from './types'

const shown = new WeakSet<Data>()
/** The books as shown from now on: they are not changed any more, so lookups in them may be kept. */
export const markShown = (d: Data) => { shown.add(d) }
export const isShown = (d: Data) => shown.has(d)

/** One value worked out per list and kept while that list lives; worked out again when its length changed. */
function perList<T extends object, R>(make: (list: readonly T[]) => R) {
  const kept = new WeakMap<readonly T[], { n: number; r: R }>()
  return (list: readonly T[]): R => {
    const k = kept.get(list)
    if (k && k.n === list.length) return k.r
    const r = make(list)
    kept.set(list, { n: list.length, r })
    return r
  }
}
const byId = <T extends { id: string }>() => perList<T, Map<string, T>>(l => new Map(l.map(x => [x.id, x])))
const groups = <T extends object>(key: (x: T) => string | null | undefined) => perList<T, Map<string, T[]>>(l => {
  const m = new Map<string, T[]>()
  for (const x of l) { const k = key(x); if (k) { const g = m.get(k); if (g) g.push(x); else m.set(k, [x]) } }
  return m
})
const NONE: never[] = []
const leadIds = byId<Lead>(), dealIds = byId<Deal>(), customerIds = byId<Party>(), activityIds = byId<Activity>()
const actsAbout = groups<Activity>(a => `${a.related.kind}:${a.related.id}`)
const leadsOfCustomer = groups<Lead>(l => l.customerId), leadsOfDeal = groups<Lead>(l => l.dealId), dealsOfCustomer = groups<Deal>(x => x.customerId)

export const leadById = (d: Data, id: string) => (shown.has(d) ? leadIds(d.leads ?? NONE).get(id) : (d.leads ?? []).find(x => x.id === id))
export const dealById = (d: Data, id: string) => (shown.has(d) ? dealIds(d.deals).get(id) : d.deals.find(x => x.id === id))
export const customerById = (d: Data, id: string) => (shown.has(d) ? customerIds(d.customers).get(id) : d.customers.find(x => x.id === id))
export const activityById = (d: Data, id: string) => (shown.has(d) ? activityIds(d.activities ?? NONE).get(id) : (d.activities ?? []).find(x => x.id === id))
/** Activities recorded on exactly this lead, deal or customer, in the list's order. */
export const actsOn = (d: Data, kind: Activity['related']['kind'], id: string): readonly Activity[] =>
  (shown.has(d) ? actsAbout(d.activities ?? NONE).get(`${kind}:${id}`) ?? NONE : (d.activities ?? []).filter(a => a.related.kind === kind && a.related.id === id))
export const leadsForCustomer = (d: Data, id: string): readonly Lead[] => (shown.has(d) ? leadsOfCustomer(d.leads ?? NONE).get(id) ?? NONE : (d.leads ?? []).filter(l => l.customerId === id))
export const leadsForDeal = (d: Data, id: string): readonly Lead[] => (shown.has(d) ? leadsOfDeal(d.leads ?? NONE).get(id) ?? NONE : (d.leads ?? []).filter(l => l.dealId === id))
export const dealsForCustomer = (d: Data, id: string): readonly Deal[] => (shown.has(d) ? dealsOfCustomer(d.deals).get(id) ?? NONE : d.deals.filter(x => x.customerId === id))

const actPlace = perList<Activity, Map<Activity, number>>(l => new Map(l.map((a, i) => [a, i])))
/** Several of the groups above as one list, in the order of the activities list. */
export function inListOrder(d: Data, parts: readonly (readonly Activity[])[]): Activity[] {
  const full = parts.filter(p => p.length)
  if (full.length < 2) return [...(full[0] ?? NONE)]
  const at = actPlace(d.activities ?? NONE)
  return full.flat().sort((a, b) => at.get(a)! - at.get(b)!)
}

/** A figure worked out from the shown books, kept for that day so that several parts of a screen can ask for it. */
export function oncePerBooks<R>(work: (d: Data, on: string) => R) {
  const kept = new WeakMap<Data, { on: string; r: R }>()
  return (d: Data, on: string): R => {
    if (!shown.has(d)) return work(d, on)
    const k = kept.get(d)
    if (k && k.on === on) return k.r
    const r = work(d, on)
    kept.set(d, { on, r })
    return r
  }
}
