import { useState } from 'react'
import { Globe2, TrendingUp, TrendingDown, RefreshCw, Plus } from 'lucide-react'
import { useApp } from '../lib/store'
import { CURRENCIES, rateOn, fmtFx, currencyOptions } from '../lib/currency'
import { CurrencySelect } from '../components/CurrencySelect'
import { setRate, revaluation, postRevaluation } from '../lib/fx'
import { fxRateOnServer, revalueOnServer } from '../lib/server'
import { billBalance } from '../lib/accounting'
import { invoiceBalance } from '../lib/engine'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, EmptyState, Field } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { DemoScope } from './Finance'
import { CurrencyMasterSection, FxGainLossSection, RevaluationRunsSection } from './FxServer'
import { t as tr } from '../lib/i18n'
import { addDays, fmtAED, fmtAEDShort, fmtDate, today, cx, currencyCode } from '../lib/util'

export function CurrenciesPage() {
  const { idx, act, user, busy, can, server, serverAct } = useApp()
  const t = today(), monthAgo = addDays(t, -30)
  const [cur, setCur] = useState('CNY')
  const [date, setDate] = useState(t)
  const [rate, setRateIn] = useState('')
  const d = idx.data
  const open = (c: string) => d.invoices.filter(i => i.fx?.currency === c).reduce((s, i) => s + Math.max(0, invoiceBalance(i)), 0) + d.bills.filter(b => b.fx?.currency === c).reduce((s, b) => s + billBalance(b), 0)
  // the built-in currencies and any added to the Currencies master (server), so a new one can get its rate here
  const rows: Row[] = currencyOptions(d).map(c => ({ ...c, pegged: CURRENCIES.find(x => x.code === c.code)?.pegged })).map(c => {
    const now = rateOn(d, c.code, t), before = rateOn(d, c.code, monthAgo)
    return { _id: c.code, code: c.code, name: c.name, rate: now, change: before ? (now - before) / before : 0, pegged: c.pegged ? 'Pegged to the dirham' : '',
      parties: [...d.customers, ...d.suppliers].filter(p => p.currency === c.code).map(p => p.name).join(', '), open: open(c.code) }
  })
  const history: Row[] = (d.fxRates ?? []).filter(r => r.currency === cur).sort((a, b) => b.date.localeCompare(a.date)).map(r => ({ _id: r.id, date: r.date, rate: r.rate }))
  const foreignParties = [...d.customers, ...d.suppliers].filter(p => p.currency && p.currency !== currencyCode()).length
  const realised = d.payments.filter(p => p.fx).reduce((s, p) => s + p.fx!.diff, 0)
  return (
    <div>
      <PageHeader title="Currencies & Exchange Rates" subtitle={<span className="muted">The books are kept in {currencyCode()}. Customers and suppliers can trade in their own currency; each document keeps the rate of its day.</span>} />
      <div className="kpis kpis-4">
        <Kpi testid="fx-parties" label="Parties in other currencies" value={String(foreignParties)} sub={rows.filter(r => r.parties).map(r => r.code).join(', ') || 'None'} icon={<Globe2 size={18} />} />
        <Kpi testid="fx-open-total" label="Open foreign documents" value={fmtAEDShort(rows.reduce((s, r) => s + Number(r.open), 0))} sub="Invoices and bills not yet settled" tone="blue" icon={<RefreshCw size={18} />} />
        <Kpi testid="fx-realised" label="Realised exchange result" value={fmtAEDShort(realised)} sub="Paid or received at a different rate" tone={realised >= 0 ? 'green' : 'red'} icon={realised >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />} />
        <Kpi label="US dollar" value="3.6725" sub="Fixed peg since 1997" tone="navy" icon={<Globe2 size={18} />} />
      </div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => setCur(String(r._id))} highlight={r => r._id === cur}
        cols={[{ key: 'code', label: 'Currency' }, { key: 'name', label: 'Name' }, { key: 'rate', label: `${currencyCode()} per unit`, type: 'num', render: r => Number(r.rate) > 0 ? <b>{Number(r.rate)}</b> : <span className="muted" data-testid={`fx-unset-${r.code}`}>{tr('Not set')}</span> },
          { key: 'change', label: '30 days', cls: 'num', render: r => r.pegged ? <span className="muted">{String(r.pegged)}</span> : !(Number(r.rate) > 0) ? <span className="muted">—</span> : <span className={cx(Number(r.change) > 0 ? 'pos' : Number(r.change) < 0 ? 'neg' : 'muted')}>{(Number(r.change) * 100).toFixed(2)}%</span> },
          { key: 'parties', label: 'Used by' }, { key: 'open', label: `Open (${currencyCode()})`, type: 'aed', total: true }]} /></div>
      {server && <CurrencyMasterSection onAdded={setCur} />}
      <div className="two-col">
        <Section title={`${cur} rate history`}>
          <DataTable tools rows={history} compact empty={<EmptyState title="No rates yet">Add the first rate.</EmptyState>} cols={[{ key: 'date', label: 'From', type: 'date' }, { key: 'rate', label: `${currencyCode()} per unit`, type: 'num', render: r => String(r.rate) }]} />
        </Section>
        {can('finance', 'post') && <Section title="Set a rate">
          <div className="form-grid">
            <Field label="Currency"><CurrencySelect value={cur} onChange={setCur} testid="fx-cur" /></Field>
            <Field label="From date"><input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
            <Field label={`${currencyCode()} per 1 unit`} helpId="aed-per-1-unit" hint={Number(rate) > 0 ? `1 ${cur} = ${Number(rate)} ${currencyCode()}` : rateOn(d, cur, t) > 0 ? `Today: ${rateOn(d, cur, t)}` : tr('No rate is set yet')}><input type="number" min={0} step={0.0001} value={rate} onChange={e => setRateIn(e.target.value)} data-testid="fx-new-rate" /></Field>
          </div>
          <Btn variant="primary" icon={<Plus size={16} />} disabled={busy} onClick={() => { const okMsg = `1 ${cur} = AED ${rate} from ${fmtDate(date)}.`
            if (server) { if (!(Number(rate) > 0)) return; void serverAct(() => fxRateOnServer(cur, date, Number(rate)), okMsg).then(x => { if (x) setRateIn('') }); return }
            if (act(dd => setRate(dd, { currency: cur, date, rate: Number(rate) }, user.id), okMsg)) setRateIn('') }} data-testid="fx-save-rate">Save rate</Btn>
          <p className="muted small">A version for sale can fetch daily rates from the Central Bank of the UAE.</p>
        </Section>}
      </div>
      {server && can('finance', 'view') && <FxGainLossSection />}
      <DemoScope>As in ERPNext, a party has a billing currency and each invoice or bill keeps its own exchange rate; settling it at another rate books a realised gain or loss, and Exchange Revaluation restates open balances at month end.</DemoScope>
    </div>
  )
}

