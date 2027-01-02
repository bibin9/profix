import { Fragment, useEffect, useRef, useState, type ComponentType, type ReactNode, type Ref } from 'react'
import { tAttr } from '../lib/i18n'
import { readRich, richGroups, type RichFormat, type RichLine } from '../lib/richText'

export interface RichBox { focus: () => void; /** at the cursor */ insert: (words: string) => void; /** in place of the last n letters before the cursor */ replaceBefore: (n: number, words: string) => void }
export interface RichTextProps {
  value: string
  onChange?: (value: string) => void
  /** whatsapp: only what WhatsApp can show, kept with WhatsApp's own marks */
  format?: RichFormat
  /** one line (the footer): no headings and no lists */
  inline?: boolean
  maxLength?: number
  placeholder?: string
  rows?: number
  readOnly?: boolean
  autoFocus?: boolean
  box?: Ref<RichBox>
  /** what is written before the cursor in its line, each time it moves; null while words are selected */
  onCaret?: (before: string | null) => void
  /** a key the screen takes first: true when it did */
  onKey?: (e: KeyboardEvent) => boolean
  'aria-label'?: string
  'data-testid'?: string
}

type Editor = ComponentType<RichTextProps & { name: string; required: boolean }>
let loaded: Editor | null = null
const load = () => import('./RichEditor').then(m => (loaded = m.default as Editor))

/**
 * The one rich text box of PROfixs (client request, 30 Dec 2026): notes, printed text, descriptions, emails and WhatsApp messages.
 * Its text is kept as described in lib/richText. Used inside a <Field> or alone. When the editor cannot be loaded (no connection),
 * the plain box is there instead and nothing typed is lost.
 */
export function RichText(p: RichTextProps) {
  const [Editor, setEditor] = useState<Editor | null>(() => loaded)
  const [plain, setPlain] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const [field, setField] = useState({ name: '', required: false })
  useEffect(() => { if (!Editor) load().then(e => setEditor(() => e), () => setPlain(true)) }, [Editor])
  // a <Field> is a <label>, which would press the first button of the toolbar when its name or the text is clicked
  useEffect(() => {
    const label = root.current?.closest('label')
    if (!label) return
    const click = (e: MouseEvent) => {
      const at = e.target as HTMLElement
      if (at.closest('.rt a, .fh, input')) { if (at.closest('.rt')) e.preventDefault(); return }
      e.preventDefault()
      if (!root.current?.contains(at)) root.current?.querySelector<HTMLElement>('.rt-box')?.focus()
    }
    label.addEventListener('click', click)
    return () => label.removeEventListener('click', click)
  }, [])
  useEffect(() => {
    const label = root.current?.closest<HTMLElement>('label.field')
    const next = { name: label?.querySelector('.field-label')?.firstChild?.textContent ?? '', required: label?.classList.contains('field-required') ?? false }
    setField(f => f.name === next.name && f.required === next.required ? f : next)
  })
  return <div className={p.readOnly ? 'rt rt-read' : 'rt'} ref={root}>
    {Editor ? <Editor {...p} name={p['aria-label'] ?? field.name} required={field.required} />
      : plain ? <textarea className="rt-plain" rows={p.inline ? 1 : p.rows ?? 3} value={p.value} maxLength={p.maxLength} readOnly={p.readOnly} placeholder={p.placeholder} aria-label={p['aria-label']} data-testid={p['data-testid']} onChange={e => p.onChange?.(e.target.value)} />
        : <div className="rt-wait" role="status" style={{ ['--rows' as string]: p.inline ? 1 : p.rows ?? 3 }} aria-busy="true" aria-label={tAttr('Loading')} />}
  </div>
}

/** Rich text as it reads. `words` draws the plain words of a run its own way (the colleagues named in a note). */
export function RichView({ text, format = 'doc', words = w => w, className, testid, as: As = 'div' }: { text: string; format?: RichFormat; words?: (text: string) => ReactNode; className?: string; testid?: string; as?: 'div' | 'span' }) {
  const line = (l: RichLine) => l.runs.map((r, i) => {
    let x: ReactNode = words(r.text)
    if (r.s) x = <s>{x}</s>
    if (r.u) x = <u>{x}</u>
    if (r.i) x = <em>{x}</em>
    if (r.b) x = <strong>{x}</strong>
    return r.href ? <a key={i} href={r.href} target="_blank" rel="noopener noreferrer nofollow" onClick={e => e.stopPropagation()}>{x}</a> : <Fragment key={i}>{x}</Fragment>
  })
  // inside a line of text (a table cell, a sentence) there is no room for blocks: the lines follow each other
  if (As === 'span') return <span className={`rich ${className ?? ''}`} data-testid={testid}>{readRich(text, format).map((l, i) => <Fragment key={i}>{i > 0 && '\n'}{l.kind === 'ul' ? '• ' : l.kind === 'ol' ? `${l.n}. ` : ''}{l.kind === 'h' ? <strong>{line(l)}</strong> : line(l)}</Fragment>)}</span>
  return <div className={`rich ${className ?? ''}`} data-testid={testid}>{richGroups(readRich(text, format)).map((g, i) => 'lines' in g
    ? g.kind === 'ul' ? <ul key={i}>{g.lines.map((l, k) => <li key={k} dir="auto">{line(l)}</li>)}</ul> : <ol key={i}>{g.lines.map((l, k) => <li key={k} value={l.n} dir="auto">{line(l)}</li>)}</ol>
    : <p key={i} dir="auto" className={g.kind === 'h' ? 'rich-h' : undefined}>{g.line.runs.length ? line(g.line) : <br />}</p>)}</div>
}
