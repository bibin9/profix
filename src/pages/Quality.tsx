import { useReading } from '../lib/useReading'
import { t as tx, tfParts, tf } from '../lib/i18n'
import { t, tAttr } from '../lib/i18n'
import { CustomDates } from '../components/CustomDates'
import { ItemFacts } from '../components/ItemFacts'
import { useDraftsFrom } from '../drawers/PostingDraft'
import { useEffect, useMemo, useState } from 'react'
import { ItemOptions } from '../components/LazyOptions'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { ClipboardCheck, AlertTriangle, CheckCircle2, Clock, Award, Truck, ShieldCheck, Tag } from 'lucide-react'
import { useApp } from '../lib/store'
import { ServerScorecardsPage } from './ServerProcurement'
import { DISPOSITIONS, awaitingInspection, closeNcr, disposeNcr, recordInspection, sampleSize, scorecards, templateFor, templates, SCORE_WEIGHTS, type Disposition, type InspectionType } from '../lib/quality'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Field, Badge } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { addDays, fmtAED, fmtDate, today } from '../lib/util'
import { qualityOnServer, inspectOnServer, decideNcrOnServer, closeNcrOnServer, type SQcWaiting, type SInspection, type SNcr, type SQcTemplate } from '../lib/server'

const sup = (d: { suppliers: { id: string; name: string }[] }, id?: string) => d.suppliers.find(s => s.id === id)?.name ?? ''

export function QualityPage() {
  const { server } = useApp()
  return server ? <ServerQualityPage /> : <DemoQualityPage />
}

