import { WrapSelect } from './MasterSelect'
import { t as tr } from '../lib/i18n'
import { TAXABILITY, taxLabel, type TaxCodeRow } from '../lib/taxCodes'

/**
 * BRD v1.3, stream E: a line's tax code, picked from the Tax Codes master, with its taxability (Standard rated, Zero rated,
 * Exempt, Out of scope, Reverse charge) written under it. `locked`: the code cannot change (an overseas supplier is
 * always reverse charge), so it is shown, not offered.
 */
export function TaxCodeSelect({ value, choices, all, onChange, label, testid, locked, held }: {
  value: string; choices: TaxCodeRow[]; all: TaxCodeRow[]; onChange: (code: string) => void; label: string; testid: string; locked?: boolean
  /** Round 7 (BR-98 with BR-91): the line's tax code stays, for the reason given (goods already came in on a purchase order line). */
  held?: string
}) {
  const cur = all.find(c => c.code === value)
  // a code no longer offered (switched off in the master, say) still shows as it is, so the line never looks blank
  const opts = cur && !choices.some(c => c.code === cur.code) ? [cur, ...choices] : choices
  // one line, as tall as every other document line (BR-49): the taxability is in each option ("ZR · Zero rated"), not under it
  return <span className="tax-cell" data-kind={cur?.kind}>
    <WrapSelect className="tax-sel" value={value} disabled={locked || !!held || opts.length < 2} onChange={e => onChange(e.target.value)} aria-label={label} data-testid={testid}
      title={held ? held : locked ? tr('An overseas supplier is always reverse charge.') : cur ? `${cur.name} · ${tr(TAXABILITY[cur.kind])}` : undefined}>
      {opts.map(c => <option key={c.code} value={c.code}>{taxLabel(c, tr)}</option>)}
    </WrapSelect>
  </span>
}
