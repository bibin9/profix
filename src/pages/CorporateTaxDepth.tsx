/* Corporate tax depth (report step 8, 21 Dec): the parts of Finance › Corporate Tax that came with it, all on the one
   screen: why Small Business Relief is or is not available, the tax profile popup (financial year, first period, CT TRN,
   MNE group, free zone person, revenue of earlier periods before PROfix), the loss register, the checks for the
   accountant, marking a period final and reopening it, and the pack for the accountant with its CSV.
   PROfix does not file with the FTA: the pack and the figures are an estimate for the accountant. */
import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { t, tf } from '../lib/i18n'
import { Btn, Modal, Field, Section } from '../components/ui'
import { downloadText, fmtAED, fmtDate, fmtRange, today, cx } from '../lib/util'
import { CHECK_TEXT, MONTHS, packCsv } from '../lib/ctaxPack'
import {
  ctProfileOnServer, ctPriorAddOnServer, ctPriorDeleteOnServer, ctFinalOnServer, ctReopenOnServer, ctPackOnServer,
  type SCorpTax, type SCtProfile, type SCtSbrReason, type SCtPack,
} from '../lib/server'
import './ctax-depth.css'

const n = (v: string | null | undefined) => Number(v ?? 0)

/** Why Small Business Relief is or is not available for the period, in plain words. */
export function CtSbrWhy({ c }: { c: SCorpTax }) {
  const reasons = c.sbrReasons ?? []
  const line = (r: SCtSbrReason): string => {
    switch (r.code) {
      case 'qfzp': return t('Not for a Qualifying Free Zone Person.')
      case 'mne': return t('Not for a member of a multinational (MNE) group.')
      case 'ends-after-2029': return t('The relief is for tax periods ending on or before 31 Dec 2029 (Ministerial Decision 131 of 2026).')
      case 'starts-before-ct': return t('This period started before 1 June 2023, before corporate tax.')
      case 'revenue': return tf('Revenue in this period is {amount}, over AED 3,000,000.', { amount: fmtAED(n(r.revenue)) })
      case 'prior': return tf('An earlier tax period was over AED 3,000,000: {periods}. The relief is gone for good.', {
        periods: r.periods.map(p => tf('{end}: {amount} ({source})', { end: fmtDate(p.end), amount: fmtAED(n(p.revenue)), source: t(p.source === 'typed' ? 'typed in the tax profile' : 'from the ledger') })).join('; ') })
    }
  }
  return (
    <div className={cx('ct-why', reasons.length ? 'ct-why-no' : 'ct-why-yes')} data-testid="ct-sbr-why">
      {reasons.length
        ? <><b>{t('Small Business Relief is not available:')}</b><ul>{reasons.map(r => <li key={r.code}>{line(r)}</li>)}</ul></>
        : <span>{tf('Small Business Relief is available: revenue of {amount} is AED 3,000,000 or less in this period and in every earlier tax period, and the period ends by 31 Dec 2029.', { amount: fmtAED(n(c.periodRevenue)) })}</span>}
    </div>
  )
}

// column headings of read-only tables (not fields to fill in)
const REG_COLS: [string, boolean][] = [['Tax period', false], ['Brought forward', true], ['Incurred', true], ['Used', true], ['Carried forward', true], ['Status', false]]
const PRIOR_COLS: [string, boolean][] = [['Period ended on', false], ['Revenue', true], ['Note', false], ['', false]]
const PACK_COLS: [string, boolean][] = [['FTA field', false], ['Line', false], ['AED', true]]
/** The loss register: per period, losses brought forward, incurred, used and carried forward. */
export function CtLossRegister({ c }: { c: SCorpTax }) {
  const rows = c.register ?? []
  return (
    <Section title="Tax loss register" className="ct-register">
      <table className="dt ct-stack" data-testid="ct-register"><thead><tr>
        {REG_COLS.map(([h, num]) => <th key={h} className={cx(num && 'num')}>{t(h)}</th>)}
      </tr></thead><tbody>
        {rows.map(r => <tr key={r.key} className={cx(r.current && 'ct-current')} data-testid={`ct-register-${r.key}`}>
          <td>{fmtRange(r.from, r.end)}</td><td className="num" data-label={t('Brought forward')}>{fmtAED(n(r.bf))}</td><td className="num" data-label={t('Incurred')}>{fmtAED(n(r.incurred))}</td>
          <td className="num" data-label={t('Used')}>{fmtAED(n(r.used))}</td><td className="num" data-label={t('Carried forward')}>{fmtAED(n(r.carried))}</td>
          <td data-label={t('Status')}>{[r.sbr && t('Small Business Relief: no loss used or added'), r.final && t('Final'), r.current && t('This period')].filter(Boolean).join(' · ')}</td>
        </tr>)}
      </tbody></table>
      <p className="small muted ct-pad">{c.lossTypedUsed
        ? tf('The losses brought forward you type count for {period}, the earliest period here: losses from before PROfix. Each later period takes the figure carried forward. Losses are used up to 75% of a period\'s taxable income.', { period: c.period ? fmtRange(c.period.from, c.period.end) : c.year })
        : tf('The losses brought forward come from the register; the figure typed for the earliest period ({key}) holds the losses from before PROfix, and a figure typed for a later period is used in its place. Losses are used up to 75% of a period\'s taxable income.', { key: c.registerStart ?? '' })}</p>
    </Section>
  )
}