function DemoQualityPage() {
  const { idx, act, user, busy, can } = useApp()
  const d = idx.data
  const wait = awaitingInspection(d)
  const ins = [...(d.inspections ?? [])].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const ncrs = [...(d.ncrs ?? [])].sort((a, b) => (a.status === 'Closed' ? 1 : 0) - (b.status === 'Closed' ? 1 : 0) || b.date.localeCompare(a.date))
  const canPost = can('inventory', 'post')
  const [type, setType] = useState<InspectionType>('Incoming')
  const [pick, setPick] = useState('')
  const [out, setOut] = useState({ sku: d.items[0]?.sku ?? '', qty: '', ref: '' })
  const [vals, setVals] = useState<Record<string, string | boolean>>({})
  const [rej, setRej] = useState('0')
  const [note, setNote] = useState('')
  const [dec, setDec] = useState<{ id: string; disposition: Disposition; rootCause: string; action: string } | null>(null)
  const [ver, setVer] = useState<{ id: string; text: string } | null>(null)
  const w = wait.find(x => x.key === pick)
  const sku = type === 'Incoming' ? w?.sku ?? '' : out.sku
  const lot = type === 'Incoming' ? w?.qty ?? 0 : Number(out.qty) || 0
  const tpl = sku ? templateFor(d, sku) : null
  const open = ncrs.filter(n => n.status !== 'Closed')
  const month = ins.filter(i => i.date >= addDays(today(), -30))
  const passRate = month.length ? 1 - month.reduce((s, i) => s + i.rejectedQty, 0) / Math.max(1, month.reduce((s, i) => s + i.lotQty, 0)) : 1

  const save = () => {
    if (!tpl) return
    const readings: Record<string, number | boolean | null> = {}
    for (const p of tpl.params) { const v = vals[p.name]; readings[p.name] = p.kind === 'check' ? v === true : v === undefined || v === '' ? null : Number(v) }
    const ok = act(dd => recordInspection(dd, { type, sku, lotQty: lot, ...(w && type === 'Incoming' ? { poId: w.poId, receiptNo: w.receiptNo, wh: w.wh } : { refNo: out.ref }), readings, rejectedQty: Number(rej) || 0, note }, user.id), Number(rej) > 0 ? 'Inspection saved: a non-conformance report is open for the rejected units.' : 'Inspection saved: lot accepted.')
    if (ok) { setPick(''); setVals({}); setRej('0'); setNote(''); setOut({ ...out, qty: '', ref: '' }) }
  }

  return (
    <div>
      <PageHeader title="Quality Inspections" subtitle={<span className="muted">{tx('Check goods against the template for their category. A sample is drawn from the lot size; rejected units open a non-conformance report with a decision and a fix.')}</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Clock size={18} />} label="Waiting for inspection" value={String(wait.length)} sub="receipts of the last two weeks" testid="qc-waiting" />
        <Kpi icon={<CheckCircle2 size={18} />} label="Pass rate, 30 days" value={`${(passRate * 100).toFixed(1)}%`} sub={`${month.length} inspections`} />
        <Kpi icon={<AlertTriangle size={18} />} label="Open non-conformances" value={String(open.length)} sub={`${open.filter(n => n.due < today()).length} past due`} testid="qc-open" />
        <Kpi icon={<ClipboardCheck size={18} />} label="Templates" value={String(templates(d).length)} sub="by item category" />
      </div>

      {canPost && <Section title="Inspect">
        <div className="form-grid" data-testid="qc-form">
          <Field label="Type"><select value={type} onChange={e => { setType(e.target.value as InspectionType); setVals({}) }} data-testid="qc-type"><option value="Incoming">{tx('Incoming')}</option><option value="Outgoing">{tx('Outgoing')}</option><option value="In-process">{tx('In-process')}</option></select></Field>
          {type === 'Incoming'
            ? <Field label="Goods receipt"><WrapSelect value={pick} onChange={e => { setPick(e.target.value); setVals({}) }} data-testid="qc-receipt" data-long-name=""><option value="">{tx('Choose a receipt…')}</option>{wait.map(x => <option key={x.key} value={x.key}>{x.receiptNo} · {x.sku} × {x.qty} · {sup(d, x.supplierId)}</option>)}</WrapSelect></Field>
            : <><Field label="Item"><MasterSelect kind="item" newOnServer value={out.sku} onChange={v => { setOut({ ...out, sku: v }); setVals({}) }}><ItemOptions items={d.items} value={out.sku} /></MasterSelect>{out.sku && <ItemFacts sku={out.sku} />}</Field>
              <Field label="Lot quantity"><input value={out.qty} onChange={e => setOut({ ...out, qty: e.target.value })} inputMode="numeric" /></Field>
              <Field label="Reference"><input value={out.ref} onChange={e => setOut({ ...out, ref: e.target.value })} placeholder={type === 'Outgoing' ? 'e.g. SO or delivery no.' : 'e.g. work order no.'} /></Field></>}
        </div>
        {tpl && lot > 0 && <>
          <p className="small muted">{tfParts('{name} · lot {lot}, check a sample of {lot2}', { name: tpl.name, lot, lot2: <b key="lot2" data-testid="qc-sample">{sampleSize(lot)}</b> })}</p>
          <div className="form-grid">
            {tpl.params.map(p => p.kind === 'check'
              ? <Field key={p.name} label={p.name} helpId={`qc:${p.name}`} help={`A check from the inspection template. Tick it only if the sample passes ${p.name.toLowerCase()}.`}><label className="check"><input type="checkbox" checked={vals[p.name] === true} onChange={e => setVals({ ...vals, [p.name]: e.target.checked })} data-testid={`qc-p-${p.name}`} /> {tx('Passed')}</label></Field>
              : <Field key={p.name} label={p.name} helpId={`qc:${p.name}`} help={`A measurement from the inspection template. Type what you measured on the sample${p.unit ? ` in ${p.unit}` : ''}${p.min !== undefined || p.max !== undefined ? `; it passes between ${p.min ?? 'any'} and ${p.max ?? 'any'}` : ''}.`} hint={[p.min !== undefined && `min ${p.min}`, p.max !== undefined && `max ${p.max}`, p.unit].filter(Boolean).join(' · ')}><input value={String(vals[p.name] ?? '')} onChange={e => setVals({ ...vals, [p.name]: e.target.value })} inputMode="decimal" data-testid={`qc-p-${p.name}`} /></Field>)}
            <Field label="Rejected units"><input value={rej} onChange={e => setRej(e.target.value)} inputMode="numeric" data-testid="qc-rejected" /></Field>
            <Field label="Note"><input value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('What you found')} data-testid="qc-note" /></Field>
          </div>
          <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={save} data-testid="qc-save">Save inspection</Btn></div>
        </>}
      </Section>}

      <Section title="Non-conformance reports">
        {dec && <div className="inline-form" data-testid="ncr-decide">
          <select value={dec.disposition} onChange={e => setDec({ ...dec, disposition: e.target.value as Disposition })} aria-label={tAttr('Disposition')} data-testid="ncr-disposition">{DISPOSITIONS.map(x => <option key={x}>{x}</option>)}</select>
          <input value={dec.rootCause} onChange={e => setDec({ ...dec, rootCause: e.target.value })} placeholder={tAttr('Root cause')} aria-label={tAttr('Root cause')} data-testid="ncr-cause" />
          <input value={dec.action} onChange={e => setDec({ ...dec, action: e.target.value })} placeholder={tAttr('Corrective action')} aria-label={tAttr('Corrective action')} data-testid="ncr-action" />
          <Btn variant="primary" disabled={busy} onClick={() => { if (act(dd => disposeNcr(dd, dec.id, dec, user.id), dec.disposition === 'Return to supplier' ? 'Decision saved: purchase return and debit note raised.' : dec.disposition === 'Scrap' ? 'Decision saved: stock written off.' : 'Decision saved.')) setDec(null) }} data-testid="ncr-save">Save decision</Btn>
          <Btn onClick={() => setDec(null)}>Cancel</Btn>
        </div>}
        {ver && <div className="inline-form" data-testid="ncr-verify">
          <input value={ver.text} onChange={e => setVer({ ...ver, text: e.target.value })} placeholder={tAttr('How you checked the fix worked')} aria-label={tAttr('Verification')} data-testid="ncr-verification" />
          <Btn variant="primary" disabled={busy} onClick={() => { if (act(dd => closeNcr(dd, ver.id, ver.text, user.id), 'Non-conformance closed.')) setVer(null) }} data-testid="ncr-close-save">Close report</Btn>
          <Btn onClick={() => setVer(null)}>Cancel</Btn>
        </div>}
        <div data-testid="ncr-list"><DataTable compact cols={[
          { key: 'no', label: 'NCR' },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => !canPost ? null : r.status === 'Open' ? <button className="link small" onClick={() => { setVer(null); setDec({ id: String(r._id), disposition: r.supplierId ? 'Return to supplier' : 'Scrap', rootCause: '', action: '' }) }} data-testid={`ncr-decide-${r.no}`}>{tx('Decide')}</button> : r.status === 'Action taken' ? <button className="link small" onClick={() => { setDec(null); setVer({ id: String(r._id), text: '' }) }} data-testid={`ncr-close-${r.no}`}>{tx('Close')}</button> : null },
          { key: 'date', label: 'Raised', type: 'date' }, { key: 'sku', label: 'Item' }, { key: 'qty', label: 'Units', type: 'qty' }, { key: 'sup', label: 'Supplier' },
          { key: 'problem', label: 'Problem' },
          { key: 'severity', label: 'Severity', render: r => <Badge tone={r.severity === 'Minor' ? 'amber' : 'red'}>{String(r.severity)}</Badge> },
          { key: 'decision', label: 'Decision' },
          { key: 'status', label: 'Status', render: r => <Badge tone={r.status === 'Closed' ? 'green' : r.status === 'Open' ? (String(r.due) < today() ? 'red' : 'amber') : 'blue'}>{String(r.status)}</Badge> },
        ]} rows={ncrs.map(n => ({ _id: n.id, no: n.no, date: n.date, sku: n.sku, qty: n.qty, sup: sup(d, n.supplierId), supplierId: n.supplierId ?? '', problem: n.problem, severity: n.severity, due: n.due, decision: n.disposition ? `${n.disposition}${n.docNo ? ` · ${n.docNo}` : ''}` : `Due ${fmtDate(n.due)}`, status: n.status }))} empty="No non-conformances." /></div>
      </Section>

      <Section title="Inspections">
        <div data-testid="qc-list"><DataTable compact cols={[
          { key: 'no', label: 'Inspection' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type' }, { key: 'ref', label: 'Reference' }, { key: 'sku', label: 'Item' }, { key: 'sup', label: 'Supplier' },
          { key: 'lot', label: 'Lot', type: 'qty' }, { key: 'sample', label: 'Sample', type: 'qty' }, { key: 'rej', label: 'Rejected', type: 'qty' }, { key: 'failed', label: 'Failed checks' },
          { key: 'result', label: 'Result', render: r => <Badge tone={r.result === 'Accepted' ? 'green' : r.result === 'Rejected' ? 'red' : 'amber'}>{String(r.result)}</Badge> },
        ]} rows={ins.map(i => ({ _id: i.id, no: i.no, date: i.date, type: i.type, ref: i.refNo, sku: i.sku, sup: sup(d, i.supplierId), lot: i.lotQty, sample: i.sample, rej: i.rejectedQty, failed: i.readings.filter(r => !r.ok).map(r => r.param).join(', '), result: i.result }))} empty="No inspections yet." /></div>
      </Section>
    </div>
  )
}

