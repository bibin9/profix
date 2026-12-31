import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useBackLayer } from '../lib/backLayer'
import { Route as RouteIcon, Search, X, ArrowLeft, ArrowRight, Plus, BookOpen } from 'lucide-react'
import { useApp, moduleById } from '../lib/store'
import type { ModuleId } from '../lib/types'
import { useHelpScope, useOpens } from './helpScope'
import { useAsk } from './AskHelp'
import { useQuickEntries } from './QuickActions'
import { PopupBack } from './ui'
import { SCREEN_HELP } from '../lib/help/screens'
import type { Click, Workflow } from '../lib/help/workflows'
import { ss } from '../lib/tenants'
import { cx } from '../lib/util'
import { t } from '../lib/i18n'

/**
 * Find a process (like Superfix's "Find a feature"): type what you want to do, such as "pay supplier",
 * "return goods" or "month end", and get the whole process with its steps, the screens to start it,
 * and the click-by-click how-to for a screen. Everything stays in one popup; Open and + New act from there.
 * Only what this user may open is offered: other teams' steps show who does them, without a button.
 */

type Kind = 'Process' | 'Screen' | 'How to'
interface Found { kind: Kind; key: string; title: string; sub: string; text: string; flow?: Workflow; screen?: string; clicks?: Click[]; /** the answer in words, before the steps */ say?: string }

const FOCUS = 'qanat.help.focus'
/** A few everyday words people type that the guide words differently. */
const ALIASES: [RegExp, string][] = [
  [/\bgrn\b/g, 'receive'], [/\bgoods received\b/g, 'receive'], [/\bpo\b/g, 'purchase order'], [/\bso\b/g, 'sales order'],
  [/\bcollect\b/g, 'payment'], [/\bstock take\b/g, 'count'], [/\bsalary\b/g, 'payroll'], [/\bsalaries\b/g, 'payroll'], [/\bpdc\b/g, 'post-dated cheque'],
]
const norm = (s: string) => ALIASES.reduce((x, [re, to]) => x.replace(re, to), s.toLowerCase())
const label = (key: string) => { const [m, p] = key.split(':'); const mod = moduleById(m as ModuleId); return `${mod.label} › ${mod.pages.find(x => x.id === p)?.label ?? p}` }
const flowText = (w: Workflow) => [w.title, w.intro, w.who, w.area, ...w.steps.flatMap(s => [s.title, ...s.clicks.flatMap(c => [c.do, c.see ?? ''])]), ...(w.mistakes ?? [])].join(' ')

/** Matches when every word is found somewhere (anywhere in a word too); the title counts most. */
function score(words: string[], x: Found) {
  const T = x.title.toLowerCase(), D = x.text.toLowerCase()
  let s = 0
  for (const w of words) { if (T.includes(w)) s += 3; else if (D.includes(w)) s += 1; else return -1 }
  return s + (x.kind === 'Process' ? 2 : x.kind === 'Screen' ? 1 : 0)
}

export function FindProcess() {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable="true"]')
      if (e.key === '?' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setOpen(true) }
    }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [])
  return <>
    <button className={cx('btn btn-ghost layout-toggle fp-btn', open && 'btn-on')} onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="dialog"
      title={t('Find a process: type what you want to do (?)')} aria-label={t('Find a process')} data-testid="find-process"><RouteIcon size={17} /><span className="hide-sm">{t('Find a process')}</span></button>
    {open && createPortal(<FindPanel close={close} />, document.body)}
  </>
}