/** The checks for the accountant: shown against the thresholds, never worked out. */
export function CtChecks({ c }: { c: SCorpTax }) {
  return (
    <ul className="ct-checks" data-testid="ct-checks">
      {(c.checks ?? []).map(k => <li key={k.code} className={cx(k.over && 'ct-over')} data-testid={`ct-check-${k.code}`}>
        <b>{t(CHECK_TEXT[k.code].name)}</b>: {k.value == null ? t('not entered') : fmtAED(n(k.value))} · {tf('threshold {amount}', { amount: fmtAED(n(k.threshold)) })}
        <div className="small">{k.over == null ? t('Enter it if you know it, so your accountant sees it.') : k.over ? t(CHECK_TEXT[k.code].over) : t('Within the threshold.')}</div>
      </li>)}
    </ul>
  )
}

/** The tax profile popup: financial year start, first period, CT TRN, MNE group, free zone person, revenue before PROfix. */
export function CtProfileModal({ c, onClose, onSaved }: { c: SCorpTax; onClose: () => void
  /** the saved profile, shown at once: the screen's own refresh can come later than the popup is opened again */
  onSaved?: (p: SCtProfile) => void }) {
  const { busy, serverAct } = useApp()
  const saved: SCtProfile = c.profile ?? { fyStartMonth: 1, firstFrom: null, firstTo: null, ctTrn: '', mneMember: false, qfzp: false }
  const [f, setF] = useState<SCtProfile>(saved)
  const [add, setAdd] = useState({ periodEnd: '', revenue: '', note: '' })
  const edit = c.canEdit
  const dirty = JSON.stringify(f) !== JSON.stringify(saved)
  const locked = (c.register ?? []).some(r => r.final) || !!c.final
  return (
    <Modal title="Corporate tax profile" onClose={onClose} entry wide testid="ct-profile" actions={<>
      {edit && dirty && <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => ctProfileOnServer(f), t('Corporate tax profile saved.')).then(r => { if (r) { onSaved?.(r.profile); onClose() } })} data-testid="ct-profile-save">{t('Save profile')}</Btn>}
      <Btn onClick={onClose} data-testid="ct-profile-close">{t('Close')}</Btn></>}>
      <p className="small muted">{t('The tax period is worked out from these. A company that does not change them is taxed by calendar year, as before.')}</p>
      <div className="form-grid">
        <Field label="Financial year starts in"><select value={f.fyStartMonth} disabled={!edit} onChange={e => setF({ ...f, fyStartMonth: Number(e.target.value) })} data-testid="ct-fy-start">
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{t(m)}</option>)}</select></Field>
        <Field label="Corporate Tax TRN"><input value={f.ctTrn} inputMode="numeric" maxLength={15} placeholder="1xxxxxxxxxxxxxx" disabled={!edit} onChange={e => setF({ ...f, ctTrn: e.target.value.replace(/\D/g, '') })} data-testid="ct-trn" /></Field>
        <Field label="First tax period from"><input type="date" value={f.firstFrom ?? ''} disabled={!edit} onChange={e => setF({ ...f, firstFrom: e.target.value || null })} data-testid="ct-first-from" /></Field>
        <Field label="First tax period to"><input type="date" value={f.firstTo ?? ''} disabled={!edit} onChange={e => setF({ ...f, firstTo: e.target.value || null })} data-testid="ct-first-to" /></Field>
        <Field label="Member of a multinational group"><span className="check-row inline"><input type="checkbox" checked={f.mneMember} disabled={!edit} onChange={e => setF({ ...f, mneMember: e.target.checked })} data-testid="ct-mne" /> {t('Yes, the company is in an MNE group')}</span></Field>
        <Field label="Qualifying Free Zone Person"><span className="check-row inline"><input type="checkbox" checked={f.qfzp} disabled={!edit} onChange={e => setF({ ...f, qfzp: e.target.checked })} data-testid="ct-qfzp" /> {t('Yes, a Qualifying Free Zone Person')}</span></Field>
      </div>
      {locked && <p className="small muted">{t('A tax period is marked final, so the financial year and the first period cannot change until the Owner reopens it.')}</p>}
      {f.qfzp && <p className="callout warn" data-testid="ct-qfzp-note">{t('PROfix does not work out a Qualifying Free Zone Person\'s tax yet (0% on qualifying income, 9% on the rest, no AED 375,000 band, no Small Business Relief). Your accountant works it out.')}</p>}
      <h4 className="ct-sub">{t('Revenue of earlier tax periods before PROfix')}</h4>
      <p className="small muted">{t('For the Small Business Relief test: revenue must be AED 3,000,000 or less in every earlier tax period. Periods in PROfix are read from the ledger.')}</p>
      {(c.priorRevenue ?? []).length > 0 && <table className="dt ct-stack" data-testid="ct-prior"><thead><tr>{PRIOR_COLS.map(([h, num], i) => <th key={i} className={cx(num && 'num')}>{h && t(h)}</th>)}</tr></thead><tbody>
        {(c.priorRevenue ?? []).map(r => <tr key={r.periodEnd}><td>{fmtDate(r.periodEnd)}</td><td className="num" data-label={t('Revenue')}>{fmtAED(n(r.revenue))}</td><td data-label={t('Note')}>{r.note}</td>
          <td>{edit && <Btn variant="ghost" size="sm" disabled={busy} onClick={() => void serverAct(() => ctPriorDeleteOnServer(r.periodEnd), t('Revenue removed.'))} data-testid={`ct-prior-del-${r.periodEnd}`}>{t('Remove')}</Btn>}</td></tr>)}
      </tbody></table>}
      {edit && <div className="form-grid">
        <Field label="Period ended on"><input type="date" value={add.periodEnd} max={today()} onChange={e => setAdd({ ...add, periodEnd: e.target.value })} data-testid="ct-prior-end" /></Field>
        <Field label="Revenue of that period (AED)"><input type="number" min={0} value={add.revenue} onChange={e => setAdd({ ...add, revenue: e.target.value })} data-testid="ct-prior-revenue" /></Field>
        <Field label="Where the figure comes from"><input value={add.note} maxLength={200} placeholder={t('For example: audited accounts 2025')} onChange={e => setAdd({ ...add, note: e.target.value })} data-testid="ct-prior-note" /></Field>
      </div>}
      {edit && add.periodEnd && add.revenue !== '' && <div className="inline-form"><Btn disabled={busy} onClick={() => void serverAct(() => ctPriorAddOnServer(add), t('Revenue added.')).then(r => { if (r) setAdd({ periodEnd: '', revenue: '', note: '' }) })} data-testid="ct-prior-add">{t('Add revenue')}</Btn></div>}
    </Modal>
  )
}

