/* Custom logic: a commission rule the company builds itself, as named steps. Each step is picked from lists or typed as a formula, may
   use the steps above it, and shows its result at once on example figures. The server reads and works out every step (commission/logic.ts). */
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { com, newStep, periodName, renameStep, UNITS, unitText, type CalcOp, type Cmp, type Figure, type Logic, type LogicCheck, type LogicDetail, type LogicStep, type Operand, type OwnFigure, type Unit } from '../../lib/commission'
import { t, tAttr, tf } from '../../lib/i18n'
import { DataTable } from '../../components/DataTable'
import { Btn, Field, Modal } from '../../components/ui'
import { aed, n, useRead } from './parts'

/** What the server says about a step: names and row numbers are put back into the translated sentence. */
const said = (text: string) => { const q: Record<string, string> = {}; let k = 0; const line = text.replace(/"([^"]+)"/g, (m, x: string) => { if (x === 'from' || x === '(' || x === ')' || x === '[' || x === ']') return m; q[`x${++k}`] = x; return `"{x${k}}"` }).replace(/^Row (\d+):/, (_, x: string) => { q.row = x; return 'Row {row}:' }); return tf(line, q) }
const plain = (formula: string) => formula.replace(/[[\]]/g, '').replace(/ \* /g, ' × ').replace(/ \/ /g, ' ÷ ')
const NEW = '__new__', NUMBER = '__number__', PERCENT = '__percent__'
const TYPES: { id: LogicStep['type']; label: string }[] = [{ id: 'calc', label: 'Calculate' }, { id: 'table', label: 'Read from a table' }, { id: 'if', label: 'If, then, otherwise' }, { id: 'formula', label: 'Type a formula' }]
const OPS: { id: CalcOp; label: string }[] = [{ id: '*', label: '× times' }, { id: '/', label: '÷ divided by' }, { id: '+', label: '+ plus' }, { id: '-', label: '− less' }, { id: 'min', label: 'but at most' }, { id: 'max', label: 'but at least' }]
const CMPS: { id: Cmp; label: string }[] = [{ id: '>=', label: 'is at least' }, { id: '>', label: 'is more than' }, { id: '<=', label: 'is at most' }, { id: '<', label: 'is less than' }, { id: '=', label: 'is equal to' }, { id: '<>', label: 'is not' }]
const GROUPS = ['Sales', 'Collection', 'Target', 'Team'] as const

/** A figure the company enters itself every month, such as a customer rating. */
export function FigurePop({ typed = '', onClose, onSaved }: { typed?: string; onClose: () => void; onSaved: (f: OwnFigure) => void }) {
  const { serverAct, busy } = useApp(), [f, setF] = useState<{ name: string; unit: Unit; over: 'sum' | 'average' }>({ name: typed, unit: 'number', over: 'average' })
  return <Modal help="sales:commission-policies#Add a figure of your own" title="New figure of your own" onClose={onClose} testid="cf-pop" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || f.name.trim().length < 2} onClick={() => void serverAct(() => com.newFigure({ ...f, name: f.name.trim() }), tf('{name} added. Enter it for each salesman on Sales Targets.', { name: f.name.trim() })).then(r => { if (r) { onSaved(r); onClose() } })} data-testid="cf-save">Save</Btn></>}>
    <p className="small muted">{t('For what PROfixs does not know, such as a customer rating or attendance. You enter it for each salesman every month, on Sales Targets.')}</p>
    <div className="form-grid"><Field label="Name of the figure" required helpId="commission-figure-name"><input autoFocus value={f.name} maxLength={40} onChange={e => setF({ ...f, name: e.target.value })} data-testid="cf-name" /></Field>
      <Field label="What it is" helpId="commission-unit"><select value={f.unit} onChange={e => setF({ ...f, unit: e.target.value as Unit })} data-testid="cf-unit">{UNITS.map(u => <option key={u.id} value={u.id}>{t(u.label)}</option>)}</select></Field>
      <Field label="Over a quarter or year" helpId="commission-figure-over"><select value={f.over} onChange={e => setF({ ...f, over: e.target.value as 'sum' | 'average' })} data-testid="cf-over"><option value="average">{t('Average of the months')}</option><option value="sum">{t('Months added up')}</option></select></Field></div></Modal>
}

