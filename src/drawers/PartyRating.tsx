/* What a salesman or a buyer should know about who they deal with, wherever a customer or a supplier is chosen or shown
   (client, 26 Dec): their rating from their own history, and whether the customer is frozen for not paying, with unlocking
   (or asking for it) in a popup on the same screen. */
import { useEffect, useMemo, useState } from 'react'
import { Award, Lock, LockOpen } from 'lucide-react'
import { useApp } from '../lib/store'
import { bestForItems, customerRating, type CustomerRating } from '../lib/ratings'
import { scorecards } from '../lib/quality'
import { supplierRatingLine } from '../lib/partyWords'
import { customerFreezeOnServer, customerRatingOnServer, freezeAfterOnServer } from '../lib/server'
import { askUnlock, declineUnlock, freezeCustomer, freezeOf, frozenWhy, isFrozen, unlockCustomer } from '../lib/freeze'
import { controlsOf } from '../lib/trade'
import { addDays, cx, fmtAED, fmtDate, today } from '../lib/util'
import { tf, t as tx } from '../lib/i18n'
import type { Data } from '../lib/types'
import { DataTable } from '../components/DataTable'
import { Btn, Field, Modal, Section } from '../components/ui'

/** Customer grade from their own history (A best, D high risk, NEW too little history). */
export function GradeChip({ r }: { r: CustomerRating }) {
  const tone = r.grade === 'D' ? 'neg' : r.grade === 'C' ? 'warn' : r.grade === 'NEW' ? '' : 'pos'
  return <span className={cx('pchip grade-chip', tone && `grade-${tone}`)} title={`Score ${r.score} of 100. ${r.advice}`} data-testid="grade-chip">{tf('Rated {grade}', { grade: r.grade })}{r.grade !== 'NEW' ? ` · ${r.score}` : ''}</span>
}

const read = new WeakMap<Data, Map<string, Promise<CustomerRating | null>>>()
/** The server's rating as the screens show it. It counts every branch, so a salesman of one branch sees the grade the
 *  server checks when the sale is saved, not one from their own branch's invoices alone. */
function fromServer(d: Data, id: string) {
  let m = read.get(d)
  if (!m) read.set(d, m = new Map())
  let p = m.get(id)
  if (!p) m.set(id, p = customerRatingOnServer(id).then((r): CustomerRating => {
    const pts = (part: string) => Math.round(r.parts.find(x => x.part === part)?.points ?? 0)
    return { customerId: id, grade: r.grade, score: r.score ?? 0, advice: r.advice, reasons: r.reasons,
      parts: { onTime: pts('Pays on time'), overdue: pts('Nothing overdue now'), margin: pts('Profitable'), returns: pts('Few returns'), regular: pts('Buys regularly') },
      invoices: r.stats.invoices, paidOnTimePct: r.stats.onTimeRate === null ? null : Math.round(r.stats.onTimeRate * 100), avgDaysLate: r.stats.avgDaysLate,
      overdueAmount: Number(r.stats.overdue), oldestOverdueDays: r.stats.maxDaysOverdue, marginPct: r.stats.marginPct, returnsPct: Math.round(r.stats.returnRate * 1000) / 10 }
  }, () => null))
  return p
}
/** A customer's rating, or undefined while it is read. */
export function useCustomerRating(id: string | undefined): CustomerRating | undefined {
  const { idx, server } = useApp()
  const d = idx.data
  const here = useMemo(() => (server || !id ? undefined : customerRating(d, id)), [server, d, id])
  const [got, setGot] = useState<CustomerRating | null>(null)
  useEffect(() => {
    if (!server || !id) return
    let on = true
    void fromServer(d, id).then(r => { if (on) setGot(r) })
    return () => { on = false }
  }, [server, d, id])
  return server ? (got?.customerId === id ? got ?? undefined : undefined) : here
}

