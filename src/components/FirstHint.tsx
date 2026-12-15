import { useEffect, useState } from 'react'
import { CircleHelp, X } from 'lucide-react'
import { ls } from '../lib/tenants'
import { t } from '../lib/i18n'

/* Round 12 (UAT 15 Dec): the first time someone opens a screen, one quiet line says that its help explains it, with a
   button that opens the help and one that closes the line for good. It is remembered per screen in this browser, and
   it does not come back once the help has been opened there. */
const KEY = 'qanat.hints.seen'
const seen = (): string[] => { try { return JSON.parse(ls.get(KEY) ?? '[]') as string[] } catch { return [] } }
export const markHintSeen = (screen: string) => { const s = seen(); if (!s.includes(screen)) { try { ls.set(KEY, JSON.stringify([...s, screen].slice(-200))) } catch { /* ignore */ } } window.dispatchEvent(new Event(KEY)) }

export function FirstHint({ screen, what }: { screen: string; what: string }) {
  const [shown, setShown] = useState(() => !seen().includes(screen))
  useEffect(() => { const h = () => { if (seen().includes(screen)) setShown(false) }; window.addEventListener(KEY, h); return () => window.removeEventListener(KEY, h) }, [screen])
  if (!shown) return null
  const close = () => { markHintSeen(screen); setShown(false) }
  const help = () => { close(); document.querySelector<HTMLButtonElement>('[data-testid="help-btn"]')?.click() }
  return (
    <p className="first-hint" role="note" data-testid="first-hint">
      <CircleHelp size={16} aria-hidden />
      <span>{t(`First time on this ${what}? Help explains what the chart does, what each column means and the keys that work here.`)}</span>
      <button type="button" className="link" onClick={help} data-testid="first-hint-help">{t('Open help')}</button>
      <button type="button" className="icon-btn" onClick={close} aria-label={t('Dismiss this tip')} data-testid="first-hint-close"><X size={15} /></button>
    </p>
  )
}
