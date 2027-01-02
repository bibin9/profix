// Report step 11, phase A (21 Dec): cash payments and the input VAT limit (Ministerial Decision No. 256 of 2026).
// How a bill will be paid and how a payment was made, a plain warning on both forms when cash is chosen, and one
// screen with the 12-month cash total, the VAT at risk, the bills not yet sorted, and the settings. Warns only:
// nothing here blocks a payment or changes a VAT 201 figure. Server books only.
import { FiltersBtn, ReportFilters } from './ReportFilters'
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Banknote, ShieldCheck, HelpCircle } from 'lucide-react'
import { api } from '../lib/server'
import { useApp } from '../lib/store'
import { t, tf } from '../lib/i18n'
import { fmtAED, fmtDate, today, csvEscape, downloadText } from '../lib/util'
import { Btn, Badge, PageHeader, Field, Modal, EmptyState } from './ui'
import { Kpi } from './Kpi'
import { usePageExport, useOnReportBar } from '../lib/exportActions'

export type PayMethod = 'bank_transfer' | 'cheque' | 'card' | 'cash' | 'other'
export const PAY_METHODS: PayMethod[] = ['bank_transfer', 'cheque', 'card', 'cash', 'other']
export const PAY_METHOD_LABEL: Record<PayMethod, string> = { bank_transfer: 'Bank transfer', cheque: 'Cheque', card: 'Card', cash: 'Cash', other: 'Other (not through a bank)' }
const n = (s: string | number | null | undefined) => Number(s ?? 0)

export interface CashVatSettings {
  cashMethods: PayMethod[]; supplyLimit: string; rollingLimit: string; effectiveFrom: string; measure: 'gross' | 'net'; saved: boolean
  methods: { id: PayMethod; label: string; cash: boolean }[]; accountMethods: Record<string, PayMethod | null>; canEdit: boolean
}
let cached: { at: number; s: CashVatSettings } | null = null
/** The company's settings, read once a minute at most (the forms ask for them as they open). */
export function useCashVatSettings(refresh = 0): CashVatSettings | null {
  const { server } = useApp()
  const [s, setS] = useState<CashVatSettings | null>(cached && Date.now() - cached.at < 60000 && !refresh ? cached.s : null)
  useEffect(() => {
    if (!server) return
    let on = true
    if (cached && Date.now() - cached.at < 60000 && !refresh) { setS(cached.s); return }
    api<CashVatSettings>('GET', '/cash-vat/settings').then(x => { cached = { at: Date.now(), s: x }; if (on) setS(x) }).catch(() => { if (on) setS(null) })
    return () => { on = false }
  }, [server, refresh])
  return s
}
export const forgetCashVatSettings = () => { cached = null }

/** "How will you pay?" on a bill, or "Paid by" on a payment. Blank on a bill means not decided yet. */
export function PayMethodSelect({ value, onChange, testid, blank }: { value: PayMethod | ''; onChange: (v: PayMethod | '') => void; testid: string; blank?: string }) {
  return <select value={value} onChange={e => onChange(e.target.value as PayMethod | '')} data-testid={testid}>
    {blank !== undefined && <option value="">{t(blank)}</option>}
    {PAY_METHODS.map(m => <option key={m} value={m}>{t(PAY_METHOD_LABEL[m])}</option>)}
  </select>
}

interface Warning { kind: 'over_supply' | 'rolling' | 'near_limit_pattern' | 'part_cash' | 'before_rule'; level?: string; values: Record<string, string> }
interface Check { cash: boolean; warnings: Warning[] }