function CustomerChips({ id }: { id: string }) {
  const { idx } = useApp()
  const r = useCustomerRating(id), c = idx.customers.get(id), stop = isFrozen(freezeOf(idx.data, id))
  if (!r && !stop && !c?.onStop) return null
  return <span className="party-chips" data-testid="party-rated-customer">
    {stop ? <span className="pchip grade-neg" data-testid="frozen-chip"><Lock size={11} aria-hidden /> {tx('Frozen')}</span> : c?.onStop && <span className="pchip grade-warn" data-testid="onstop-chip">{tx('On stop')}</span>}
    {r && <GradeChip r={r} />}
    {r && (r.grade === 'C' || r.grade === 'D' || r.grade === 'A') && <span className="small muted">{tx(r.grade === 'D' ? 'Poor payer: take payment first' : r.grade === 'C' ? 'Watch: collect what is overdue first' : 'Very good customer')}</span>}
  </span>
}
function SupplierChips({ id }: { id: string }) {
  const { idx } = useApp()
  const c = useMemo(() => scorecards(idx.data).find(x => x.supplierId === id), [idx.data, id])
  return <span className="party-chips" data-testid="party-rated-supplier">
    {c ? <><span className={cx('pchip grade-chip', c.grade === 'D' ? 'grade-neg' : c.grade === 'C' ? 'grade-warn' : 'grade-pos')} data-testid="grade-chip">{tf('Rated {grade} · {score}', { grade: c.grade, score: c.score })}</span> <span className="small muted">{supplierRatingLine(c)}</span></>
      : <span className="small muted">{tx('Not rated yet')}</span>}
  </span>
}
/** The rating beside a customer or supplier: one look everywhere they are chosen or shown. */
export const PartyRating = ({ type, id }: { type: 'customers' | 'suppliers'; id: string }) => type === 'customers' ? <CustomerChips id={id} /> : <SupplierChips id={id} />

/* ---- frozen customers ---- */
/** Administrators and Finance freeze and unlock customers. */
export const useMayUnlock = () => { const { can } = useApp(); return can('finance', 'post') || can('settings', 'create') }
type Act = 'freeze' | 'unlock' | 'ask' | 'decline'

function FreezePopup({ id, act: what, onClose }: { id: string; act: Act; onClose: () => void }) {
  const { idx, act, user, server, serverAct, busy } = useApp()
  const name = idx.customers.get(id)?.name ?? '', f = freezeOf(idx.data, id)
  const [reason, setReason] = useState(''), [until, setUntil] = useState(addDays(today(), 7))
  const max = addDays(today(), 365), ok = reason.trim().length >= 5 && (what !== 'unlock' || (until >= today() && until <= max))
  const said = { freeze: tf('{name} is frozen: no new sales until they are unlocked.', { name }), unlock: tf('{name} is unlocked until {date}.', { name, date: fmtDate(until) }),
    ask: tf('Asked to unlock {name}. An administrator or Finance is told.', { name }), decline: tf('{name} stays frozen. The person who asked is told.', { name }) }[what]
  const save = () => {
    if (server) return void serverAct(() => customerFreezeOnServer(id, what, { reason: reason.trim(), ...(what === 'unlock' ? { until } : {}) }), said).then(r => { if (r) onClose() })
    if (act(d => what === 'freeze' ? freezeCustomer(d, id, reason, user.id) : what === 'unlock' ? unlockCustomer(d, id, reason, until, user.id) : what === 'ask' ? askUnlock(d, id, reason, user.id) : declineUnlock(d, id, reason, user.id), said)) onClose()
  }
  const title = tf({ freeze: 'Freeze {name}?', unlock: 'Unlock {name}', ask: 'Ask to unlock {name}', decline: 'Keep {name} frozen' }[what], { name })
  return <Modal title={title} onClose={onClose} testid={`freeze-popup-${what}`}
    actions={<><Btn variant="primary" disabled={!ok || busy} onClick={save} data-testid="freeze-save">{tx({ freeze: 'Freeze', unlock: 'Unlock', ask: 'Send request', decline: 'Keep frozen' }[what])}</Btn><Btn onClick={onClose}>{tx('Cancel')}</Btn></>}>
    {what === 'freeze' ? <p>{tx('No new sales order, delivery note or invoice can be saved for them until an administrator or Finance unlocks them.')}</p> : <p data-testid="freeze-why">{frozenWhy(f)}</p>}
    {f.ask && what !== 'ask' && <p className="info-note" data-testid="freeze-asked">{tf('{name} asked on {date}: {reason}', { name: f.ask.by ?? '', date: fmtDate(f.ask.on), reason: f.ask.reason })}</p>}
    <div className="form-grid flat">
      <Field label="Reason" required wide><input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} placeholder={tx(what === 'freeze' ? 'e.g. Cheque returned' : what === 'decline' ? 'e.g. Wait until the cheque clears' : 'e.g. Cheque received, clears on Sunday')} data-testid="freeze-reason" /></Field>
      {what === 'unlock' && <Field label="Unlocked until" required hint={f.late || !f.manual ? tx('After this day they are frozen again if the money is still not paid.') : undefined}><input type="date" value={until} min={today()} max={max} onChange={e => setUntil(e.target.value)} data-testid="freeze-until" /></Field>}
    </div>
  </Modal>
}

