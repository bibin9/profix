import './Flow.css'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBackLayer } from '../lib/backLayer'
import { ChevronLeft, X } from 'lucide-react'
import { t } from '../lib/i18n'

/**
 * A contextual side panel over the right edge of the document it was opened from (BRD v1.2, BR-53 price history and BR-54
 * linked documents). The document stays open under it with everything typed in it: the panel never closes, resets or
 * replaces the document. Esc or Close shuts the panel only, and the cursor goes back to the button that opened it.
 */
export function SidePanel({ title, sub, anchor, onClose, children, testid, closeTestid, below }: {
  title: ReactNode; sub?: ReactNode
  /** the button that opened the panel: the panel sits in that button's document, and focus returns to it on close */
  anchor: HTMLElement | null
  onClose: () => void; children: ReactNode; testid: string; closeTestid?: string
  /** the list behind a figure on a page: full screen with Back (29 Dec, as behind a report's figure). A document opened from it
   *  comes over it, and the list is still there when it closes */
  below?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const [host] = useState<HTMLElement>(() => (anchor?.closest('aside.drawer') as HTMLElement | null) ?? document.body)
  const close = useRef(onClose)
  useBackLayer(onClose)
  useLayoutEffect(() => { close.current = onClose })
  // the panel takes the cursor as it opens; when it closes the cursor goes back to where the user was
  useEffect(() => {
    box.current?.focus()
    return () => { if (anchor?.isConnected) anchor.focus() }
  }, [anchor])
  // Esc closes the panel and not the document under it (the document's own Esc listens on window, after this one)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.modal-wrap') || (below && document.querySelector('.drawer-wrap'))) return
      e.stopImmediatePropagation(); e.preventDefault(); close.current()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [below])
  return createPortal(
    <section className={host === document.body ? below ? 'side-panel side-panel-page side-panel-below' : 'side-panel side-panel-page' : 'side-panel'} role="complementary" aria-label={typeof title === 'string' ? t(title) : undefined} tabIndex={-1} ref={box} data-testid={testid}>
      <header className="side-panel-head">
        {below && <button type="button" className="icon-btn drawer-back" onClick={onClose} data-testid={`${testid}-back`}><ChevronLeft size={20} aria-hidden /><span>{t('Back')}</span></button>}
        <div className="side-panel-titles"><h3>{typeof title === 'string' ? t(title) : title}</h3>{sub && <div className="small muted">{sub}</div>}</div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={t('Close')} data-testid={closeTestid ?? `${testid}-close`}><X size={18} /></button>
      </header>
      <div className="side-panel-body">{children}</div>
    </section>, host)
}
