import { useInReportBar } from './ReportFilters'
import { DateSlicer } from './DateSlicer'
import { t, tAttr } from '../lib/i18n'

/** From and To for a report that has no dates of its own (client, 31 Dec: "Date range in all report"). Empty is all dates. */
export function DateSpan({ from, to, onChange, testid }: { from: string; to: string; onChange: (from: string, to: string) => void; testid: string }) {
  const inBar = useInReportBar() // the report's own Clear beside Filters puts the dates back (2 Jan)
  return <>
    <label className="tf"><span>{t('From')}</span><input type="date" value={from} max={to || undefined} onChange={e => onChange(e.target.value, to)} aria-label={tAttr('From')} data-testid={`${testid}-from`} /></label>
    <label className="tf"><span>{t('To')}</span><input type="date" value={to} min={from || undefined} onChange={e => onChange(from, e.target.value)} aria-label={tAttr('To')} data-testid={`${testid}-to`} /></label>
    <DateSlicer from={from} to={to} onChange={onChange} testid={`${testid}-slicer`} />
    {(from || to) && !inBar && <button type="button" className="btn btn-sm" onClick={() => onChange('', '')} data-testid={`${testid}-all`}>{t('All dates')}</button>}
  </>
}
