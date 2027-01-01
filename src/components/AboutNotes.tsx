/* 1 Jan (client): "no need such writings", "remove unnecessary writing inside the pages", "move this writing to mouse over". The sentences that
   explain a report are off the page (.rep-about in reportLean.css). They are listed here, in a card under the small info button beside the
   report's name: it opens on mouse over, and a click or a tap keeps it open. The report under it does not move. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Info } from 'lucide-react'
import { nudge } from './HeadEnd'
import { t } from '../lib/i18n'

const NOTES = '.page-header .page-sub > .muted:not([data-testid]), .mis-what, .rep-about, .method, .mis-question:not(.mis-heat-note, .mis-say)'
function AboutNotes() {
  const [notes, setNotes] = useState<string[]>([])
  useLayoutEffect(() => {
    const at = [...document.querySelectorAll<HTMLElement>('#main .page-anim')].find(e => e.offsetParent !== null) ?? document.getElementById('main')
    const say = (e: HTMLElement) => { const c = e.cloneNode(true) as HTMLElement; c.querySelectorAll('button, .scope').forEach(x => x.remove()); return c.textContent!.replace(/^[\s·]+/, '').trim() }
    setNotes([...new Set([...at?.querySelectorAll<HTMLElement>(NOTES) ?? []].filter(e => !e.parentElement!.closest(NOTES)).map(e => {
      // a question belongs to the chart it stands under
      const name = e.matches('.mis-question') ? e.parentElement!.querySelector('h2, h3')?.textContent?.trim() : ''
      return name ? `${name}: ${say(e)}` : say(e)
    }).filter(Boolean))])
  }, [])
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => nudge(list.current), [notes])
  return <ul ref={list} className="about-notes" data-testid="about-notes">{notes.map(n => <li key={n}>{n}</li>)}</ul>
}
export function AboutBtn() {
  const [pin, setPin] = useState(false), [over, setOver] = useState(false), box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!pin) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) { setPin(false); setOver(false) } }
    document.addEventListener('pointerdown', away); return () => document.removeEventListener('pointerdown', away)
  }, [pin])
  return <span className="about-at" ref={box} onPointerEnter={e => { if (e.pointerType === 'mouse') setOver(true) }} onPointerLeave={() => setOver(false)}
    onKeyDown={e => { if (e.key === 'Escape' && (pin || over)) { e.stopPropagation(); setPin(false); setOver(false) } }}>
    <button type="button" className="page-info-btn" aria-expanded={pin || over} onClick={() => { if (pin) setOver(false); setPin(!pin) }} aria-label={t('About this screen')} data-testid="page-info"><Info size={15} aria-hidden /></button>
    {(pin || over) && <AboutNotes />}</span>
}
