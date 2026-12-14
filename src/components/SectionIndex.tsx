import { useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n'
import { INDEX_HEADINGS, sectionIndex, type IndexEntry } from '../lib/sectionIndex'

/** Round 8: "On this page" links at the top of a long settings page; a press scrolls to that section and moves the focus
 *  to its heading. The list is read from the page's own headings, so a section shown only on the server, or added later,
 *  is listed without a change here. */
export function SectionIndex({ testid = 'section-index' }: { testid?: string }) {
  const ref = useRef<HTMLElement>(null)
  const [entries, setEntries] = useState<IndexEntry[]>([])
  const heads = () => [...(ref.current?.closest('.settings')?.querySelectorAll<HTMLElement>(INDEX_HEADINGS) ?? [])]
  useEffect(() => {
    const page = ref.current?.closest('.settings')
    if (!page) return
    const read = () => setEntries(prev => { const next = sectionIndex(heads().map(h => h.textContent)); return JSON.stringify(next) === JSON.stringify(prev) ? prev : next })
    read()
    const mo = new MutationObserver(read)
    mo.observe(page, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [])
  const go = (e: IndexEntry) => {
    const h = heads()[e.at]
    if (!h) return
    h.closest('section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1')
    h.focus({ preventScroll: true })
  }
  return (
    <nav ref={ref} className="section-index" aria-label={t('On this page')} data-testid={testid}>
      {entries.length > 1 && <><span className="small muted section-index-label">{t('On this page')}</span>
        {entries.map(e => <button key={e.key} type="button" className="chip section-index-link" onClick={() => go(e)} data-testid={`${testid}-link`}>{e.label}</button>)}</>}
    </nav>
  )
}