export function RevaluationPage() {
  const { idx, act, user, busy, openDrawer, server, serverAct } = useApp()
  const [asOf, setAsOf] = useState(today())
  const r = revaluation(idx.data, asOf)
  const done = (idx.data.fxRevaluations ?? []).slice().reverse()
  const name = (k: string, id: string) => (k === 'invoice' ? idx.customers.get(id) : idx.suppliers.get(id))?.name ?? id
  const rows: Row[] = r.rows.map(x => ({ _id: x.id, kind: x.kind === 'invoice' ? 'Receivable' : 'Payable', no: x.no, party: name(x.kind, x.partyId), foreign: fmtFx(x.foreign, x.fx.currency), docRate: x.fx.rate, now: x.now, aed: x.aed, revalued: x.revalued, gain: x.gain, _k: x.kind }))
  return (
    <div>
      <PageHeader title="Currency Gain or Loss (Revaluation)" subtitle={<span className="muted">At month end, open foreign-currency invoices and bills are restated at the current rate. The unrealised result is posted and reversed the next day.</span>} />
      <div className="kpis kpis-4">
        <Kpi testid="rv-docs" label="Open foreign documents" value={String(r.rows.length)} sub={`${r.rows.filter(x => x.kind === 'invoice').length} receivable · ${r.rows.filter(x => x.kind === 'bill').length} payable`} icon={<Globe2 size={18} />} />
        <Kpi testid="rv-total" label={`Unrealised ${r.total >= 0 ? 'gain' : 'loss'} at ${fmtDate(asOf)}`} value={fmtAEDShort(r.total)} sub="Posted to 4310" tone={r.total >= 0 ? 'green' : 'red'} icon={r.total >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />} />
        <Kpi label="Last revaluation" value={done[0] ? fmtDate(done[0].date) : 'None'} sub={done[0] ? `${done[0].amount >= 0 ? 'gain' : 'loss'} ${fmtAED(Math.abs(done[0].amount))}` : ''} tone="navy" icon={<RefreshCw size={18} />} />
      </div>
      <div className="toolbar slim">
        <Field label="Revalue at"><input type="date" value={asOf} onChange={e => setAsOf(e.target.value)} data-testid="rv-date" /></Field>
        <Btn perm={['finance', 'post']} variant="primary" disabled={busy || !r.rows.length} onClick={() => server ? void serverAct(() => revalueOnServer(asOf), r => r.journal ? `Revaluation ${r.journal} posted at ${fmtDate(asOf)} and reversed on ${fmtDate(addDays(asOf, 1))} (${r.reversal}).` : 'Nothing to revalue: open balances are already at this rate.')
          : act(d => postRevaluation(d, asOf, user.id), `Revaluation posted at ${fmtDate(asOf)} and reversed on ${fmtDate(addDays(asOf, 1))}.`)} data-testid="rv-post">Post revaluation</Btn>
      </div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={x => openDrawer({ kind: x._k === 'invoice' ? 'invoice' : 'bill', id: String(x._id) })} empty={<EmptyState title="Nothing open in other currencies" />}
        cols={[{ key: 'kind', label: 'Type' }, { key: 'no', label: 'Document' }, { key: 'party', label: 'Party' }, { key: 'foreign', label: 'Open amount' }, { key: 'docRate', label: 'Booked at', type: 'num', render: x => String(x.docRate) }, { key: 'now', label: 'Rate now', type: 'num', render: x => String(x.now) },
          { key: 'aed', label: 'In the books', type: 'aed', total: true }, { key: 'revalued', label: 'At rate now', type: 'aed', total: true }, { key: 'gain', label: 'Gain / (loss)', type: 'aed', total: true, render: x => <span className={Number(x.gain) < 0 ? 'neg' : 'pos'}>{fmtAED(Number(x.gain))}</span> }]} /></div>
      {server && <RevaluationRunsSection />}
      {done.length > 0 && <Section title="Posted revaluations">{done.map(x => <div key={x.id} className="wh-row small"><span>{fmtDate(x.date)} · {x.amount >= 0 ? 'gain' : 'loss'} {fmtAED(Math.abs(x.amount))}</span><span><button className="link" onClick={() => openDrawer({ kind: 'journal', id: x.journalId })}>Journal</button> · <button className="link" onClick={() => openDrawer({ kind: 'journal', id: x.reversalId })}>Reversal</button></span></div>)}</Section>}
    </div>
  )
}
