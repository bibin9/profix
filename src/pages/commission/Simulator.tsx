/* Try a policy before it is activated: on the sales already in the books, or on sample sales typed here. Nothing is saved or booked. */
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { com, periodName, type Choices, type Policy, type PolicyIn, type LogicDetail, type Sample, type SimPolicy, type SimRow } from '../../lib/commission'
import { today } from '../../lib/util'
import { t, tAttr, tf } from '../../lib/i18n'
import { DataTable } from '../../components/DataTable'
import { Btn, Field, Modal } from '../../components/ui'
import { CategorySelect } from '../../components/CategorySelect'
import { ListSelect } from '../../components/ListSelect'
import { aed, BranchSelect, CustomerSelect, ItemSelect, n, Parts, PeriodPick, SalesmanSelect, spanOf } from './parts'
import { LogicSteps } from './LogicBuilder'
import { usesTarget } from './PolicyForm'

const blank = (userId = ''): Sample => ({ date: today(), userId, sales: '', cost: '', quantity: '1', returned: '', paid: '100', item: '', category: '', brand: '', customerId: '', branchId: '' })
/** `draft`: the policy on the form, not saved yet. `ids`: policies already saved, to test or to compare. */
export function Simulator({ draft, ids, policies, choices, onClose }: { draft?: PolicyIn; ids?: string[]; policies: Policy[]; choices: Choices | null; onClose: () => void }) {
  const { serverAct, busy } = useApp()
  const [chosen, setChosen] = useState<string[]>(ids ?? []), [data, setData] = useState<'history' | 'sample'>('history'), [span, setSpan] = useState(spanOf('This month'))
  const [samples, setSamples] = useState<Sample[]>([blank(choices?.salesmen[0]?.id)]), [target, setTarget] = useState(''), [more, setMore] = useState(false)
  const [out, setOut] = useState<{ tested: number; policies: SimPolicy[] } | null>(null), [open, setOpen] = useState<string | null>(null), [row, setRow] = useState<SimRow | null>(null), [who, setWho] = useState<{ title: string; d: LogicDetail } | null>(null)
  const configs = [...(draft ? [draft.config] : []), ...policies.filter(p => chosen.includes(p.id)).map(p => p.config)], needsTarget = data === 'sample' && configs.some(c => usesTarget(c) && c.target?.source === 'targets')
  const count = chosen.length + (draft ? 1 : 0), sampleOk = samples.every(s => s.date && s.userId && n(s.sales) > 0), put = (i: number, x: Partial<Sample>) => { setOut(null); setSamples(samples.map((s, j) => j === i ? { ...s, ...x } : s)) }
  const dates = samples.map(s => s.date).filter(Boolean).sort()
  const run = () => void serverAct(() => com.simulate({ policies: [...(draft ? [{ policy: draft }] : []), ...chosen.map(id => ({ id }))], data, from: data === 'history' ? span.from : `${(dates[0] ?? today()).slice(0, 7)}-01`, to: data === 'history' ? span.to : dates.at(-1) ?? today(),
    ...(needsTarget && target ? { targets: Object.fromEntries([...new Set(samples.map(s => s.userId))].map(u => [u, target])) } : {}), ...(data === 'sample' ? { samples: samples.map(s => ({ ...s, cost: s.cost || '0', quantity: s.quantity || '1', returned: s.returned || '0', paid: s.paid || '0' })) } : {}) })).then(r => { if (r) { setOut(r); setOpen(r.policies.length === 1 ? r.policies[0]!.id : null) } })
  const sel = out?.policies.find(p => p.id === open)
  return <Modal help="sales:commission-policies#Test a policy" entry title="Test the policy" onClose={onClose} testid="cs-pop" actions={<><Btn variant="primary" disabled={busy || !count || (data === 'sample' && !sampleOk) || (data === 'history' && !span.from)} onClick={run} data-testid="cs-run">Work it out</Btn><Btn onClick={onClose}>Close</Btn></>}>
    <p className="small muted">{t('This is only a test. It makes no commission and no accounting entry.')}</p>
    <div className="cm-compare" role="group" aria-label={tAttr('Policies to test')}><span className="field-label">{t('Policies to test, side by side')}</span><div className="chips" data-testid="cs-policies">
      {draft && <span className="chip chip-teal">{draft.name || t('This policy')}</span>}
      {policies.map(p => <label key={p.id} className="check"><input type="checkbox" checked={chosen.includes(p.id)} disabled={!chosen.includes(p.id) && count >= 6} onChange={e => { setOut(null); setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter(x => x !== p.id)) }} data-testid={`cs-p-${p.code}`} /> {p.name}</label>)}</div></div>
    <div className="seg" role="tablist" aria-label={tAttr('What to test on')}>{([['history', 'Past sales'], ['sample', 'Sample sales']] as const).map(([id, label]) => <button key={id} role="tab" type="button" aria-selected={data === id} className={data === id ? 'on' : ''} onClick={() => { setData(id); setOut(null) }} data-testid={`cs-${id}`}>{t(label)}</button>)}</div>
    {data === 'history' ? <div className="cm-bar"><PeriodPick span={span} onChange={s => { setSpan(s); setOut(null) }} testid="cs-period" /></div> : <div data-testid="cs-samples">
      {samples.map((s, i) => <div key={i} className="cm-sample"><div className="form-grid">
        <Field label="Salesman" required><SalesmanSelect value={s.userId} onChange={userId => put(i, { userId })} list={choices?.everyone ?? []} testid={`cs-user-${i}`} /></Field>
        <Field label="Sales before VAT" required helpId="commission-sample-sales"><input inputMode="decimal" value={s.sales} onChange={e => put(i, { sales: e.target.value })} data-testid={`cs-sales-${i}`} /></Field>
        <Field label="Cost of the goods" helpId="commission-sample-cost"><input inputMode="decimal" value={s.cost} onChange={e => put(i, { cost: e.target.value })} data-testid={`cs-cost-${i}`} /></Field>
        <Field label="Quantity"><input inputMode="decimal" value={s.quantity} onChange={e => put(i, { quantity: e.target.value })} data-testid={`cs-qty-${i}`} /></Field>
        <Field label="Paid by the customer (%)" helpId="commission-sample-paid"><input inputMode="decimal" value={s.paid} onChange={e => put(i, { paid: e.target.value })} data-testid={`cs-paid-${i}`} /></Field>
        <Field label="Returned, before VAT" helpId="commission-sample-returned"><input inputMode="decimal" value={s.returned} onChange={e => put(i, { returned: e.target.value })} data-testid={`cs-returned-${i}`} /></Field>
        {more && <><Field label="Invoice date"><input type="date" value={s.date} onChange={e => put(i, { date: e.target.value })} data-testid={`cs-date-${i}`} /></Field><Field label="Item"><ItemSelect value={s.item} onChange={item => put(i, { item })} testid={`cs-item-${i}`} blank="Any" /></Field>
          <Field label="Category"><CategorySelect value={s.category} onChange={category => put(i, { category })} blank="Any" testid={`cs-cat-${i}`} /></Field><Field label="Brand"><ListSelect list="brand" value={s.brand} onChange={brand => put(i, { brand })} blank="Any" testid={`cs-brand-${i}`} /></Field>
          <Field label="Customer"><CustomerSelect value={s.customerId} onChange={customerId => put(i, { customerId })} testid={`cs-cust-${i}`} blank="Any" /></Field><Field label="Branch"><BranchSelect value={s.branchId} onChange={branchId => put(i, { branchId })} list={choices?.branches ?? []} testid={`cs-branch-${i}`} blank="Any" /></Field></>}</div>
        {samples.length > 1 && <Btn size="sm" icon={<Trash2 size={14} />} onClick={() => { setOut(null); setSamples(samples.filter((_, j) => j !== i)) }}>Remove</Btn>}</div>)}
      <div className="cm-bar"><Btn size="sm" icon={<Plus size={14} />} disabled={samples.length >= 50} onClick={() => { setOut(null); setSamples([...samples, blank(samples.at(-1)?.userId)]) }} data-testid="cs-add">Add a sale</Btn><Btn size="sm" onClick={() => setMore(!more)} data-testid="cs-more">{more ? 'Fewer details' : 'Item, customer and branch'}</Btn></div>
      {needsTarget && <Field label="Target to test with" helpId="commission-sample-target"><input inputMode="decimal" value={target} onChange={e => { setOut(null); setTarget(e.target.value) }} data-testid="cs-target" /></Field>}</div>}
    {out && <div data-testid="cs-result"><h4>{t('Estimated commission')}</h4><DataTable compact cols={[{ key: 'name', label: 'Policy', wrap: true }, { key: 'sales', label: 'Documents', type: 'num' }, { key: 'total', label: 'Commission', type: 'aed' }, { key: 'released', label: 'Released so far', type: 'aed' },
      ...(out.policies.length > 1 ? [{ key: 'act', label: '', noSort: true, noCsv: true, render: (r: { _id?: unknown }) => <button type="button" className="link small" onClick={() => setOpen(open === r._id ? null : String(r._id))} data-testid={`cs-open-${r._id}`}>{t(open === r._id ? 'Hide' : 'Details')}</button> }] : [])]}
      rows={out.policies.map(p => ({ _id: p.id, name: p.name || t('This policy'), sales: p.sales, total: n(p.total), released: n(p.released) }))} />
      {sel && <><h4>{t('By salesman')}</h4><DataTable compact cols={[{ key: 'name', label: 'Salesman' }, { key: 'period', label: 'Period' }, { key: 'sales', label: 'Sales', type: 'aed', total: true }, { key: 'profit', label: 'Gross profit', type: 'aed', total: true }, { key: 'collected', label: 'Collected', type: 'aed', total: true }, ...(sel.people.some(p => p.target) ? [{ key: 'target', label: 'Target', type: 'num' as const }, { key: 'achieved', label: 'Reached', type: 'pct' as const }] : []), { key: 'commission', label: 'Commission', type: 'aed', total: true }, { key: 'note', label: 'Note', wrap: true }]}
        rows={sel.people.map((p, i) => ({ _id: String(i), name: p.name, period: periodName(p.start, p.end), sales: n(p.sales), profit: n(p.profit), collected: n(p.collected), target: p.target === null ? null : n(p.target), achieved: p.achieved === null ? null : n(p.achieved) / 100, commission: n(p.commission), note: p.notes.join('. '), _d: p.logic }))} {...(sel.people.some(p => p.logic) ? { onRowClick: r => r._d && setWho({ title: `${String(r.name)} · ${String(r.period)}`, d: r._d as LogicDetail }), rowName: r => String(r.name) } : {})} empty="Nothing in this period earns commission on this policy." />
        <h4>{t('Sale by sale')}</h4><div data-testid="cs-rows"><DataTable compact cols={[{ key: 'no', label: 'Document', card: 'title' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'who', label: 'Salesman' }, { key: 'customer', label: 'Customer', wrap: true, noProfile: true, card: 'party' }, { key: 'sales', label: 'Sales', type: 'aed', total: true }, { key: 'total', label: 'Commission', type: 'aed', total: true, card: 'amount' }, { key: 'released', label: 'Released', type: 'aed', total: true }]}
          rows={sel.rows.map(r => ({ _id: r.key, _r: r, no: r.docNo, date: r.date, who: r.salesman, customer: r.customer, sales: n(r.sales), total: n(r.calculated), released: n(r.released) }))} onRowClick={r => setRow(r._r as SimRow)} rowName={r => String(r.no)} empty="No sale earns commission on this policy." /></div>
        {sel.skipped.length > 0 && <details data-testid="cs-skipped"><summary>{tf('{n} sales earn nothing, and why', { n: sel.skipped.length })}</summary><DataTable compact cols={[{ key: 'no', label: 'Document' }, { key: 'who', label: 'Salesman' }, { key: 'why', label: 'Why', wrap: true }]} rows={sel.skipped.map((s, i) => ({ _id: String(i), no: s.no, who: s.salesman, why: s.why }))} /></details>}</>}</div>}
    {row && <Modal entry title={`${row.docNo} · ${row.salesman}`} onClose={() => setRow(null)} testid="cs-row" actions={<Btn onClick={() => setRow(null)}>Close</Btn>}><p>{tf('Sales {sales}, gross profit {profit}, collected {collected}.', { sales: aed(row.sales), profit: aed(row.profit), collected: aed(row.collected) })}</p><Parts parts={row.parts} lines={row.lines} total={row.calculated} released={row.released} paidPct={row.paidPct} />{row.logic && <LogicSteps d={row.logic} />}</Modal>}
    {who && <Modal entry title={who.title} onClose={() => setWho(null)} testid="cs-who" actions={<Btn onClick={() => setWho(null)}>Close</Btn>}><LogicSteps d={who.d} /></Modal>}
  </Modal>
}
