/* The form of a commission policy: one page, and only the fields the chosen method needs. */
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { BASES, blankLogic, BY_STEP, com, COM_METRICS, type Component, type Config, dayExample, dayWords, FREQUENCIES, type Logic, logicUsesTarget, type Method, METHODS, newComponent, OVERHEADS, swapFigure, usesProfit, type PolicyFull, type PolicyIn, type Policy, RELEASES, slabProblems, type Choices, type Slab } from '../../lib/commission'
import { today } from '../../lib/util'
import { t, tAttr, tf } from '../../lib/i18n'
import { Btn, Field, Modal } from '../../components/ui'
import { CategorySelect } from '../../components/CategorySelect'
import { ListSelect } from '../../components/ListSelect'
import { LogicBuilder, LogicRelease } from './LogicBuilder'
import { ItemSelect, SalesmanSelect, ScopePicks } from './parts'

type Put = (c: Component) => void
const Num = ({ value, onChange, testid, label, placeholder, disabled }: { value: string | number | null; onChange: (v: string) => void; testid: string; label?: string; placeholder?: string; disabled?: boolean }) =>
  <input inputMode="decimal" value={value ?? ''} onChange={e => onChange(e.target.value.replace(/,/g, ''))} aria-label={label && tAttr(label)} placeholder={placeholder && tAttr(placeholder)} disabled={disabled} data-testid={testid} />
const Pick = <T extends string>({ value, onChange, list, testid }: { value: T; onChange: (v: T) => void; list: { id: T; label: string }[]; testid: string }) =>
  <select value={value} onChange={e => onChange(e.target.value as T)} data-testid={testid}>{list.map(x => <option key={x.id} value={x.id}>{t(x.label)}</option>)}</select>
/** A day of the month, or none. */
const DayPick = ({ value, onChange, testid }: { value: number | null | undefined; onChange: (v: number | null) => void; testid: string }) =>
  <select value={value ?? ''} onChange={e => onChange(Number(e.target.value) || null)} data-testid={testid}><option value="">{t('No fixed day')}</option>{Array.from({ length: 31 }, (_, i) => i + 1).map(d => <option key={d} value={d}>{d === 31 ? t('Last day of the month') : dayWords(d)}</option>)}</select>

