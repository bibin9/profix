import { useState } from 'react'
import { AGE_PRESETS, boundsKey, boundsOf, parseBounds } from '../lib/ageBuckets'
import { t as tr } from '../lib/i18n'

/**
 * Client notes 17 Dec (4.1): the "Age buckets" choice on the ageing reports. A ready set, or "Custom…" to type the day
 * limits (such as 15, 30, 45, 60, 90); the table, chart, totals, print and export all follow the choice.
 */
export function AgeBucketPicker({ value, onChange, testid = 'age-buckets' }: { value: string | undefined; onChange: (key: string) => void; testid?: string }) {
  const key = boundsKey(boundsOf(value))
  const preset = AGE_PRESETS.some(p => p.id === key)
  const [custom, setCustom] = useState(!preset)
  const [text, setText] = useState(boundsOf(value).join(', '))
  const [err, setErr] = useState('')
  const apply = () => {
    const p = parseBounds(text)
    if ('error' in p) { setErr(tr(p.error)); return }
    setErr(''); onChange(boundsKey(p.bounds))
  }
  return <>
    <label className="tf age-set"><span>{tr('Age buckets')}</span>
      <select data-rf="0" value={custom ? 'custom' : key} data-testid={testid} onChange={e => {
        if (e.target.value === 'custom') { setCustom(true); setText(boundsOf(value).join(', ')); return }
        setCustom(false); setErr(''); onChange(e.target.value)
      }}>
        {AGE_PRESETS.map(p => <option key={p.id} value={p.id}>{tr(p.label)}</option>)}
        <option value="custom">{tr('Custom…')}</option>
      </select></label>
    {custom && <label className="tf age-custom"><span>{tr('Day limits')}</span>
      <span className="age-custom-row">
        <input data-rf="0" dir="ltr" value={text} onChange={e => { setText(e.target.value); setErr('') }} onKeyDown={e => { if (e.key === 'Enter') apply() }} placeholder="15, 30, 45, 60, 90" aria-invalid={!!err} data-testid={`${testid}-custom`} />
        <button type="button" className="btn btn-sm" onClick={apply} data-testid={`${testid}-apply`}>{tr('Apply')}</button>
      </span>
      {err && <small className="field-error" data-testid={`${testid}-error`}>{err}</small>}
    </label>}
  </>
}
