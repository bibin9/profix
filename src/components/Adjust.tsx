/* Client, 26 Dec: a discount on the whole document and a round-off, on every sales and purchase form. Both post to a ledger of
 * their own. The round-off is typed freely, up or down, and is part of the total; VAT does not change with it. */
import { useState, type ReactNode } from 'react'
import { VAT_RATE } from '../lib/engine'
import { t as tx, tf } from '../lib/i18n'
import { serverPreview } from '../lib/server'
import { fmtFx } from '../lib/currency'
import { currencyCode, fmtAED, round2 } from '../lib/util'
const money = fmtAED

/** What is typed in a money box as a number: nothing and half-typed text count as 0. */
export const typed = (v: string | undefined) => round2(Number(v) || 0)

/** The round-off that brings a total to the nearest whole figure: in the document's own currency when it has one. */
export const toWhole = (before: number, rate?: number) => rate && rate > 0 ? round2(Math.round(before / rate) * rate - before) : round2(Math.round(before) - before)

/** The discount on the whole document: an amount, or a percentage of what is left after the line discounts. */
export function TotalDiscount({ value, onChange, base, testid, label = 'Total discount', disabled, cur }: { /** the currency typed in, when it is not the home one */ cur?: string; value: string; onChange: (v: string) => void; base: number; testid: string; label?: string; disabled?: boolean }) {
  return <label className="pt-row disc-total"><span>{tx(label)}</span><span className="pt-in">
    <input type="number" min={0} step={0.01} value={value} disabled={disabled} onChange={e => onChange(e.target.value)} placeholder={`${cur ?? currencyCode()} 0`} data-testid={testid} aria-label={cur ? tf('Total discount in {cur}', { cur }) : tx('Total discount in AED')} />
    <input type="number" min={0} max={99} step={0.5} placeholder="%" disabled={disabled} aria-label={tx('Total discount as a percentage')} data-testid={`${testid}-pct`} onChange={e => onChange(e.target.value === '' ? '' : String(round2(base * Number(e.target.value) / 100)))} /></span></label>
}

/** The round-off: an amount with its sign (− takes off the total, + adds to it), and one press to the nearest whole figure. */
export function RoundOff({ value, onChange, before, testid, rate, currency, cur }: { cur?: string; value: string; onChange: (v: string) => void; /** the total without it */ before: number; testid: string; /** a foreign currency document */ rate?: number; currency?: string }) {
  const n = Number(value) || 0
  const [down, setDown] = useState(n <= 0)
  const minus = n ? n < 0 : down
  const set = (abs: string, less: boolean) => onChange(abs === '' ? '' : less && Number(abs) ? `-${abs}` : abs)
  const flip = () => { setDown(!minus); if (n) set(value.replace('-', ''), !minus) }
  const near = toWhole(before, rate), whole = round2(before + near)
  return <div className="pt-row disc-total round-off"><span>{tx('Round off')}</span><span className="pt-in">
    {near !== 0 && near !== round2(n) && before > 0 && <button type="button" className="link small" onClick={() => { setDown(near < 0); onChange(near.toFixed(2)) }} data-testid={`${testid}-nearest`}>{tf('To {amt}', { amt: rate && currency ? `${currency} ${Math.round(before / rate)}` : cur ? fmtFx(whole, cur) : fmtAED(whole) })}</button>}
    <button type="button" className="ro-sign" onClick={flip} title={tx(minus ? 'Takes off the total. Press to add instead.' : 'Adds to the total. Press to take off instead.')} aria-label={tx(minus ? 'Round off: takes off the total' : 'Round off: adds to the total')} data-testid={`${testid}-sign`}>{minus ? '−' : '+'}</button>
    <input type="number" step={0.01} value={value.replace('-', '')} placeholder="0.00" aria-label={tx('Round off amount')} data-testid={testid}
      onChange={e => { const v = e.target.value; if (v.startsWith('-')) { setDown(true); set(v.slice(1), true) } else set(v, minus) }} /></span></div>
}

/** On a saved document: its discount and round-off as part of the totals, only where it has them. */
export function RoundOffShown({ value, testid }: { value?: number; testid?: string }) {
  return value ? <span data-testid={testid}>{tx('Round off')} {value < 0 ? '−' : '+'}{fmtAED(Math.abs(value))}</span> : null
}
export const roundShown = (v: number) => `${v < 0 ? '−' : '+'}${fmtAED(Math.abs(v))}`

/** What the two boxes hold on a form. Made from an order or invoice, each starts at that document's own figure (auto), which
 *  follows the lines until something is typed; the server is told only what was typed. */