/** The red banner of a frozen customer, with the one next step this person can take. `quote`: on a quotation or an enquiry,
 *  which can still be made. Nothing shows for a customer who is not frozen (or on stop). */
export function FrozenBanner({ id, quote, page }: { id: string | undefined; quote?: boolean; /** the customer's own page: says when they are unlocked too */ page?: boolean }) {
  const { idx, can } = useApp()
  const may = useMayUnlock()
  const [pop, setPop] = useState<Act | null>(null)
  const c = id ? idx.customers.get(id) : undefined
  if (!id || !c) return null
  const f = freezeOf(idx.data, id)
  if (!isFrozen(f)) return <>
    {c.onStop && <div className="banner warn" data-testid="onstop-banner"><div><b>{tx('On stop after a final notice.')}</b> {tx('A new order waits for Finance to release it.')}</div></div>}
    {page && f.until && <div className="banner info" data-testid="unlocked-banner"><LockOpen size={16} aria-hidden /><div>{tf('Unlocked until {date} by {name}: {reason}', { date: fmtDate(f.until), name: f.unlockedBy ?? '', reason: f.unlockReason ?? '' })}</div></div>}
  </>
  return <div className="banner frozen" role="alert" data-testid="frozen-banner">
    <Lock size={18} aria-hidden />
    <div className="frozen-text"><b>{tx('Customer frozen: no new sales.')}</b> <span data-testid="frozen-why">{frozenWhy(f)}</span>{quote && <> {tx('You can still quote; the sales order waits until they are unlocked.')}</>}
      {f.ask && <div className="small" data-testid="frozen-asked">{may ? tf('{name} asked on {date}: {reason}', { name: f.ask.by ?? '', date: fmtDate(f.ask.on), reason: f.ask.reason }) : tf('{name} asked to unlock on {date}. Waiting for an administrator or Finance.', { name: f.ask.by ?? '', date: fmtDate(f.ask.on) })}</div>}</div>
    <div className="frozen-acts">
      {may && <Btn size="sm" variant="primary" icon={<LockOpen size={14} />} onClick={() => setPop('unlock')} data-testid="frozen-unlock">{tx('Unlock')}</Btn>}
      {may && f.ask && <Btn size="sm" onClick={() => setPop('decline')} data-testid="frozen-decline">{tx('Keep frozen')}</Btn>}
      {!may && !f.ask && (can('sales', 'view') || can('crm', 'view')) && <Btn size="sm" variant="primary" onClick={() => setPop('ask')} data-testid="frozen-ask">{tx('Ask to unlock')}</Btn>}
    </div>
    {pop && <FreezePopup id={id} act={pop} onClose={() => setPop(null)} />}
  </div>
}
/** Freeze a customer by hand, from their page. Only while they are not frozen. */
export function FreezeButton({ id }: { id: string }) {
  const { idx } = useApp()
  const may = useMayUnlock(), [open, setOpen] = useState(false)
  if (!may || isFrozen(freezeOf(idx.data, id))) return null
  return <><Btn icon={<Lock size={15} />} onClick={() => setOpen(true)} data-testid="profile-freeze">{tx('Freeze')}</Btn>{open && <FreezePopup id={id} act="freeze" onClose={() => setOpen(false)} />}</>
}

/* ---- who to buy from ---- */
/** Each supplier's grade, for lists where several are ticked. */
export function useSupplierGrades() {
  const { idx } = useApp()
  return useMemo(() => new Map(scorecards(idx.data).map(c => [c.supplierId, c])), [idx.data])
}
/** A supplier's grade as a small mark after their name. */
export function GradeMark({ card }: { card: { grade: string; score: number } | undefined }) {
  return card ? <span className={cx('grade-mark', card.grade === 'D' ? 'grade-neg' : card.grade === 'C' ? 'grade-warn' : 'grade-pos')} title={tf('Rated {grade} · {score}', { grade: card.grade, score: card.score })}>{card.grade}</span> : null
}
/** The best supplier for the items being bought, beside the supplier: the one who is best (last price and rating, half each)
 *  for the most of them. Each line still says its own best. */
