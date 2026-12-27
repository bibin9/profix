import type { ReactNode } from 'react'
import { t } from '../lib/i18n'

/**
 * A master form on one page with headed segments instead of tabs (BRD v1.3: BR-75 for customers and suppliers, BR-85 to
 * BR-87 for items). A short jump bar at the top skips to a segment; it stays at the top while the page scrolls.
 * Segments carry data-tab-pane and the jump buttons data-tab-for, so a failed save still marks the segment that holds the
 * field to fix (markInvalidFields in ui.tsx) and then scrolls to the field itself.
 */
export type JumpSeg = [id: string, label: string, note?: string]

export function FormJump({ segs, testidPrefix = 'form-jump', navTestid = 'form-jump', label = 'Jump to' }: { segs: JumpSeg[]; testidPrefix?: string; navTestid?: string; label?: string }) {
  const go = (id: string, el: HTMLElement) => {
    const body = el.closest('.drawer-body') ?? el.closest('.drawer') ?? document
    const seg = body.querySelector<HTMLElement>(`[data-seg="${id}"]`)
    if (!seg) return
    // the first segment goes to the very top; the rest sit just under the jump bar
    const box = el.closest<HTMLElement>('.drawer-body')
    if (box) {
      const bar = el.closest<HTMLElement>('.form-jump')?.offsetHeight ?? 0
      const top = seg.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - bar - 6
      box.scrollTo({ top: segs[0]?.[0] === id ? 0 : Math.max(0, top) })
    } else seg.scrollIntoView({ block: 'start' })
  }
  return (
    <nav className="form-jump" aria-label={t(label)} data-testid={navTestid}>
      <span className="form-jump-label small muted">{t(label)}</span>
      {segs.map(([id, text, note]) => (
        <button key={id} type="button" className="form-jump-btn" data-tab-for={id} onClick={e => go(id, e.currentTarget)} data-testid={`${testidPrefix}-${id}`}>
          {t(text)}{note ? <span className="tab-note"> · {note}</span> : null}
        </button>))}
    </nav>
  )
}

export function FormSeg({ id, title, hint, children, testid }: { id: string; title: string; hint?: ReactNode; children: ReactNode; testid?: string }) {
  return (
    <section className="form-seg" data-seg={id} data-tab-pane={id} aria-labelledby={`seg-h-${id}`} data-testid={testid ?? `seg-${id}`}>
      <h3 className="form-seg-title" id={`seg-h-${id}`}>{t(title)}</h3>
      {hint ? <p className="small muted form-seg-hint">{typeof hint === 'string' ? t(hint) : hint}</p> : null}
      {children}
    </section>
  )
}
