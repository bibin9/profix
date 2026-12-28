import { useEffect, useRef, useState } from 'react'
import { Pencil, Rows3, Rows4 } from 'lucide-react'
import { useApp } from '../lib/store'
import { fmtAED, round4 } from '../lib/util'
import { t, tAttr, tf } from '../lib/i18n'

/** Number cell that turns into an input on double-click (or the pencil). Enter saves, Escape cancels. */
export function InlineNumber({ value, onSave, money, disabled, label, testid }: { value: number; onSave: (v: number) => boolean | void; money?: boolean; disabled?: boolean; label: string; testid?: string }) {
  const [edit, setEdit] = useState(false)
  const [v, setV] = useState(String(round4(value)))
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (edit) { setV(String(round4(value))); setTimeout(() => ref.current?.select(), 0) } }, [edit, value])
  const show = money ? fmtAED(value) : value.toLocaleString('en-US')
  if (disabled) return <>{show}</>
  const commit = () => {
    const n = Number(v)
    if (!isFinite(n) || n < 0 || v.trim() === '') { setEdit(false); return }
    if (n !== round4(value)) onSave(money ? Math.round(n * 100) / 100 : Math.round(n))
    setEdit(false)
  }
  if (edit) return (
    <input ref={ref} className="inline-input" type="number" min={0} step={money ? '0.01' : '1'} value={v} aria-label={label} data-testid={testid}
      onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onChange={e => setV(e.target.value)} onBlur={commit}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') commit(); else if (e.key === 'Escape') setEdit(false) }} />
  )
  return (
    <span className="inline-edit" onDoubleClick={e => { e.stopPropagation(); setEdit(true) }} title={tAttr('Double-click to edit')}>
      {show}
      <button type="button" className="inline-pen" aria-label={tf('Edit {what}', { what: label })} onClick={e => { e.stopPropagation(); setEdit(true) }} data-testid={testid ? `${testid}-btn` : undefined}><Pencil size={12} /></button>
    </span>
  )
}

/** Compact or comfortable table rows; one setting for the whole app. */
export function DensityToggle() {
  const { prefs, setPrefs } = useApp()
  const compact = prefs.density === 'compact'
  return (
    <div className="seg density" role="group" aria-label={t('Table density')}>
      <button className={!compact ? 'on' : ''} aria-pressed={!compact} onClick={() => setPrefs(p => ({ ...p, density: 'comfortable' }))} title={t('Comfortable tables')} data-testid="density-comfortable"><Rows3 size={15} /></button>
      <button className={compact ? 'on' : ''} aria-pressed={compact} onClick={() => setPrefs(p => ({ ...p, density: 'compact' }))} title={t('Compact tables')} data-testid="density-compact"><Rows4 size={15} /></button>
    </div>
  )
}
