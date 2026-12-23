import type { ApprovalRule, Automation, Def, Override } from './process'
import { sameSetup } from './setupDiff'

/* Workflow Studio, two people changing one draft (Codex test report, 23 Dec, VER-11): my changes laid over theirs. What only
   one of us changed is kept from whoever changed it; where both changed the same thing, mine is used and it is counted. */

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

export function mergeDrafts(base: Override, mine: Override, theirs: Override, parent: Def): { merged: Override; both: number } {
  let both = 0
  const pick = (b: unknown, m: unknown, t: unknown): unknown => {
    if (sameSetup(m, b)) return t
    if (sameSetup(t, b) || sameSetup(m, t)) return m
    // a group of settings: each of them on its own
    if ((isObj(m) || m === undefined) && (isObj(t) || t === undefined) && (isObj(b) || b === undefined)) {
      const [bo, mo, to] = [b ?? {}, m ?? {}, t ?? {}] as [Obj, Obj, Obj], out: Obj = {}
      for (const k of new Set([...Object.keys(to), ...Object.keys(mo)])) { const v = pick(bo[k], mo[k], to[k]); if (v !== undefined) out[k] = v }
      return Object.keys(out).length ? out : undefined
    }
    both++
    return m
  }
  /** A list one by one, by id; a scope without a list of its own follows the level above. */
  const list = <T extends { id: string }>(b: T[] | undefined, m: T[] | undefined, t: T[] | undefined, above: T[]): T[] | undefined => {
    if (sameSetup(m, b)) return t
    if (sameSetup(t, b)) return m
    const [bl, ml, tl] = [b, m, t].map(x => x ?? above) as [T[], T[], T[]]
    const by = (l: T[], id: string) => l.find(x => x.id === id)
    const common = (l: T[]) => l.map(x => x.id).filter(id => by(bl, id) && by(ml, id) && by(tl, id)).join()
    // the first rule that fits is the one used, so their order stays unless I moved some
    const first = common(ml) !== common(bl) ? ml : tl, second = first === ml ? tl : ml
    const ids = first.map(x => x.id)
    for (const [i, x] of second.entries()) if (!ids.includes(x.id)) { const before = second.slice(0, i).reverse().find(y => ids.includes(y.id)); ids.splice(before ? ids.indexOf(before.id) + 1 : 0, 0, x.id) }
    return ids.flatMap(id => {
      const [x, y, z] = [by(bl, id), by(ml, id), by(tl, id)]
      if (sameSetup(y, x)) return z ? [z] : []
      if (!sameSetup(z, x) && !sameSetup(y, z)) both++
      return y ? [y] : []
    })
  }
  const { approvals: b, automations: ba, ...bo } = base, { approvals: m, automations: ma, ...mo } = mine, { approvals: t, automations: ta, ...to } = theirs
  const merged = (pick(bo, mo, to) ?? {}) as Override
  const approvals = list<ApprovalRule>(b, m, t, parent.approvals), automations = list<Automation>(ba, ma, ta, parent.automations ?? [])
  if (approvals) merged.approvals = approvals
  if (automations) merged.automations = automations
  return { merged, both }
}
