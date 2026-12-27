import { tAttr } from '../lib/i18n'
import { ss } from '../lib/tenants'
import { Sparkles } from 'lucide-react'

/** Marks a screen, section or button that uses PROfix's AI, so the features are easy to point out in a demo. */
export function AiBadge({ label = 'AI' }: { label?: string }) {
  return <span className="ai-badge" title={tAttr('AI feature')}><Sparkles size={11} aria-hidden />{label}</span>
}
/** Pages with AI in them get the badge in the menu. */
export const AI_PAGES = new Set(['reports:assist', 'projects:estimates'])
/** Ask the next page to scroll to one of its AI sections. */
export const focusNext = (id: string) => { try { ss.set('qanat-focus', id) } catch { /* private mode */ } }
export function takeFocus() {
  let id: string | null = null
  try { id = ss.get('qanat-focus'); ss.remove('qanat-focus') } catch { /* private mode */ }
  if (!id) return
  setTimeout(() => { const hit = document.getElementById(id!); const el = (hit?.closest('section, .takeoff') as HTMLElement | null) ?? hit; if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('ai-flash'); setTimeout(() => el.classList.remove('ai-flash'), 2200) } }, 120)
}