interface Lists { ready: Figure[]; own: OwnFigure[]; before: string[]; onNew: (typed: string, take: (name: string) => void) => void }
/** One value of a step: a figure, an earlier step, or a number typed in. */
function Value({ value, onChange, lists, label, testid }: { value: Operand; onChange: (o: Operand) => void; lists: Lists; label: string; testid: string }) {
  const known = lists.before.includes(value.v) || lists.own.some(f => f.name === value.v) || lists.ready.some(f => f.name === value.v)
  const pick = (v: string, typed?: string) => { if (v === NEW) lists.onNew(typed?.trim() ?? '', name => onChange({ is: 'name', v: name })); else onChange(v === NUMBER ? { is: 'number', v: value.is === 'name' ? '' : value.v } : v === PERCENT ? { is: 'percent', v: value.is === 'name' ? '' : value.v } : { is: 'name', v }) }
  return <span className="cl-value"><select value={value.is === 'number' ? NUMBER : value.is === 'percent' ? PERCENT : value.v} onChange={e => pick(e.target.value, e.target.dataset.typed)} aria-label={tAttr(label)} data-testid={testid}>
    <option value="">{t('Choose…')}</option><option value={NEW}>{t('+ New figure of your own…')}</option>{value.is === 'name' && value.v && !known && <option value={value.v}>{value.v}</option>}
    <optgroup label={tAttr('Typed in')}><option value={PERCENT}>{t('A percentage')}</option><option value={NUMBER}>{t('A number')}</option></optgroup>
    {lists.before.length > 0 && <optgroup label={tAttr('Steps above')}>{lists.before.map(x => <option key={x} value={x}>{x}</option>)}</optgroup>}
    {GROUPS.map(g => <optgroup key={g} label={tAttr(g)}>{lists.ready.filter(f => f.group === g).map(f => <option key={f.name} value={f.name}>{t(f.name)}</option>)}</optgroup>)}
    {lists.own.length > 0 && <optgroup label={tAttr('Your own figures')}>{lists.own.map(f => <option key={f.id} value={f.name}>{f.name}</option>)}</optgroup>}</select>
    {value.is !== 'name' && <span className="cl-num"><input inputMode="decimal" value={value.v} onChange={e => onChange({ ...value, v: e.target.value.replace(/,/g, '') })} aria-label={tAttr(value.is === 'percent' ? 'Percentage' : 'Number')} data-testid={`${testid}-n`} />{value.is === 'percent' && ' %'}</span>}</span>
}
const Pick = <T extends string>({ value, onChange, list, label, testid }: { value: T; onChange: (v: T) => void; list: { id: T; label: string }[]; label: string; testid: string }) =>
  <select value={value} onChange={e => onChange(e.target.value as T)} aria-label={tAttr(label)} data-testid={testid}>{list.map(x => <option key={x.id} value={x.id}>{t(x.label)}</option>)}</select>
const Bin = ({ onClick, label, testid }: { onClick: () => void; label: string; testid?: string }) => <button type="button" className="icon-btn" onClick={onClick} aria-label={tAttr(label)} data-testid={testid}><Trash2 size={15} /></button>