/** What a warning says, in plain words first. */
export function warningText(w: Warning): string {
  const v = w.values
  switch (w.kind) {
    case 'over_supply': return tf('Paying {value} in cash? From {from} you may not be able to reclaim the {vat} VAT on this purchase. Paying by bank transfer protects it.', { value: fmtAED(n(v.value)), from: fmtDate(v.from!), vat: fmtAED(n(v.vat)) })
    case 'before_rule': return tf('This cash purchase is over {limit}. Before {from} that is fine, but from {from} the VAT on a cash purchase this size may not be reclaimable.', { limit: fmtAED(n(v.limit)), from: fmtDate(v.from!) })
    case 'rolling': return w.level === 'over'
      ? tf('This takes cash purchases in the 12 months to {on} to {total}, over the {limit} limit. From {from} you may not be able to reclaim VAT on cash purchases past the limit.', { on: fmtDate(v.on!), total: fmtAED(n(v.total)), limit: fmtAED(n(v.limit)), from: fmtDate(v.from!) })
      : tf('Cash purchases in the 12 months to {on} come to {total} of the {limit} limit. {headroom} is left.', { on: fmtDate(v.on!), total: fmtAED(n(v.total)), limit: fmtAED(n(v.limit)), headroom: fmtAED(n(v.headroom)) })
        + (v.dropsOn ? ' ' + tf('The oldest amount drops out on {date}.', { date: fmtDate(v.dropsOn) }) : '')
    case 'near_limit_pattern': return tf('Several cash purchases from this supplier are close to the {limit} limit. The FTA may ask for payment evidence.', { limit: fmtAED(n(v.limit)) })
    case 'part_cash': return tf('{share}% of this bill is paid in cash. How the FTA treats a part-cash purchase is still to be confirmed, so check it with your accountant.', { share: v.share! })
  }
}

/**
 * The warning under a bill or payment form while cash is chosen. Asks the server what applies (debounced), and says it in
 * plain words. Never blocks saving: cash payment is legal, only reclaiming its VAT is limited.
 */
export function CashVatNote({ date, method, account, supplierId, value, net, vat, billIds, amount, testid = 'cash-vat-note' }: {
  date: string; method?: PayMethod | ''; account?: string; supplierId?: string; value?: number; net?: number; vat?: number; billIds?: string[]; amount?: number; testid?: string
}) {
  const { server, can } = useApp()
  const [r, setR] = useState<Check | null>(null)
  const key = JSON.stringify([date, method, account, supplierId, value?.toFixed(2), net?.toFixed(2), vat?.toFixed(2), billIds, amount?.toFixed(2)])
  useEffect(() => {
    if (!server || !can('finance', 'view') || !date) { setR(null); return }
    if (!method && !account) { setR(null); return }
    let on = true
    const tm = setTimeout(() => {
      api<Check>('POST', '/cash-vat/check', { date, ...(method ? { method } : {}), ...(account && !method ? { account } : {}), ...(supplierId ? { supplierId } : {}),
        ...(value && value > 0 ? { value: value.toFixed(2) } : {}), ...(net && net > 0 ? { net: net.toFixed(2) } : {}), ...(vat && vat > 0 ? { vat: vat.toFixed(2) } : {}),
        ...(billIds?.length ? { billIds } : {}), ...(amount && amount > 0 ? { amount: amount.toFixed(2) } : {}) })
        .then(x => { if (on) setR(x) }).catch(() => { if (on) setR(null) })
    }, 350)
    return () => { on = false; clearTimeout(tm) }
  }, [server, key])
  if (!r?.cash || !r.warnings.length) return null
  const strong = r.warnings.some(w => w.kind === 'over_supply' || (w.kind === 'rolling' && w.level === 'over'))
  return <div className={`banner ${strong ? 'warn' : 'info'}`} role="note" data-testid={testid}>
    <AlertTriangle size={16} aria-hidden />
    <div>{r.warnings.map((w, i) => <p key={i} className="small" data-testid={`${testid}-${w.kind}`}>{warningText(w)}</p>)}
      <p className="small muted">{t('Cash payment is allowed; only reclaiming its VAT is limited. Subject to FTA guidance.')}</p></div>
  </div>
}

/* ============================ the screen ============================ */

