import type { ApprovalRule, Automation, Cond, Def, Level, Notify, OrderChoice, StepInfo, StepMode } from './process'
import { t, tf } from './i18n'

/* Workflow Studio, comparing two versions (23 Dec): what is different between two setups of one flow, in the words of the
   screen. It compares what applies, so a branch's version is laid over the company's setup first. It only reads. */

export type ChangeKind = 'added' | 'removed' | 'changed'
export interface Change { area: 'steps' | 'approvals' | 'rules' | 'notifications' | 'automations'; kind: ChangeKind; what: string; before: string; after: string }
/** How the screen says things: the same words as everywhere else in Workflow Studio. */
export interface Words {
  steps: StepInfo[]; events: { id: string; label: string }[]; saleOrders: OrderChoice[]; buyOrders: OrderChoice[]
  rule: (r: ApprovalRule) => string; cond: (c: Cond) => string; stages: (l: Level[]) => string[]
  role: (id: string) => string; user: (id: string) => string; action: (a: Automation) => string
}

/** A stable text of a value, whatever order its keys were saved in; what is empty or not set reads the same. */
const plain = (v: unknown): string => Array.isArray(v) ? `[${v.map(plain).join()}]`
  : v && typeof v === 'object' ? `{${Object.entries(v).filter(([, x]) => x !== undefined && !(Array.isArray(x) && !x.length)).sort(([a], [b]) => a < b ? -1 : 1).map(([k, x]) => `${k}:${plain(x)}`).join()}}` : JSON.stringify(v ?? null)
export const sameSetup = (a: unknown, b: unknown) => plain(a) === plain(b)

const MODE: Record<StepMode, string> = { mandatory: 'Mandatory', optional: 'Optional', disabled: 'Off' }
const CREDIT = { block: 'stop the order', approval: 'send for approval', refuse: 'refuse the order', warn: 'warn only', off: 'no check' } as const
const POSTED = { owner_finance: 'Owner and Finance may amend or delete', owner: 'only the Owner may amend or delete', off: 'no amend or delete' } as const
const DEPOSIT = { off: 'Set against it by hand', order: "Use the order's own deposits automatically", all: 'Use every open deposit automatically' } as const
const allowed = (v: boolean | undefined) => t(v === false ? 'not allowed' : 'allowed')

function ruleText(r: ApprovalRule, w: Words): string {
  return [`${w.rule(r)} → ${w.stages(r.levels).join(', then ')}`, r.active ? '' : t('switched off'), r.separate ? t('a different person at each level') : '', r.ownerSelf === false ? t('an Owner may not approve their own document') : '', r.bulk ? t('may be approved together with others') : ''].filter(Boolean).join(' · ')
}
const noticeText = (n: Notify, w: Words) => tf('Tell {who}', { who: [n.maker ? t('the maker') : '', n.approvers ? t('the approvers') : '', ...n.roles.map(w.role), ...n.users.map(w.user)].filter(Boolean).join(', ') })
  + ` · ${n.channels.map(c => t(c === 'inapp' ? 'in the app' : 'by email')).join(', ')}`
const orderText = (list: readonly string[] | undefined, of: OrderChoice[]) => (list ?? []).map((x, i) => { const l = t(of.find(c => c.id === x)?.label ?? x); return i ? tf('also {name}', { name: l }) : l }).join(', ')

/** Two lists matched by a key: what is new, what is gone and what reads or works differently. */
function matched<T>(a: T[], b: T[], key: (x: T) => string, put: (kind: ChangeKind, was: T | undefined, is: T | undefined) => void) {
  const olds = new Map(a.map(x => [key(x), x])), news = new Map(b.map(x => [key(x), x]))
  for (const [k, x] of olds) { const y = news.get(k); if (!y) put('removed', x, undefined); else if (!sameSetup(x, y)) put('changed', x, y) }
  for (const [k, y] of news) if (!olds.has(k)) put('added', undefined, y)
}
/** The same thing twice in one list keeps its own place: the second one of an event, or of a step. */
const numbered = <T,>(list: T[], of: (x: T) => string) => { const seen = new Map<string, number>(); return new Map(list.map(x => { const k = of(x), n = (seen.get(k) ?? 0) + 1; seen.set(k, n); return [x, `${k}#${n}`] as const })) }