export interface AdjustForm { disc?: string; ro?: string }
export function useAdjust(initial?: AdjustForm, auto: { docDisc?: number; roundOff?: number } = {}) {
  const [form, setForm] = useState<AdjustForm>(initial ?? {})
  return adjustState(form, setForm, auto)
}
export function adjustState(form: AdjustForm, setForm: (f: (x: AdjustForm) => AdjustForm) => void, auto: { docDisc?: number; roundOff?: number } = {}) {
  const disc = form.disc ?? String(auto.docDisc || ''), ro = form.ro ?? String(auto.roundOff || '')
  return { form, setForm: (f: AdjustForm) => setForm(() => f), disc, ro, docDisc: Math.max(0, typed(disc)), roundOff: typed(ro),
    /** only what was typed: a figure left out means the source document's own */
    sent: { ...(form.disc !== undefined ? { docDisc: Math.max(0, typed(form.disc)) } : {}), ...(form.ro !== undefined ? { roundOff: typed(form.ro) } : {}) },
    setDisc: (v: string) => setForm(f => ({ ...f, disc: v })), setRo: (v: string) => setForm(f => ({ ...f, ro: v })) }
}
export type AdjustState = ReturnType<typeof adjustState>

/** Net, VAT and total as the server saves them: the discount spread over the lines by their net, VAT on what is left at each
 *  line's own rate, then the round-off. rows: each line's net before the discount on the whole document. */
export function adjustSum(rows: { net: number; rate?: number; /** what the source document's own discount takes off this line, while none is typed here */ share?: number }[], a: { docDisc: number; roundOff: number; form?: AdjustForm }, vatRate = VAT_RATE) {
  if (a.form && a.form.disc === undefined && rows.some(r => r.share)) {
    const gross = round2(rows.reduce((t, r) => t + round2(r.net), 0)), nets = rows.map(r => round2(round2(r.net) - (r.share ?? 0)))
    const net = round2(nets.reduce((t, x) => t + x, 0)), vat = round2(nets.reduce((t, x, i) => t + round2(x * (rows[i]!.rate ?? vatRate)), 0))
    return { gross, net, vat, before: round2(net + vat), total: round2(net + vat + a.roundOff) }
  }
  const p = serverPreview(rows.map(r => ({ sku: '', qty: 1, list: round2(r.net), rate: r.rate })), a.docDisc, vatRate)
  return { gross: round2(rows.reduce((t, r) => t + round2(r.net), 0)), net: p.net, vat: p.vat, before: round2(p.net + p.vat), total: round2(p.net + p.vat + a.roundOff) }
}

/** The totals panel of a form with both boxes in it, the same on every sales and purchase form. */
export function AdjustTotals({ sum, a, id, testid, grand = 'Total', vatLabel, fx, cur, grandId, noDiscount, children }: { sum: ReturnType<typeof adjustSum>; a: AdjustState; /** the boxes are {id}-discount and {id}-round-off */ id: string; testid?: string; grand?: string; vatLabel?: string
  fx?: { currency: string; rate: number }; /** every amount here is typed in this currency */ cur?: string; /** test id of the total, where it is not {id}-total */ grandId?: string; /** a return: the discount goes back with the goods, so it is shown and not typed */ noDiscount?: boolean; children?: ReactNode }) {
  const fmtAED = (n: number) => cur ? fmtFx(n, cur) : money(n)
  return <div className="paper-totals totals bill-totals" data-testid={testid}>
    {!noDiscount && <><div className="pt-row"><span>{tx('Before discount')}</span><span>{fmtAED(sum.gross)}</span></div>
      <TotalDiscount value={a.disc} onChange={a.setDisc} base={sum.gross} cur={cur} testid={`${id}-discount`} /></>}
    {noDiscount && round2(sum.gross - sum.net) > 0 && <div className="pt-row"><span>{tx('Total discount')}</span><span data-testid={`${id}-discount-shown`}>−{fmtAED(round2(sum.gross - sum.net))}</span></div>}
    <div className="pt-row"><span>{tx('Net')}</span><span data-testid={`${id}-net`}>{fmtAED(sum.net)}</span></div>
    <div className="pt-row"><span>{vatLabel ?? tx('VAT')}</span><span data-testid={`${id}-vat`}>{fmtAED(sum.vat)}</span></div>
    <RoundOff value={a.ro} onChange={a.setRo} before={sum.before} testid={`${id}-round-off`} rate={fx?.rate} currency={fx?.currency} cur={cur} />
    <div className="pt-row pt-grand"><span>{tx(grand)}</span><b data-testid={grandId ?? `${id}-total`}>{fmtAED(sum.total)}</b></div>
    {children}
  </div>
}
