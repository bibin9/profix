import { useReading } from '../lib/useReading'
import { FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { useEffect, useState } from 'react'
import { DocWhatsApp } from '../components/WhatsApp'
import { DateSlicer } from '../components/DateSlicer'
import { Pencil, Ban, Printer, Plus } from 'lucide-react'
import { useApp } from '../lib/store'
import {
  currenciesOnServer, currencyPutOnServer, listValueOnServer, fxGainLossOnServer, revaluationsOnServer, cancelRevaluationOnServer,
  type SCurrency, type SFxGainRow, type SRevalRun,
} from '../lib/server'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, Section, Field, Modal, EmptyState, Badge } from '../components/ui'
import { printHtml } from '../lib/printDoc'
import { docColour, headCss, letterfoot, letterhead } from '../lib/letterhead'
import { t, t as tx } from '../lib/i18n'
import { currencyDp, rateOn } from '../lib/currency'
import { addDays, fmtAED, fmtDate, today, cx } from '../lib/util'

/* Multi-currency accounting on the server (MC-001): the currency master with symbol, decimals and status (MC-02), the
   exchange gain and loss report (MC-08) and revaluation runs with a controlled cancel (MC-09). Each sits on the page it
   belongs to, so the user never leaves the Currencies or Revaluation screen; changes open in a popup. */

