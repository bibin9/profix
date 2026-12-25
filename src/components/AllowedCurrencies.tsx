import { X } from 'lucide-react'
import { currencyChoices, currencyOptions } from '../lib/currency'
import { t, tf } from '../lib/i18n'
import { useApp } from '../lib/store'
import { currencyCode } from '../lib/util'
import { fieldHelp } from '../lib/help/fields'
import { CurrencySelect } from './CurrencySelect'
import { FieldHelp } from './FieldHelp'

/**
 * The currencies a customer may be sold in: none picked means any. Picking the first one brings the billing currency in
 * too, as it always counts, so it can be taken off only when it is the last one left.
 */
export function AllowedCurrencies({ value, billing, onChange }: { value?: string[]; billing: string; onChange: (v: string[] | undefined) => void }) {
  const { idx } = useApp()
  const picked = value?.length ? [...new Set([billing, ...value])] : []
  const home = { code: currencyCode(), name: currencyCode() === 'AED' ? 'UAE Dirham' : currencyCode() }
  const left = [home, ...currencyOptions(idx.data)].filter(c => !picked.includes(c.code))
  const nameOf = (c: string) => c === home.code ? home.name : currencyChoices(idx.data, [c])[0]?.name ?? c
  const add = (c: string) => { if (c) onChange([...new Set([billing, ...picked, c])]) }
  const drop = (c: string) => { const rest = picked.filter(x => x !== c); onChange(rest.length ? rest : undefined) }
  const help = fieldHelp('Allowed currencies')
  return <div className="field allowed-cur" role="group" aria-label={t('Allowed currencies')} data-testid="party-allowed">
    <span className="field-label">{t('Allowed currencies')}{help && <FieldHelp label="Allowed currencies" hkey="allowed-currencies" text={help.text} />}</span>
    <CurrencySelect value="" onChange={add} choices={left} base={{ value: '', label: t(picked.length ? 'Add another currency…' : 'Any currency') }} aria-label={t('Add an allowed currency')} testid="party-allowed-add" />
    {picked.length > 0 && <span className="chips" data-testid="party-allowed-list">{picked.map(c => <span key={c} className="chip" title={nameOf(c)} data-testid={`party-allowed-${c}`}>{c}{c === billing && <span className="muted small">{t('billing')}</span>}
      {(c !== billing || picked.length === 1) && <button type="button" onClick={() => drop(c)} aria-label={tf('Remove {name}', { name: c })} data-testid={`party-allowed-remove-${c}`}><X size={13} aria-hidden /></button>}</span>)}</span>}
    <span className="field-hint">{t(picked.length ? 'Sales documents for this customer offer only these' : 'Pick currencies to limit what sales documents offer')}</span>
  </div>
}
