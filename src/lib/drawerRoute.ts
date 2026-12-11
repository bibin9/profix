/* Record panels (drawers) and the screen they were opened on (UX review 11 Dec): moving to another screen by the address
 * bar, the browser's Back and Forward, or a link that sets the address closes the panels left from the screen before, so
 * they do not stay on top of the next page. A panel opened on the new screen (a deep link, or a page that opens one as it
 * loads) is kept. The menu's own navigation already closes every panel. */

/** The screen a route names, as one key: module and page. */
export const routeKey = (r: { module: string; page?: string }) => `${r.module}/${r.page ?? ''}`

/** The panels to keep once the screen is `key`: those opened on it. The same list comes back when nothing closes, so
 *  React does not re-render for nothing. */
export function keepForRoute<T>(drawers: T[], openedOn: (d: T) => string | undefined, key: string): T[] {
  const kept = drawers.filter(d => openedOn(d) === key)
  return kept.length === drawers.length ? drawers : kept
}