const n = (x: string | number | null | undefined) => Number(x ?? 0)
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** MC-02: every currency with its ISO code, symbol, decimals, status, latest rate and its direction. */
export function CurrencyMasterSection({ onAdded }: { onAdded?: (code: string) => void } = {}) {
  const { idx, can, busy, serverAct } = useApp()
  // "+ New currency" on the master itself (Masters field audit, 14 Dec): the documents' currency dropdowns had it, the
  // master did not. Same right as theirs (adding to the Currencies list); the popup has the master's fields.
  const mayAdd = !!idx.data.lists?.defs.find(x => x.list === 'currency')?.canCreate
  const [adding, setAdding] = useState<{ code: string; name: string; symbol: string; decimals: string; dpSet?: boolean } | null>(null)
  const addOk = !!adding && /^[A-Z]{3}$/.test(adding.code.trim().toUpperCase()) && adding.name.trim().length >= 2
  const add = () => { if (!adding || !addOk) return
    const code = adding.code.trim().toUpperCase()
    if ((list?.currencies ?? []).some(c => c.code === code)) { setAdding(null); onAdded?.(code); return }
    // one call, so the currency and its symbol and decimals are saved together, with the same right as the dropdowns' "+ New"
    void serverAct(async () => { await listValueOnServer('currency', { name: adding.name.trim(), code, symbol: adding.symbol, decimals: Number(adding.decimals) }); return code },
      c => `${adding.name.trim()} (${c}) added to currencies. Set its rate below.`)
      .then(c => { if (c) { setAdding(null); onAdded?.(c) } }) }
  const [list, setList] = useState<{ base: string; currencies: SCurrency[] } | null>(null)
  useReading(list === null)
  const [err, setErr] = useState('')
  const [edit, setEdit] = useState<{ code: string; name: string; symbol: string; decimals: string; active: boolean; base: boolean } | null>(null)
  useEffect(() => { currenciesOnServer().then(x => { setList(x); setErr('') }, e => setErr((e as Error).message)) }, [idx.data])
  const mayEdit = can('finance', 'post') || can('settings', 'create')
  // with no rate kept, a pegged currency shows its fixed rate, as the table above does; any other says Not set (UAT 24 Dec)
  const peg = (code: string) => (list?.base === 'AED' ? rateOn(idx.data, code, today()) : 0)
  const rows: Row[] = (list?.currencies ?? []).map(c => ({ _id: c.code, code: c.code, name: c.name, symbol: c.symbol, decimals: c.decimals, status: c.active ? 'Active' : 'Inactive', base: c.base,
    rate: c.rate, rateDate: c.rateDate, direction: c.base ? 'Base currency' : c.rate != null ? c.direction ?? '' : peg(c.code) ? `1 ${c.code} = ${peg(c.code)} ${list!.base}` : t('Not set'), history: c.history.length }))
  const save = () => { if (!edit) return
    const dp = Number(edit.decimals)
    void serverAct(() => currencyPutOnServer(edit.code, { name: edit.name.trim(), symbol: edit.symbol.trim(), decimals: dp, active: edit.active }), `${edit.code} saved.`)
      .then(x => { if (x) setEdit(null) }) }
  return (
    <Section title="Currency master" actions={mayAdd ? <Btn icon={<Plus size={15} />} onClick={() => setAdding({ code: '', name: '', symbol: '', decimals: '2' })} data-testid="cur-new">New currency</Btn> : undefined}>
      {err && <p className="banner warn small">{err}</p>}
      <DataTable tools rows={rows} compact empty={list || err ? <EmptyState title="No currencies yet" /> : 'Loading…'}
        cols={[{ key: 'code', label: 'ISO code', render: r => <b>{String(r.code)}{r.base ? <> <Badge tone="blue">Base</Badge></> : null}</b> }, { key: 'name', label: 'Name' }, { key: 'symbol', label: 'Symbol' },
          { key: 'decimals', label: 'Decimals', type: 'num' }, { key: 'status', label: 'Status', render: r => <span className={cx(r.status === 'Active' ? 'pos' : 'muted')}>{String(r.status)}</span> },
          { key: 'direction', label: 'Latest rate' }, { key: 'rateDate', label: 'Effective from', type: 'date' }, { key: 'history', label: 'Rates kept', type: 'num' },
          ...(mayEdit ? [{ key: '_edit', label: '', noSort: true, render: (r: Row) => <button className="btn btn-sm btn-edit" onClick={() => { const c = list!.currencies.find(x => x.code === r._id)!; setEdit({ code: c.code, name: c.name, symbol: c.symbol, decimals: String(c.decimals), active: c.active, base: c.base }) }} data-testid={`cur-edit-${String(r._id)}`}><Pencil size={13} aria-hidden /> Edit</button> }] : [])]} />
      {edit && <Modal title={`Edit ${edit.code}`} onClose={() => setEdit(null)} actions={<><Btn variant="primary" disabled={busy || edit.name.trim().length < 2} onClick={save} data-testid="cur-save">Save</Btn><Btn onClick={() => setEdit(null)}>Cancel</Btn></>}>
        <div className="form-grid">
          <Field label="ISO code"><input value={edit.code} disabled /></Field>
          <Field label="Name" required><input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} data-testid="cur-name" /></Field>
          <Field label="Symbol"><input value={edit.symbol} maxLength={8} onChange={e => setEdit({ ...edit, symbol: e.target.value })} data-testid="cur-symbol" /></Field>
          <Field label="Decimal places" required hint="2 for most currencies, 3 for KWD, BHD and OMR, 0 for JPY"><select value={edit.decimals} onChange={e => setEdit({ ...edit, decimals: e.target.value })} data-testid="cur-decimals">{[0, 1, 2, 3].map(x => <option key={x} value={x}>{x}</option>)}</select></Field>
          <Field label="Active" hint={edit.base ? 'The base currency is always active.' : 'An inactive currency is not offered on new documents.'}><input type="checkbox" checked={edit.active} disabled={edit.base} onChange={e => setEdit({ ...edit, active: e.target.checked })} data-testid="cur-active" /></Field>
        </div>
      </Modal>}
      {adding && <Modal help="finance:currencies#Set a rate" title="New currency" onClose={() => setAdding(null)} actions={<><Btn variant="primary" disabled={busy || !addOk} onClick={add} data-testid="cur-new-save">Add</Btn><Btn onClick={() => setAdding(null)}>Cancel</Btn></>}>
        <div className="form-grid">
          <Field label="ISO code" required hint="Three letters, e.g. KWD"><input autoFocus maxLength={3} value={adding.code} onChange={e => { const code = e.target.value.toUpperCase(); setAdding({ ...adding, code, decimals: adding.dpSet ? adding.decimals : String(currencyDp(code)) }) }} data-testid="cur-new-code" /></Field>
          <Field label="Name" required><input value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} data-testid="cur-new-name" /></Field>
          <Field label="Symbol"><input value={adding.symbol} maxLength={8} onChange={e => setAdding({ ...adding, symbol: e.target.value })} data-testid="cur-new-symbol" /></Field>
          <Field label="Decimal places" required hint="2 for most currencies, 3 for KWD, BHD and OMR, 0 for JPY"><select value={adding.decimals} onChange={e => setAdding({ ...adding, decimals: e.target.value, dpSet: true })} data-testid="cur-new-decimals">{[0, 1, 2, 3].map(x => <option key={x} value={x}>{x}</option>)}</select></Field>
        </div>
      </Modal>}
    </Section>
  )
}

