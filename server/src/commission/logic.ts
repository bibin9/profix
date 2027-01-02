import { z } from 'zod'
import { Decimal, D } from '../money.js'

/* The commission logic builder (31 Dec): a rule a company writes itself, as named steps. Every step is a formula over the figures
   of one salesman in one period, and over the steps before it. A step made from pick lists is turned into a formula first, so there
   is one way to work a step out. A formula can only do arithmetic, compare and choose: it reads the figures it is given and nothing
   else, it has no loops, and it is never run as code. */

export type Unit = 'amount' | 'percent' | 'number'
export interface FigureDef { name: string; unit: Unit; group: 'Sales' | 'Collection' | 'Target' | 'Team'; about: string }
/** The figures PROfixs works out itself. Their names are used in saved rules: add to the list, never rename. */
export const FIGURES: FigureDef[] = [
  { name: 'Sales', unit: 'amount', group: 'Sales', about: 'Sold in the period, before VAT, after discounts and returns.' },
  { name: 'Gross profit', unit: 'amount', group: 'Sales', about: 'Sales less what the goods cost, before VAT and after returns.' },
  { name: 'Overhead cost', unit: 'amount', group: 'Sales', about: 'The overhead set on the policy, on the sales of the period. 0 when none is set.' },
  { name: 'Profit after overhead', unit: 'amount', group: 'Sales', about: 'Gross profit less the overhead cost.' },
  { name: 'Margin %', unit: 'percent', group: 'Sales', about: 'Gross profit as a share of sales.' },
  { name: 'Quantity sold', unit: 'number', group: 'Sales', about: 'Units sold, after returns.' },
  { name: 'Invoices', unit: 'number', group: 'Sales', about: 'How many invoices were made.' },
  { name: 'New customers', unit: 'number', group: 'Sales', about: 'Customers who bought for the first time.' },
  { name: 'Discount %', unit: 'percent', group: 'Sales', about: 'Discount given as a share of the price before discount.' },
  { name: 'Returns', unit: 'amount', group: 'Sales', about: 'What came back on the sales of the period, before VAT.' },
  { name: 'Money collected', unit: 'amount', group: 'Collection', about: 'Received in the period on the sales this policy covers, before VAT.' },
  { name: 'Overdue to collect', unit: 'amount', group: 'Collection', about: 'Overdue at the start of the period, plus what passed its due date unpaid during it.' },
  { name: 'Overdue collected', unit: 'amount', group: 'Collection', about: 'Received on invoices already past their due date, in the period or up to the calculation day.' },
  { name: 'Overdue collected %', unit: 'percent', group: 'Collection', about: 'Overdue collected out of overdue to collect. 100% when nothing was overdue.' },
  { name: 'Overdue left', unit: 'amount', group: 'Collection', about: 'Still overdue at the end of the period, or on the calculation day.' },
  { name: 'Overdue over 30 days', unit: 'amount', group: 'Collection', about: 'More than 30 days past the due date at the end of the period, or on the calculation day.' },
  { name: 'Overdue over 60 days', unit: 'amount', group: 'Collection', about: 'More than 60 days past the due date at the end of the period, or on the calculation day.' },
  { name: 'Overdue over 90 days', unit: 'amount', group: 'Collection', about: 'More than 90 days past the due date at the end of the period, or on the calculation day.' },
  { name: 'Open balance', unit: 'amount', group: 'Collection', about: 'Everything customers still owe on the salesman\'s invoices, due or not.' },
  { name: 'Above credit limit', unit: 'amount', group: 'Collection', about: 'The part of that balance above each customer\'s credit limit.' },
  { name: 'Average days to pay', unit: 'number', group: 'Collection', about: 'From the invoice to its last payment, for invoices settled in the period.' },
  { name: 'Target', unit: 'amount', group: 'Target', about: 'The salesman\'s target for the period.' },
  { name: 'Target reached %', unit: 'percent', group: 'Target', about: 'How much of the target was reached.' },
  { name: 'Team sales', unit: 'amount', group: 'Team', about: 'Sales of everyone in the salesman\'s sales team.' },
  { name: 'Team profit', unit: 'amount', group: 'Team', about: 'Gross profit of everyone in the team.' },
  { name: 'Team target', unit: 'amount', group: 'Team', about: 'The targets of everyone in the team, added up.' },
  { name: 'Team members', unit: 'number', group: 'Team', about: 'How many people are in the team.' },
]
export const AFTER_OVERHEAD = ['Overhead cost', 'Profit after overhead']
const WITH_TARGET = ['Target', 'Target reached %', 'Team target']
export const DUES = FIGURES.filter(f => f.group === 'Collection' && f.name !== 'Money collected').map(f => f.name)

