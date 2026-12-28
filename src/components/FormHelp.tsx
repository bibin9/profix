import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleHelp, X } from 'lucide-react'
import { useBackLayer } from '../lib/backLayer'
import { formHelpOf, helpAt, stepsOn } from '../lib/help/formHelp'
import { SCREEN_HELP } from '../lib/help/screens'
import { WORKFLOWS } from '../lib/help/workflows'
import { t, tAttr } from '../lib/i18n'
import { AskHelp } from './AskHelp'
import { DrawerSpecOf } from './drawerSpec'
import { Clicks, ScreenBody } from './HelpParts'
import { labelOf } from './helpScope'

/** The ? in the head of every form and document (28 Dec): how to fill in what is in front of the user, over it. The form
 *  under it stays as it is, with everything typed on it, and nothing in this help leaves it. */
export function FormHelp({ title, help }: { title?: string; /** its help, for a popup that is not a panel (Modal): '<screen>#<steps to put first>' */ help?: string }) {
  const [open, setOpen] = useState(false)
  const spec = useContext(DrawerSpecOf)
  const at = help ? helpAt(help) : formHelpOf(spec)
  const close = useCallback(() => setOpen(false), [])
  if (!at) return null
  return <>
    <button type="button" className="icon-btn form-help-btn" onClick={() => setOpen(true)} aria-label={tAttr('How to fill in this form')} title={tAttr('Help')} data-testid="form-help"><CircleHelp size={18} /></button>
    {open && createPortal(<FormHelpPanel at={at} title={title} close={close} />, document.body)}
  </>
}

function FormHelpPanel({ at, title, close }: { at: { key: string; first?: string }; title?: string; close: () => void }) {
  const ref = useRef<HTMLElement>(null)
  useBackLayer(close)
  useEffect(() => { ref.current?.focus() }, [])
  // Esc closes this help only, never the form under it
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); close() } }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [close])
  const flow = at.key.startsWith('flow:') ? WORKFLOWS.find(w => w.id === at.key.slice(5)) : undefined
  const h = flow ? undefined : SCREEN_HELP[at.key]
  const first = h && stepsOn(at.key, at.first)
  const name = title ? t(title) : flow ? t(flow.title) : t(labelOf(at.key).page)
  // what is typed or clicked here stays here: the form under it hears nothing of it
  return <div className="drawer-wrap form-help-wrap" data-nodirty data-testid="form-help-panel" onKeyDown={e => e.stopPropagation()} onFocus={e => e.stopPropagation()}
    onClick={e => { e.stopPropagation(); if (!(e.target as Element).closest('.drawer')) close() }}>
    <div className="drawer-backdrop" />
    <aside className="drawer help-drawer" role="dialog" aria-modal="true" aria-label={`${t('Help')}: ${name}`} tabIndex={-1} ref={ref}>
      <div className="drawer-head"><div className="drawer-titles"><h2><CircleHelp size={20} /> {name}</h2><div className="drawer-sub">{t('What you have typed stays as it is')}</div></div>
        <button type="button" className="icon-btn" onClick={close} aria-label={t('Close help')} data-testid="form-help-close"><X size={18} /></button></div>
      <div className="drawer-body">
        <AskHelp here={flow ? flow.steps[0]!.screen : at.key}>
          {first && <div className="help-block ask-first"><h4>{t(first.title)}</h4><Clicks clicks={first.clicks} /></div>}
          {flow?.steps.map(s => <div key={s.title} className="help-block"><h4>{t(s.title)}</h4><Clicks clicks={s.clicks} /></div>)}
          {h && <ScreenBody h={first ? { ...h, steps: h.steps.filter(s => s !== first) } : h} />}
        </AskHelp>
      </div>
    </aside>
  </div>
}
