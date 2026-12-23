import type { ApprovalRule, Suggestion, Template, WaitTip } from './process'

/* Workflow Studio, Phase 4: what a suggestion from "Where work waits" would change, ready to look at and add to the draft. */

/** The setup a rule belongs to, when its change can be prepared: not while a draft without that rule, or one with a set time, is there. */
export function tipHome(tip: WaitTip, templates: Template[], flow: string, branchId: string): Template | undefined {
  if (!tip.ruleId || (tip.kind !== 'reminder' && !(tip.kind === 'limit' && tip.limit))) return undefined
  const has = (t: Template) => t.live?.definition.approvals?.some(r => r.id === tip.ruleId)
  const mine = templates.filter(t => t.flow === flow && has(t)), t = mine.find(t => branchId && t.branchId === branchId) ?? mine.find(t => t.scopeKind === 'company') ?? mine[0]
  const now = t && (t.draft ?? t.live)!.definition.approvals?.find(r => r.id === tip.ruleId)
  return t && now && !t.draft?.publishAt && changed(tip, now) ? t : undefined
}
/** After how long a first reminder: half the usual time, in whole hours, and before the approval escalates. */
const remindAt = (hours: number, escalate?: number) => Math.min(Math.max(1, Math.round(hours / 2)), escalate ? Math.max(0.5, escalate / 2) : Infinity)

function changed(tip: WaitTip, r: ApprovalRule): ApprovalRule | null {
  if (tip.kind === 'reminder') return r.levels.some(l => !l.remindAfterHours) ? { ...r, levels: r.levels.map(l => l.remindAfterHours ? l : { ...l, remindAfterHours: remindAt(tip.hours, l.escalateAfterHours) }) } : null
  const to = tip.limit?.to, was = r.conditions.amountFrom
  if (!to || r.when || was === undefined || was >= to || (r.conditions.amountTo ?? Infinity) <= to) return null
  // a rule named after its amount would say the wrong thing
  const name = [was.toLocaleString('en-US'), String(was)].reduce((n, x) => n.replace(new RegExp(`(?<![\\d,.])${x.replace('.', '\\.')}(?![\\d,]|\\.\\d)`), x.includes(',') ? to.toLocaleString('en-US') : String(to)), r.name)
  return { ...r, name, conditions: { ...r.conditions, amountFrom: to } }
}
export function prepareTip(tip: WaitTip, approvals: ApprovalRule[]): Suggestion | null {
  const r = approvals.find(x => x.id === tip.ruleId), now = r && changed(tip, r)
  return now ? { status: 'ok', understood: '', question: '', cannot: [], next: { approvals: approvals.map(x => x.id === now.id ? now : x) }, changes: [{ kind: 'approval', id: now.id, how: 'changed' }] } : null
}
