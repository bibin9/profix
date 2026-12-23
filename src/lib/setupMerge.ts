import type { ApprovalRule, Def, Override } from './process'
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
  const { approvals: b, ...bo } = base, { approvals: m, ...mo } = mine, { approvals: t, ...to } = theirs
  const merged = (pick(bo, mo, to) ?? {}) as Override
  // rules one by one; a scope without rules of its own follows the level above
  if (sameSetup(m, b)) { if (t) merged.approvals = t }
  else if (sameSetup(t, b)) { if (m) merged.approvals = m }
  else {
    const [bl, ml, tl] = [b, m, t].map(x => x ?? parent.approvals) as [ApprovalRule[], ApprovalRule[], ApprovalRule[]]
    const by = (l: ApprovalRule[], id: string) => l.find(x => x.id === id)
    const common = (l: ApprovalRule[]) => l.map(x => x.id).filter(id => by(bl, id) && by(ml, id) && by(tl, id)).join()
    // the first rule that fits is the one used, so their order stays unless I moved some
    const first = common(ml) !== common(bl) ? ml : tl, second = first === ml ? tl : ml
    const ids = first.map(x => x.id)
    for (const [i, x] of second.entries()) if (!ids.includes(x.id)) { const before = second.slice(0, i).reverse().find(y => ids.includes(y.id)); ids.splice(before ? ids.indexOf(before.id) + 1 : 0, 0, x.id) }
    merged.approvals = ids.flatMap(id => {
      const [x, y, z] = [by(bl, id), by(ml, id), by(tl, id)]
      if (sameSetup(y, x)) return z ? [z] : []
      if (!sameSetup(z, x) && !sameSetup(y, z)) both++
      return y ? [y] : []
    })
  }
  return { merged, both }
}