interface Part { docNo: string; date: string; kind: 'payment' | 'advance' | 'cheque'; method: PayMethod | null; from: 'payment' | 'account' | 'cheque'; account: string | null; amount: string; cash: boolean; evidence: number }
interface Row {
  billId: string; docNo: string; supplierId: string; supplierName: string; supplierInvoiceNo: string; branchId: string; billDate: string; supplyDate: string; supplyDateSet: boolean
  currency: string | null; fxRate: string | null; fxTotal: string | null; total: string; net: string; vat: string; intent: PayMethod | null
  value: string; cash: string; bank: string; other: string; unknown: string; cashValue: string; cashShare: string; partCash: boolean; parts: Part[]; evidence: number
  rolling: string; overSupply: boolean; overRolling: boolean; inForce: boolean; vatAtRisk: string; flags: string[]
}
interface Report {
  asOf: string; from: string; to: string; scope: 'company' | 'branches'
  settings: { cashMethods: PayMethod[]; supplyLimit: string; rollingLimit: string; effectiveFrom: string; measure: 'gross' | 'net' }
  rolling: { total: string; limit: string; headroom: string; pct: string; level: 'ok' | 'p80' | 'p95' | 'over'; oldest: string | null; oldestDropsOn: string | null }
  /** 28 Dec: for a user who works in some branches, those branches' cash in the 12 months (rolling is the company's) */
  branchCash?: string | null
  totals: { supplies: number; value: string; cash: string; bank: string; other: string; unknown: string; unknownBills: number; vatAtRisk: string; flagged: number }
  rows: Row[]
}
const FLAG_LABEL: Record<string, string> = { over_supply: 'Over the limit for one purchase', over_rolling: 'Past the 12-month limit', part_cash: 'Part cash', near_limit_pattern: 'Several just under the limit', unknown: 'How paid not known' }
const FLAG_TONE: Record<string, 'red' | 'amber' | 'neutral' | 'blue'> = { over_supply: 'red', over_rolling: 'red', part_cash: 'amber', near_limit_pattern: 'amber', unknown: 'neutral' }