export function ScorecardsPage() { const { server } = useApp(); return server ? <ServerScorecardsPage /> : <DemoScorecardsPage /> }
function DemoScorecardsPage() {
  const { idx } = useApp()
  const d = idx.data
  const [days, setDays] = useState(365), [own, setOwn] = useState<{ from: string; to: string }>()
  const sc = useMemo(() => own ? scorecards(d, own.from, own.to) : scorecards(d, addDays(today(), -days)), [d, days, own])
  const W = SCORE_WEIGHTS
  const avg = (k: 'onTime' | 'fill') => sc.length ? sc.reduce((s, x) => s + x[k], 0) / sc.length : 0
  return (
    <div>
      <PageHeader title="Supplier Scorecards" subtitle={<span className="muted">{tf('Each supplier scored out of 100: on time {onTime}, quality {quality}, quantity filled {fill}, price against standard cost {price}. A supplier with no inspections yet is scored on the rest.', { onTime: W.onTime, quality: W.quality, fill: W.fill, price: W.price })}</span>}
        actions={<><select value={own ? 'custom' : days} onChange={e => { if (e.target.value === 'custom') setOwn({ from: addDays(today(), -days), to: today() }); else { setOwn(undefined); setDays(Number(e.target.value)) } }} aria-label={tAttr('Period')} data-testid="sc-period"><option value={90}>{tx('Last 90 days')}</option><option value={180}>{tx('Last 6 months')}</option><option value={365}>{tx('Last 12 months')}</option><option value="custom">{t('Custom dates')}</option></select>{own && <CustomDates from={own.from} to={own.to} onChange={(from, to) => setOwn({ from, to })} testid="sc-custom" />}</>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Award size={18} />} label="Grade A suppliers" value={`${sc.filter(s => s.grade === 'A').length} of ${sc.length}`} sub="score 85 or more" />
        <Kpi icon={<Truck size={18} />} label="On time" value={`${(avg('onTime') * 100).toFixed(0)}%`} sub="receipts on or before the expected date" />
        <Kpi icon={<ShieldCheck size={18} />} label="Open supplier NCRs" value={String((d.ncrs ?? []).filter(n => n.supplierId && n.status !== 'Closed').length)} sub="quality problems to resolve" />
        <Kpi icon={<Tag size={18} />} label="Spend scored" value={fmtAED(sc.reduce((s, x) => s + x.spend, 0))} sub={`${sc.reduce((s, x) => s + x.pos, 0)} purchase orders`} />
      </div>
      <Section title="Scorecard">
        <div data-testid="sc-table"><DataTable tools cols={[
          { key: 'name', label: 'Supplier' }, { key: 'pos', label: 'POs', type: 'num' }, { key: 'spend', label: 'Spend', type: 'aed' },
          { key: 'onTime', label: 'On time', type: 'pct' }, { key: 'quality', label: 'Quality', render: r => r.quality === null ? <span className="muted small">{tx('Not inspected')}</span> : `${(Number(r.quality) * 100).toFixed(1)}%`, value: r => r.quality === null ? -1 : Number(r.quality) },
          { key: 'fill', label: 'Filled', type: 'pct' }, { key: 'priceVar', label: 'Price vs standard', type: 'pct' }, { key: 'ncrs', label: 'NCRs', type: 'num' }, { key: 'returns', label: 'Returns', type: 'num' },
          { key: 'score', label: 'Score', type: 'num' },
          { key: 'grade', label: 'Grade', render: r => <Badge tone={r.grade === 'A' ? 'green' : r.grade === 'B' ? 'blue' : r.grade === 'C' ? 'amber' : 'red'}>{String(r.grade)}</Badge> },
        ]} rows={sc.map(s => ({ _id: s.supplierId, ...s }))} empty="No purchase orders in this period." /></div>
        <p className="small muted">{tx('Use it when awarding supplier quotes: a lower price from a grade C supplier often costs more once late deliveries and rejects are counted.')}</p>
      </Section>
    </div>
  )
}

