import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { paperBody, paperCss, type Paper, type PaperSettings } from '../lib/customerPaper'

/** A document's page in its own shadow, so the app's styles never reach it and it is drawn exactly as it prints. It is made
 *  smaller to fit the space it stands in; `small` is a picture of it on a card. */
export function PaperSheet({ paper, s, small, extra = '', host: given, testid }: { paper: Paper; s: PaperSettings; small?: boolean; /** more CSS for the screen only */ extra?: string; host?: RefObject<HTMLDivElement | null>; testid?: string }) {
  const own = useRef<HTMLDivElement>(null), host = given ?? own
  const page = useMemo(() => `<style>${paperCss(s)}.pp{width:210mm;min-height:297mm}</style><style id="x"></style>${paperBody(paper, s, !small)}`, [paper, s, small])
  useLayoutEffect(() => { const h = host.current!; (h.shadowRoot ?? h.attachShadow({ mode: 'open' })).innerHTML = page }, [page, host])
  useLayoutEffect(() => { host.current!.shadowRoot!.getElementById('x')!.textContent = extra }, [extra, page, host])
  useLayoutEffect(() => {
    const h = host.current!, room = h.parentElement!
    const fit = () => { h.style.zoom = String(Math.min(1, (room.clientWidth - (small ? 0 : 24)) / 794)) }
    fit()
    const seen = new ResizeObserver(fit); seen.observe(room)
    return () => seen.disconnect()
  }, [small, host])
  return <div className={small ? 'tp-mini-page' : 'doc-sheet'} ref={host} data-testid={testid} aria-hidden={small || undefined} />
}
