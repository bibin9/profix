import { useState, type KeyboardEvent, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { PilcrowRight } from 'lucide-react'
import { t, tAttr } from '../lib/i18n'
import { isRich, toPlain } from '../lib/richText'
import { RichText } from './RichText'
import { Btn, Field, Modal } from './ui'

/** The description of one row of a grid (30 Dec): still a small box to type in, so the row stays one line. Its button opens the
 *  rich text box at the side, for bold words, lists and links; a description that has any shows its words here and is changed there. */
export function DescBox({ value, onChange, name, input, className, disabled, placeholder, title, label, testid, onLeave }: { value: string; onChange: (value: string) => void; /** the item, for the heading of the side panel */ name: string
  /** a single line, where the row has no room to grow */ input?: boolean; className?: string; disabled?: boolean; placeholder?: string; title?: string; label: string; testid: string; onLeave?: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const rich = isRich(value), flat = rich ? toPlain(value).replace(/\s*\n\s*/g, ' ') : value, open = () => { if (!disabled) setDraft(value) }
  const box = {
    className: rich ? `${className ?? ''} desc-flat` : className, disabled, placeholder, title: rich ? toPlain(value) : title, 'aria-label': label, 'data-testid': testid, maxLength: 2000, value: flat, readOnly: rich,
    onClick: (_e: MouseEvent) => { if (rich) open() },
    onKeyDown: (e: KeyboardEvent) => {
      const mark = (e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyB' || e.code === 'KeyI')
      if (mark || (rich && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)) { e.preventDefault(); open() }
    },
  }
  const save = () => { const v = draft!.trim(); setDraft(null); onChange(toPlain(v).trim() ? v : ''); if (!toPlain(v).trim()) onLeave?.('') }
  return <>
    {input ? <input {...box} onChange={e => onChange(e.target.value)} onBlur={e => onLeave?.(e.target.value)} /> : <textarea {...box} rows={1} onChange={e => onChange(e.target.value)} onBlur={e => onLeave?.(e.target.value)} />}
    {!disabled && <button type="button" className={rich ? 'desc-fmt on' : 'desc-fmt'} tabIndex={-1} aria-label={`${tAttr('Format the description')}: ${name}`} title={tAttr('Format the description')} onClick={open} data-testid={`fmt-${testid}`}><PilcrowRight size={14} aria-hidden="true" /></button>}
    {draft !== null && createPortal(<Modal side title={t('Description')} testid="desc-pop" onClose={() => setDraft(null)} actions={<><Btn variant="primary" onClick={save} data-testid="desc-done">Done</Btn><Btn onClick={() => setDraft(null)}>Cancel</Btn></>}>
      <p className="small muted">{name}</p>
      <Field label="Description" wide><RichText autoFocus rows={8} maxLength={2000} value={draft} onChange={setDraft} data-testid="desc-rich" /></Field></Modal>, document.body)}
  </>
}