export function BestSupplier({ skus, current, onUse, testid = 'best-supplier' }: { skus: string[]; current: string; onUse: (id: string) => void; testid?: string }) {
  const { idx } = useApp()
  const key = [...new Set(skus.filter(Boolean))].join('|')
  const best = useMemo(() => bestForItems(idx.data, key ? key.split('|') : []), [idx.data, key])
  if (!best) return null
  const n = key.split('|').length
  const why = n === 1 ? tf('last price {amt}', { amt: fmtAED(best.options[0]!.lastPrice) }) : tf('best for {n} of {all} items', { n: best.items, all: n })
  const said = best.grade ? `${tf('rated {grade}', { grade: best.grade })}, ${why}` : why
  return best.supplierId === current ? <div className="best-sup small pos" data-testid={testid}><Award size={13} aria-hidden /> {tf('Best supplier for this order: {why}', { why: said })}</div>
    : <div className="best-sup small" data-testid={testid}><Award size={13} aria-hidden /> <span>{tx('Suggested')}: <b>{best.name}</b> ({said})</span> <button type="button" className="link small" onClick={() => onUse(best.supplierId)} data-testid={`${testid}-use`}>{tx('Use them')}</button></div>
}

/** Payment Reminders: every frozen customer in one list, the ones somebody asked to unlock first. Hidden when nobody is frozen. */
export function FrozenList() {
  const { idx, openDrawer } = useApp()
  const may = useMayUnlock(), [pop, setPop] = useState<{ id: string; act: Act } | null>(null)
  const rows = useMemo(() => idx.data.customers.map(c => ({ c, f: freezeOf(idx.data, c.id) })).filter(x => isFrozen(x.f))
    .sort((a, b) => Number(!!b.f.ask) - Number(!!a.f.ask) || (b.f.late?.days ?? 0) - (a.f.late?.days ?? 0) || a.c.name.localeCompare(b.c.name)), [idx.data])
  return <>{rows.length > 0 && <Section title={`${tx('Frozen customers')} (${rows.length})`} actions={<span className="small muted">{tx('No new sales until they pay or are unlocked.')}</span>}>
    <div data-testid="frozen-list"><DataTable tools onRowClick={r => openDrawer({ kind: 'party', type: 'customers', id: String(r._id) })} cols={[
      { key: 'name', label: 'Customer', card: 'title' }, { key: 'days', label: 'Days late', type: 'num' }, { key: 'amount', label: 'Unpaid', type: 'aed', total: true, card: 'amount' },
      { key: 'why', label: 'Why', card: 'party' }, { key: 'ask', label: 'Asked to unlock', render: r => r.ask ? <span className="small">{String(r.ask)}</span> : <span className="muted small">{tx('No')}</span> },
      { key: 'act', label: '', noSort: true, noCsv: true, card: 'status', render: r => <span className="rem-acts" onClick={e => e.stopPropagation()}>
        {may && <button className="link small" onClick={() => setPop({ id: String(r._id), act: 'unlock' })} data-testid={`frozen-list-unlock-${r._id}`}>{tx('Unlock')}</button>}
        {may && !!r.ask && <button className="link small" onClick={() => setPop({ id: String(r._id), act: 'decline' })}>{tx('Keep frozen')}</button>}</span> },
    ]} rows={rows.map(({ c, f }) => ({ _id: c.id, name: c.name, days: f.late?.days ?? 0, amount: f.late?.amount ?? 0, why: frozenWhy(f), ask: f.ask ? `${f.ask.by ?? ''}, ${fmtDate(f.ask.on)}: ${f.ask.reason}` : '' }))} /></div>
  </Section>}{pop && <FreezePopup id={pop.id} act={pop.act} onClose={() => setPop(null)} />}</>
}

/** The company's own number of days (0 = off), or undefined while it is read. */
export function useCompanyFreezeDays(on = true): number | undefined {
  const { idx, server } = useApp()
  const [n, setN] = useState<number>()
  useEffect(() => { if (server && on) void freezeAfterOnServer().then(r => setN(r.freezeAfterDays), () => undefined) }, [server, on])
  return server ? n : controlsOf(idx.data).freezeAfter ?? 0
}
