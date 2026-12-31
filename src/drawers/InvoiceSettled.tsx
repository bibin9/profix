import { useEffect, useState } from 'react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Section } from '../components/ui'
import { PAY_METHOD_LABEL } from '../components/CashVat'
import { invoiceDetailOnServer, type SInvSettled } from '../lib/server'
import { ReleaseForm } from './Deposit'
import { t } from '../lib/i18n'
import { fmtAED, fmtDate, round2 } from '../lib/util'
import type { Invoice } from '../lib/types'

const KIND: Record<SInvSettled['kind'], string> = { receipt: 'Payment', deposit: 'Deposit', credit: 'Credit note', contra: 'Set off against their bills' }

/**
 * Client list 23 Dec (SI-05, DA-03): what the invoice comes to, the payments and the deposits set against it, each with its
 * document number, and what is still owed. Finance takes a deposit back, or moves it to another invoice, from its row.
 */
export function InvoiceSettled({ inv, bal }: { inv: Invoice; bal: number }) {
  const { idx, openDrawer, can, screenOpen } = useApp()
  const [rows, setRows] = useState<SInvSettled[] | null>(null)
  const [sel, setSel] = useState('')
  useEffect(() => {
    let live = true
    invoiceDetailOnServer(inv.id).then(r => { if (live) setRows(r.settled ?? []) }, () => { if (live) setRows(null) })
    return () => { live = false }
  }, [inv.id, idx])
  if (!rows?.length) return null
  const sum = (k: SInvSettled['kind'][]) => round2(rows.filter(r => k.includes(r.kind)).reduce((s, r) => s + Number(r.amount), 0))
  const pays = sum(['receipt', 'contra']), deps = sum(['deposit']), credits = sum(['credit'])
  // an opening balance or an old settlement kept without its document
  const other = round2(inv.paid + (inv.credits ?? 0) - pays - deps - credits)
  const fin = can('finance', 'view')
  const open = (r: SInvSettled): DrawerSpec | null => r.kind === 'credit' ? { kind: 'srn', id: r.id } : !fin ? null : r.kind === 'receipt' && screenOpen('finance', 'receipts') ? { kind: 'payment', id: r.id } : r.kind === 'deposit' && screenOpen('finance', 'customer-advances') ? { kind: 'deposit', side: 'customer', id: r.id } : null
  const use = rows.find(r => r.useId && r.useId === sel)
  return <Section title="Payments and deposits">
    <table className="dt dt-stack" data-testid="inv-settled"><thead><tr><th>{t('Type')}</th><th>{t('Document')}</th><th>{t('Date')}</th><th className="num">{t('Amount')}</th><th /></tr></thead>
      <tbody>{rows.map((r, i) => { const to = open(r)
        return <tr key={r.kind + r.id + i} data-testid={`inv-settled-${r.docNo}`}><td data-stack-label={t('Type')}>{t(KIND[r.kind])}{r.method && <span className="muted small"> · {t(PAY_METHOD_LABEL[r.method])}</span>}{r.auto && <span className="muted small"> · {t('automatically')}</span>}</td>
          <td data-stack-label={t('Document')}>{to ? <button type="button" className="link" onClick={() => openDrawer({ ...to, keep: true } as DrawerSpec)}>{r.docNo}</button> : r.docNo}</td>
          <td data-stack-label={t('Date')}>{fmtDate(r.date)}</td><td className="num" data-stack-label={t('Amount')}>{fmtAED(Number(r.amount))}</td>
          <td>{r.kind === 'deposit' && r.useId && can('finance', 'post') && screenOpen('finance', 'customer-advances') && sel !== r.useId && <button type="button" className="link small" onClick={() => setSel(r.useId!)} data-testid={`inv-release-${r.docNo}`}>{t('Take back or move')}</button>}</td></tr> })}</tbody></table>
    {use && <ReleaseForm side="customer" advanceId={use.id} use={{ id: use.useId!, amount: Number(use.amount), docId: inv.id }} docNo={inv.no} onDone={() => setSel('')} />}
    <div className="totals" data-testid="inv-settled-totals"><span>{t('Invoice total')} {fmtAED(inv.total)}</span><span>{t('Payments')} <b data-testid="inv-settled-pay">{fmtAED(pays)}</b></span><span>{t('Deposits')} <b data-testid="inv-settled-dep">{fmtAED(deps)}</b></span>
      {credits > 0 && <span>{t('Credit notes')} {fmtAED(credits)}</span>}{Math.abs(other) > 0.004 && <span>{t('Other')} {fmtAED(other)}</span>}
      <span>{t(bal < 0 ? 'Credit due to customer' : 'Balance due')} <b>{fmtAED(Math.abs(bal))}</b></span></div>
  </Section>
}