/** Finance marks the period final once the accountant has filed the return. */
export function CtFinalModal({ c, onClose }: { c: SCorpTax; onClose: () => void }) {
  const { busy, serverAct } = useApp()
  const [on, setOn] = useState(today())
  return (
    <Modal title="Mark the period final" onClose={onClose} testid="ct-final-modal" actions={<>
      {on && <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => ctFinalOnServer(c.year, on), t('The tax period is marked final.')).then(r => { if (r) onClose() })} data-testid="ct-final-save">{t('Mark as final')}</Btn>}
      <Btn onClick={onClose}>{t('Cancel')}</Btn></>}>
      <p>{tf('Mark the workings for {period} as final once your accountant has filed the return with the FTA. PROfix does not file with the FTA. The adjustments then become read only and no provision is booked for the period; only the Owner can reopen it.', { period: fmtRange(c.from, c.end) })}</p>
      <Field label="Return filed on"><input type="date" value={on} min={c.end} max={today()} onChange={e => setOn(e.target.value)} data-testid="ct-final-date" /></Field>
    </Modal>
  )
}
/** Only the Owner reopens a final period, with a reason that goes to the audit log. */
export function CtReopenModal({ c, onClose }: { c: SCorpTax; onClose: () => void }) {
  const { busy, serverAct } = useApp()
  const [why, setWhy] = useState('')
  return (
    <Modal title="Reopen the tax period" onClose={onClose} testid="ct-reopen-modal" actions={<>
      {why.trim().length >= 5 && <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => ctReopenOnServer(c.year, why.trim()), t('The tax period is reopened.')).then(r => { if (r) onClose() })} data-testid="ct-reopen-save">{t('Reopen')}</Btn>}
      <Btn onClick={onClose}>{t('Cancel')}</Btn></>}>
      <p>{tf('Reopening lets Finance change the adjustments for {period} again. The reason is kept in the audit log.', { period: fmtRange(c.from, c.end) })}</p>
      <Field label="Reason for reopening"><textarea rows={3} value={why} maxLength={300} onChange={e => setWhy(e.target.value)} data-testid="ct-reopen-reason" /></Field>
    </Modal>
  )
}

