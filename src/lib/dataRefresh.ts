/* The round Refresh button (22 Dec request): what was added in another tab, or by someone else, is read again without
   reloading the page, and nothing typed on the open form is touched. This file holds the parts that are not a screen:
   - answers kept for a short while (price history, item insight, costs) are dropped when Refresh is pressed;
   - a change saved in one tab tells this browser's other tabs, which then read the new records by themselves. */

export const REFRESH_EVENT = 'profix-refresh'
/** Runs when Refresh is pressed, before the screens read again: for answers kept outside a screen. */
export function onDataRefresh(f: () => void) { if (typeof window !== 'undefined') window.addEventListener(REFRESH_EVENT, f) }

/* ---- other tabs of this browser ---- */
let channel: BroadcastChannel | null | undefined
const tabs = () => channel === undefined ? (channel = typeof BroadcastChannel === 'undefined' || typeof window === 'undefined' ? null : new BroadcastChannel('profix-books')) : channel
/** Requests that send something but change no record another tab shows: signing in, a person's own display settings,
 *  marking alerts read, previews and questions. */
const NO_NEWS = /^\/(auth|me)\/|^\/notifications|\/(preview|plan|check|quote|ask|test)(\/|\?|$)/
export const isNews = (method: string, path: string) => method !== 'GET' && !NO_NEWS.test(path)
/** Says a change was saved. `books` names the company and person, so a tab working in another company takes no notice. */
export function tellOtherTabs(method: string, path: string, books: string) { if (books && isNews(method, path)) try { tabs()?.postMessage({ books }) } catch { /* the channel is closed */ } }
export function onOtherTabSaved(f: (books: string) => void): () => void {
  const c = tabs()
  if (!c) return () => {}
  const h = (e: MessageEvent) => f(String((e.data as { books?: string } | null)?.books ?? ''))
  c.addEventListener('message', h)
  return () => c.removeEventListener('message', h)
}