function Slabs({ c, put, k }: { c: Extract<Component, { method: 'slab' }>; put: Put; k: string }) {
  const set = (i: number, x: Partial<Slab>) => put({ ...c, slabs: c.slabs.map((s, j) => j === i ? { ...s, ...x } : j === i + 1 && x.to !== undefined && s.from === (c.slabs[i]!.to ?? '') ? { ...s, from: x.to ?? '' } : s) })
  const add = () => { const last = c.slabs.at(-1); put({ ...c, slabs: [...c.slabs.slice(0, -1), ...(last ? [last] : []), { from: last?.to ?? '', to: null, rate: '' }] }) }
  const wrong = slabProblems(c.slabs, c.pay), filled = c.slabs.every(s => s.from !== '' && s.rate !== ''), unit = c.measure === 'quantity' ? t('quantity') : c.measure === 'achievement' ? t('% of target') : 'AED'
  return <div className="cm-slabs" data-testid={`${k}-slabs`}>
    <table className="cm-grid" data-grid={`${k}-slabs`}><thead><tr><th>{t('From')} ({unit})</th><th>{t('To')} ({unit})</th><th>{t(c.pay === 'rate' ? 'Commission %' : c.pay === 'unit' ? 'Amount per unit' : 'Fixed amount')}</th><th /></tr></thead>
      <tbody>{c.slabs.map((s, i) => <tr key={i} data-testid={`${k}-slab-${i}`}>
        <td><Num value={s.from} onChange={v => set(i, { from: v })} testid={`${k}-from-${i}`} label="From" /></td>
        <td><Num value={s.to} onChange={v => set(i, { to: v === '' ? null : v })} testid={`${k}-to-${i}`} label="To" placeholder="No limit" /></td>
        <td><Num value={s.rate} onChange={v => set(i, { rate: v })} testid={`${k}-rate-${i}`} label="Rate" /></td>
        <td className="lc-remove">{c.slabs.length > 1 && <button type="button" className="icon-btn" onClick={() => put({ ...c, slabs: c.slabs.filter((_, j) => j !== i) })} aria-label={tf('Remove slab {n}', { n: i + 1 })} data-testid={`${k}-slab-x-${i}`}><Trash2 size={15} /></button>}</td></tr>)}</tbody></table>
    <Btn size="sm" icon={<Plus size={14} />} onClick={add} data-grid-add={`${k}-slabs`} data-testid={`${k}-slab-add`}>Add a slab</Btn>
    {filled && wrong.length > 0 && <ul className="cm-wrong" role="alert" data-testid={`${k}-slab-problems`}>{wrong.map(w => <li key={w}>{w}</li>)}</ul>}
    <p className="small muted">{t(c.mode === 'progressive' ? 'Progressive: each part earns the rate of the slab it falls in.' : 'Flat: the slab reached sets one rate for everything.')} {t('The upper limit belongs to its own slab.')}</p>
  </div>
}
function Rates({ c, put, k }: { c: Extract<Component, { method: 'product' }>; put: Put; k: string }) {
  const set = (i: number, x: Partial<(typeof c.rates)[number]>) => put({ ...c, rates: c.rates.map((r, j) => j === i ? { ...r, ...x } : r) })
  return <div className="cm-slabs" data-testid={`${k}-rates`}>
    <table className="cm-grid cm-rates" data-grid={`${k}-rates`}><thead><tr><th>{t('Kind')}</th><th>{t('Item, category or brand')}</th><th>{t('Paid as')}</th><th>{t('Rate')}</th><th /></tr></thead>
      <tbody>{c.rates.map((r, i) => <tr key={i}>
        <td><Pick value={r.by} onChange={by => set(i, { by, id: '' })} list={[{ id: 'item', label: 'Item' }, { id: 'category', label: 'Category' }, { id: 'brand', label: 'Brand' }]} testid={`${k}-by-${i}`} /></td>
        <td>{r.by === 'item' ? <ItemSelect value={r.id} onChange={id => set(i, { id })} testid={`${k}-of-${i}`} /> : r.by === 'category' ? <CategorySelect value={r.id} onChange={id => set(i, { id })} blank="Choose…" testid={`${k}-of-${i}`} /> : <ListSelect list="brand" value={r.id} onChange={id => set(i, { id })} blank="Choose…" testid={`${k}-of-${i}`} />}</td>
        <td><Pick value={r.pay} onChange={pay => set(i, { pay })} list={[{ id: 'rate', label: '%' }, { id: 'unit', label: 'AED per unit' }]} testid={`${k}-pay-${i}`} /></td>
        <td><Num value={r.rate} onChange={rate => set(i, { rate })} testid={`${k}-rrate-${i}`} label="Rate" placeholder="Rate" /></td>
        <td className="lc-remove">{c.rates.length > 1 && <button type="button" className="icon-btn" onClick={() => put({ ...c, rates: c.rates.filter((_, j) => j !== i) })} aria-label={tf('Remove line {n}', { n: i + 1 })}><Trash2 size={15} /></button>}</td></tr>)}</tbody></table>
    <Btn size="sm" icon={<Plus size={14} />} onClick={() => put({ ...c, rates: [...c.rates, { by: c.rates.at(-1)?.by ?? 'item', id: '', pay: c.rates.at(-1)?.pay ?? 'rate', rate: '' }] })} data-grid-add={`${k}-rates`} data-testid={`${k}-rate-add`}>Add a product</Btn>
    <p className="small muted">{t('An item\'s own rate comes first, then its category, then its brand, then the rate for everything else.')}</p>
  </div>
}
function How({ c, put, k }: { c: Component; put: Put; k: string }) {
  const basis = (v: { basis: 'sales' | 'profit' | 'collection' }) => <Field label="Paid on" helpId="commission-basis"><Pick value={v.basis} onChange={b => put({ ...(c as Extract<Component, { method: 'slab' }>), basis: b })} list={BASES} testid={`${k}-basis`} /></Field>
  if (c.method === 'sales' || c.method === 'collection' || c.method === 'profit') return <div className="form-grid"><Field label="Commission %" required><Num value={c.rate} onChange={rate => put({ ...c, rate })} testid={`${k}-rate`} /></Field>
    {c.method === 'profit' && <label className="check"><input type="checkbox" checked={c.losses} onChange={e => put({ ...c, losses: e.target.checked })} data-testid={`${k}-losses`} /> {t('Sales at a loss take commission off')}</label>}</div>
  if (c.method === 'fixed') return <div className="form-grid"><Field label="Fixed amount for" helpId="commission-per"><Pick value={c.per} onChange={per => put({ ...c, per })} list={[{ id: 'invoice', label: 'Each invoice' }, { id: 'quantity', label: 'Each unit sold' }]} testid={`${k}-per`} /></Field><Field label="Fixed amount (AED)" required helpId="commission-amount"><Num value={c.amount} onChange={amount => put({ ...c, amount })} testid={`${k}-amount`} /></Field></div>
  if (c.method === 'target') return <div className="form-grid"><Field label="Starts at (% of target)" required helpId="commission-reach"><Num value={c.reach} onChange={reach => put({ ...c, reach })} testid={`${k}-reach`} /></Field>
    <Field label="Paid as" helpId="commission-pay"><Pick value={c.pay} onChange={pay => put({ ...c, pay })} list={[{ id: 'rate', label: 'A percentage' }, { id: 'amount', label: 'A fixed amount' }]} testid={`${k}-pay`} /></Field>
    {c.pay === 'rate' ? <><Field label="Commission %" required><Num value={c.rate} onChange={rate => put({ ...c, rate })} testid={`${k}-rate`} /></Field><Field label="Percentage of" helpId="commission-on"><Pick value={c.on} onChange={on => put({ ...c, on })} list={[{ id: 'all', label: 'Everything in the period' }, { id: 'above', label: 'Only what is above the target' }]} testid={`${k}-on`} /></Field></>
      : <Field label="Fixed amount (AED)" required helpId="commission-amount"><Num value={c.amount} onChange={amount => put({ ...c, amount })} testid={`${k}-amount`} /></Field>}</div>
  if (c.method === 'product') return <><div className="form-grid">{basis(c)}<Field label="Rate for everything else %" helpId="commission-otherwise"><Num value={c.otherwise} onChange={otherwise => put({ ...c, otherwise })} testid={`${k}-otherwise`} placeholder="None" /></Field></div><Rates c={c} put={put} k={k} /></>
  return <><div className="form-grid">
    <Field label="Slabs are read against" helpId="commission-measure"><Pick value={c.measure} onChange={measure => put({ ...c, measure })} list={[{ id: 'amount', label: 'Amount' }, { id: 'quantity', label: 'Quantity sold' }, { id: 'achievement', label: '% of target reached' }]} testid={`${k}-measure`} /></Field>
    {basis(c)}
    <Field label="How slabs work" helpId="commission-mode"><Pick value={c.mode} onChange={mode => put({ ...c, mode, pay: mode === 'progressive' && c.pay === 'amount' ? 'rate' : c.pay })} list={[{ id: 'progressive', label: 'Progressive' }, { id: 'flat', label: 'Flat' }]} testid={`${k}-mode`} /></Field>
    <Field label="Each slab gives" helpId="commission-gives"><Pick value={c.pay} onChange={pay => put({ ...c, pay })} list={[{ id: 'rate', label: 'A percentage' }, { id: 'unit', label: 'An amount per unit' }, ...(c.mode === 'flat' ? [{ id: 'amount' as const, label: 'A fixed amount' }] : [])]} testid={`${k}-gives`} /></Field>
  </div><Slabs c={c} put={put} k={k} /></>
}
const Part = ({ no, title, children, testid }: { no: number; title: string; children: ReactNode; testid?: string }) => <section className="cm-part" data-testid={testid}><h3><span className="cm-no" aria-hidden>{no}</span>{t(title)}</h3>{children}</section>