/** The same screen on the server: what waits for inspection, the inspections and the NCRs are the server's, and each
    NCR shows only the step that comes next (decide, then close). */
function ServerQualityPage() {
  const { idx, busy, serverAct, branchesAllowed, openDrawer } = useApp()
  const d = idx.data
  const [q, setQ] = useState<{ templates: SQcTemplate[]; waiting: SQcWaiting[]; inspections: SInspection[]; ncrs: SNcr[]; canInspect: boolean } | null>(null)
  useReading(q === null)
  useEffect(() => { qualityOnServer().then(setQ, () => setQ({ templates: [], waiting: [], inspections: [], ncrs: [], canInspect: false })) }, [idx.data])
  const whs = d.warehouses.filter(w => branchesAllowed === 'all' || branchesAllowed.includes(w.branchId))
  const [type, setType] = useState<InspectionType>('Incoming')
  const [pick, setPick] = useState('')
  const [out, setOut] = useState({ sku: d.items[0]?.sku ?? '', qty: '', ref: '', wh: whs[0]?.id ?? '' })
  const [vals, setVals] = useState<Record<string, string | boolean>>({})
  const [rej, setRej] = useState('0')
  const [note, setNote] = useState('')
  const [dec, setDec] = useState<{ id: string; disposition: Disposition; rootCause: string; action: string } | null>(null)
  const [ver, setVer] = useState<{ id: string; text: string } | null>(null)
  const wait = q?.waiting ?? [], ins = q?.inspections ?? [], ncrs = q?.ncrs ?? []
  const key = (x: SQcWaiting) => `${x.receiptId}|${x.sku}`
  const w = wait.find(x => key(x) === pick)
  const sku = type === 'Incoming' ? w?.sku ?? '' : out.sku
  const lot = type === 'Incoming' ? Number(w?.qty ?? 0) : Number(out.qty) || 0
  const cat = d.items.find(i => i.sku === sku)?.category ?? ''
  const tpl = sku && q ? q.templates.find(t => t.category === cat) ?? q.templates.find(t => !t.category) ?? null : null
  const open = ncrs.filter(n => n.status !== 'Closed')
  const month = ins.filter(i => i.date >= addDays(today(), -30))
  const passRate = month.length ? 1 - month.reduce((s, i) => s + Number(i.rejectedQty), 0) / Math.max(1, month.reduce((s, i) => s + Number(i.lotQty), 0)) : 1
  const whName = (id: string) => d.warehouses.find(x => x.id === id)?.name ?? id

  const save = () => {
    if (!tpl) return
    const readings: Record<string, number | boolean | null> = {}
    for (const p of tpl.params) { const v = vals[p.name]; readings[p.name] = p.kind === 'check' ? v === true : v === undefined || v === '' ? null : Number(v) }
    const r = Number(rej) || 0
    void serverAct(() => inspectOnServer({ type, sku, readings, rejectedQty: r, note, ...(type === 'Incoming' ? { receiptId: w?.receiptId } : { wh: out.wh, lotQty: lot, refNo: out.ref }) }),
      x => x.ncrNo ? `Inspection ${x.docNo} saved: ${x.ncrNo} is open for the rejected units.` : `Inspection ${x.docNo} saved: lot accepted.`)
      .then(x => { if (x) { setPick(''); setVals({}); setRej('0'); setNote(''); setOut({ ...out, qty: '', ref: '' }) } })
  }
  // Workflow Studio 1B: goods to scrap kept as a draft that waits for approval: the report opens that draft instead of Decide
  const waits = useDraftsFrom(ncrs.map(n => n.id))
  useEffect(() => { const h = () => setDec(null); window.addEventListener('profix-held', h); return () => window.removeEventListener('profix-held', h) }, [])
  const decide = () => { if (dec) void serverAct(() => decideNcrOnServer(dec.id, dec), x => x.outDocNo ? `Decision saved: ${x.outDocNo} raised.` : 'Decision saved.').then(x => { if (x) setDec(null) }) }
  const close = () => { if (ver) void serverAct(() => closeNcrOnServer(ver.id, ver.text), 'Non-conformance closed.').then(x => { if (x) setVer(null) }) }

  return (
    <div>
      <PageHeader title="Quality Inspections" subtitle={<span className="muted">{tx('Check goods against the template for their category. A sample is drawn from the lot size; rejected units open a non-conformance report with a decision and a fix.')}</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Clock size={18} />} label="Waiting for inspection" value={String(wait.length)} sub="receipts of the last two weeks" testid="qc-waiting" />
        <Kpi icon={<CheckCircle2 size={18} />} label="Pass rate, 30 days" value={`${(passRate * 100).toFixed(1)}%`} sub={`${month.length} inspections`} />
        <Kpi icon={<AlertTriangle size={18} />} label="Open non-conformances" value={String(open.length)} sub={`${open.filter(n => n.due < today()).length} past due`} testid="qc-open" />
        <Kpi icon={<ClipboardCheck size={18} />} label="Templates" value={String(q?.templates.length ?? 0)} sub="by item category" />
      </div>

      {q?.canInspect && <Section title="Inspect">
        <div className="form-grid" data-testid="qc-form">
          <Field label="Type"><select value={type} onChange={e => { setType(e.target.value as InspectionType); setVals({}) }} data-testid="qc-type"><option value="Incoming">{tx('Incoming')}</option><option value="Outgoing">{tx('Outgoing')}</option><option value="In-process">{tx('In-process')}</option></select></Field>
          {type === 'Incoming'
            ? <Field label="Goods receipt"><WrapSelect value={pick} onChange={e => { setPick(e.target.value); setVals({}) }} data-testid="qc-receipt" data-long-name=""><option value="">{tx('Choose a receipt…')}</option>{wait.map(x => <option key={key(x)} value={key(x)}>{x.receiptNo} · {x.sku} × {Number(x.qty)} · {x.supplier}</option>)}</WrapSelect></Field>
            : <><Field label="Item"><MasterSelect kind="item" newOnServer value={out.sku} onChange={v => { setOut({ ...out, sku: v }); setVals({}) }}><ItemOptions items={d.items} value={out.sku} /></MasterSelect>{out.sku && <ItemFacts sku={out.sku} />}</Field>
              <Field label="Warehouse"><select value={out.wh} onChange={e => setOut({ ...out, wh: e.target.value })} data-testid="qc-wh">{whs.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
              <Field label="Lot quantity"><input value={out.qty} onChange={e => setOut({ ...out, qty: e.target.value })} inputMode="numeric" data-testid="qc-lot" /></Field>
              <Field label="Reference"><input value={out.ref} onChange={e => setOut({ ...out, ref: e.target.value })} placeholder={type === 'Outgoing' ? 'e.g. SO or delivery no.' : 'e.g. work order no.'} /></Field></>}
        </div>
        {tpl && lot > 0 && <>
          <p className="small muted">{tfParts('{name} · lot {lot}, check a sample of {lot2}', { name: tpl.name, lot, lot2: <b key="lot2" data-testid="qc-sample">{sampleSize(lot)}</b> })}</p>
          <div className="form-grid">
            {tpl.params.map(p => p.kind === 'check'
              ? <Field key={p.name} label={p.name} helpId={`qc:${p.name}`} help={`A check from the inspection template. Tick it only if the sample passes ${p.name.toLowerCase()}.`}><label className="check"><input type="checkbox" checked={vals[p.name] === true} onChange={e => setVals({ ...vals, [p.name]: e.target.checked })} data-testid={`qc-p-${p.name}`} /> {tx('Passed')}</label></Field>
              : <Field key={p.name} label={p.name} helpId={`qc:${p.name}`} help={`A measurement from the inspection template. Type what you measured on the sample${p.unit ? ` in ${p.unit}` : ''}${p.min !== undefined || p.max !== undefined ? `; it passes between ${p.min ?? 'any'} and ${p.max ?? 'any'}` : ''}.`} hint={[p.min !== undefined && `min ${p.min}`, p.max !== undefined && `max ${p.max}`, p.unit].filter(Boolean).join(' · ')}><input value={String(vals[p.name] ?? '')} onChange={e => setVals({ ...vals, [p.name]: e.target.value })} inputMode="decimal" data-testid={`qc-p-${p.name}`} /></Field>)}
            <Field label="Rejected units"><input value={rej} onChange={e => setRej(e.target.value)} inputMode="numeric" data-testid="qc-rejected" /></Field>
            <Field label="Note"><input value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('What you found')} data-testid="qc-note" /></Field>
          </div>
          <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={save} data-testid="qc-save">Save inspection</Btn></div>
        </>}
      </Section>}

      <Section title="Non-conformance reports">
        {dec && <div className="inline-form" data-testid="ncr-decide">
          <select value={dec.disposition} onChange={e => setDec({ ...dec, disposition: e.target.value as Disposition })} aria-label={tAttr('Disposition')} data-testid="ncr-disposition">{DISPOSITIONS.filter(x => x !== 'Return to supplier' || ncrs.find(n => n.id === dec.id)?.supplierId).map(x => <option key={x}>{x}</option>)}</select>
          <input value={dec.rootCause} onChange={e => setDec({ ...dec, rootCause: e.target.value })} placeholder={tAttr('Root cause')} aria-label={tAttr('Root cause')} data-testid="ncr-cause" />
          <input value={dec.action} onChange={e => setDec({ ...dec, action: e.target.value })} placeholder={tAttr('Corrective action')} aria-label={tAttr('Corrective action')} data-testid="ncr-action" />
          <Btn variant="primary" disabled={busy} onClick={decide} data-testid="ncr-save">Save decision</Btn>
          <Btn onClick={() => setDec(null)}>Cancel</Btn>
        </div>}
        {ver && <div className="inline-form" data-testid="ncr-verify">
          <input value={ver.text} onChange={e => setVer({ ...ver, text: e.target.value })} placeholder={tAttr('How you checked the fix worked')} aria-label={tAttr('Verification')} data-testid="ncr-verification" />
          <Btn variant="primary" disabled={busy} onClick={close} data-testid="ncr-close-save">Close report</Btn>
          <Btn onClick={() => setVer(null)}>Cancel</Btn>
        </div>}
        <div data-testid="ncr-list"><DataTable compact cols={[
          { key: 'no', label: 'NCR' },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => { const n = ncrs.find(x => x.id === r._id); const w = waits.find(x => x.sourceIds?.includes(String(r._id))); if (w) return <button className="link small" onClick={() => openDrawer({ kind: 'posting-draft', id: w.id })} data-testid={`ncr-draft-${r.no}`}>{w.draftNo}</button>; return n?.actions.includes('decide') ? <button className="link small" onClick={() => { setVer(null); setDec({ id: n.id, disposition: n.supplierId ? 'Return to supplier' : 'Scrap', rootCause: '', action: '' }) }} data-testid={`ncr-decide-${r.no}`}>{tx('Decide')}</button> : n?.actions.includes('close') ? <button className="link small" onClick={() => { setDec(null); setVer({ id: n.id, text: '' }) }} data-testid={`ncr-close-${r.no}`}>{tx('Close')}</button> : null } },
          { key: 'date', label: 'Raised', type: 'date' }, { key: 'sku', label: 'Item' }, { key: 'qty', label: 'Units', type: 'qty' }, { key: 'sup', label: 'Supplier' }, { key: 'wh', label: 'Warehouse' },
          { key: 'problem', label: 'Problem' },
          { key: 'severity', label: 'Severity', render: r => <Badge tone={r.severity === 'Minor' ? 'amber' : 'red'}>{String(r.severity)}</Badge> },
          { key: 'decision', label: 'Decision' },
          { key: 'status', label: 'Status', render: r => <Badge tone={r.status === 'Closed' ? 'green' : r.status === 'Open' ? (String(r.due) < today() ? 'red' : 'amber') : 'blue'}>{String(r.status)}</Badge> },
        ]} rows={ncrs.map(n => ({ _id: n.id, no: n.docNo, date: n.date, sku: n.sku, qty: Number(n.qty), sup: n.supplier ?? '', wh: whName(n.wh), problem: n.problem, severity: n.severity, due: n.due, decision: n.disposition ? `${n.disposition}${n.outDocNo ? ` · ${n.outDocNo}` : ''}` : `Due ${fmtDate(n.due)}`, status: n.status }))} empty="No non-conformances." /></div>
      </Section>

      <Section title="Inspections">
        <div data-testid="qc-list"><DataTable compact cols={[
          { key: 'no', label: 'Inspection' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type' }, { key: 'ref', label: 'Reference' }, { key: 'sku', label: 'Item' }, { key: 'sup', label: 'Supplier' },
          { key: 'lot', label: 'Lot', type: 'qty' }, { key: 'sample', label: 'Sample', type: 'qty' }, { key: 'rej', label: 'Rejected', type: 'qty' }, { key: 'failed', label: 'Failed checks' },
          { key: 'result', label: 'Result', render: r => <Badge tone={r.result === 'Accepted' ? 'green' : r.result === 'Rejected' ? 'red' : 'amber'}>{String(r.result)}</Badge> },
        ]} rows={ins.map(i => ({ _id: i.id, no: i.docNo, date: i.date, type: i.type, ref: i.refNo, sku: i.sku, sup: i.supplier ?? '', lot: Number(i.lotQty), sample: i.sample, rej: Number(i.rejectedQty), failed: i.readings.filter(r => !r.ok).map(r => r.param).join(', '), result: i.result }))} empty="No inspections yet." /></div>
      </Section>
    </div>
  )
}