function Body({ s, put, lists, k }: { s: LogicStep; put: (s: LogicStep) => void; lists: Lists; k: string }) {
  const area = useRef<HTMLTextAreaElement>(null)
  if (s.type === 'calc') return <div className="cl-rows">
    <div className="cl-row"><span className="cl-lead">{t('Take')}</span><Value value={s.first} onChange={first => put({ ...s, first })} lists={lists} label="Take" testid={`${k}-first`} /></div>
    {s.more.map((m, i) => <div className="cl-row" key={i}><span className="cl-lead"><Pick value={m.op} onChange={op => put({ ...s, more: s.more.map((x, j) => j === i ? { ...x, op } : x) })} list={OPS} label="What to do" testid={`${k}-op-${i}`} /></span>
      <Value value={m.by} onChange={by => put({ ...s, more: s.more.map((x, j) => j === i ? { ...x, by } : x) })} lists={lists} label="By" testid={`${k}-by-${i}`} /><Bin onClick={() => put({ ...s, more: s.more.filter((_, j) => j !== i) })} label="Remove this line" testid={`${k}-x-${i}`} /></div>)}
    {s.more.length < 12 && <Btn size="sm" icon={<Plus size={14} />} onClick={() => put({ ...s, more: [...s.more, { op: '*', by: { is: 'name', v: '' } }] })} data-testid={`${k}-more`}>Add a line</Btn>}</div>
  if (s.type === 'if') return <div className="cl-rows">
    {s.tests.map((x, i) => { const set = (y: Partial<typeof x>) => put({ ...s, tests: s.tests.map((z, j) => j === i ? { ...z, ...y } : z) }); return <div className="cl-row" key={i}>
      <span className="cl-lead">{i === 0 ? t('If') : i === 1 ? <Pick value={s.all ? 'and' : 'or'} onChange={v => put({ ...s, all: v === 'and' })} list={[{ id: 'and', label: 'and' }, { id: 'or', label: 'or' }]} label="Join the conditions with" testid={`${k}-join`} /> : t(s.all ? 'and' : 'or')}</span>
      <Value value={x.a} onChange={a => set({ a })} lists={lists} label="Figure" testid={`${k}-a-${i}`} /><Pick value={x.cmp} onChange={cmp => set({ cmp })} list={CMPS} label="Compare" testid={`${k}-cmp-${i}`} /><Value value={x.b} onChange={b => set({ b })} lists={lists} label="With" testid={`${k}-b-${i}`} />
      {s.tests.length > 1 && <Bin onClick={() => put({ ...s, tests: s.tests.filter((_, j) => j !== i) })} label="Remove this condition" testid={`${k}-x-${i}`} />}</div> })}
    {s.tests.length < 8 && <Btn size="sm" icon={<Plus size={14} />} onClick={() => put({ ...s, tests: [...s.tests, { a: { is: 'name', v: '' }, cmp: '>=', b: { is: 'number', v: '' } }] })} data-testid={`${k}-more`}>Add a condition</Btn>}
    <div className="cl-row"><span className="cl-lead">{t('then')}</span><Value value={s.then} onChange={then => put({ ...s, then })} lists={lists} label="then" testid={`${k}-then`} /></div>
    <div className="cl-row"><span className="cl-lead">{t('otherwise')}</span><Value value={s.other} onChange={other => put({ ...s, other })} lists={lists} label="otherwise" testid={`${k}-other`} /></div></div>
  if (s.type === 'table') {
    const row = (i: number, x: Partial<(typeof s.rows)[number]>) => put({ ...s, rows: s.rows.map((r, j) => j === i ? { ...r, ...x } : r) }), kinds = [{ id: 'percent' as const, label: 'Percentages' }, { id: 'number' as const, label: 'Numbers' }]
    return <div className="cl-rows"><div className="cl-row"><span className="cl-lead">{t('Look up')}</span><Value value={s.of} onChange={of => put({ ...s, of })} lists={lists} label="Look up" testid={`${k}-of`} /></div>
      <div className="form-grid"><Field label="How the table works" helpId="commission-table-mode"><Pick value={s.mode} onChange={mode => put({ ...s, mode })} list={[{ id: 'flat', label: 'The row reached gives the value' }, { id: 'parts', label: 'Each part at the rate of its row' }]} label="How the table works" testid={`${k}-mode`} /></Field>
        <Field label="From is typed as" helpId="commission-table-from"><Pick value={s.from} onChange={from => put({ ...s, from })} list={kinds} label="From is typed as" testid={`${k}-from`} /></Field><Field label="The result is typed as" helpId="commission-table-gives"><Pick value={s.gives} onChange={gives => put({ ...s, gives })} list={kinds} label="The result is typed as" testid={`${k}-gives`} /></Field></div>
      <table className="cm-grid cl-table" data-grid={`${k}-rows`}><thead><tr><th>{t('From')}{s.from === 'percent' ? ' %' : ''}</th><th>{t(s.mode === 'parts' ? 'Rate' : 'Result')}{s.gives === 'percent' ? ' %' : ''}</th><th /></tr></thead>
        <tbody>{s.rows.map((r, i) => <tr key={i}><td><input inputMode="decimal" value={r.from} onChange={e => row(i, { from: e.target.value.replace(/,/g, '') })} aria-label={tAttr('From')} data-testid={`${k}-row-${i}`} /></td><td><input inputMode="decimal" value={r.value} onChange={e => row(i, { value: e.target.value.replace(/,/g, '') })} aria-label={tAttr('Result')} data-testid={`${k}-val-${i}`} /></td>
          <td className="lc-remove">{s.rows.length > 1 && <Bin onClick={() => put({ ...s, rows: s.rows.filter((_, j) => j !== i) })} label="Remove this row" testid={`${k}-x-${i}`} />}</td></tr>)}</tbody></table>
      {s.rows.length < 50 && <Btn size="sm" icon={<Plus size={14} />} onClick={() => put({ ...s, rows: [...s.rows, { from: '', value: '' }] })} data-grid-add={`${k}-rows`} data-testid={`${k}-more`}>Add a row</Btn>}
      <p className="small muted">{t('A row counts from its own "from" up to the next one. Below the first row the result is 0.')}</p></div>
  }
  const add = (v: string, back = 0) => { const el = area.current, a = el?.selectionStart ?? s.text.length, b = el?.selectionEnd ?? a; put({ ...s, text: s.text.slice(0, a) + v + s.text.slice(b) }); setTimeout(() => { el?.focus(); el?.setSelectionRange(a + v.length - back, a + v.length - back) }) }
  return <div className="cl-rows"><textarea ref={area} className="cl-formula" dir="ltr" rows={3} maxLength={1000} value={s.text} spellCheck={false} onChange={e => put({ ...s, text: e.target.value })} placeholder="IF(Sales >= Target, Gross profit * 5%, 0)" aria-label={tAttr('Formula')} data-testid={`${k}-text`} />
    <div className="cl-row"><span className="cl-lead">{t('Put in')}</span><Value value={{ is: 'name', v: '' }} onChange={o => { if (o.is === 'name' && o.v) add(o.v) }} lists={lists} label="Put a figure in the formula" testid={`${k}-insert`} /></div>
    <div className="chips">{['IF(, , )', 'AND(, )', 'OR(, )', 'MIN(, )', 'MAX(, )', 'ROUND(, 2)', 'BAND(, 0, )', 'PARTS(, 0, )'].map(f => <button key={f} type="button" className="chip" dir="ltr" onClick={() => add(f, f.length - f.indexOf('(') - 1)} data-testid={`${k}-fn-${f.slice(0, f.indexOf('('))}`}>{f.slice(0, f.indexOf('('))}</button>)}</div>
    <p className="small muted">{t('Use + - * / and figures by their names, as in Excel. Write a percentage as 5%.')}</p></div>
}