/** The pack for the accountant: one popup, one click from Corporate Tax, and its CSV. */
export function CtPackModal({ to, onClose }: { to: string; onClose: () => void }) {
  const [p, setP] = useState<SCtPack | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { ctPackOnServer(to).then(setP, e => setErr(String((e as Error).message ?? e))) }, [to])
  const fmt = (a: string | null) => a == null ? t('Your accountant works it out') : `AED ${Number(a).toLocaleString('en-GB')}`
  return (
    <Modal title="Pack for the accountant" onClose={onClose} wide testid="ct-pack" actions={<>
      {p && <Btn variant="primary" onClick={() => downloadText(`corporate-tax-${p.period.from}-${p.period.end}.csv`, packCsv(p))} data-testid="ct-pack-csv">{t('Download CSV')}</Btn>}
      <Btn onClick={onClose} data-testid="ct-pack-close">{t('Close')}</Btn></>}>
      {!p ? <p className="muted">{err || t('Loading…')}</p> : <>
        <p className="callout warn" data-testid="ct-pack-notice"><b>{t('Estimate for the accountant. PROfix does not file with the FTA. Check every figure before filing on EmaraTax.')}</b></p>
        <dl className="ct-pack-head">
          <dt>{t('Company')}</dt><dd>{p.company}</dd>
          <dt>{t('Corporate Tax TRN')}</dt><dd>{p.ctTrn || t('not entered')}</dd>
          <dt>{t('Tax period')}</dt><dd>{fmtRange(p.period.from, p.period.end)}</dd>
          <dt>{t('Return and payment due')}</dt><dd>{fmtDate(p.due)}</dd>
          <dt>{t('Revenue for the period')}</dt><dd>{fmt(p.revenue)}</dd>
          <dt>{t('Small Business Relief')}</dt><dd>{t(p.sbr ? 'Elected: tax nil' : p.sbrEligible ? 'Available, not elected' : 'Not available')}</dd>
          {p.qfzp && <><dt>{t('Qualifying Free Zone Person')}</dt><dd>{t('Yes: the tax is not worked out by PROfix')}</dd></>}
          {p.final && <><dt>{t('Marked final')}</dt><dd>{tf('Filed on {date}', { date: fmtDate(p.final.on) })}</dd></>}
        </dl>
        <table className="dt ct-pack-lines" data-testid="ct-pack-lines"><thead><tr>{PACK_COLS.map(([h, num]) => <th key={h} className={cx(num && 'num')}>{t(h)}</th>)}</tr></thead><tbody>
          {p.lines.map((l, i) => <tr key={i} className={cx(l.sub && 'ct-sub-line')} data-testid={`ct-pack-${l.field}${l.sub ? '-sub' : ''}`}>
            <td>{l.field}</td><td>{t(l.label)}{l.note && <div className="small muted">{l.note}</div>}</td><td className="num">{fmt(l.amount)}</td></tr>)}
        </tbody></table>
        <p className="small muted">{t('Whole dirhams, in the order of the FTA return guide (CTGTXR1). The tax loss register and the checks are in the CSV too.')}</p>
      </>}
    </Modal>
  )
}