/* ---------------- what is saved ---------------- */
const NAME = /^\p{L}[\p{L}\p{M}\p{N} %]*$/u
export const nameZ = z.string().trim().transform(s => s.replace(/\s+/g, ' ')).pipe(z.string().min(2, 'Give it a name of at least two letters.').max(40, 'Keep the name to 40 letters.').regex(NAME, 'A name starts with a letter and has only letters, numbers, spaces and %.'))
const numberZ = z.union([z.string(), z.number()]).transform(v => String(v).trim().replace(/,/g, '')).pipe(z.string().regex(/^-?\d{1,12}(\.\d{1,6})?$/, 'Enter a number.'))
/** A figure or an earlier step by its name, or a number typed in. */
const OperandZ = z.discriminatedUnion('is', [z.object({ is: z.literal('name'), v: z.string().trim().min(1, 'Choose a figure.').max(60) }), z.object({ is: z.literal('number'), v: numberZ }), z.object({ is: z.literal('percent'), v: numberZ })])
export type Operand = z.infer<typeof OperandZ>
const CMP = ['>=', '>', '<=', '<', '=', '<>'] as const
const base = { name: nameZ, unit: z.enum(['amount', 'percent', 'number']).default('amount') }
export const StepZ = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('calc'), first: OperandZ, more: z.array(z.object({ op: z.enum(['+', '-', '*', '/', 'min', 'max']), by: OperandZ })).max(12) }),
  z.object({ ...base, type: z.literal('table'), of: OperandZ, mode: z.enum(['flat', 'parts']), from: z.enum(['number', 'percent']), gives: z.enum(['number', 'percent']), rows: z.array(z.object({ from: numberZ, value: numberZ })).min(1, 'Add at least one row.').max(50) }),
  z.object({ ...base, type: z.literal('if'), all: z.boolean().default(true), tests: z.array(z.object({ a: OperandZ, cmp: z.enum(CMP), b: OperandZ })).min(1, 'Add at least one condition.').max(8), then: OperandZ, other: OperandZ }),
  z.object({ ...base, type: z.literal('formula'), text: z.string().trim().min(1, 'Type the formula.').max(1000, 'Keep the formula to 1,000 letters.') }),
])
export type Step = z.infer<typeof StepZ>
export const LogicZ = z.object({
  steps: z.array(StepZ).min(1, 'Add at least one step.').max(20, 'Use at most 20 steps.'),
  /** The step that is the commission. */
  earned: z.string().trim().min(1, 'Choose the step that is the commission.').max(60),
  /** The step that is the share released, when the policy releases by a step. */
  share: z.string().trim().max(60).nullable().default(null),
  /** What is not released: offered again with the next period's share, or lost. */
  held: z.enum(['carry', 'drop']).default('carry'),
})
export type Logic = z.infer<typeof LogicZ>

/* ---------------- formulas ---------------- */
type Node = { t: 'num'; v: Decimal } | { t: 'ref'; name: string } | { t: 'neg'; a: Node } | { t: 'op'; op: '+' | '-' | '*' | '/'; a: Node; b: Node } | { t: 'cmp'; op: typeof CMP[number]; a: Node; b: Node } | { t: 'fn'; fn: string; args: Node[] }
class Wrong extends Error {}
const FUNCTIONS = ['IF', 'AND', 'OR', 'NOT', 'MIN', 'MAX', 'ROUND', 'ABS', 'BAND', 'PARTS']
const fold = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
const isBool = (n: Node) => n.t === 'cmp' || (n.t === 'fn' && ['AND', 'OR', 'NOT'].includes(n.fn))
type Token = { k: 'num'; v: Decimal } | { k: 'name' | 'fn' | 'sym'; v: string }

