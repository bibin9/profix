/* The lines of a journal entered in a foreign currency: each account with the amount as typed, in that currency, and its
 * value in the books beside it. One table for the draft and for the posted journal, on screen and on a phone (26 Dec). */
import { useApp } from '../lib/store'
import { t as tx, tAccount } from '../lib/i18n'
import { fmtFx } from '../lib/currency'
import { currencyCode, fmtAED, round2 } from '../lib/util'

export interface FxJournalLine { account: string; debit: number; credit: number; /** as typed, in the journal's currency */ fxDebit: number; fxCredit: number; note?: string }

export function FxJournalLines({ lines, currency, testid, notes }: { lines: FxJournalLine[]; currency: string; testid: string; notes?: boolean }) {
  const { idx } = useApp()
  const name = (code: string) => tAccount(idx.data.accounts.find(a => a.code === code)?.name)
  const fx = (n: number) => n ? fmtFx(n, currency) : '', own = (n: number) => n ? fmtAED(n) : ''
  const heads = [`${tx('Debit')} (${currency})`, `${tx('Credit')} (${currency})`, `${tx('Debit')} (${currencyCode()})`, `${tx('Credit')} (${currencyCode()})`]
  const sum = (k: 'debit' | 'credit' | 'fxDebit' | 'fxCredit') => round2(lines.reduce((s, l) => s + l[k], 0))
  return <table className="dt compact-table dt-stack" data-testid={testid}><thead><tr><th>{tx('Account')}</th>{heads.map(h => <th key={h} className="num">{h}</th>)}</tr></thead>
    <tbody>{lines.map((l, i) => <tr key={i}><td>{l.account} {name(l.account)}{notes && l.note ? <div className="small muted">{l.note}</div> : null}</td>
      <td className="num">{fx(l.fxDebit)}</td><td className="num">{fx(l.fxCredit)}</td><td className="num">{own(l.debit)}</td><td className="num">{own(l.credit)}</td></tr>)}
      <tr className="total-row" data-testid={`${testid}-total`}><td><b>{tx('Total')}</b></td><td className="num"><b>{fx(sum('fxDebit'))}</b></td><td className="num"><b>{fx(sum('fxCredit'))}</b></td><td className="num"><b>{own(sum('debit'))}</b></td><td className="num"><b>{own(sum('credit'))}</b></td></tr></tbody></table>
}
