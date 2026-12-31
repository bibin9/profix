import { useState } from 'react'
import { t, tf } from '../lib/i18n'

/** A list inside one table cell (items asked for, documents that followed). The row stays one line high: the first entry
 *  shows in full and "+3 more" opens the rest in place, so nothing is cut off and nothing depends on hovering. A printout
 *  shows every entry. */
export function MoreCell({ list, short, testid }: { list: string[]; /** the first entry as a report's page shows it, such as the document's number alone */ short?: string; testid?: string }) {
  const [open, setOpen] = useState(false)
  if (!list.length) return <span className="muted" data-testid={testid}>—</span>
  const rest = list.length - 1
  return (
    <span className={open ? 'more-cell open' : 'more-cell'} title={rest > 0 && !open ? list.join(', ') : undefined} data-short={rest > 0 || short ? `${short ?? list[0]}${rest > 0 ? ` ${tf('+{n} more', { n: rest })}` : ''}` : undefined} data-testid={testid}>
      <span className="more-first">{list[0]}</span>
      {rest > 0 && <><span className="more-rest">{list.slice(1).map((x, i) => <span key={i}>, {x}</span>)}</span>{' '}
        <button type="button" className="link small more-btn" aria-expanded={open} data-testid={testid ? `${testid}-more` : 'more-btn'}
          onKeyDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setOpen(o => !o) }}>{open ? t('Less') : tf('+{n} more', { n: rest })}</button></>}
    </span>
  )
}
