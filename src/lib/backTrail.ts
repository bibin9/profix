/** Back button on every screen (10 Dec request: "back is missing on many screens").
 *  The app keeps its own list of the screens opened in this browser tab, newest last, so Back returns to the screen
 *  the user actually came from, with its filters (report filters live in the app's report state, not the address).
 *  The browser's own back button keeps working: a step back to the previous screen is recognised and taken off the list.
 *  The list lives in sessionStorage, so it survives a reload of the same tab and is not shared with other tabs. */
import { useSyncExternalStore } from 'react'

const KEY = 'qanat.backTrail'
const BASE = 'qanat.backTrail.base'
const MAX = 40
const norm = (h: string) => '#/' + h.replace(/^#\/?/, '')

function read(): string[] {
  try { const v = JSON.parse(sessionStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [] } catch { return [] }
}
let trail: string[] = typeof window === 'undefined' ? [] : read()
/** How many screens are no longer in the list (it keeps the newest 40), so a screen's place keeps its number (26 Dec). */
let base = 0
try { base = typeof window === 'undefined' ? 0 : Number(sessionStorage.getItem(BASE)) || 0 } catch { /* private mode */ }
const subs = new Set<() => void>()
function write(next: string[]) {
  trail = next.slice(-MAX)
  base += next.length - trail.length
  try { sessionStorage.setItem(KEY, JSON.stringify(trail)); sessionStorage.setItem(BASE, String(base)) } catch { /* private mode: the list still works until reload */ }
  subs.forEach(f => f())
}
/** True while our own Back is moving to the previous screen, so that move is not added to the list again. */
let goingBack = false

/** Marks the browser's history entry with its place in the list (qbt) and, once, the screen of the browser entry before
 *  it (qbp), so Back steps the browser back only when that really lands on the screen it names (its forward button then
 *  works as usual). An entry without qbt is one just opened, not one the browser returned to. */
type Mark = { qbt?: number; qbp?: string }
const mark = () => (history.state ?? {}) as Mark
function tag(from?: string) { try { const s = mark(); history.replaceState({ ...s, qbt: base + trail.length, ...(from !== undefined && s.qbp === undefined ? { qbp: from } : {}) }, '') } catch { /* ignore */ } }
/** Set while Back waits for the browser to step back. */
let pending: string | null = null

/** The newest place in the list and the screen there; and what stood at a place, for the screens kept open (lib/keptScreens). */
export const trailPlace = () => base + trail.length
export const trailAt = (place: number): string | undefined => trail[place - base - 1]
/** The list as it was before the last move, for a move that is put back (undoScreen). */
let before: string[] = []
/** True when the last move was the browser's or the phone's own back, not a link and not our Back button. */
let steppedBack = false
export const browserSteppedBack = () => steppedBack

function onHash(e: HashChangeEvent) {
  const h = norm(location.hash)
  const from = norm(new URL(e.oldURL).hash)
  const ours = goingBack || pending !== null
  before = trail
  steppedBack = false
  pending = null
  if (goingBack) { goingBack = false; tag(from); return }
  const last = trail.at(-1)
  if (last === h) { tag(from); return }
  // the browser went back several screens at once to one still in the list: the later ones come off with it
  // (26 Dec: only a step the browser took back has a place noted on it. A link or menu that opens the screen before the
  // current one again is a new step, or Back from it would skip the screen the user just left.)
  const at = (mark().qbt ?? 0) - base
  if (at > 0 && at < trail.length && trail[at - 1] === h) { steppedBack = !ours; write(trail.slice(0, at)); tag(); return }
  write([...trail, h]); tag(from)
}

if (typeof window !== 'undefined') {
  // the screen the tab opened on starts the list
  if (location.hash && trail.at(-1) !== norm(location.hash)) write([...trail, norm(location.hash)])
  if (location.hash) tag()
  window.addEventListener('hashchange', onHash)
  // each kept screen puts back its own place on the page (components/Keep). The browser's own try is for the screen of the
  // address, which is wrong when its back only closed a panel; after a reload it still does it, as before.
  try { history.scrollRestoration = 'manual'; window.addEventListener('pagehide', () => { history.scrollRestoration = 'auto' }) } catch { /* ignore */ }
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
  if (trail.at(-1) === cur && t.length === trail.length - 1 && mark().qbt === base + trail.length && mark().qbp === prev) {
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
export function clearTrail(start?: string) { base += trail.length; write(start ? [norm(start)] : []); if (start && norm(location.hash) === norm(start)) tag() }

/** The Report Explorer draws other screens inside itself. While its address is open, a tab chosen in one of them does not
 *  put that screen's own address in its place, so a reload or a shared link still opens the Explorer. */
let holds = ''
export function holdAddress(start: string) { holds = start; return () => { if (holds === start) holds = '' } }

/** An address that only leads on to another screen (#/masters/items opens #/inventory/items): the browser's entry and
 *  the list's newest screen become the new address, without a step of their own. */
export function replaceScreen(h: string) {
  const to = norm(h)
  if (holds && norm(location.hash).startsWith(holds) && !to.startsWith(holds)) return
  // a link inside the app changes the address before the browser reports it: that screen is not in the list yet, so the
  // new address is added after the screen the link was on instead of taking its place
  const from = trail.at(-1), listed = from === norm(location.hash)
  try { history.replaceState(history.state, '', to) } catch { /* ignore */ }
  write([...(listed ? trail.slice(0, -1) : trail), to].filter((x, i, a) => i === 0 || a[i - 1] !== x))
  tag(listed ? undefined : from)
}

/** The user stayed on a screen with unsaved typing, so the address was put back to it: the screen that never opened comes
 *  off the list (26 Dec, or Back would lead to it). */
export function undoScreen(h: string) {
  const at = norm(h), left = trail.at(-1)
  if (before.at(-1) === at && left !== at) write(before)
  else if (left !== at) write(trail.at(-2) === at ? trail.slice(0, -1) : [...trail, at])
  try { history.replaceState({ ...mark(), qbt: base + trail.length, qbp: left }, '') } catch { /* ignore */ }
}

/** Re-renders when the list changes. */
export function useBackTrail(): string[] {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => trail, () => trail)
}