function FindPanel({ close }: { close: () => void }) {
  const { navigate, route } = useApp()
  const scope = useHelpScope()
  const { entries } = useQuickEntries(close)
  useBackLayer(close)
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const [picked, setPicked] = useState<Found | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { setTimeout(() => input.current?.focus(), 20) }, [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); if (picked) { setPicked(null); setTimeout(() => input.current?.focus(), 20) } else close() } }
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true)
  }, [close, picked])

  const opens = useOpens()
  const answers = useAsk()
  const byScreen = useMemo(() => { const m = new Map<string, (typeof entries)[number]>(); for (const e of entries) { const k = `${e.route.module}:${e.route.page}`; if (!m.has(k) || e.onNew) m.set(k, e) } return m }, [entries])

  const all = useMemo<Found[]>(() => {
    const out: Found[] = []
    for (const w of scope.flows) if (w.steps.some(s => opens(s.screen))) out.push({ kind: 'Process', key: 'flow:' + w.id, title: w.title, sub: `${w.area} · ${w.who} · ${w.steps.length} step${w.steps.length === 1 ? '' : 's'}`, text: flowText(w), flow: w })
    for (const e of entries) out.push({ kind: 'Screen', key: e.key, title: e.label, sub: [e.group, e.part, e.sub].filter(Boolean).join(' · '), text: `${e.group} ${e.part ?? ''} ${e.sub ?? ''}`, screen: `${e.route.module}:${e.route.page}` })
    // the how-to of each screen: generic steps that every list or report has are left out
    const seen = new Map<string, number>()
    for (const h of Object.values(SCREEN_HELP)) for (const s of h.steps) seen.set(s.title, (seen.get(s.title) ?? 0) + 1)
    for (const [key, h] of Object.entries(SCREEN_HELP)) {
      if (!opens(key)) continue
      for (const s of h.steps) {
        if ((seen.get(s.title) ?? 0) > 3) continue
        out.push({ kind: 'How to', key: `how:${key}:${s.title}`, title: s.title, sub: label(key), text: `${label(key)} ${h.purpose} ${s.clicks.map(c => `${c.do} ${c.see ?? ''}`).join(' ')}`, screen: key, clicks: s.clicks })
      }
    }
    return out
  }, [scope.flows, entries, opens])

  const here = `${route.module}:${route.page ?? ''}`
  const found = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean), alt = norm(q).split(/\s+/).filter(Boolean)
    if (!words.length) {
      // nothing typed: the processes this screen is part of, then the most used ones
      const mine = all.filter(x => x.flow?.steps.some(s => s.screen === here))
      const rest = all.filter(x => x.kind === 'Process' && !mine.includes(x))
      return [...mine, ...rest]
    }
    const strict = all.map(x => [Math.max(score(words, x), score(alt, x)), x] as const).filter(r => r[0] >= 0).sort((a, b) => b[0] - a[0]).map(r => r[1])
    // a question in plain words ("how do I…"), or words that no title has together: the help's own answers (28 Dec)
    if (strict.length && !/^\s*(how|why|what|where|when|who|which|can|i|كيف|لماذا|ما|أين|متى|من)\s/i.test(q)) return strict.slice(0, 15)
    const said: Found[] = answers(q, here).filter(a => !a.locked && (a.text || a.clicks)).map(a => ({ kind: 'How to', key: `ask:${a.id}`, title: t(a.title), sub: a.screen ? label(a.screen) : '', text: '', screen: a.screen, clicks: a.clicks, say: a.text }))
    return [...said, ...strict.filter(x => !said.some(y => y.title === x.title))].slice(0, 15)
  }, [q, all, here, answers])

  const goScreen = (key: string) => { const [m, p] = key.split(':'); close(); navigate({ module: m as ModuleId, page: p }) }
  const newOn = (key: string) => byScreen.get(key)?.onNew ? byScreen.get(key) : undefined
  const choose = (x: Found) => { if (x.kind === 'Screen' && x.screen) goScreen(x.screen); else setPicked(x) }
  const manual = (id: string) => { try { ss.set(FOCUS, 'flow-' + id) } catch { /* ignore */ } close(); navigate({ module: 'reports', page: 'help' }) }

  return (
    <div className="fp-wrap" onMouseDown={close}>
      <div className="fp" role="dialog" aria-modal="true" aria-label={t('Find a process')} onMouseDown={e => e.stopPropagation()}>
        <div className="fp-head">
          {picked
            ? <button className="btn btn-ghost btn-sm" onClick={() => { setPicked(null); setTimeout(() => input.current?.focus(), 20) }} data-testid="find-process-back"><ArrowLeft size={15} /> {t('Back to results')}</button>
            : <div className="fp-title"><PopupBack onBack={close} /><div><small className="muted">{t('Type what you want to do · get the steps and the screen to start')}</small><h2><RouteIcon size={18} aria-hidden /> {t('Find a process')}</h2></div></div>}
          <button className="btn btn-ghost btn-sm" onClick={close} aria-label={t('Close')} data-testid="find-process-close"><X size={16} /></button>
        </div>
        {!picked && <>
          <label className="qa-search fp-search"><Search size={16} aria-hidden />
            <input ref={input} value={q} placeholder={t('e.g. pay a supplier, return goods, month end, payroll, receive goods…')} aria-label={t('What do you want to do?')} autoComplete="off" data-testid="find-process-input"
              onChange={e => { setQ(e.target.value); setAt(0) }}
              onKeyDown={e => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setAt(a => Math.min(a + 1, found.length - 1)) }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(a => Math.max(a - 1, 0)) }
                else if (e.key === 'Enter' && found[at]) { e.preventDefault(); choose(found[at]) }
              }} /></label>
          {!q.trim() && <p className="muted small fp-hint">{found.some(x => x.flow?.steps.some(s => s.screen === here)) ? t('Processes this screen is part of, then the others:') : t('Every process you take part in:')}</p>}
          <div className="fp-list" role="listbox" data-testid="find-process-results">
            {found.length ? found.map((x, i) => {
              const nw = x.kind === 'Screen' && x.screen ? newOn(x.screen) : undefined
              return <div key={x.key} className={cx('fp-row', i === at && 'on')} onMouseMove={() => { if (i !== at) setAt(i) }}>
                <button role="option" aria-selected={i === at} className="fp-main" onClick={() => choose(x)} data-testid={`find-process-hit-${x.key}`}>
                  <span className={cx('fp-kind', 'fp-' + x.kind.replace(' ', '').toLowerCase())}>{t(x.kind)}</span>
                  <span className="fp-t"><b>{x.title}</b><small className="muted">{x.sub}</small></span>
                  <ArrowRight size={15} aria-hidden />
                </button>
                {nw && <button className="btn btn-sm" onClick={() => nw.onNew!()} data-testid={`find-process-new-${x.key}`}><Plus size={14} /> {nw.newLabel}</button>}
              </div>
            }) : <p className="muted small fp-empty" data-testid="find-process-empty">{t('Nothing found for')} “{q}”. {t('Try a simpler word, like invoice, return, payroll or stock.')}</p>}
          </div>
        </>}
        {picked?.flow && <FlowDetail w={picked.flow} opens={opens} newOn={newOn} goScreen={goScreen} manual={manual} />}
        {picked && !picked.flow && (picked.screen || picked.say) && (
          <div className="fp-detail" data-testid="find-process-howto">
            <h3>{picked.title}</h3><p className="muted small">{picked.sub}</p>
            {picked.say && <p data-testid="find-process-say">{t(picked.say)}</p>}
            <ol className="help-clicks">{(picked.clicks ?? []).map((c, i) => <li key={i}><span>{c.do}</span>{c.see && <span className="help-see">{t("You'll see:")} {c.see}</span>}</li>)}</ol>
            {picked.screen && <div className="fp-actions">
              <button className="btn btn-primary" onClick={() => goScreen(picked.screen!)} data-testid="find-process-open-screen">{t('Open')} {label(picked.screen)}</button>
              {newOn(picked.screen) && <button className="btn" onClick={() => newOn(picked.screen!)!.onNew!()} data-testid="find-process-howto-new"><Plus size={14} /> {newOn(picked.screen)!.newLabel}</button>}
            </div>}
          </div>
        )}
      </div>
    </div>
  )
}

