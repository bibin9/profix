import { useCallback, useDeferredValue, useId, useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, Lock, MessageCircleQuestion, X } from 'lucide-react'
import { ask, buildAsk, faqAnswer, faqsFor, type Answer, type AskIndex } from '../lib/help/ask'
import { getLang, t, tAttr, tf } from '../lib/i18n'
import { Clicks } from './HelpParts'
import { labelOf, useCompanyScreens, useHelpScope, useOpens } from './helpScope'

/** locked: the answer is about a screen this person's role does not open. */
type Told = Answer & { locked?: boolean }
const place = (key: string) => { const { mod, page } = labelOf(key); return `${t(mod)} › ${t(page)}` }

/** Answers a question from the help of the screens this company uses. Nothing is read until something is asked. */
export function useAsk() {
  const { flowOn } = useHelpScope()
  const on = useCompanyScreens()
  const opens = useOpens()
  const lang = getLang()
  const index = useMemo<{ of?: AskIndex }>(() => {
    void lang // the words are kept in both languages, so they are read again on a switch
    return {}
  }, [on, flowOn, lang])
  return useCallback((q: string, here?: string): Told[] => {
    if (!q.trim()) return []
    index.of ??= buildAsk({ label: k => labelOf(k).page, on, flowOn, tr: t })
    return ask(index.of, q, here).map(a => a.screen && !opens(a.screen) ? { ...a, locked: true } : a)
  }, [index, on, flowOn, opens])
}

/** One answer: what it is in a sentence, its steps, and the screen where it is done. */
function AnswerCard({ a, onOpen }: { a: Told; onOpen?: (screen: string) => void }) {
  return <div className="ask-answer" data-testid="ask-answer">
    <h3>{t(a.title)}</h3>
    {a.kind === 'steps' && a.screen && a.title !== labelOf(a.screen).page && <small className="muted ask-place">{place(a.screen)}</small>}
    {a.text && <p>{t(a.text)}</p>}
    {a.locked && a.screen
      ? <p className="ask-locked" data-testid="ask-locked"><Lock size={14} aria-hidden /> <span>{tf('This is done in {screen}, which your role does not open. Ask the Owner or the colleague who does it.', { screen: place(a.screen) })}</span></p>
      : <>{a.clicks && <Clicks clicks={a.clicks} />}
        {a.screen && onOpen && <button className="btn btn-default btn-sm" onClick={() => onOpen(a.screen!)} data-testid="ask-open">{t('Open')} {place(a.screen)} <ArrowRight size={14} aria-hidden /></button>}</>}
  </div>
}

/** The question box at the top of Help (28 Dec: "an FAQ or assistance … where user can ask any doubts on app"). Under it are
 *  the questions people ask here; while a question is being answered its answer takes the place of the screen's own help.
 *  Without onOpen (help over a form that is being filled in) nothing in it leaves the form. */
export function AskHelp({ here, onOpen, children }: { here: string; onOpen?: (screen: string) => void; children: ReactNode }) {
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<Told | null>(null)
  const answers = useAsk()
  const opens = useOpens()
  const id = useId()
  const asked = useDeferredValue(q)
  const found = useMemo(() => answers(asked, here), [answers, asked, here])
  const usual = useMemo(() => faqsFor(here, opens), [here, opens])
  const best = picked ?? found[0]
  const others = found.filter(a => a.id !== best?.id)
  const clear = () => { setQ(''); setPicked(null) }
  const on = !!q.trim() || !!picked
  return <div className="ask" data-nodirty data-testid="ask-help">
    <label htmlFor={id} className="ask-label"><MessageCircleQuestion size={17} aria-hidden /> {t('Ask a question')}</label>
    <div className="ask-box">
      <input id={id} value={q} onChange={e => { setQ(e.target.value); setPicked(null) }} autoComplete="off" enterKeyHint="search" placeholder={tAttr('For example: how do I return goods?')} data-testid="ask-input" />
      {on && <button className="icon-btn sm" onClick={clear} aria-label={tAttr('Clear the question')} title={tAttr('Clear the question')} data-testid="ask-clear"><X size={16} /></button>}
    </div>
    {!on && usual.length > 0 && <div className="ask-usual"><small className="muted">{t('People often ask')}</small>
      <ul>{usual.map(f => <li key={f.id}><button className="ask-q" onClick={() => setPicked(faqAnswer(f))} data-testid={`ask-faq-${f.id}`}>{t(f.q)}</button></li>)}</ul></div>}
    {on ? <div aria-live="polite" data-testid="ask-result">
      {best ? <AnswerCard a={best} onOpen={onOpen} /> : asked === q && <NoAnswer onOpen={onOpen && opens('reports:assist') ? onOpen : undefined} />}
      {best && others.length > 0 && <div className="ask-usual"><small className="muted">{t('Others that may help')}</small>
        <ul>{others.map(a => <li key={a.id}><button className="ask-q" onClick={() => setPicked(a)} data-testid="ask-other">{t(a.title)}{a.kind === 'steps' && a.screen && <small className="muted"> {place(a.screen)}</small>}</button></li>)}</ul></div>}
      <button className="link small" onClick={clear} data-testid="ask-back">{t('Back to the help for this screen')}</button>
    </div> : children}
  </div>
}

function NoAnswer({ onOpen }: { onOpen?: (screen: string) => void }) {
  return <div className="ask-answer" data-testid="ask-none">
    <p>{t('The help has no answer to that. Try other words, such as the name of the document: invoice, return, transfer, leave.')}</p>
    {onOpen && <p>{t('To ask about your figures, such as sales this month, use PROfix Assist.')} <button className="link" onClick={() => onOpen('reports:assist')} data-testid="ask-assist">{t('Open PROfix Assist')}</button></p>}
  </div>
}

/** On the manual: a search that is a question gets its answer above the pages that match it; none: what to show without one. */
export function BestAnswer({ q, onOpen, none }: { q: string; onOpen: (screen: string) => void; none?: ReactNode }) {
  const answers = useAsk()
  const asked = useDeferredValue(q)
  const best = useMemo(() => asked.trim().split(/\s+/).length > 1 ? answers(asked)[0] : undefined, [answers, asked])
  return best ? <AnswerCard a={best} onOpen={onOpen} /> : none
}
