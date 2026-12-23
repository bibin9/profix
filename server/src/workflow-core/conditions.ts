import { Decimal } from 'decimal.js'

/* Workflow core: conditions. A condition is data, never code: a field, a way to compare and a value, put together in groups
   where all or any must hold. The product says what the value of a field is and how a condition reads in words. */

export type Op = 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'empty' | 'yes' | 'no' | 'in' | 'notIn'
export interface Test { op: Op; value?: number; to?: number; values?: string[] }
/** What a field holds for one document; null: not known, and then only `empty` holds. */
export type Value = number | boolean | string[] | null
export interface Group<T> { join: 'all' | 'any'; items: (T | Group<T>)[] }
export const isGroup = <T extends object>(x: T | Group<T>): x is Group<T> => 'join' in x
/** Every condition of a group, however deep. */
export const testsOf = <T extends object>(g: Group<T> | undefined): T[] => !g ? [] : g.items.flatMap(x => isGroup(x) ? testsOf(x) : [x])

/** Those of `values` that are in the list, whatever their capitals. */
export const inList = (values: string[], list: string[] = []) => { const has = new Set(list.map(x => x.toLowerCase())); return values.filter(x => has.has(x.toLowerCase())) }

/** Does one condition hold? Numbers are compared as decimals; `places` rounds the value first, for a figure that came out of a division. */
export function holds(t: Test, v: Value, places?: number): boolean {
  if (t.op === 'empty') return v === null || (Array.isArray(v) && !v.length)
  if (v === null) return false
  if (typeof v === 'boolean') return t.op === 'yes' ? v : t.op === 'no' && !v
  if (Array.isArray(v)) return v.length > 0 && (t.op === 'in' ? inList(v, t.values).length > 0 : t.op === 'notIn' && !inList(v, t.values).length)
  const d = new Decimal(places === undefined ? v : v.toFixed(places)), a = t.value ?? 0
  switch (t.op) {
    case 'gt': return d.gt(a)
    case 'gte': return d.gte(a)
    case 'lt': return d.lt(a)
    case 'lte': return d.lte(a)
    case 'between': return d.gte(a) && d.lte(t.to ?? a)
    default: return false
  }
}

/**
 * Does a group hold, and why. `say` gives the reason in words when a condition holds, or null when it does not. Every
 * condition is looked at, so the reasons are complete. No group at all always holds.
 */
export function groupHolds<T extends object>(g: Group<T> | undefined, say: (t: T) => string | null): { ok: boolean; reasons: string[] } {
  if (!g) return { ok: true, reasons: [] }
  const got = g.items.map(x => { if (isGroup(x)) return groupHolds(x, say); const w = say(x); return { ok: w !== null, reasons: w ? [w] : [] } })
  const ok = g.join === 'all' ? got.every(x => x.ok) : got.some(x => x.ok)
  return { ok, reasons: ok ? [...new Set(got.filter(x => x.ok).flatMap(x => x.reasons))] : [] }
}