export function CashVatPage() {
  const onBar = useOnReportBar()
  const { idx, can, toast } = useApp()
  const [to, setTo] = useState(today())
  const [show, setShow] = useState<'all' | 'cash' | 'unknown' | 'flagged'>('all')
  const [tick, setTick] = useState(0)
  const [r, setR] = useState<Report | null>(null), [err, setErr] = useState('')
  useEffect(() => {
    let on = true
    api<Report>('GET', `/cash-vat/report?to=${to}&asOf=${to}&show=${show}`).then(x => { if (on) { setR(x); setErr('') } }).catch(e => { if (on) setErr(String((e as Error).message)) })
    return () => { on = false }
  }, [to, show, tick, idx.data])
  const [picked, setPicked] = useState<string[]>([])
  const [open, setOpen] = useState<Row | null>(null)
  const [bulk, setBulk] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const canSet = can('finance', 'create')
  const rows = r?.rows ?? []
  const exportCsv = () => r && downloadText(`cash-purchases-vat-${to}.csv`, [
    ['Bill', 'Supplier', 'Supplier invoice', 'Bill date', 'Date of supply', 'Value (AED)', 'Currency', 'Amount in currency', 'Rate', 'Paid or to pay in cash', 'By bank', 'Other settlement', 'Not known', 'VAT', 'VAT at risk', 'Cash in 12 months to this date', 'Flags', 'Payments', 'Evidence files'],
    ...rows.map(x => [x.docNo, x.supplierName, x.supplierInvoiceNo, x.billDate, x.supplyDate, x.value, x.currency ?? '', x.fxTotal ?? '', x.fxRate ?? '', x.cash, x.bank, x.other, x.unknown, x.vat, x.vatAtRisk, x.rolling,
      x.flags.map(f => FLAG_LABEL[f]).join('; '), x.parts.map(p => `${p.docNo} ${p.method ? PAY_METHOD_LABEL[p.method] : 'Not known'} ${p.amount}`).join('; '), String(x.evidence + x.parts.reduce((s, p) => s + p.evidence, 0))]),
  ].map(l => l.map(csvEscape).join(',')).join('\n'))
  const exportBtn = usePageExport({ own: { csv: () => { exportCsv() } }, allow: !!r, onBar, testid: 'cv-export' })
  const pct = n(r?.rolling.pct)
  return (
    <div data-testid="cash-vat">
      <PageHeader title="Cash Purchases & VAT"
        subtitle={<span className="muted">{t('From 1 Jan 2027 the VAT on a purchase paid in cash may not be reclaimable when the purchase is over AED 100,000, or once cash purchases pass AED 1,000,000 in any 12 months in a row. This shows where you stand. Subject to FTA guidance.')}</span>}
        actions={<>{can('settings', 'create') && <Btn onClick={() => setSettingsOpen(true)} data-testid="cv-settings">{t('Settings')}</Btn>}{exportBtn}</>} />
      <ReportFilters testid="cashvat-rf" clear={{ to: [today()], go: () => { setTo(today()); setShow('all'); setPicked([]) } }}><div className="toolbar slim">
        <label className="tf"><span>{t('12 months to')}</span><input type="date" value={to} onChange={e => setTo(e.target.value || today())} data-testid="cv-to" /></label>
        <FiltersBtn />
        <div className="seg" role="tablist">{([['all', 'All bills'], ['cash', 'Cash'], ['flagged', 'Needs a look'], ['unknown', 'How paid not known']] as const).map(([k, l]) =>
          <button key={k} role="tab" aria-selected={show === k} className={show === k ? 'on' : ''} onClick={() => { setShow(k); setPicked([]) }} data-testid={`cv-show-${k}`}>{t(l)}</button>)}</div>
      </div></ReportFilters>
      {err && <p className="field-error" data-testid="cv-error">{err}</p>}
      {r && r.scope === 'branches' && <p className="small muted" data-testid="cv-scope">{t('The bills listed are only from the branches you work in. Cash in the last 12 months and room left are for the whole company, because the limit is.')}{r.branchCash != null && <> {tf('Your branches: {amount}.', { amount: fmtAED(n(r.branchCash)) })}</>}</p>}
      {r && <div className="kpis kpis-4">
        <Kpi label={t('Cash in the last 12 months')} value={fmtAED(n(r.rolling.total))} sub={tf('{pct}% of {limit}', { pct: r.rolling.pct, limit: fmtAED(n(r.rolling.limit)) })} tone={r.rolling.level === 'over' ? 'red' : r.rolling.level === 'ok' ? 'teal' : 'amber'} icon={<Banknote size={18} />} testid="cv-rolling" />
        <Kpi label={t('Room left')} value={fmtAED(n(r.rolling.headroom))} sub={r.rolling.oldestDropsOn ? tf('The oldest amount drops out on {date}', { date: fmtDate(r.rolling.oldestDropsOn) }) : t('No cash purchases yet')} icon={<ShieldCheck size={18} />} testid="cv-headroom" />
        <Kpi label={t('VAT at risk')} value={fmtAED(n(r.totals.vatAtRisk))} sub={r.totals.flagged === 1 ? t('1 bill needs a look') : tf('{n} bills need a look', { n: String(r.totals.flagged) })} tone={n(r.totals.vatAtRisk) > 0 ? 'red' : 'teal'} icon={<AlertTriangle size={18} />} testid="cv-at-risk" />
        <Kpi label={t('How paid not known')} value={String(r.totals.unknownBills)} sub={t('Bills to sort before 2027')} tone={r.totals.unknownBills ? 'amber' : 'teal'} icon={<HelpCircle size={18} />} testid="cv-unknown" onClick={() => setShow('unknown')} />
      </div>}
      {r && <div className="cashvat-bar" aria-hidden><span style={{ width: `${Math.min(100, pct)}%` }} className={`cashvat-bar-fill ${r.rolling.level}`} /><span className="cashvat-bar-mark" style={{ insetInlineStart: '80%' }} /><span className="cashvat-bar-mark" style={{ insetInlineStart: '95%' }} /></div>}
      {canSet && picked.length > 0 && <div className="toolbar slim" data-testid="cv-bulk-bar"><span className="small">{picked.length === 1 ? t('1 bill picked') : tf('{n} bills picked', { n: String(picked.length) })}</span>
        <Btn variant="primary" onClick={() => setBulk(true)} data-testid="cv-bulk-set">{t('Set how they are paid')}</Btn><Btn variant="ghost" onClick={() => setPicked([])}>{t('Clear')}</Btn></div>}
      <div className="card table-card">
        {r && !rows.length ? <EmptyState title={t('No bills here')}>{t('Nothing matches this choice in the 12 months shown.')}</EmptyState> :
        <div className="table-wrap"><table className="dt" data-testid="cv-rows"><thead><tr>
          {canSet && <th aria-label={t('Pick')}><input type="checkbox" aria-label={t('Pick all')} checked={!!rows.length && picked.length === rows.length} onChange={e => setPicked(e.target.checked ? rows.map(x => x.billId) : [])} data-testid="cv-pick-all" /></th>}
          <th>{t('Bill')}</th><th>{t('Supplier')}</th><th>{t('Date of supply')}</th><th className="num">{t('Value')}</th><th className="num">{t('Cash')}</th><th className="num">{t('Bank')}</th><th className="num">{t('Not known')}</th><th className="num">{t('VAT at risk')}</th><th>{t('Needs a look')}</th>
        </tr></thead><tbody>{rows.map(x => <tr key={x.billId} data-testid={`cv-row-${x.docNo}`} className="clickable" onClick={() => setOpen(x)}>
          {canSet && <td onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={tf('Pick {no}', { no: x.docNo })} checked={picked.includes(x.billId)} onChange={e => setPicked(p => e.target.checked ? [...p, x.billId] : p.filter(y => y !== x.billId))} data-testid={`cv-pick-${x.docNo}`} /></td>}
          <td>{x.docNo}<div className="muted small">{x.supplierInvoiceNo}</div></td><td className="col-name">{x.supplierName}</td><td>{fmtDate(x.supplyDate)}</td>
          <td className="num">{fmtAED(n(x.value))}{x.currency && <div className="muted small" data-testid={`cv-fx-${x.docNo}`}>{x.currency} {n(x.fxTotal).toFixed(2)}</div>}</td>
          <td className="num">{n(x.cash) ? fmtAED(n(x.cash)) : ''}</td><td className="num">{n(x.bank) ? fmtAED(n(x.bank)) : ''}</td><td className="num">{n(x.unknown) ? fmtAED(n(x.unknown)) : ''}</td>
          <td className={`num ${n(x.vatAtRisk) ? 'neg' : ''}`}>{n(x.vatAtRisk) ? fmtAED(n(x.vatAtRisk)) : ''}</td>
          <td>{x.flags.map(f => <Badge key={f} tone={FLAG_TONE[f]}>{t(FLAG_LABEL[f]!)}</Badge>)}</td></tr>)}</tbody></table></div>}
      </div>
      {open && <BillPanel row={open} canSet={canSet} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); setTick(x => x + 1) }} />}
      {bulk && <BulkSet ids={picked} onClose={() => setBulk(false)} onSaved={k => { setBulk(false); setPicked([]); setTick(x => x + 1); toast('ok', k === 1 ? t('1 bill updated.') : tf('{n} bills updated.', { n: String(k) })) }} />}
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} onSaved={() => { setSettingsOpen(false); forgetCashVatSettings(); setTick(x => x + 1) }} />}
    </div>
  )
}