export const usesTarget = (c: Config) => c.release.on === 'target' || (!!c.logic && logicUsesTarget(c.logic)) || c.components.some(x => x.method === 'target' || (x.method === 'slab' && x.measure === 'achievement'))
/** What still has to be filled in, in the words of the form. */
export function formProblems(p: PolicyIn): string[] {
  const out: string[] = [], c = p.config, empty = (v: unknown) => v === '' || v === null || v === undefined
  if (!p.name.trim()) out.push(t('Give the policy a name.'))
  if (!p.effectiveFrom) out.push(t('Choose the date it starts.'))
  for (const x of c.components) {
    const need = x.method === 'slab' ? x.slabs.some(s => empty(s.from) || empty(s.rate)) : x.method === 'product' ? x.rates.some(r => !r.id || empty(r.rate)) : x.method === 'fixed' ? empty(x.amount) : x.method === 'target' ? empty(x.reach) || empty(x.pay === 'rate' ? x.rate : x.amount) : empty(x.rate)
    if (need) out.push(tf('Fill in the rates of "{method}".', { method: t(METHODS.find(m => m.id === x.method)!.label) }))
    else if (x.method === 'slab') out.push(...slabProblems(x.slabs, x.pay))
  }
  if (usesProfit(c) && c.overhead && !(Number(c.overhead.percent) > 0 && Number(c.overhead.percent) <= 100)) out.push(t('Enter the overhead %, up to 100.'))
  if (c.release.on === 'logic' && !c.logic?.share) out.push(t('Choose the step that says what share is paid.'))
  if (usesTarget(c) && c.target?.source !== 'targets' && !(Number(c.target?.amount) > 0)) out.push(t('Enter the target.'))
  if (c.sharing.length && c.sharing.reduce((s, x) => s + Number(x.percent || 0), 0) !== 100) out.push(t('The shares must come to 100%.'))
  if (c.sharing.some(x => !x.userId)) out.push(t('Choose the salesman of each share.'))
  return out
}
export const clean = (p: PolicyIn): PolicyIn => ({ ...p, name: p.name.trim(), effectiveTo: p.effectiveTo || null, config: { ...p.config, overhead: usesProfit(p.config) ? p.config.overhead ?? null : null, target: usesTarget(p.config) ? p.config.target ?? { source: 'targets', metric: 'sales', amount: null } : null } })

