/*
 * Install PROfixs on a phone or tablet home screen (mobile review 15 Dec). Same server, same database, same sign-in: the
 * installed app is this web app opened full screen, so there is nothing separate to keep up to date.
 * - Android, Chrome, Edge and Samsung Internet offer their own install box: we keep the browser's offer and open it from
 *   the user menu's "Install app".
 * - iPhone and iPad Safari have no such box: "Install app" shows the two steps (Share, then Add to Home Screen).
 * - Already installed (opened from the home screen): "Install app" is not shown.
 */
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

let offer: InstallPrompt | null = null
let installed = false
const subs = new Set<() => void>()
const tell = () => subs.forEach(f => f())

export function subscribeInstall(f: () => void) { subs.add(f); return () => { subs.delete(f) } }

/** Opened from the home screen, full screen, with no browser bar. */
export function runsInstalled(): boolean {
  if (typeof window === 'undefined') return false
  try { if (window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: minimal-ui)').matches) return true } catch { /* old browser */ }
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
}

/** iPhone or iPad (iPadOS reports itself as a Mac with a touch screen). */
export function isAppleTouch(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent, touchPoints = typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)
}

/** What "Install app" does here: open the browser's own install box, show the iPhone steps, or nothing to offer. */
export function installWay(): 'prompt' | 'ios' | 'none' {
  if (installed || runsInstalled()) return 'none'
  if (offer) return 'prompt'
  if (isAppleTouch()) return 'ios'
  return 'none'
}

/** Opens the browser's install box. True when the user installed. */
export async function promptInstall(): Promise<boolean> {
  const o = offer
  if (!o) return false
  offer = null; tell()
  await o.prompt()
  const { outcome } = await o.userChoice
  return outcome === 'accepted'
}

/** Registers the app worker (installable, and an offline page) and listens for the browser's install offer.
 *  Only on the server build, over https or on this computer, so the single-file demo and tests in dev are untouched. */
export function installPwa(server: boolean) {
  if (typeof window === 'undefined') return
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e as InstallPrompt; tell() })
  window.addEventListener('appinstalled', () => { installed = true; offer = null; tell() })
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
  if (!server || !('serviceWorker' in navigator) || !(location.protocol === 'https:' || local)) return
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => { /* the app works without it */ }) })
}