/** One bill, in a popup: how it is paid part by part, and its two settings (how it will be paid, date of supply). */
function BillPanel({ row, canSet, onClose, onSaved }: { row: Row; canSet: boolean; onClose: () => void; onSaved: () => void }) {
  const { toast, openDrawer } = useApp()
  const [intent, setIntent] = useState<PayMethod | ''>(row.intent ?? '')
  const [supply, setSupply] = useState(row.supplyDate)
  const [busy, setBusy] = useState(false)
  const changed = (intent || null) !== row.intent || supply !== row.supplyDate
  /** 28 Dec: what is still to pay, after payments, advances and anything settled another way */
  const paidSoFar = row.parts.reduce((s, p) => s + n(p.amount), 0) + n(row.other)
  const left = n(row.total) - paidSoFar
  const save = async () => {
    setBusy(true)
    try { await api('PUT', `/cash-vat/bills/${row.billId}`, { payIntent: intent || null, supplyDate: supply || null }); toast('ok', tf('{no} updated.', { no: row.docNo })); onSaved() }
    catch (e) { toast('err', (e as Error).message) } finally { setBusy(false) }
  }
  return <Modal title={tf('{no} · how it is paid', { no: row.docNo })} onClose={onClose} testid="cv-bill" wide
    actions={<>{canSet && changed && <Btn variant="primary" onClick={() => void save()} disabled={busy} data-testid="cv-bill-save">{t('Save')}</Btn>}<Btn onClick={onClose} data-testid="cv-bill-close">{t('Close')}</Btn></>}>
    <p className="small">{row.supplierName} · {row.supplierInvoiceNo} · {fmtAED(n(row.total))}{row.currency ? ` (${row.currency} ${n(row.fxTotal).toFixed(2)} at ${row.fxRate})` : ''}</p>
    <div className="form-grid">
      {left > 0.005
        ? <Field label={paidSoFar > 0.005 ? 'How will the rest be paid?' : 'How will it be paid?'}>{canSet ? <PayMethodSelect value={intent} onChange={setIntent} blank="Not known yet" testid="cv-bill-intent" /> : <span>{row.intent ? t(PAY_METHOD_LABEL[row.intent]) : t('Not known yet')}</span>}</Field>
        : <Field label="How it was paid"><span data-testid="cv-bill-paid-in-full">{t('Paid in full, as listed below')}</span></Field>}
      <Field label="Date of supply" hint={t('When the goods or services were supplied, if not the bill date')}>{canSet ? <input type="date" value={supply} onChange={e => setSupply(e.target.value || row.billDate)} data-testid="cv-bill-supply" /> : <span>{fmtDate(row.supplyDate)}</span>}</Field>
    </div>
    <table className="dt" data-testid="cv-bill-parts"><thead><tr><th>{t('Paid by')}</th><th>{t('Document')}</th><th>{t('Date')}</th><th className="num">{t('Amount')}</th><th>{t('Counts as')}</th><th>{t('Evidence')}</th></tr></thead><tbody>
      {row.parts.map(p => <tr key={p.docNo}><td>{p.method ? t(PAY_METHOD_LABEL[p.method]) : t('Not known')}{p.from === 'account' && <div className="muted small">{tf('from account {code}', { code: p.account ?? '' })}</div>}</td>
        <td>{p.docNo}</td><td>{fmtDate(p.date)}</td><td className="num">{fmtAED(n(p.amount))}</td><td>{p.cash ? <Badge tone="amber">{t('Cash')}</Badge> : p.method ? <Badge tone="green">{t('Bank')}</Badge> : <Badge>{t('Not known')}</Badge>}</td><td>{p.evidence ? tf('{n} files', { n: String(p.evidence) }) : ''}</td></tr>)}
      {n(row.other) > 0 && <tr><td colSpan={3}>{t('Settled another way (debit note, contra or credit held)')}</td><td className="num">{fmtAED(n(row.other))}</td><td><Badge tone="green">{t('Not cash')}</Badge></td><td /></tr>}
      {n(row.total) - row.parts.reduce((s, p) => s + n(p.amount), 0) - n(row.other) > 0.005 && <tr><td colSpan={3}>{t('Still to pay')}</td><td className="num">{fmtAED(n(row.total) - row.parts.reduce((s, p) => s + n(p.amount), 0) - n(row.other))}</td><td>{row.intent ? t(PAY_METHOD_LABEL[row.intent]) : t('Not known')}</td><td /></tr>}
    </tbody></table>
    {row.flags.filter(f => f !== 'unknown').map(f => <p key={f} className="small warn-text" data-testid={`cv-bill-flag-${f}`}>{t(FLAG_LABEL[f]!)}{f === 'over_supply' || f === 'over_rolling' ? ' · ' + tf('VAT at risk {vat}', { vat: fmtAED(n(row.vatAtRisk)) }) : ''}</p>)}
    <p className="small"><button className="link" onClick={() => { onClose(); openDrawer({ kind: 'bill', id: row.billId }) }} data-testid="cv-bill-open">{t('Open the bill')}</button></p>
  </Modal>
}