/** MC-08: realised and unrealised exchange results with their documents and rates, filtered by currency and dates. */
export function FxGainLossSection() {
  const { idx } = useApp()
  const t = today()
  const [from, setFrom] = useState(`${t.slice(0, 4)}-01-01`)
  const [to, setTo] = useState(t)
  const [cur, setCur] = useState('')
  const [r, setR] = useState<Awaited<ReturnType<typeof fxGainLossOnServer>> | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { if (from <= to) fxGainLossOnServer(from, to, cur || undefined).then(x => { setR(x); setErr('') }, e => { setR(null); setErr((e as Error).message) }) }, [from, to, cur, idx.data])
  const rows: Row[] = (r?.rows ?? []).map((x: SFxGainRow, i) => ({ _id: `${x.journal}-${i}`, date: x.date, kind: x.kind === 'realised' ? 'Realised' : 'Unrealised', journal: x.journal, party: x.party, currency: x.currency ?? '',
    foreign: x.foreign ? `${x.currency} ${n(x.foreign).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : '', rate: x.rate ?? '', docs: x.documents.map(d => `${d.docNo} at ${d.docRate}`).join(', '), memo: x.memo, gain: n(x.gain) }))
  const currencies = [...new Set((r?.rows ?? []).map(x => x.currency).filter(Boolean) as string[])]
  const print = () => { if (r) printHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Exchange gain and loss</title><style>body{font:12px/1.4 system-ui,sans-serif;margin:28px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccd3dd;padding:4px}td.n{text-align:right}${headCss(docColour(idx.data.company))}</style></head><body>
${letterhead(idx.data.company, ['Exchange gain and loss', 'أرباح وخسائر فروق العملة'])}
<h2>${fmtDate(from)} to ${fmtDate(to)}${cur ? ` (${esc(cur)})` : ''}</h2><table><thead><tr><th>Date</th><th>Type</th><th>Journal</th><th>Party</th><th>Amount</th><th>Rate</th><th>Documents</th><th>Gain / (loss) ${esc(r.base)}</th></tr></thead><tbody>
${rows.map(x => `<tr><td>${fmtDate(String(x.date))}</td><td>${x.kind}</td><td>${esc(String(x.journal))}</td><td>${esc(String(x.party))}</td><td>${esc(String(x.foreign))}</td><td>${esc(String(x.rate))}</td><td>${esc(String(x.docs))}</td><td class="n">${fmtAED(Number(x.gain))}</td></tr>`).join('')}</tbody></table>
<p>Realised ${fmtAED(n(r.realised))} · Unrealised ${fmtAED(n(r.unrealised))} · <b>Net ${fmtAED(n(r.net))}</b></p>${letterfoot(idx.data.company)}</body></html>`, 'fx-gain-loss') }
  return (
    <Section title="Exchange gain and loss report">
      <ReportFilters testid="fxr-bar" clear={{ to: [`${t.slice(0, 4)}-01-01`, t], go: () => { setFrom(`${t.slice(0, 4)}-01-01`); setTo(t); setCur('') } }}><div className="toolbar slim">
        <label className="tf"><span>{tx('From')}</span><input type="date" value={from} onChange={e => setFrom(e.target.value)} data-testid="fxr-from" /></label>
        <label className="tf"><span>{tx('To')}</span><input type="date" value={to} onChange={e => setTo(e.target.value)} data-testid="fxr-to" /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />
        {r && <span className="btn-pair"><Btn icon={<Printer size={16} />} onClick={print} data-testid="fxr-print">Print</Btn>
          <DocWhatsApp testid="fxr-wa" print={print} doc={() => ({ label: 'Exchange gain and loss report', no: `${fmtDate(from)} to ${fmtDate(to)}`, docId: 'fx-gain-loss', file: `Exchange-gain-loss-${from}-${to}` })} /></span>}
        <FiltersBtn />
        <label className="tf"><span>{tx('Currency')}</span><select value={cur} onChange={e => setCur(e.target.value)} data-testid="fxr-currency"><option value="">{tx('All currencies')}</option>{[...new Set([...currencies, ...(cur ? [cur] : [])])].map(c => <option key={c} value={c}>{c}</option>)}</select></label>
      </div></ReportFilters>
      {err && <p className="banner warn small">{err}</p>}
      {r && <p className="small" data-testid="fxr-totals">Realised <b className={n(r.realised) < 0 ? 'neg' : 'pos'}>{fmtAED(n(r.realised))}</b> (4300) · Unrealised <b className={n(r.unrealised) < 0 ? 'neg' : 'pos'}>{fmtAED(n(r.unrealised))}</b> (4310) · Net <b>{fmtAED(n(r.net))}</b></p>}
      <DataTable tools rows={rows} compact empty={r || err || from > to ? <EmptyState title="No exchange gain or loss in these dates" /> : 'Loading…'}
        cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'kind', label: 'Type' }, { key: 'journal', label: 'Journal' }, { key: 'party', label: 'Party' }, { key: 'foreign', label: 'Amount' }, { key: 'rate', label: 'Settlement rate' },
          { key: 'docs', label: 'Documents at their own rate' }, { key: 'gain', label: 'Gain / (loss)', type: 'aed', total: true, render: x => <span className={Number(x.gain) < 0 ? 'neg' : 'pos'}>{fmtAED(Number(x.gain))}</span> }]} />
    </Section>
  )
}

