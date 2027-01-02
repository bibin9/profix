import { BRAND } from './brand'

/* The product's name is written with a small "s" (owner's request, 2 Jan 2027). Our own typefaces draw it that way
   (lib/fonts/brand). A computer's own typeface (Calibri on Windows, Segoe UI, "This device") cannot, so the few pieces of text
   that name the product are marked here and take the matching typeface of ours. The words themselves are never changed. */
const MARK = 'data-brand-text'

/** Which look-alike a font list needs: none when it already starts with one of ours. */
export function lookAlike(family: string): 'calibri' | 'system' | null {
  const first = family.split(',')[0]!.trim().replace(/["']/g, '').toLowerCase()
  return first === 'calibri' ? 'calibri' : /^(segoe ui|system-ui|-apple-system|blinkmacsystemfont|arial)/.test(first) ? 'system' : null
}

function mark(text: Node) {
  const el = text.parentElement
  if (!el || el.closest('svg, script, style, textarea, option')) return
  const has = !!text.nodeValue?.includes(BRAND)
  if (!has) { if (el.hasAttribute(MARK) && !Array.from(el.childNodes).some(n => n.nodeType === 3 && n.nodeValue?.includes(BRAND))) el.removeAttribute(MARK); return }
  if (el.hasAttribute(MARK)) return
  const like = lookAlike(getComputedStyle(el).fontFamily)
  if (like) el.setAttribute(MARK, like)
}
function scan(root: Node) {
  if (root.nodeType === 3) return mark(root)
  if (root.nodeType !== 1 || !root.textContent?.includes(BRAND)) return
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (w.nextNode()) if (w.currentNode.nodeValue!.includes(BRAND)) mark(w.currentNode)
}

export function installBrandText() {
  if (typeof MutationObserver === 'undefined') return
  const again = () => { document.querySelectorAll(`[${MARK}]`).forEach(e => e.removeAttribute(MARK)); scan(document.body) }
  new MutationObserver(list => { for (const m of list) { if (m.type === 'characterData') mark(m.target); else m.addedNodes.forEach(scan) } })
    .observe(document.body, { childList: true, subtree: true, characterData: true })
  // another look, font or language: choose again
  new MutationObserver(again).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-font', 'lang'] })
  scan(document.body)
}