function BulkSet({ ids, onClose, onSaved }: { ids: string[]; onClose: () => void; onSaved: (n: number) => void }) {
  const { toast } = useApp()
  const [m, setM] = useState<PayMethod | ''>('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { const r = await api<{ updated: number }>('POST', '/cash-vat/bills/set-method', { billIds: ids, payIntent: m || null }); onSaved(r.updated) }
    catch (e) { toast('err', (e as Error).message) } finally { setBusy(false) }
  }
  return <Modal title={ids.length === 1 ? t('How is this bill paid?') : tf('How are these {n} bills paid?', { n: String(ids.length) })} onClose={onClose} testid="cv-bulk"
    actions={<><Btn variant="primary" onClick={() => void save()} disabled={busy || !m} data-testid="cv-bulk-save">{t('Save')}</Btn><Btn onClick={onClose}>{t('Cancel')}</Btn></>}>
    <p className="small">{t('For the part of each bill still to pay, or for bills from before PROfixs kept this. Payments already made keep their own method.')}</p>
    <Field label="Paid by"><PayMethodSelect value={m} onChange={setM} blank="Choose…" testid="cv-bulk-method" /></Field>
  </Modal>
}

function SettingsModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { toast } = useApp()
  const s = useCashVatSettings(1)
  const [f, setF] = useState<{ cash: PayMethod[]; supply: string; rolling: string; from: string; measure: 'gross' | 'net' } | null>(null)
  useEffect(() => { if (s && !f) setF({ cash: s.cashMethods, supply: s.supplyLimit, rolling: s.rollingLimit, from: s.effectiveFrom, measure: s.measure }) }, [s, f])
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!f) return
    setBusy(true)
    try { await api('PUT', '/cash-vat/settings', { cashMethods: f.cash, supplyLimit: Number(f.supply), rollingLimit: Number(f.rolling), effectiveFrom: f.from, measure: f.measure }); toast('ok', t('Cash VAT settings saved.')); onSaved() }
    catch (e) { toast('err', (e as Error).message) } finally { setBusy(false) }
  }
  const defaults = useMemo(() => ({ supply: '100000.00', rolling: '1000000.00', from: '2027-01-01' }), [])
  return <Modal title={t('Cash VAT settings')} onClose={onClose} testid="cv-settings-modal" wide
    actions={<><Btn variant="primary" onClick={() => void save()} disabled={busy || !f} data-testid="cv-settings-save">{t('Save')}</Btn><Btn onClick={onClose}>{t('Cancel')}</Btn></>}>
    <p className="small muted">{t('The announced limits are the defaults. Change them only when FTA guidance says so. Each change is kept in the Audit Log.')}</p>
    {f && <>
      <fieldset className="check-list" data-testid="cv-settings-methods"><legend className="small">{t('These ways of paying count as cash')}</legend>
        {PAY_METHODS.map(m => <label key={m} className="check-row"><input type="checkbox" checked={m === 'cash' || f.cash.includes(m)} disabled={m === 'cash'} onChange={e => setF({ ...f, cash: e.target.checked ? [...f.cash, m] : f.cash.filter(x => x !== m) })} data-testid={`cv-settings-cash-${m}`} /> {t(PAY_METHOD_LABEL[m])}</label>)}</fieldset>
      <div className="form-grid">
        <Field label="Limit for one purchase (AED)" hint={tf('Default {v}', { v: fmtAED(Number(defaults.supply)) })}><input type="number" min={1} step="0.01" value={f.supply} onChange={e => setF({ ...f, supply: e.target.value })} data-testid="cv-settings-supply" /></Field>
        <Field label="Limit for 12 months in a row (AED)" hint={tf('Default {v}', { v: fmtAED(Number(defaults.rolling)) })}><input type="number" min={1} step="0.01" value={f.rolling} onChange={e => setF({ ...f, rolling: e.target.value })} data-testid="cv-settings-rolling" /></Field>
        <Field label="Applies to supplies from" hint={tf('Default {v}', { v: fmtDate(defaults.from) })}><input type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} data-testid="cv-settings-from" /></Field>
        <Field label="A purchase's value is measured"><select value={f.measure} onChange={e => setF({ ...f, measure: e.target.value as 'gross' | 'net' })} data-testid="cv-settings-measure"><option value="gross">{t('With VAT (warns earlier)')}</option><option value="net">{t('Without VAT')}</option></select></Field>
      </div></>}
  </Modal>
}