export function compareSetups(a: Def, b: Def, w: Words): Change[] {
  const out: Change[] = [], step = (id: string) => t(w.steps.find(s => s.id === id)?.label ?? id)
  const diff = (area: Change['area'], what: string, before: string, after: string) => { if (before !== after) out.push({ area, kind: 'changed', what, before, after }) }

  for (const s of w.steps) {
    diff('steps', step(s.id), t(MODE[a.steps[s.id] ?? 'optional']), t(MODE[b.steps[s.id] ?? 'optional']))
    const fields = (d: Def) => (d.rules.mandatoryFields?.[s.id] ?? []).map(f => t(s.fields?.find(x => x.id === f)?.label ?? f)).sort().join(', ') || t('none')
    diff('steps', tf('{step}: must be filled', { step: step(s.id) }), fields(a), fields(b))
    if (s.draft) { const how = (d: Def) => t(d.rules.draft?.[s.id] === false ? 'Save submits at once' : 'saved as a draft first, then Submit'); diff('steps', tf('{step}: saving', { step: step(s.id) }), how(a), how(b)) }
    if (s.posted) { const who = (d: Def) => t(POSTED[(d.rules.posted?.[s.id] ?? 'owner_finance') as keyof typeof POSTED]); diff('steps', tf('{step}: after posting', { step: step(s.id) }), who(a), who(b)) }
  }
  const skipKeys = new Map([...numbered(a.skips, x => x.step), ...numbered(b.skips, x => x.step)])
  matched(a.skips, b.skips, x => skipKeys.get(x)!, (kind, x, y) => {
    const said = (k: typeof x) => k ? [k.name, w.cond(k.conditions)].filter(Boolean).join(': ') : '', before = said(x), after = said(y)
    if (before !== after) out.push({ area: 'steps', kind, what: tf('{step}: may be skipped', { step: step((y ?? x)!.step) }), before, after })
  })

  const gate = (r: ApprovalRule) => { const s = w.steps.find(x => x.gate?.gate === r.gate); return s ? step(s.id) : r.gate }
  matched(a.approvals, b.approvals, r => r.id, (kind, x, y) => {
    let before = x ? ruleText(x, w) : '', after = y ? ruleText(y, w) : ''
    if (x && y && x.name !== y.name) { before = `“${x.name}” ${before}`; after = `“${y.name}” ${after}` }
    // saved differently but it reads and works the same
    if (kind === 'changed' && before === after) return
    out.push({ area: 'approvals', kind, what: `${gate((y ?? x)!)}: ${(y ?? x)!.name}`, before, after })
  })
  // the first rule that applies is the one used, so their order counts
  for (const g of new Set(a.approvals.map(r => r.gate))) {
    const inBoth = (d: Def, o: Def) => d.approvals.filter(r => r.gate === g && o.approvals.some(x => x.id === r.id && x.gate === g)), x = inBoth(a, b), y = inBoth(b, a)
    if (x.map(r => r.id).join() !== y.map(r => r.id).join()) out.push({ area: 'approvals', kind: 'changed', what: tf('{step}: the order of the rules', { step: gate(x[0]!) }), before: x.map(r => y.find(k => k.id === r.id)!.name).join(', '), after: y.map(r => r.name).join(', ') })
  }

  const A = a.rules, B = b.rules
  diff('rules', t('Customer over credit limit'), t(CREDIT[A.creditLimit ?? 'block']), t(CREDIT[B.creditLimit ?? 'block']))
  diff('rules', t('Part delivery of an order'), allowed(A.partialDelivery), allowed(B.partialDelivery)); diff('rules', t('Part invoicing of an order'), allowed(A.partialInvoice), allowed(B.partialInvoice)); diff('rules', t('Part receipt of a purchase order'), allowed(A.partialReceipt), allowed(B.partialReceipt))
  const series = (v: string | undefined) => t(v === 'branch' ? 'A series per branch' : 'One series for the company')
  diff('rules', t('Delivery without stock'), allowed(!!A.deliverNoStock), allowed(!!B.deliverNoStock)); diff('rules', t('Customer deposits on a new invoice'), t(DEPOSIT[A.depositAuto ?? 'off']), t(DEPOSIT[B.depositAuto ?? 'off']))
  diff('rules', t('Document numbers'), series(A.numbering), series(B.numbering))
  diff('rules', t('Order of sales documents'), orderText(A.saleOrder, w.saleOrders), orderText(B.saleOrder, w.saleOrders))
  diff('rules', t('Order of purchase documents'), orderText(A.buyOrder, w.buyOrders), orderText(B.buyOrder, w.buyOrders))

  const noteKeys = new Map([...numbered(a.notifications, x => x.event), ...numbered(b.notifications, x => x.event)])
  matched(a.notifications, b.notifications, n => noteKeys.get(n)!, (kind, x, y) => { const before = x ? noticeText(x, w) : '', after = y ? noticeText(y, w) : ''; if (before !== after) out.push({ area: 'notifications', kind, what: t(w.events.find(e => e.id === (y ?? x)!.event)?.label ?? (y ?? x)!.event), before, after }) })
  matched(a.automations ?? [], b.automations ?? [], x => x.id, (kind, x, y) => { let before = x ? w.action(x) : '', after = y ? w.action(y) : ''
    if (x && y && x.title !== y.title) { before = `“${x.title}” ${before}`; after = `“${y.title}” ${after}` }
    if (before !== after) out.push({ area: 'automations', kind, what: (y ?? x)!.title, before, after }) })
  return out
}
