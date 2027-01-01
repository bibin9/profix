/* 1 Jan, the user: "too many spaces, make it compact, move this writing to mouse over, for all the reports". What a report says about itself
   (its chips, its count, its total, a notice) stands beside its name, in the room that was empty there, and takes no line of its own.
   A notice is an icon; its words show on mouse over, on keyboard focus and on a tap. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Info } from 'lucide-react'
import { cx } from '../lib/util'

/** The place for it, in the heading of a report. */
export const HeadSlot = () => <div className="head-end" />

export function HeadEnd({ children }: { children: ReactNode }) {
  const here = useRef<HTMLSpanElement>(null)
  const [slot, setSlot] = useState<Element | null>(null)
  // looked up after every change: the heading may have been drawn anew
  useLayoutEffect(() => { const at = here.current?.closest('.page-anim, #main')?.querySelector('.head-end') ?? null; if (at !== slot) setSlot(at) })
  return <><span ref={here} hidden />{slot ? createPortal(children, slot) : children}</>
}

/** Moves a card that would run off the side of the window back into it. */
export function nudge(e: HTMLElement | null) {
  if (!e) return
  e.style.removeProperty('--nudge'); const r = e.getBoundingClientRect(), w = document.documentElement.clientWidth - 10
  const by = r.right > w ? w - r.right : r.left < 10 ? 10 - r.left : 0
  if (r.width && by) e.style.setProperty('--nudge', `${Math.round(by)}px`)
}

/** A sentence that waits behind an icon. `short`: a word or two beside it, for what must be seen without asking. */
export function TipNote({ children, short, tone = 'info', testid }: { children: ReactNode; short?: string; tone?: 'info' | 'warn'; testid?: string }) {
  const [shut, setShut] = useState(false), words = useRef<HTMLSpanElement>(null)
  const show = () => { setShut(false); requestAnimationFrame(() => nudge(words.current)) }
  return <span className={cx('tip-note', tone, shut && 'is-shut')} tabIndex={0} role="note" data-testid={testid}
    onKeyDown={e => { if (e.key === 'Escape') setShut(true) }} onFocus={show} onMouseEnter={show}>
    {tone === 'warn' ? <AlertTriangle size={15} aria-hidden /> : <Info size={15} aria-hidden />}{short && <b>{short}</b>}<span className="tip-note-text" ref={words}>{children}</span></span>
}