/** MC-09: the revaluation runs posted, and cancelling one with a reason (its journals and their reversals are mirrored). */
export function RevaluationRunsSection() {
  const { idx, busy, serverAct } = useApp()
  const [runs, setRuns] = useState<SRevalRun[]>([])
  const [cancel, setCancel] = useState<SRevalRun | null>(null)
  const [reason, setReason] = useState('')
  useEffect(() => { revaluationsOnServer().then(setRuns, () => setRuns([])) }, [idx.data])
  const go = () => { const r = cancel; if (!r || reason.trim().length < 3) return
    void serverAct(() => cancelRevaluationOnServer(r.runId, reason.trim()), x => `Revaluation of ${fmtDate(r.date)} cancelled (${x.journals.join(', ')}).`).then(x => { if (x) { setCancel(null); setReason('') } }) }
  if (!runs.length) return null
  return (
    <Section title="Revaluation runs">
      {runs.map(r => <div key={r.runId} className="wh-row small" data-testid={`rv-run-${r.date}`}>
        <span><b>{fmtDate(r.date)}</b> · unrealised {r.result} {fmtAED(Math.abs(n(r.amount)))} · {r.journals}{r.reversals ? ` · reversed ${fmtDate(addDays(r.date, 1))} (${r.reversals})` : ''}
          {r.cancelled && <> · <span className="neg">cancelled: {r.cancelled.reason}{r.cancelled.by ? ` (${r.cancelled.by}, ${r.cancelled.at})` : ''}</span></>}</span>
        {r.actions.includes('cancel') && <button className="link" onClick={() => { setCancel(r); setReason('') }} data-testid={`rv-cancel-${r.date}`}><Ban size={13} aria-hidden /> Cancel run</button>}
      </div>)}
      {cancel && <Modal title={`Cancel the revaluation of ${fmtDate(cancel.date)}`} onClose={() => setCancel(null)} actions={<><Btn variant="primary" disabled={busy || reason.trim().length < 3} onClick={go} data-testid="rv-cancel-save">Cancel the run</Btn><Btn onClick={() => setCancel(null)}>Cancel</Btn></>}>
        <p className="small">Its journals ({cancel.journals}{cancel.reversals ? ` and ${cancel.reversals}` : ''}) stay as posted. Each gets a mirror entry on its own date, so the run leaves nothing behind; the date can then be revalued again.</p>
        <Field label="Reason" required><input value={reason} onChange={e => setReason(e.target.value)} autoFocus data-testid="rv-cancel-reason" /></Field>
      </Modal>}
    </Section>
  )
}
