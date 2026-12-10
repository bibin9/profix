/** Back button on every screen (10 Dec request: "back is missing on many screens").
 *  The app keeps its own list of the screens opened in this browser tab, newest last, so Back returns to the screen
 *  the user actually came from, with its filters (report filters live in the app's report state, not the address).
 *  The browser's own back button keeps working: a step back to the previous screen is recognised and taken off the list.
 *  The list lives in sessionStorage, so it survives a reload of the same tab and is not shared with other tabs. */
import { useSyncExternalStore } from 'react'

const KEY = 'qanat.backTrail'
const MAX = 40
const norm = (h: string) => '#/' + h.replace(/^#\/?/, '')

function read(): string[] {
  try { const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [] } catch { return [] }
}
let trail: string[] = typeof window === 'undefined' ? [] : read()
const subs = new Set<() => void>()
function write(next: string[]) {
  trail = next.slice(-MAX)
  try { sessionStorage.setItem(KEY, JSON.stringify(trail)) } catch { /* private mode: the list still works until reload */ }
  subs.forEach(f => f())
}
/** True while our own Back is moving to the previous screen, so that move is not added to the list again. */
let goingBack = false

/** Marks the browser's history entry with its place in the list, so Back can tell the entry before it is the
 *  previous screen and step the browser back (its forward button then works as usual). */
function tag() { try { history.replaceState({ ...(history.state ?? {}), qbt: trail.length }, '') } catch { /* ignore */ } }
/** Set while Back waits for the browser to step back. */
let pending: string | null = null

function onHash() {
  const h = norm(location.hash)
  pending = null
  if (goingBack) { goingBack = false; tag(); return }
  const last = trail.at(-1)
  if (last === h) { tag(); return }
  // the browser's back button (or ours): the screen before the current one
  if (trail.length > 1 && trail.at(-2) === h) { write(trail.slice(0, -1)); tag(); return }
  write([...trail, h]); tag()
}

if (typeof window !== 'undefined') {
  // the screen the tab opened on starts the list
  if (location.hash && trail.at(-1) !== norm(location.hash)) write([...trail, norm(location.hash)])
  if (location.hash) tag()
  window.addEventListener('hashchange', onHash)
}

/** The hash of the screen Back would return to, or null when this is the first screen of the tab. */
export function previousScreen(): string | null {
  const cur = norm(location.hash)
  const t = trail.at(-1) === cur ? trail.slice(0, -1) : trail
  // skip repeats of the current screen
  for (let i = t.length - 1; i >= 0; i--) if (t[i] !== cur) return t[i]
  return null
}

/** Go back to the previous screen. Returns false when there is none (the caller then goes up a level). */
export function goBack(): boolean {
  const cur = norm(location.hash)
  let t = trail.at(-1) === cur ? trail.slice(0, -1) : trail.slice()
  while (t.length && t.at(-1) === cur) t = t.slice(0, -1)
  const prev = t.at(-1)
  if (!prev) return false
  const jump = () => { goingBack = true; write(t); location.hash = prev }
  // the browser's previous entry is that screen: step the browser back, so its own back and forward stay in step
  if (trail.at(-1) === cur && t.length === trail.length - 1 && (history.state as { qbt?: number } | null)?.qbt === trail.length) {
    pending = prev
    history.back()
    // the entry before was not ours after all (nothing happened): go there directly
    setTimeout(() => { if (pending === prev) { pending = null; if (norm(location.hash) === cur) jump() } }, 400)
    return true
  }
  jump()
  return true
}

/** Start the list again on one screen: on signing in, the person's first screen has nothing before it. */
export function clearTrail(start?: string) { write(start ? [norm(start)] : []); if (start && norm(location.hash) === norm(start)) tag() }

/** An address that only leads on to another screen (#/masters/items opens #/inventory/items): the browser's entry and
 *  the list's newest screen become the new address, without a step of their own. */
export function replaceScreen(h: string) {
  const to = norm(h)
  try { history.replaceState(history.state, '', to) } catch { /* ignore */ }
  write(trail.length ? [...trail.slice(0, -1), to].filter((x, i, a) => i === 0 || a[i - 1] !== x) : [to])
  tag()
}

/** Re-renders when the list changes. */
export function useBackTrail(): string[] {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => trail, () => trail)
}
