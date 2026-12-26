import { t as tx } from '../lib/i18n'
import { tAttr } from '../lib/i18n'
import { useMemo, useState } from 'react'
import { DateSlicer } from '../components/DateSlicer'
import { useOnReportBar } from '../lib/exportActions'
import { usePageExport } from '../lib/exportActions'
import { Plus, Building, ArrowRightLeft, Building2, TrendingUp, Scissors, Scale } from 'lucide-react'
import { useApp } from '../lib/store'
import { PostingError, addBranch } from '../lib/engine'
import { journalFor } from '../lib/accounting'
import { fiscalYear } from '../lib/tax'
import { entities, groupPnl, interBalances, interCompanyCharge, addEntity, moveBranch, entityPack, inLocal } from '../lib/group'
import { COUNTRY_PACKS, type CountryId } from '../lib/country'
import { fmtFx } from '../lib/currency'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, Field, Badge } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { downloadText, fmtAED, fmtAEDShort, today, fmtRange } from '../lib/util'

export function GroupPage() {
  const onBar = useOnReportBar()
  const { idx, act, user, busy, can, openDrawer } = useApp()
  const d = idx.data
  const t = today()
  const fy = fiscalYear(d, t)
  const [from, setFrom] = useState(fy.from)
  const [to, setTo] = useState(t)
  const entries = useMemo(() => journalFor(idx), [idx])
  const g = useMemo(() => groupPnl(idx, entries, from, to), [idx, entries, from, to])
  const list = entities(d)
  const bal = interBalances(d)
  const name = (id: string) => list.find(e => e.id === id)?.name ?? id
  const [ic, setIc] = useState({ fromId: list[0]?.id ?? '', toId: list[1]?.id ?? '', net: '', memo: '' })
  const [nc, setNc] = useState<{ name: string; legalName: string; trn: string; branch: string; country: CountryId } | null>(null)
  const canPost = can('finance', 'post')
  const owedTotal = bal.reduce((s, b) => s + b.owed, 0)

  const rows: Row[] = [
    ...g.lines.filter(l => l.type === 'Income').map(l => ({ _id: l.code, acc: `${l.code} · ${l.name}`, ...l.by, elim: l.elim, group: l.group })),
    { _id: 'inc', acc: 'Total income', ...g.income, elim: -g.elimIncome, group: g.groupIncome },
    ...g.lines.filter(l => l.type === 'Expense').map(l => ({ _id: l.code, acc: `${l.code} · ${l.name}`, ...l.by, elim: l.elim, group: l.group })),
    { _id: 'net', acc: 'Net profit', ...g.profit, elim: g.elimProfit, group: g.groupProfit },
  ]
  const csv = () => downloadText(`consolidated-pnl-${from}-${to}.csv`, ['Account,' + list.map(e => e.name).join(',') + ',Eliminations,Group',
    ...g.lines.map(l => `"${l.code} ${l.name}",${list.map(e => (l.by[e.id] ?? 0).toFixed(2)).join(',')},${l.elim.toFixed(2)},${l.group.toFixed(2)}`),
    `Net profit,${list.map(e => g.profit[e.id].toFixed(2)).join(',')},${g.elimProfit.toFixed(2)},${g.groupProfit.toFixed(2)}`].join('\n'), 'text/csv')
  const exportBtn = usePageExport({ own: { csv }, allow: true, onBar, testid: 'grp-export' })
  const charge = () => { if (act(dd => interCompanyCharge(dd, { fromId: ic.fromId, toId: ic.toId, net: Number(ic.net), memo: ic.memo }, user.id), 'Charge raised: invoice in one company, bill in the other.')) setIc({ ...ic, net: '', memo: '' }) }
  const CAPITAL: Partial<Record<CountryId, string>> = { ae: 'Dubai', qa: 'Doha', sa: 'Riyadh', om: 'Muscat', in: 'Mumbai', gb: 'London' }
  const addCo = () => { if (nc && act(dd => {
    let branch = nc.branch
    if (branch === '__new') {
      // a new branch for the new company, such as Doha for a Qatar company
      const city = CAPITAL[nc.country] ?? 'Head office', base = city.slice(0, 3).toUpperCase()
      let code = base, k = 2
      while (dd.branches.some(x => x.code === code)) code = `${base}${k++}`
      if (!nc.name.trim()) throw new PostingError('Name the company.')
      branch = addBranch(dd, { code, name: city, city }).id
    }
    addEntity(dd, { name: nc.name, legalName: nc.legalName, trn: nc.trn, branches: branch ? [branch] : [], country: nc.country }, user.id)
  }, `${nc.name} added to the group.`)) setNc(null) }

  return (
    <div>
      <PageHeader title="Group Companies" subtitle={<span className="muted">Each legal company owns its branches and keeps its own TRN. Charges between companies raise an invoice and a matching bill; the consolidated P&L removes them.</span>}
        actions={<>{exportBtn}{canPost && !nc && <Btn icon={<Plus size={16} />} onClick={() => setNc({ name: '', legalName: '', trn: '', branch: '__new', country: 'ae' })} data-testid="grp-new">Add company</Btn>}</>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Building2 size={18} />} label="Companies" value={String(list.length)} sub={`${d.branches.length} branches`} />
        <Kpi icon={<TrendingUp size={18} />} label="Group net profit" value={fmtAEDShort(g.groupProfit)} sub={`${fmtRange(from, to)}`} testid="grp-profit" />
        <Kpi icon={<Scissors size={18} />} label="Eliminated" value={fmtAEDShort(g.elimIncome)} sub="inter-company income and charges" testid="grp-elim" />
        <Kpi icon={<Scale size={18} />} label="Open between companies" value={fmtAEDShort(owedTotal)} sub={`${bal.reduce((s, b) => s + b.open, 0)} unpaid invoices`} />
      </div>

      {nc && <Section title="Add a company to the group">
        <div className="form-grid" data-testid="grp-form">
          <Field label="Short name"><input value={nc.name} onChange={e => setNc({ ...nc, name: e.target.value })} placeholder={tAttr('e.g. Delmon Sharjah')} data-testid="grpf-name" /></Field>
          <Field label="Legal name"><input value={nc.legalName} onChange={e => setNc({ ...nc, legalName: e.target.value })} placeholder={tAttr('As on the trade licence')} /></Field>
          <Field label="Country" hint="Its country pack sets the tax number, VAT and currency"><select value={nc.country} onChange={e => setNc({ ...nc, country: e.target.value as CountryId })} data-testid="grpf-country">{COUNTRY_PACKS.filter(x => x.id !== 'other').map(x => <option key={x.id} value={x.id}>{x.flag} {x.name} ({x.currency})</option>)}</select></Field>
          {(() => { const pk = COUNTRY_PACKS.find(x => x.id === nc.country)!; return <Field label={pk.tax.idLabel} hint={pk.tax.idHint}><input value={nc.trn} onChange={e => setNc({ ...nc, trn: e.target.value })} inputMode="numeric" data-testid="grpf-trn" /></Field> })()}
          <Field label="Takes over branch"><select value={nc.branch} onChange={e => setNc({ ...nc, branch: e.target.value })} data-testid="grpf-branch"><option value="">{tx('None yet')}</option><option value="__new">New branch in {CAPITAL[nc.country] ?? 'its city'}</option>{d.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={addCo} data-testid="grpf-save">Add company</Btn><Btn onClick={() => setNc(null)}>Cancel</Btn></div>
      </Section>}

      <div className="grp-cards">
        {list.map(e => <Section key={e.id} className="grp-card" title={<span><Building size={16} aria-hidden /> {e.name}</span>} actions={e.head ? <Badge tone="teal">Parent</Badge> : <Badge>Subsidiary</Badge>}>
          {(() => { const pk = entityPack(e); return <p className="small muted" data-testid={`grp-country-${e.id}`}>{pk.flag} {pk.name} · {e.legalName} · {pk.tax.idLabel} {e.trn}{pk.currency !== 'AED' ? ` · books read in ${pk.currency}` : ''}{pk.tax.rate === 0 ? ' · no VAT' : ''}</p> })()}
          <div className="grp-branches" data-testid={`grp-branches-${e.id}`}>
            {e.branches.map(b => <span key={b} className="chip-lite">{d.branches.find(x => x.id === b)?.name}</span>)}{e.head && <span className="chip-lite">Head Office</span>}
          </div>
          <div className="grp-nums"><span>Income <b>{fmtAED(g.income[e.id] ?? 0)}</b></span><span>Net profit <b className={(g.profit[e.id] ?? 0) < 0 ? 'neg' : ''}>{fmtAED(g.profit[e.id] ?? 0)}</b></span></div>
          {entityPack(e).currency !== 'AED' && (() => { const inc = inLocal(d, e, g.income[e.id] ?? 0, to), pr = inLocal(d, e, g.profit[e.id] ?? 0, to)
            return <p className="small muted" data-testid={`grp-local-${e.id}`}>In {inc.currency} at {inc.rate ? `1 ${inc.currency} = AED ${inc.rate}` : 'no rate set'}: income <b>{fmtFx(inc.amount, inc.currency)}</b>, net profit <b>{fmtFx(pr.amount, pr.currency)}</b></p> })()}
          {canPost && list.length > 1 && <label className="small inline-form">Move a branch here
            <select value="" onChange={ev => ev.target.value && act(dd => moveBranch(dd, ev.target.value, e.id, user.id), 'Branch moved.')} aria-label={`Move a branch to ${e.name}`}>
              <option value="">{tx('Choose…')}</option>{d.branches.filter(b => !e.branches.includes(b.id)).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        </Section>)}
      </div>

      <Section title="Consolidated profit and loss" actions={<span className="inline-form small"><input type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label={tAttr('From')} /> to <input type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="To" /> <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} /></span>}>
        <div data-testid="grp-pnl"><DataTable compact cols={[{ key: 'acc', label: 'Account', sticky: true }, ...list.map(e => ({ key: e.id, label: e.name, type: 'aed' as const })), { key: 'elim', label: 'Eliminations', type: 'aed' as const }, { key: 'group', label: 'Group', type: 'aed' as const }]}
          rows={rows} highlight={r => r._id === 'net' || r._id === 'inc'} /></div>
        <p className="small muted">Head Office costs sit with the parent company. Inter-company income (4060) and charges (6970) cancel out in the group column. Companies outside the UAE are consolidated in AED; their own figures are shown in their currency on their card. Charges to or from them carry no UAE VAT.</p>
      </Section>

      <Section title={<span><ArrowRightLeft size={16} aria-hidden /> Inter-company charges</span>}>
        {canPost && list.length > 1 && <div className="inline-form grp-ic" data-testid="ic-form">
          <select value={ic.fromId} onChange={e => setIc({ ...ic, fromId: e.target.value })} aria-label={tAttr('Charged by')} data-testid="ic-from">{list.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
          <span>charges</span>
          <select value={ic.toId} onChange={e => setIc({ ...ic, toId: e.target.value })} aria-label={tAttr('Charged to')} data-testid="ic-to">{list.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
          <input type="number" min={0} value={ic.net} onChange={e => setIc({ ...ic, net: e.target.value })} placeholder={tAttr('Amount (AED) before VAT')} aria-label={tAttr('Amount')} data-testid="ic-net" />
          <input value={ic.memo} onChange={e => setIc({ ...ic, memo: e.target.value })} placeholder={tAttr('For, e.g. IT support November')} aria-label={tAttr('What for')} data-testid="ic-memo" />
          <Btn variant="primary" disabled={busy} onClick={charge} data-testid="ic-raise">Raise charge</Btn>
        </div>}
        <DataTable compact cols={[{ key: 'no', label: 'Charge' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'from', label: 'Charged by' }, { key: 'to', label: 'Charged to' }, { key: 'memo', label: 'For' }, { key: 'net', label: 'Net', type: 'aed', total: true },
          { key: 'inv', label: 'Invoice', render: r => <button className="link" onClick={e => { e.stopPropagation(); openDrawer({ kind: 'invoice', id: String(r.invId) }) }}>{r.inv}</button> },
          { key: 'bill', label: 'Bill', render: r => <button className="link" onClick={e => { e.stopPropagation(); openDrawer({ kind: 'bill', id: String(r.billId) }) }}>{r.bill}</button> },
          { key: 'status', label: 'Status' }]}
          rows={[...(d.interCos ?? [])].reverse().map(x => { const inv = d.invoices.find(i => i.id === x.invoiceId); const b = d.bills.find(i => i.id === x.billId)
            return { _id: x.id, no: x.no, date: x.date, from: name(x.fromId), to: name(x.toId), memo: x.memo, net: x.net, inv: inv?.no ?? '', invId: x.invoiceId, bill: b?.no ?? '', billId: x.billId, status: inv && inv.paid >= inv.total - 0.005 ? 'Settled' : 'Open' } })}
          empty="No charges between companies yet." />
        {bal.length > 0 && <p className="small" data-testid="ic-balances">{bal.filter(b => b.owed > 0).map(b => `${name(b.toId)} owes ${name(b.fromId)} ${fmtAED(b.owed)}`).join(' · ') || 'Nothing open between companies.'}</p>}
      </Section>
    </div>
  )
}
