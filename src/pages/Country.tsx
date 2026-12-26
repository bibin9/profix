import { t, tAttr } from '../lib/i18n'
import { CheckCircle2, Globe2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { COUNTRY_PACKS, countryOf, setCountry } from '../lib/country'
import { PageHeader, Section, KV, Badge } from '../components/ui'
import { cx } from '../lib/util'

export function CountryPage() {
  const { idx, act, can, server } = useApp()
  const c = idx.data.company
  const p = countryOf(c)
  const edit = can('settings', 'create')
  // UAT 26 Dec: the server's tax, customer and payroll rules are the UAE's, so another country cannot be switched on there yet
  const ready = (id: string) => !server || id === p.id
  return (
    <div>
      <PageHeader title="Country & Compliance" subtitle={<span className="muted">The core is the same everywhere; a country pack adds the local tax, payroll and compliance rules. Change it and new documents follow the new rules; documents already issued keep theirs.</span>} />
      <div className="country-grid" role="radiogroup" aria-label={tAttr('Country')}>
        {COUNTRY_PACKS.map(x => <button key={x.id} role="radio" aria-checked={p.id === x.id} disabled={!edit || !ready(x.id)} className={cx('country-card', p.id === x.id && 'on')} data-testid={`country-${x.id}`}
          onClick={() => { if (!server) act(d => setCountry(d, x.id), `${x.name} pack switched on.`) }}>
          <span className="country-flag" aria-hidden>{x.flag}</span><b>{x.name}</b>
          <span className="small muted">{x.currency} · {x.tax.rate ? `${x.tax.name} ${Math.round(x.tax.rate * 100)}%` : 'No VAT'}</span>
          {!ready(x.id) ? <Badge>{t('Not available yet')}</Badge> : x.depth === 'full' ? <Badge tone="teal">Full pack</Badge> : <Badge>Core pack</Badge>}
        </button>)}
      </div>
      {server && <p className="small muted" data-testid="country-ready">{t('Tax, customer and payroll rules are ready for the United Arab Emirates. The other countries can be chosen here once their rules are built.')}</p>}
      <Section title={<span><Globe2 size={16} aria-hidden /> {p.flag} {p.name}</span>}>
        <div data-testid="country-pack"><KV items={[
          ['Currency', p.currency],
          [p.tax.name, p.tax.rate ? `${Math.round(p.tax.rate * 1000) / 10}% standard rate · ${p.tax.return}` : p.tax.return],
          ['Tax number', `${p.tax.idLabel} (${p.tax.idHint})`],
          [p.corporate.name, p.corporate.rule],
          ['E-invoicing', p.einvoice],
          ['Wage file', p.payroll.wageFile ?? 'Bank transfer list'],
          ['Social security', p.payroll.social],
          [p.payroll.eos?.name ?? 'End of service', p.payroll.eos?.rule ?? 'No statutory end-of-service benefit'],
          ...(p.payroll.visas ? [['Visas and permits', p.payroll.visas] as [string, string]] : []),
          ...(p.payroll.payrollCards ? [['Payroll cards', 'Salary to prepaid payroll cards for staff without a bank account, in the same WPS file'] as [string, string]] : []),
        ]} /></div>
        <ul className="country-on small">
          <li><CheckCircle2 size={14} aria-hidden /> {p.tax.rate ? `Sales and purchase documents charge ${p.tax.name} at ${Math.round(p.tax.rate * 1000) / 10}%` : 'Sales and purchase documents carry no tax line'}</li>
          {p.id === 'ae' ? <><li><CheckCircle2 size={14} aria-hidden /> VAT 201 return and Corporate Tax screens</li><li><CheckCircle2 size={14} aria-hidden /> WPS SIF file, gratuity, final settlement, visas and payroll cards</li></>
            : <li className="muted">UAE VAT 201 and Corporate Tax screens are switched off for this country.</li>}
          {!p.payroll.eos && <li className="muted">The End of Service screen is switched off: there is no statutory benefit.</li>}
        </ul>
        <p className="small muted">The sample data stays the UAE demo company; the pack changes the rules for what you create next.</p>
        <p className="small muted" data-testid="country-group-note">A branch in another country, such as a Qatar branch of a UAE trader, runs as its own company: add it in Finance › Group Companies and pick its country. It keeps its own tax number and currency and is consolidated into the group in AED.</p>
      </Section>
    </div>
  )
}
