/* The font each user can pick for themselves (22 Dec). All of them come with the app (nothing is fetched from another
   site) and a font is downloaded only once somebody picks it or opens the list. Arabic letters keep the Arabic font.
   Calibri is the standard (the user's 22 Dec ask). It belongs to Microsoft and may not be sent out with a website, so a
   computer that has it (Windows, or Office on a Mac) shows Calibri itself and every other one shows Carlito, the free
   font made with the same letter widths: lines and columns come out the same. */
export const FONTS = [
  { id: 'calibri', name: 'Calibri' },
  { id: 'jakarta', name: 'Plus Jakarta' },
  { id: 'plex', name: 'IBM Plex Sans' },
  { id: 'inter', name: 'Inter' },
  { id: 'roboto', name: 'Roboto' },
  { id: 'opensans', name: 'Open Sans' },
  { id: 'device', name: 'Device font' },
] as const
export type FontId = (typeof FONTS)[number]['id']
export const DEFAULT_FONT: FontId = 'calibri'
export const isFont = (v: unknown): v is FontId => FONTS.some(f => f.id === v)

const LOAD: Partial<Record<FontId, () => Promise<unknown>>> = {
  inter: () => import('./fonts/inter'),
  roboto: () => import('./fonts/roboto'),
  opensans: () => import('./fonts/opensans'),
}
/** Fetches a font's files; offline or on failure the text simply shows in the next font in line. */
export const loadFont = (id: FontId) => (LOAD[id]?.() ?? Promise.resolve()).catch(() => {})
export const loadAllFonts = () => { for (const f of FONTS) void loadFont(f.id) }

/** Shows the page in this font; the standard one takes the choice off again. */
export function applyFont(id: unknown) {
  const el = document.documentElement
  if (!isFont(id) || id === DEFAULT_FONT) { delete el.dataset.font; return }
  void loadFont(id)
  el.dataset.font = id
}

/** The typefaces print templates use that the app does not always have loaded (lib/paperTemplate has the list). */
export const loadTemplateFonts = (ids: (string | undefined)[]) => Promise.all([...new Set(ids)].filter(id => id === 'inter' || id === 'roboto' || id === 'opensans').map(id => loadFont(id as FontId)))