function FlowDetail({ w, opens, newOn, goScreen, manual }: { w: Workflow; opens: (k: string) => boolean; newOn: (k: string) => { newLabel?: string; onNew?: () => void } | undefined; goScreen: (k: string) => void; manual: (id: string) => void }) {
  return (
    <div className="fp-detail" data-testid={`find-process-flow-${w.id}`}>
      <h3>{w.title}</h3>
      <p className="muted small">{w.who}</p>
      <p className="small">{w.intro}</p>
      <ol className="fp-steps">
        {w.steps.map((s, i) => {
          const can = opens(s.screen), nw = can ? newOn(s.screen) : undefined
          return <li key={i} className={cx(!can && 'fp-other')} data-testid={`find-process-step-${i + 1}`}>
            <div className="fp-step-h"><b>{i + 1}. {s.title}</b><small className="muted">{label(s.screen)}</small></div>
            <p className="small muted">{s.clicks[0]?.do}</p>
            <div className="fp-step-a">
              {can
                ? <><button className="btn btn-sm" onClick={() => goScreen(s.screen)} data-testid={`find-process-step-open-${i + 1}`}>{t('Open')}</button>
                  {nw && i === w.steps.findIndex(x => x.screen === s.screen) && <button className="btn btn-sm" onClick={() => nw.onNew!()} data-testid={`find-process-step-new-${i + 1}`}><Plus size={14} /> {nw.newLabel}</button>}</>
                : <span className="small muted" data-testid={`find-process-step-other-${i + 1}`}>{t('Done by another team')}</span>}
            </div>
          </li>
        })}
      </ol>
      <button className="link small" onClick={() => manual(w.id)} data-testid="find-process-manual"><BookOpen size={14} /> {t('Every click for this process in the user manual')}</button>
    </div>
  )
}