function tokens(text: string, names: Map<string, string>): Token[] {
  const s = text.replace(/\s+/g, ' ').replace(/[×✕]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/≠/g, '<>'), low = s.toLowerCase(), out: Token[] = []
  const known = [...names.keys()].sort((a, b) => b.length - a.length), word = /[\p{L}\p{M}\p{N}]/u
  for (let i = 0; i < s.length;) {
    const c = s[i]!
    if (c === ' ') { i++; continue }
    if (c === '[') {
      const end = s.indexOf(']', i), name = end < 0 ? '' : s.slice(i + 1, end), hit = names.get(fold(name))
      if (end < 0) throw new Wrong('A "[" is not closed with "]".')
      if (!hit) throw new Wrong(`"${name.trim()}" is not a figure or an earlier step.`)
      out.push({ k: 'name', v: hit }); i = end + 1; continue
    }
    const num = /^\d+(\.\d+)?|^\.\d+/.exec(s.slice(i, i + 40))
    if (num) {
      i += num[0].length
      const after = /^ ?%/.exec(s.slice(i, i + 2))
      if (after) i += after[0].length
      out.push({ k: 'num', v: after ? D(num[0]).div(100) : D(num[0]) }); continue
    }
    const name = known.find(k => low.startsWith(k, i) && !(word.test(k.at(-1)!) && i + k.length < s.length && word.test(s[i + k.length]!)))
    if (name) { out.push({ k: 'name', v: names.get(name)! }); i += name.length; continue }
    if (/\p{L}/u.test(c)) {
      const w = /^[\p{L}\p{M}\p{N}]+/u.exec(s.slice(i))![0]
      if (FUNCTIONS.includes(w.toUpperCase()) && /^ ?\(/.test(s.slice(i + w.length))) { out.push({ k: 'fn', v: w.toUpperCase() }); i += w.length; continue }
      const said = /^[\p{L}\p{M}\p{N} %]+/u.exec(s.slice(i))![0].trim()
      throw new Wrong(FUNCTIONS.includes(w.toUpperCase()) ? `Put "(" after ${w.toUpperCase()}.` : `"${said}" is not a figure or an earlier step.`)
    }
    const two = s.slice(i, i + 2)
    if (['>=', '<=', '<>'].includes(two)) { out.push({ k: 'sym', v: two }); i += 2; continue }
    if ('+-*/()<>=,;'.includes(c)) { out.push({ k: 'sym', v: c === ';' ? ',' : c }); i++; continue }
    throw new Wrong(c === '%' ? 'Put % only after a number, such as 5%.' : `"${c}" cannot be used in a formula.`)
  }
  return out
}

function parse(text: string, names: Map<string, string>): Node {
  const ts = tokens(text, names); let i = 0, deep = 0
  const sym = (v: string) => { const x = ts[i]; return x?.k === 'sym' && x.v === v }
  const eat = (v: string) => { if (!sym(v)) return false; i++; return true }
  const say = (x?: Token) => !x ? 'the end' : x.k === 'num' ? x.v.toString() : `"${x.v}"`
  const num = (n: Node, where: string) => { if (isBool(n)) throw new Wrong(`A condition cannot be used ${where}. Put it inside IF.`); return n }
  const compare = (): Node => {
    const a = sum(), at = ts[i]
    if (at?.k === 'sym' && (CMP as readonly string[]).includes(at.v)) {
      i++; const b = sum()
      if (ts[i]?.k === 'sym' && (CMP as readonly string[]).includes((ts[i] as { v: string }).v)) throw new Wrong('Compare two things at a time. Use AND for more.')
      return { t: 'cmp', op: at.v as typeof CMP[number], a: num(a, 'here'), b: num(b, 'here') }
    }
    return a
  }
  const sum = (): Node => { let a = times(); for (;;) { const op = sym('+') ? '+' : sym('-') ? '-' : null; if (!op) return a; i++; a = { t: 'op', op, a: num(a, 'in a sum'), b: num(times(), 'in a sum') } } }
  const times = (): Node => { let a = one(); for (;;) { const op = sym('*') ? '*' : sym('/') ? '/' : null; if (!op) return a; i++; a = { t: 'op', op, a: num(a, 'in a sum'), b: num(one(), 'in a sum') } } }
  const one = (): Node => {
    if (++deep > 60) throw new Wrong('The formula is nested too deep. Split it into steps.')
    try {
      const x = ts[i]
      if (eat('-')) return { t: 'neg', a: num(one(), 'after a minus') }
      if (eat('+')) return one()
      if (eat('(')) { const n = compare(); if (!eat(')')) throw new Wrong(`A ")" is missing before ${say(ts[i])}.`); return n }
      if (x?.k === 'num') { i++; return { t: 'num', v: x.v } }
      if (x?.k === 'name') { i++; return { t: 'ref', name: x.v } }
      if (x?.k === 'fn') {
        i += 2; const args: Node[] = []
        if (!sym(')')) do args.push(compare()); while (eat(','))
        if (!eat(')')) throw new Wrong(`A ")" is missing at the end of ${x.v}.`)
        return checked(x.v, args)
      }
      throw new Wrong(x ? `Something is missing before ${say(x)}.` : 'The formula stops too early.')
    } finally { deep-- }
  }
  const checked = (fn: string, a: Node[]): Node => {
    const many = (lo: number, hi: number, how: string) => { if (a.length < lo || a.length > hi) throw new Wrong(`${fn} is written ${how}.`) }
    if (fn === 'IF') { many(3, 3, 'IF(condition, value, otherwise)'); if (!isBool(a[0]!)) throw new Wrong('IF starts with a condition, such as Sales > 1000.'); num(a[1]!, 'as the value of IF'); num(a[2]!, 'as the value of IF') }
    else if (fn === 'AND' || fn === 'OR') { many(2, 20, `${fn}(condition, condition)`); if (!a.every(isBool)) throw new Wrong(`${fn} takes conditions, such as Sales > 1000.`) }
    else if (fn === 'NOT') { many(1, 1, 'NOT(condition)'); if (!isBool(a[0]!)) throw new Wrong('NOT takes a condition, such as Sales > 1000.') }
    else {
      a.forEach(x => num(x, `in ${fn}`))
      if (fn === 'MIN' || fn === 'MAX') many(2, 20, `${fn}(first, second)`)
      if (fn === 'ABS') many(1, 1, 'ABS(value)')
      if (fn === 'ROUND') { many(1, 2, 'ROUND(value, decimals)'); if (a[1] && !(a[1].t === 'num' && a[1].v.isInteger() && a[1].v.lte(6))) throw new Wrong('ROUND takes 0 to 6 decimals.') }
      if (fn === 'BAND' || fn === 'PARTS') {
        if (a.length < 3 || a.length % 2 === 0) throw new Wrong(`${fn} is written ${fn}(figure, from, value, from, value).`)
        const at = a.slice(1).filter((_, k) => k % 2 === 0)
        if (!at.every((x): x is { t: 'num'; v: Decimal } => x.t === 'num')) throw new Wrong(`In ${fn} every "from" is a number.`)
        for (let k = 1; k < at.length; k++) if (!at[k]!.v.gt(at[k - 1]!.v)) throw new Wrong(`In ${fn} every "from" is higher than the one before it.`)
      }
    }
    return { t: 'fn', fn, args: a }
  }
  if (!ts.length) throw new Wrong('Type the formula.')
  const n = compare()
  if (ts[i]) throw new Wrong(`Something is missing before ${say(ts[i])}. Use + - * / between two values.`)
  return num(n, 'as the result')
}
const refs = (n: Node, out = new Set<string>()): Set<string> => { if (n.t === 'ref') out.add(n.name); else if (n.t === 'neg') refs(n.a, out); else if (n.t === 'op' || n.t === 'cmp') { refs(n.a, out); refs(n.b, out) } else if (n.t === 'fn') n.args.forEach(a => refs(a, out)); return out }

/** Works a formula out. Dividing by zero gives zero and is told to `odd`, so one empty month never stops everyone's commission. */
function value(n: Node, at: (name: string) => Decimal, odd: () => void): Decimal {
  const v = (x: Node) => value(x, at, odd)
  const yes = (x: Node): boolean => {
    if (x.t === 'cmp') { const c = v(x.a).cmp(v(x.b)); return x.op === '>=' ? c >= 0 : x.op === '>' ? c > 0 : x.op === '<=' ? c <= 0 : x.op === '<' ? c < 0 : x.op === '=' ? c === 0 : c !== 0 }
    if (x.t === 'fn') return x.fn === 'AND' ? x.args.every(yes) : x.fn === 'OR' ? x.args.some(yes) : !yes(x.args[0]!)
    return false
  }
  switch (n.t) {
    case 'num': return n.v
    case 'ref': return at(n.name)
    case 'neg': return v(n.a).neg()
    case 'op': { const a = v(n.a), b = v(n.b); if (n.op === '/' && b.isZero()) { odd(); return D(0) } return n.op === '+' ? a.plus(b) : n.op === '-' ? a.minus(b) : n.op === '*' ? a.mul(b) : a.div(b) }
    case 'cmp': return D(0)
    case 'fn': {
      if (n.fn === 'IF') return yes(n.args[0]!) ? v(n.args[1]!) : v(n.args[2]!)
      const a = n.args.map(v)
      if (n.fn === 'MIN') return Decimal.min(...a)
      if (n.fn === 'MAX') return Decimal.max(...a)
      if (n.fn === 'ABS') return a[0]!.abs()
      if (n.fn === 'ROUND') return a[0]!.toDecimalPlaces(a[1]?.toNumber() ?? 0, Decimal.ROUND_HALF_UP)
      const x = a[0]!, rows: { from: Decimal; value: Decimal }[] = []
      for (let k = 1; k < a.length; k += 2) rows.push({ from: a[k]!, value: a[k + 1]! })
      // BAND: the value of the row reached. PARTS: each part of the figure at the rate of its own row
      if (n.fn === 'BAND') return rows.filter(r => x.gte(r.from)).at(-1)?.value ?? D(0)
      return rows.reduce((s, r, k) => { const top = rows[k + 1] ? Decimal.min(x, rows[k + 1]!.from) : x; return top.gt(r.from) ? s.plus(top.minus(r.from).mul(r.value)) : s }, D(0))
    }
  }
}

const say = (o: Operand) => o.is === 'name' ? `[${o.v}]` : `${o.v}${o.is === 'percent' ? '%' : ''}`
const wrap = (o: Operand) => o.is !== 'name' && o.v.startsWith('-') ? `(${say(o)})` : say(o)
/** The formula of a step made from pick lists. */
export function formulaOf(s: Step): string {
  if (s.type === 'formula') return s.text
  if (s.type === 'calc') return s.more.reduce((out, m, i) => m.op === 'min' || m.op === 'max' ? `${m.op.toUpperCase()}(${out}, ${say(m.by)})` : `${(m.op === '*' || m.op === '/') && i > 0 && ['+', '-'].includes(s.more[i - 1]!.op) ? `(${out})` : out} ${m.op} ${wrap(m.by)}`, wrap(s.first))
  if (s.type === 'table') return `${s.mode === 'flat' ? 'BAND' : 'PARTS'}(${[say(s.of), ...s.rows.flatMap(r => [`${r.from}${s.from === 'percent' ? '%' : ''}`, `${r.value}${s.gives === 'percent' ? '%' : ''}`])].join(', ')})`
  const tests = s.tests.map(x => `${wrap(x.a)} ${x.cmp} ${wrap(x.b)}`)
  return `IF(${tests.length === 1 ? tests[0] : `${s.all ? 'AND' : 'OR'}(${tests.join(', ')})`}, ${say(s.then)}, ${say(s.other)})`
}

export interface OwnFigure { name: string; unit: Unit }
export interface Compiled { steps: { name: string; unit: Unit; text: string; node: Node }[]; earned: string; share: string | null; held: Logic['held']; uses: Set<string> }
export interface Problem { step: number | null; text: string }
/** Reads the steps in order: each may use the figures and the steps before it, so a rule can never go round in a circle. */
export function compile(l: Logic, own: OwnFigure[] = []): { ok: Compiled | null; problems: Problem[]; formulas: string[] } {
  const problems: Problem[] = [], taken = new Set([...l.steps.map(s => fold(s.name)), ...own.map(o => fold(o.name))]),
    // these two came later: a rule or a figure already named so keeps its name
    names = new Map([...FIGURES.filter(f => !AFTER_OVERHEAD.includes(f.name) || !taken.has(fold(f.name))), ...own].map(f => [fold(f.name), f.name])), figures = new Set(names.keys()), steps: Compiled['steps'] = [], uses = new Set<string>(), formulas: string[] = []
  l.steps.forEach((s, i) => {
    const k = fold(s.name), text = formulaOf(s); formulas.push(text)
    if (FUNCTIONS.includes(s.name.toUpperCase())) problems.push({ step: i, text: `"${s.name}" is a word formulas use. Choose another name.` })
    else if (names.has(k)) problems.push({ step: i, text: figures.has(k) ? `"${s.name}" is already the name of a figure. Choose another name.` : `Two steps are called "${s.name}".` })
    try {
      if (s.type === 'table') for (let j = 1; j < s.rows.length; j++) if (!D(s.rows[j]!.from).gt(s.rows[j - 1]!.from)) throw new Wrong(`Row ${j + 1}: "from" must be higher than in the row before it.`)
      const node = parse(text, names)
      for (const r of refs(node)) if (figures.has(fold(r))) uses.add(r)
      steps.push({ name: s.name, unit: s.unit, text, node })
    } catch (e) {
      if (!(e instanceof Wrong)) throw e
      const later = l.steps.slice(i).find(x => e.message.toLowerCase().startsWith(`"${fold(x.name)}`))
      problems.push({ step: i, text: later ? `"${later.name}" comes later. A step can use only the steps above it.` : e.message })
    }
    names.set(k, s.name)
  })
  const find = (n: string) => l.steps.find(s => fold(s.name) === fold(n))
  if (!find(l.earned)) problems.push({ step: null, text: 'Choose the step that is the commission.' })
  else if (find(l.earned)!.unit === 'percent') problems.push({ step: null, text: `"${l.earned}" is a percentage. The commission must be an amount.` })
  if (l.share !== null && !find(l.share)) problems.push({ step: null, text: 'Choose the step that says how much is released.' })
  else if (l.share !== null && find(l.share)!.unit !== 'percent') problems.push({ step: null, text: `"${l.share}" must be shown as a percentage to say how much is released.` })
  return { ok: problems.length ? null : { steps, earned: find(l.earned)!.name, share: l.share === null ? null : find(l.share)!.name, held: l.held, uses }, problems, formulas }
}
export const needsTarget = (uses: Iterable<string>) => [...uses].some(u => WITH_TARGET.includes(u))
export const needsDues = (uses: Iterable<string>) => [...uses].some(u => DUES.includes(u))

export interface Worked { steps: { name: string; unit: Unit; value: Decimal }[]; earned: Decimal; share: Decimal; notes: string[] }
/** One salesman's period: every step with its result, the commission, and the share of it released (from 0 to 1). */
export function work(c: Compiled, figure: (name: string) => Decimal): Worked {
  const at = new Map<string, Decimal>(), notes: string[] = [], steps: Worked['steps'] = []
  for (const s of c.steps) {
    let odd = false
    const v = value(s.node, n => at.get(n) ?? figure(n), () => { odd = true })
    if (odd) notes.push(`${s.name}: divided by zero, counted as 0`)
    at.set(s.name, v); steps.push({ name: s.name, unit: s.unit, value: v })
  }
  const earned = at.get(c.earned)!, share = c.share === null ? D(1) : Decimal.max(0, Decimal.min(1, at.get(c.share)!))
  if (earned.lt(0)) notes.push(`${c.earned} came below zero, so nothing is paid`)
  return { steps, earned: Decimal.max(0, earned), share, notes }
}