/** A new policy, a change of one, or a copy. `cur` is the policy being changed. */
export function PolicyForm({ first, cur, choices, onClose, onSaved, onTest }: { first: PolicyIn; cur?: Policy; choices: Choices | null; onClose: () => void; onSaved: (p: PolicyFull) => void; onTest: (p: PolicyIn) => void }) {
  const { serverAct, busy } = useApp()
  const [p, setP] = useState(first), [adding, setAdding] = useState(false), live = !!cur && cur.status !== 'Draft', [reason, setReason] = useState(''), [applies, setApplies] = useState(`${today().slice(0, 7)}-01`)
  const c = p.config, put = (x: Partial<Config>) => setP(o => ({ ...o, config: { ...o.config, ...x } })), cond = (x: Partial<Config['conditions']>) => put({ conditions: { ...c.conditions, ...x } })
  const comp = (i: number, x: Component) => put({ components: c.components.map((y, j) => j === i ? x : y), ...(!c.target && usesTarget({ ...c, components: [x] }) ? { target: { source: 'targets' as const, metric: 'sales' as const, amount: '' } } : {}) })
  const method = (i: number, m: Method) => comp(i, newComponent(m)), target = usesTarget(c), example = dayExample(c, today()), needsTarget = c.target ?? { source: 'targets' as const, metric: 'sales' as const, amount: '' }
  const [bad, setBad] = useState<string[]>([]), kept = useRef<{ components: Component[]; logic: Logic | null; release?: Config['release'] }>({ components: [newComponent('sales')], logic: null })
  // from one way to the other and back: what was set up in each is kept while the form is open
  const own = (on: boolean) => { if (on === !!c.logic) return; const was = kept.current; kept.current = { components: c.components.length ? c.components : was.components, logic: c.logic ?? was.logic, release: c.release }; setBad([]); put(on ? { components: [], logic: was.logic ?? blankLogic(), conditions: { ...c.conditions, oldInvoices: false }, ...(was.release?.on === 'logic' ? { release: was.release } : {}) } : { components: was.components, logic: null, ...(c.release.on === 'logic' ? { release: was.release ?? { on: 'full', reach: '100' } } : {}) }) }
  // custom logic reads the profit by name: with an overhead its steps take the profit after it, and without one the gross profit again
  const overhead = (of: '' | 'sales' | 'cost' | 'profit') => put({ overhead: of ? { of, percent: c.overhead?.percent ?? '' } : null, ...(c.logic && !!of !== !!c.overhead ? { logic: of ? swapFigure(c.logic, 'Gross profit', 'Profit after overhead') : swapFigure(c.logic, 'Profit after overhead', 'Gross profit') } : {}) })
  const putLogic = (logic: Logic) => put({ logic, ...(!c.target && logicUsesTarget(logic) ? { target: { source: 'targets' as const, metric: 'sales' as const, amount: '' } } : {}) })
  const wrong = useMemo(() => [...formProblems(p), ...(p.config.logic ? bad : [])], [p, bad]), ready = !wrong.length && (!live || reason.trim().length >= 3)
  const lim = [c.minMargin, c.minSales, c.maxCommission, ...Object.values(c.conditions)].filter(v => v !== '' && v !== null && v !== false).length
  const save = () => void serverAct(() => com.save(clean(p), cur?.id, live ? { rev: cur!.versionNo, reason: reason.trim(), appliesFrom: applies } : cur ? { rev: cur.versionNo } : {}), r => live ? tf('{name} saved as version {n}.', { name: r.name, n: r.versionNo }) : tf('{name} saved as a draft. Activate it when it is ready.', { name: r.name })).then(r => { if (r) onSaved(r) })
  return <Modal help="sales:commission-policies#Set up a policy" entry title={cur ? tf('Edit {name}', { name: cur.name }) : 'New commission policy'} onClose={onClose} testid="cp-form" actions={<>
    <Btn variant="primary" disabled={busy || !ready} title={wrong[0]} onClick={save} data-testid="cp-save">Save</Btn><Btn disabled={busy || wrong.length > 0} onClick={() => onTest(clean(p))} data-testid="cp-test">Test it</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
    <Part no={1} title="What it is">
      <div className="form-grid">
        <Field label="Policy name" required><input value={p.name} maxLength={120} autoFocus={!cur} onChange={e => setP({ ...p, name: e.target.value })} data-testid="cp-name" /></Field>
        <Field label="Worked out" helpId="commission-frequency"><Pick value={c.frequency} onChange={frequency => put({ frequency })} list={FREQUENCIES} testid="cp-frequency" /></Field>
        <Field label="Starts on" required helpId="commission-starts"><input type="date" value={p.effectiveFrom} onChange={e => setP({ ...p, effectiveFrom: e.target.value })} data-testid="cp-from" /></Field>
        <Field label="Ends on" helpId="commission-ends"><input type="date" value={p.effectiveTo ?? ''} min={p.effectiveFrom} onChange={e => setP({ ...p, effectiveTo: e.target.value || null })} data-testid="cp-to" /></Field>
        <Field label="Priority" helpId="commission-priority"><Num value={p.priority} onChange={v => setP({ ...p, priority: v })} testid="cp-priority" /></Field>
        <Field label="Description" helpId="commission-description" wide><input value={c.description} maxLength={1000} onChange={e => put({ description: e.target.value })} data-testid="cp-description" /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={c.allowOthers} onChange={e => put({ allowOthers: e.target.checked })} data-testid="cp-others" /> {t('Another policy may pay on the same sale too')}</label>
    </Part>
    <Part no={2} title="How commission is worked out" testid="cp-how">
      <div className="seg cl-way" role="tablist" aria-label={tAttr('How commission is worked out')}>{([[false, 'Ready-made methods'], [true, 'Custom logic']] as const).map(([on, label]) => <button key={label} type="button" role="tab" aria-selected={on === !!c.logic} className={on === !!c.logic ? 'on' : ''} onClick={() => own(on)} data-testid={on ? 'cp-custom' : 'cp-ready'}>{t(label)}</button>)}</div>
      {c.logic && <><p className="small muted">{t('Build your own rule in steps. Each step can use the figures of the period and the steps above it.')}</p><LogicBuilder logic={c.logic} onChange={putLogic} releases={c.release.on === 'logic'} onProblems={setBad} /></>}
      {c.components.map((x, i) => <div key={i} className="cm-method" data-testid={`cp-method-${i}`}>
        <div className="cm-method-head"><Field label="Method" helpId="commission-method"><Pick value={x.method} onChange={m => method(i, m)} list={METHODS} testid={`cp-m${i}`} /></Field>
          {c.components.length > 1 && <Btn size="sm" icon={<Trash2 size={14} />} onClick={() => put({ components: c.components.filter((_, j) => j !== i) })} data-testid={`cp-m${i}-x`}>Remove</Btn>}</div>
        <p className="small muted">{t(METHODS.find(m => m.id === x.method)!.blurb)}</p><How c={x} put={y => comp(i, y)} k={`cp-m${i}`} /></div>)}
      {!c.logic && c.components.length < 8 && (adding ? <div className="chips" data-testid="cp-add-list">{METHODS.map(m => <Btn key={m.id} size="sm" onClick={() => { setAdding(false); const next = newComponent(m.id); put({ components: [...c.components, next], ...(!c.target && usesTarget({ ...c, components: [next] }) ? { target: { source: 'targets' as const, metric: 'sales' as const, amount: '' } } : {}) }) }} data-testid={`cp-add-${m.id}`}>{m.label}</Btn>)}</div>
        : <Btn size="sm" icon={<Plus size={14} />} onClick={() => setAdding(true)} data-testid="cp-add">Add another method</Btn>)}
      {usesProfit(c) && <div className="cm-target" data-testid="cp-overhead"><h4>{t('Overhead cost')}</h4><p className="small muted">{t('Profit is sales before VAT, less returns, less what the goods cost. Take a share for rent, salaries and other running costs off it too, if you want.')}</p><div className="form-grid">
        <Field label="Take off the profit" helpId="commission-overhead"><Pick value={c.overhead?.of ?? ''} onChange={overhead} list={[{ id: '', label: 'Nothing' }, ...OVERHEADS]} testid="cp-overhead-of" /></Field>
        {c.overhead && <Field label="Overhead %" required helpId="commission-overhead-percent" hint={c.logic ? t('The steps now read "Profit after overhead" in place of "Gross profit".') : undefined}><Num value={c.overhead.percent} onChange={percent => put({ overhead: { ...c.overhead!, percent } })} testid="cp-overhead-pct" /></Field>}</div></div>}
      {target && <div className="cm-target" data-testid="cp-target"><h4>{t('The target')}</h4><div className="form-grid">
        <Field label="Target comes from" helpId="commission-target-source"><Pick value={needsTarget.source} onChange={source => put({ target: { ...needsTarget, source } })} list={[{ id: 'targets', label: 'Each salesman\'s own, from Sales Targets' }, { id: 'policy', label: 'One target for everyone, typed here' }]} testid="cp-target-source" /></Field>
        <Field label="Target is on" helpId="commission-target-metric"><Pick value={needsTarget.metric} onChange={metric => put({ target: { ...needsTarget, metric } })} list={COM_METRICS} testid="cp-target-metric" /></Field>
        {needsTarget.source === 'policy' && <Field label={needsTarget.metric === 'quantity' ? 'Target quantity' : 'Target amount (AED)'} required helpId="commission-target-amount"><Num value={needsTarget.amount} onChange={amount => put({ target: { ...needsTarget, amount } })} testid="cp-target-amount" /></Field>}</div></div>}
    </Part>
    <Part no={3} title="When it is released">
      <div className="form-grid"><Field label="Released" helpId="commission-release" hint={[...RELEASES, BY_STEP].find(x => x.id === c.release.on)!.blurb}><Pick value={c.release.on} onChange={on => put({ release: { ...c.release, on }, ...(on === 'logic' && c.logic && !c.logic.share ? { logic: { ...c.logic, share: c.logic.steps.filter(s => s.unit === 'percent').at(-1)?.name ?? null } } : {}) })} list={c.logic ? [...RELEASES, BY_STEP] : RELEASES} testid="cp-release" /></Field>
        {c.logic && c.release.on === 'logic' && <LogicRelease logic={c.logic} onChange={putLogic} />}
        {c.release.on === 'target' && <Field label="Target to reach (%)" required helpId="commission-release-reach"><Num value={c.release.reach} onChange={reach => put({ release: { ...c.release, reach } })} testid="cp-release-reach" /></Field>}
        <Field label="Calculation day" helpId="commission-calc-day" hint={example ? tf('{period} is worked out on {date}, with what is paid and overdue as of that day.', { period: example.period, date: example.calc }) : t('No fixed day: commission is released as soon as it is due.')}><DayPick value={c.release.calcDay} onChange={calcDay => put({ release: { ...c.release, calcDay, ...(calcDay ? {} : { payDay: null }) } })} testid="cp-calc-day" /></Field>
        {example && <Field label="Payment day" helpId="commission-pay-day" hint={example.pay ? tf('{period} is paid on {date}.', { period: example.period, date: example.pay }) : t('No fixed day: it can be paid once it is approved.')}><DayPick value={c.release.payDay} onChange={payDay => put({ release: { ...c.release, payDay } })} testid="cp-pay-day" /></Field>}</div>
    </Part>
    <Part no={4} title="Who and what it covers"><p className="small muted">{t('Leave a list as it is to cover all of them. Add as many as you need.')}</p><ScopePicks scope={c.scope} onChange={scope => put({ scope })} choices={choices} /></Part>
    <Part no={5} title="Limits, conditions and sharing">
      <details open={lim > 0 || undefined} data-testid="cp-limits"><summary>{lim ? tf('Limits and conditions ({n} set)', { n: lim }) : t('Limits and conditions')}</summary><div className="form-grid">
        <Field label="Minimum gross profit %" helpId="commission-min-margin"><Num value={c.minMargin} onChange={minMargin => put({ minMargin })} testid="cp-min-margin" placeholder="None" /></Field>
        <Field label="Minimum sales in the period" helpId="commission-min-sales"><Num value={c.minSales} onChange={minSales => put({ minSales })} testid="cp-min-sales" placeholder="None" /></Field>
        <Field label="Most commission in the period" helpId="commission-max"><Num value={c.maxCommission} onChange={maxCommission => put({ maxCommission })} testid="cp-max" placeholder="No limit" /></Field>
        <Field label="Smallest invoice" helpId="commission-min-invoice"><Num value={c.conditions.minInvoice} onChange={minInvoice => cond({ minInvoice })} testid="cp-min-invoice" placeholder="Any" /></Field>
        <Field label="Largest discount %" helpId="commission-max-discount"><Num value={c.conditions.maxDiscount} onChange={maxDiscount => cond({ maxDiscount })} testid="cp-max-discount" placeholder="Any" /></Field>
        <Field label="Paid in full within (days)" helpId="commission-paid-within"><Num value={c.conditions.paidWithin} onChange={paidWithin => cond({ paidWithin })} testid="cp-paid-within" placeholder="Any time" /></Field>
      </div>
        <label className="check"><input type="checkbox" checked={c.conditions.newCustomers} onChange={e => cond({ newCustomers: e.target.checked })} data-testid="cp-new-customers" /> {t('Only the first invoice of a new customer')}</label>
        <label className="check"><input type="checkbox" checked={c.conditions.till} onChange={e => cond({ till: e.target.checked })} data-testid="cp-till" /> {t('Count sales made at the till')}</label>
        {!c.logic && c.components.every(x => x.method === 'collection') && <label className="check"><input type="checkbox" checked={c.conditions.oldInvoices} onChange={e => cond({ oldInvoices: e.target.checked })} data-testid="cp-old" /> {t('Count payments on invoices from before the start date')}</label>}</details>
      <div className="cm-share" data-testid="cp-sharing"><h4>{t('Who gets the commission')}</h4>
        {!c.sharing.length ? <p className="small muted">{t('The salesman on the invoice gets all of it.')}</p> : c.sharing.map((s, i) => <div key={i} className="cm-share-row">
          {s.userId === 'seller' ? <span>{t('The salesman who sold')}</span> : <SalesmanSelect value={s.userId} onChange={userId => put({ sharing: c.sharing.map((y, j) => j === i ? { ...y, userId } : y) })} list={choices?.everyone ?? []} testid={`cp-share-${i}`} />}
          <span className="cm-pct"><Num value={s.percent} onChange={percent => put({ sharing: c.sharing.map((y, j) => j === i ? { ...y, percent } : y) })} testid={`cp-share-pct-${i}`} label="Share %" /> %</span>
          <button type="button" className="icon-btn" onClick={() => put({ sharing: c.sharing.length <= 2 ? [] : c.sharing.filter((_, j) => j !== i) })} aria-label={tAttr('Remove this share')} data-testid={`cp-share-x-${i}`}><Trash2 size={15} /></button></div>)}
        <Btn size="sm" icon={<Plus size={14} />} onClick={() => put({ sharing: c.sharing.length ? [...c.sharing, { userId: '', percent: '' }] : [{ userId: 'seller', percent: '' }, { userId: '', percent: '' }] })} data-testid="cp-share-add">Share it with someone</Btn></div>
    </Part>
    {live && <Part no={6} title="Why it changes" testid="cp-change"><p className="small muted">{t('This saves a new version. Commission already approved keeps the version it was approved on.')}</p><div className="form-grid">
      <Field label="Applies from" required helpId="commission-applies" hint="The first day of a month"><input type="date" value={applies} onChange={e => setApplies(e.target.value)} data-testid="cp-applies" /></Field>
      <Field label="Reason for the change" required helpId="commission-change-reason" wide><input value={reason} maxLength={500} onChange={e => setReason(e.target.value)} data-testid="cp-reason" /></Field></div></Part>}
    {wrong.length > 0 && <ul className="cm-wrong" data-testid="cp-problems">{[...new Set(wrong)].map(w => <li key={w}>{w}</li>)}</ul>}
  </Modal>
}