const EXAMPLE: Record<string, string> = { 'Sales': '250000', 'Gross profit': '100000', 'Overhead cost': '25000', 'Profit after overhead': '75000', 'Margin %': '40', 'Quantity sold': '500', 'Invoices': '40', 'New customers': '3', 'Discount %': '5', 'Returns': '2000', 'Money collected': '180000', 'Overdue to collect': '200000', 'Overdue collected': '140000', 'Overdue collected %': '70', 'Overdue left': '60000', 'Overdue over 30 days': '40000', 'Overdue over 60 days': '20000', 'Overdue over 90 days': '10000', 'Open balance': '300000', 'Above credit limit': '15000', 'Average days to pay': '45', 'Target': '200000', 'Target reached %': '125', 'Team sales': '900000', 'Team profit': '300000', 'Team target': '800000', 'Team members': '4' }
/** `releases`: the policy is released by a step, chosen here with what happens to the rest. */
export function LogicBuilder({ logic, onChange, releases, onProblems }: { logic: Logic; onChange: (l: Logic) => void; releases: boolean; onProblems: (p: string[]) => void }) {
  const [lists, again] = useRead(com.figures, []), [got, setGot] = useState<LogicCheck | null>(null), [vals, setVals] = useState<Record<string, string>>({}), turn = useRef(0)
  const [pop, setPop] = useState<{ typed: string; take: (name: string) => void } | null>(null), [names, setNames] = useState<Record<number, string>>({})
  const steps = logic.steps, body = JSON.stringify([logic, releases, vals])
  const values = (used: { name: string; unit: Unit }[]) => Object.fromEntries(used.map(u => [u.name, vals[u.name] ?? EXAMPLE[u.name] ?? '0']))
  useEffect(() => {
    const mine = ++turn.current, wait = setTimeout(() => {
      const all = { ...EXAMPLE, ...vals }
      com.checkLogic({ logic, byShare: releases, values: all }).then(r => { if (mine === turn.current) { setGot(r); onProblems(r.problems.map(p => p.step === null ? said(p.text) : tf('Step {n}: {problem}', { n: p.step + 1, problem: said(p.text) }))) } }, () => undefined)
    }, 250)
    return () => clearTimeout(wait)
  }, [body, lists]) // eslint-disable-line react-hooks/exhaustive-deps
  const put = (i: number, s: LogicStep) => onChange({ ...logic, steps: steps.map((x, j) => j === i ? s : x) })
  const move = (i: number, by: number) => { const next = [...steps], [s] = next.splice(i, 1); next.splice(i + by, 0, s!); setNames({}); onChange({ ...logic, steps: next }) }
  const remove = (i: number) => { setNames({}); onChange({ ...logic, steps: steps.filter((_, j) => j !== i) }) }
  const add = (type: LogicStep['type']) => { let k = steps.length + 1; while (steps.some(s => s.name.toLowerCase() === `step ${k}`)) k++; onChange({ ...logic, steps: [...steps, newStep(type, `Step ${k}`)] }) }
  const uses = got?.uses ?? [], shown = values(uses), share = got?.share === null || got?.share === undefined ? null : n(got.share), earned = got?.earned ?? null
  const about = lists ? [...lists.ready.filter(f => uses.some(u => u.name === f.name)).map(f => [f.name, f.about] as const)] : []
  return <div className="cl" data-testid="cl">
    {steps.map((s, i) => { const k = `cl-${i}`, bad = got?.problems.filter(p => p.step === i) ?? [], res = got?.results[i], text = got?.formulas[i]
      return <div className="cm-method cl-step" key={i} data-testid={k}>
        <div className="cl-head"><span className="cm-no" aria-hidden>{i + 1}</span>
          <div className="form-grid"><Field label="Name of the step" required helpId="commission-step-name"><input value={names[i] ?? s.name} maxLength={40} onChange={e => setNames({ ...names, [i]: e.target.value })} onBlur={() => { if (names[i] !== undefined) { onChange(renameStep(logic, i, names[i]!.trim().replace(/\s+/g, ' '))); setNames(Object.fromEntries(Object.entries(names).filter(([k]) => k !== String(i)))) } }} data-testid={`${k}-name`} /></Field>
            <Field label="What it does" helpId="commission-step-type"><Pick value={s.type} onChange={type => put(i, type === 'formula' && got?.formulas[i] ? { name: s.name, unit: s.unit, type, text: got.formulas[i]!.replace(/\[([^\]]+)\]/g, '$1') } : newStep(type, s.name, s.unit))} list={TYPES} label="What it does" testid={`${k}-type`} /></Field>
            <Field label="The result is" helpId="commission-unit"><Pick value={s.unit} onChange={unit => put(i, { ...s, unit })} list={UNITS} label="The result is" testid={`${k}-unit`} /></Field></div>
          <span className="cl-tools">{i > 0 && <button type="button" className="icon-btn" onClick={() => move(i, -1)} aria-label={tAttr('Move up')} data-testid={`${k}-up`}><ArrowUp size={15} /></button>}{i < steps.length - 1 && <button type="button" className="icon-btn" onClick={() => move(i, 1)} aria-label={tAttr('Move down')} data-testid={`${k}-down`}><ArrowDown size={15} /></button>}{steps.length > 1 && <Bin onClick={() => remove(i)} label="Remove this step" testid={`${k}-remove`} />}</span></div>
        <Body s={s} put={x => put(i, x)} k={k} lists={{ ready: lists?.ready ?? [], own: lists?.own ?? [], before: steps.slice(0, i).map(x => x.name).filter(Boolean), onNew: (typed, take) => setPop({ typed, take }) }} />
        {bad.length > 0 ? <p className="cm-wrong" role="alert" data-testid={`${k}-wrong`}>{bad.map(p => said(p.text)).join(' ')}</p>
          : <p className="cl-out">{s.type !== 'formula' && text && <span className="cl-text" dir="ltr">{plain(text)}</span>}{res && <b data-testid={`${k}-result`}>= {unitText(res.value, res.unit)}</b>}</p>}</div> })}
    {steps.length < 20 && <div className="cl-add"><span className="small muted">{t('Add a step:')}</span><div className="chips">{TYPES.map(x => <Btn key={x.id} size="sm" icon={<Plus size={14} />} onClick={() => add(x.id)} data-testid={`cl-add-${x.id}`}>{x.label}</Btn>)}</div></div>}
    <div className="form-grid cl-pays"><Field label="The commission is" required helpId="commission-logic-earned"><select value={logic.earned} onChange={e => onChange({ ...logic, earned: e.target.value })} data-testid="cl-earned"><option value="">{t('Choose…')}</option>{steps.filter(s => s.name && s.unit !== 'percent').map((s, i) => <option key={i} value={s.name}>{s.name}</option>)}</select></Field></div>
    <div className="cl-try" data-testid="cl-try"><h4>{t('Try it with example figures')}</h4>
      {uses.length > 0 && <div className="form-grid">{uses.map(u => <label key={u.name} className="tf"><span>{t(u.name)}{u.unit === 'percent' && !u.name.endsWith('%') ? ' (%)' : u.unit === 'amount' ? ' (AED)' : ''}</span><input inputMode="decimal" value={shown[u.name]} onChange={e => setVals({ ...vals, [u.name]: e.target.value.replace(/,/g, '') })} data-testid={`cl-v-${u.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`} /></label>)}</div>}
      {!!got?.problems.length && !uses.length && <p className="small muted">{t('The result shows here once the step marked in red is corrected.')}</p>}
      {earned !== null && <p className="cl-answer" data-testid="cl-answer">{share === null ? tf('The commission is {amount}.', { amount: aed(earned) }) : tf('The commission is {amount}. {share} of it is paid: {paid}. {held} is held.', { amount: aed(earned), share: unitText(share, 'percent'), paid: aed(n(earned) * share), held: aed(n(earned) * (1 - share)) })}</p>}
      {got?.notes.map(x => <p key={x} className="small muted">{x}.</p>)}
      {about.length > 0 && <details><summary>{t('What these figures mean')}</summary><dl className="cl-about">{about.map(([name, text]) => <div key={name}><dt>{t(name)}</dt><dd>{t(text)}</dd></div>)}</dl></details>}</div>
    {pop && <FigurePop typed={pop.typed} onClose={() => setPop(null)} onSaved={f => { void again(); pop.take(f.name) }} />}
  </div>
}
/** What share is paid, and what happens to the rest: shown under "When it is released". */
export function LogicRelease({ logic, onChange }: { logic: Logic; onChange: (l: Logic) => void }) {
  return <><Field label="The share paid is" required helpId="commission-logic-share"><select value={logic.share ?? ''} onChange={e => onChange({ ...logic, share: e.target.value || null })} data-testid="cl-share"><option value="">{t('Choose…')}</option>{logic.steps.filter(s => s.name && s.unit === 'percent').map((s, i) => <option key={i} value={s.name}>{s.name}</option>)}</select></Field>
    <Field label="What is not paid" helpId="commission-logic-held"><select value={logic.held} onChange={e => onChange({ ...logic, held: e.target.value as Logic['held'] })} data-testid="cl-held"><option value="carry">{t('Held for the next period')}</option><option value="drop">{t('Lost, and never paid')}</option></select></Field></>
}

/** How a period's commission came about, step by step, for the person who is paid it. */
export function LogicSteps({ d }: { d: LogicDetail }) {
  const paid = d.releases.reduce<{ paid: number; left: number }[]>((out, r) => { const had = out.at(-1)?.left ?? n(d.total), now = Math.round(had * n(r.share) * 100) / 100; return [...out, { paid: now, left: Math.round((had - now) * 100) / 100 }] }, [])
  return <div className="cl-why" data-testid="cl-steps">
    <DataTable compact cols={[{ key: 'what', label: 'Figures of the period', wrap: true, card: 'title' }, { key: 'value', label: 'Value', card: 'amount' }]} rows={d.figures.map((f, i) => ({ _id: String(i), what: t(f.name), value: unitText(f.value, f.unit) }))} empty="This rule uses no figures." />
    <DataTable compact cols={[{ key: 'no', label: 'Step', type: 'num' }, { key: 'name', label: 'Name', wrap: true, card: 'title' }, { key: 'text', label: 'How', wrap: true, render: r => <span dir="ltr">{String(r.text)}</span> }, { key: 'value', label: 'Result', card: 'amount' }]} rows={d.steps.map((s, i) => ({ _id: String(i), no: i + 1, name: s.name, text: plain(s.text), value: unitText(s.value, s.unit) }))} />
    {d.share && <><DataTable compact phoneStack cols={[{ key: 'period', label: 'Period' }, ...(d.releases.some(r => r.on) ? [{ key: 'on', label: 'Worked out on', type: 'date' as const }] : []), { key: 'share', label: 'Share paid' }, { key: 'paid', label: 'Paid', type: 'aed', total: true, card: 'amount' }, { key: 'left', label: 'Still held', type: 'aed' }]} rows={d.releases.map((r, i) => ({ _id: r.start, period: periodName(r.start, r.end), on: r.on ?? '', share: unitText(r.share, 'percent'), ...paid[i] }))} empty="Nothing is paid until the period is over." /></>}
    <p className="small muted">{tf('Commission of the whole period: {amount}. It is shared over its sales.', { amount: aed(d.total) })}</p></div>
}
