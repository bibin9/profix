import { cx } from '../lib/util'
import { SlideSide, useSlide } from './Slide'
import { TALLY_KEYS } from './TallyKeys'
import { ss } from '../lib/tenants'
import { BRAND_HTML, logoSvg, tagline } from '../lib/brand'
import { useEffect, useMemo, useState } from 'react'
import { BookOpen, ChevronRight, CircleHelp, Printer, Search, X } from 'lucide-react'
import { useApp, moduleById, MODULES } from '../lib/store'
import { screenGroups, masterOf } from '../lib/masters'
import type { ModuleId } from '../lib/types'
import { editionOf, industriesOf, type EditionId } from '../lib/industry'
import { GETTING_STARTED, GLOSSARY, type Para } from '../lib/help/basics'
import { WORKFLOWS, type Click, type Workflow } from '../lib/help/workflows'
import { SCREEN_HELP, type ScreenHelp } from '../lib/help/screens'
import { printHtml } from '../lib/printDoc'
import { t, tAttr } from '../lib/i18n'
import { markHintSeen } from './FirstHint'

const RANK: Record<EditionId, number> = { starter: 0, business: 1, enterprise: 2 }
const FOCUS = 'qanat.help.focus'
const labelOf = (key: string) => { const [m, p] = key.split(':'); const mod = moduleById(m as ModuleId); return { mod: mod.label, page: mod.pages.find(x => x.id === p)?.label ?? masterOf(m as ModuleId, p)?.label ?? p } }

/** Which workflows and screens apply to this company: its industries, its edition and the screens it has switched on. */
export function useHelpScope(everything = false) {
  const { data, allPagesOf, shown } = useApp()
  const inds = industriesOf(data.company), ed = editionOf(data.company)
  return useMemo(() => {
    const screenOn = (key: string) => { if (everything) return true; const [m, p] = key.split(':') as [ModuleId, string]; return (m === 'reports' || m === 'settings' || shown(m)) && (allPagesOf(m).some(x => x.id === p) || !!masterOf(m, p)) }
    const flowOn = (w: Workflow) => everything || ((!w.industries || w.industries.some(i => inds.includes(i))) && (!w.minEdition || RANK[ed] >= RANK[w.minEdition]) && w.steps.some(s => screenOn(s.screen)))
    return { screenOn, flowOn, flows: WORKFLOWS.filter(flowOn) }
  }, [everything, inds, ed, allPagesOf, shown])
}

function Clicks({ clicks, start = 1 }: { clicks: Click[]; start?: number }) {
  return <ol className="help-clicks" start={start}>{clicks.map((c, i) => <li key={i}><span>{t(c.do)}</span>{c.see && <span className="help-see">{t("You'll see:")} {t(c.see)}</span>}</li>)}</ol>
}
function Terms({ terms }: { terms?: string[] }) {
  const list = (terms ?? []).map(x => GLOSSARY.find(g => g.term === x)).filter(Boolean) as typeof GLOSSARY
  if (!list.length) return null
  return <div className="help-terms"><h4>{t('Words on this screen')}</h4><dl>{list.map(g => <div key={g.term}><dt>{t(g.term)}</dt><dd>{t(g.meaning)}</dd></div>)}</dl></div>
}
function ScreenBody({ h }: { h: ScreenHelp }) {
  return <>
    <p className="help-purpose">{t(h.purpose)}</p>
    {h.steps.map((s, i) => <div key={i} className="help-block"><h4>{t(s.title)}</h4><Clicks clicks={s.clicks} /></div>)}
    {h.tips?.length ? <div className="help-block help-tip"><h4>{t('Tips')}</h4><ul>{h.tips.map((x, i) => <li key={i}>{t(x)}</li>)}</ul></div> : null}
    {h.mistakes?.length ? <div className="help-block help-warn"><h4>{t('Common mistakes')}</h4><ul>{h.mistakes.map((x, i) => <li key={i}>{t(x)}</li>)}</ul></div> : null}
    <Terms terms={h.terms} />
  </>
}
function FlowChain({ w, onGo }: { w: Workflow; onGo: (screen: string) => void }) {
  return <div className="help-chain">{w.steps.map((s, i) => <span key={i}>{i > 0 && <ChevronRight size={13} aria-hidden />}<button className="link" onClick={() => onGo(s.screen)}>{t(s.title)}</button></span>)}</div>
}

/** The ? panel: help for the screen you are on, the workflows it belongs to, and the words it uses. */
export function HelpButton() {
  const app = useApp()
  const { route, defaultPage, navigate } = app
  const [open, setOpen] = useState(false)
  const key = `${route.module}:${route.page ?? defaultPage(route.module)}`
  const h = SCREEN_HELP[key]
  const scope = useHelpScope()
  useEffect(() => { setOpen(false) }, [key])
  // round 13 (UAT 15 Dec): Esc closes this help, as its key list says, and only the help, not the panel under it
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); setOpen(false) } }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [open])
  if (!h) return null
  const { page } = labelOf(key)
  const flows = scope.flows.filter(w => h.flows?.includes(w.id) || w.steps.some(s => s.screen === key))
  const go = (screen: string) => { const [m, p] = screen.split(':'); setOpen(false); navigate({ module: m as ModuleId, page: p }) }
  const manual = (focus: string) => { try { ss.set(FOCUS, focus) } catch { /* ignore */ } setOpen(false); navigate({ module: 'reports', page: 'help' }) }
  return <>
    <button className="help-btn" onClick={() => { markHintSeen(key); setOpen(true) }} aria-label={`${t('Help for')} ${t(page)}`} title={t('Help for this screen')} data-testid="help-btn"><CircleHelp size={16} /> <span>{t('Help')}</span></button>
    {open && <div className="drawer-wrap" role="dialog" aria-label={`${t('Help')}: ${t(page)}`} data-testid="help-panel">
      <div className="drawer-backdrop" onClick={() => setOpen(false)} />
      <aside className="drawer help-drawer">
        <div className="drawer-head"><div className="drawer-titles"><h2><CircleHelp size={20} /> {t(page)}</h2><div className="drawer-sub">{t('How to use this screen')}</div></div>
          <button className="icon-btn" onClick={() => setOpen(false)} aria-label={t('Close help')} data-testid="help-close"><X size={18} /></button></div>
        <div className="drawer-body">
          <ScreenBody h={h} />
          {flows.length > 0 && <div className="help-block"><h4>{t('Where this screen fits')}</h4>
            {flows.map(w => <div key={w.id} className="help-flow-mini"><b>{t(w.title)}</b><FlowChain w={w} onGo={go} />
              <button className="link small" onClick={() => manual('flow-' + w.id)} data-testid={`help-flow-${w.id}`}>{t('Full steps for this workflow')}</button></div>)}</div>}
          <div className="help-block" data-testid="help-keys">
            {/* round 12: a report lists its own keys first; the voucher keys still open on top of any screen (UAT 15 Dec) */}
            {h.keys?.length ? <><h4>{t('Keys on this screen')}</h4>
              <ul className="plain small" data-testid="help-screen-keys">{h.keys.map(k => <li key={k.key}><kbd>{k.key}</kbd> {t(k.label)}</li>)}</ul></> : null}
            <h4>{t(h.keys?.length ? 'From any screen (as in Tally)' : 'Keyboard shortcuts (as in Tally)')}</h4>
            <ul className="plain small">{TALLY_KEYS.map(k => <li key={k.key}><kbd>{k.key}</kbd> {t(k.label)}</li>)}</ul></div>
        </div>
        <div className="drawer-foot"><button className="btn" onClick={() => manual('screen-' + key)} data-testid="help-manual"><BookOpen size={16} /> {t('Open the full user manual')}</button></div>
      </aside>
    </div>}
  </>
}

const paraText = (b: Para[]) => b.map(p => [p.h, p.p, ...(p.list ?? [])].filter(Boolean).join(' ')).join(' ')
const flowText = (w: Workflow) => [w.title, w.intro, w.who, ...w.steps.flatMap(s => [s.title, ...s.clicks.flatMap(c => [c.do, c.see ?? ''])]), ...(w.mistakes ?? [])].join(' ')
const screenText = (k: string, h: ScreenHelp) => { const l = labelOf(k); return [l.mod, l.page, h.purpose, ...h.steps.flatMap(s => [s.title, ...s.clicks.flatMap(c => [c.do, c.see ?? ''])]), ...(h.mistakes ?? []), ...(h.tips ?? [])].join(' ') }

/** Help › User manual: getting started, workflows, every screen and the glossary, for this company's industries and edition. */
export function HelpPage() {
  const app = useApp()
  const { navigate, data } = app
  const [q, setQ] = useState('')
  const [everything, setEverything] = useState(false)
  const toc = useSlide('profix.help.contents')
  const scope = useHelpScope(everything)
  const s = q.trim().toLowerCase()
  const hit = (txt: string) => !s || txt.toLowerCase().includes(s)
  const guides = GETTING_STARTED.filter(g => hit(g.title + ' ' + g.intro + ' ' + paraText(g.body)))
  const flows = scope.flows.filter(w => hit(flowText(w)))
  const areas = [...new Set(flows.map(w => w.area))]
  const mods = screenGroups(MODULES).map(g => ({ m: { id: g.id, label: g.label }, keys: g.keys.filter(k => SCREEN_HELP[k] && scope.screenOn(k) && hit(screenText(k, SCREEN_HELP[k]))) })).filter(x => x.keys.length)
  const terms = GLOSSARY.filter(g => hit(g.term + ' ' + g.meaning))
  useEffect(() => {
    let f = ''; try { f = ss.get(FOCUS) ?? ''; ss.remove(FOCUS) } catch { /* ignore */ }
    if (f) setTimeout(() => { const el = document.getElementById('help-' + f); if (el) { el.scrollIntoView({ block: 'start' }); if (el.tagName === 'DETAILS') (el as HTMLDetailsElement).open = true } }, 60)
  }, [])
  const go = (screen: string) => { const [m, p] = screen.split(':'); navigate({ module: m as ModuleId, page: p }) }
  const jump = (id: string) => { const el = document.getElementById('help-' + id); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); if (el.tagName === 'DETAILS') (el as HTMLDetailsElement).open = true } }
  const scopeLine = everything ? 'Showing everything, for all industries and editions.' : `Showing what applies to ${data.company.name}: ${industriesOf(data.company).map(i => i[0].toUpperCase() + i.slice(1)).join(', ')} · ${editionOf(data.company)[0].toUpperCase() + editionOf(data.company).slice(1)} edition.`
  return (
    <div className="help-page" data-testid="help-page">
      <div className="page-head"><div><h1>{t('Help & User Manual')}</h1><p className="muted">Written for people using an ERP for the first time: what each screen is for, click-by-click steps and the full workflows. {scopeLine}</p></div>
        <button className="btn" onClick={() => printHtml(manualHtml(data.company.name, guides, flows, mods.flatMap(x => x.keys)), 'manual')} data-testid="help-print"><Printer size={16} /> Print or save as PDF</button></div>
      <div className="help-tools">
        <label className="help-search"><Search size={16} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Search the manual, for example: post-dated cheque, return, VAT')} aria-label={tAttr('Search the manual')} data-testid="help-search" /></label>
        <label className="small"><input type="checkbox" checked={everything} onChange={e => setEverything(e.target.checked)} data-testid="help-all" /> Show all industries and editions</label>
      </div>
      <div className={cx('help-layout', toc.off && 'help-toc-off')}>
        <SlideSide s={toc} stack={760} label="Contents" away="Slide the contents away" back="Slide the contents back" testid="help-toc"><nav className="help-toc" aria-label={tAttr('Contents')}>
          <b>Contents</b>
          {guides.length > 0 && <button className="link" onClick={() => jump('start')}>1. Getting started</button>}
          {flows.length > 0 && <button className="link" onClick={() => jump('flows')}>2. Workflows ({flows.length})</button>}
          {areas.map(a => <button key={a} className="link sub" onClick={() => jump('area-' + a)}>{a}</button>)}
          {mods.length > 0 && <button className="link" onClick={() => jump('screens')}>3. Screen by screen</button>}
          {mods.map(x => <button key={x.m.id} className="link sub" onClick={() => jump('mod-' + x.m.id)}>{t(x.m.label)}</button>)}
          {terms.length > 0 && <button className="link" onClick={() => jump('glossary')}>4. Glossary ({terms.length})</button>}
        </nav></SlideSide>
        <div className="help-main">
          {!guides.length && !flows.length && !mods.length && !terms.length && <p className="muted" data-testid="help-empty">Nothing matches "{q}". Try a simpler word, such as "invoice" or "stock".</p>}
          {guides.length > 0 && <section id="help-start"><h2>1. Getting started</h2>
            {guides.map(g => <details key={g.id} id={'help-guide-' + g.id} className="help-card" open={!!s || g.id === 'what'}><summary><b>{g.title}</b></summary>
              <p>{g.intro}</p>{g.body.map((p, i) => <div key={i}>{p.h && <h4>{p.h}</h4>}{p.p && <p>{p.p}</p>}{p.list && <ul>{p.list.map((x, j) => <li key={j}>{x}</li>)}</ul>}</div>)}</details>)}
          </section>}
          {flows.length > 0 && <section id="help-flows"><h2>2. Workflows</h2><p className="muted">Each workflow is the full job from start to finish, across the screens it uses. Click a screen name to go there.</p>
            {areas.map(a => <div key={a} id={'help-area-' + a}><h3>{a}</h3>
              {flows.filter(w => w.area === a).map(w => <details key={w.id} id={'help-flow-' + w.id} className="help-card" open={!!s} data-testid={`manual-flow-${w.id}`}><summary><b>{w.title}</b> <span className="muted small">· {w.who}{w.minEdition ? ` · ${w.minEdition[0].toUpperCase() + w.minEdition.slice(1)} and up` : ''}</span></summary>
                <p>{w.intro}</p><FlowChain w={w} onGo={go} />
                {w.steps.map((st, i) => <div key={i} className="help-block"><h4>Step {i + 1}: {st.title} <button className="link small" onClick={() => go(st.screen)}>Open {t(labelOf(st.screen).page)}</button></h4><Clicks clicks={st.clicks} /></div>)}
                {w.mistakes?.length ? <div className="help-block help-warn"><h4>Common mistakes</h4><ul>{w.mistakes.map((x, i) => <li key={i}>{x}</li>)}</ul></div> : null}
              </details>)}</div>)}
          </section>}
          {mods.length > 0 && <section id="help-screens"><h2>3. Screen by screen</h2>
            {mods.map(x => <div key={x.m.id} id={'help-mod-' + x.m.id}><h3>{t(x.m.label)}</h3>
              {x.keys.map(k => <details key={k} id={'help-screen-' + k} className="help-card" open={!!s} data-testid={`manual-screen-${k}`}><summary><b>{t(labelOf(k).page)}</b></summary><button className="link small help-open" onClick={() => go(k)}>Open {t(labelOf(k).page)}</button><ScreenBody h={SCREEN_HELP[k]} /></details>)}</div>)}
          </section>}
          {terms.length > 0 && <section id="help-glossary"><h2>4. Glossary</h2><dl className="help-glossary">{terms.map(g => <div key={g.term}><dt>{g.term}</dt><dd>{g.meaning}</dd></div>)}</dl></section>}
        </div>
      </div>
    </div>
  )
}

const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const clicksHtml = (c: Click[]) => `<ol>${c.map(x => `<li>${esc(x.do)}${x.see ? `<br><i>You'll see: ${esc(x.see)}</i>` : ''}</li>`).join('')}</ol>`
function manualHtml(company: string, guides: typeof GETTING_STARTED, flows: Workflow[], keys: string[]) {
  const g = guides.map(s => `<h3>${esc(s.title)}</h3><p>${esc(s.intro)}</p>${s.body.map(p => `${p.h ? `<h4>${esc(p.h)}</h4>` : ''}${p.p ? `<p>${esc(p.p)}</p>` : ''}${p.list ? `<ul>${p.list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`).join('')}`).join('')
  const f = flows.map(w => `<h3>${esc(w.title)}</h3><p><i>${esc(w.who)}</i>. ${esc(w.intro)}</p>${w.steps.map((s, i) => `<h4>Step ${i + 1}: ${esc(s.title)} (${esc(labelOf(s.screen).mod)} › ${esc(labelOf(s.screen).page)})</h4>${clicksHtml(s.clicks)}`).join('')}${w.mistakes?.length ? `<p><b>Common mistakes:</b></p><ul>${w.mistakes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`).join('')
  const sc = keys.map(k => { const h = SCREEN_HELP[k], l = labelOf(k); return `<h3>${esc(l.mod)} › ${esc(l.page)}</h3><p>${esc(h.purpose)}</p>${h.steps.map(s => `<h4>${esc(s.title)}</h4>${clicksHtml(s.clicks)}`).join('')}${h.mistakes?.length ? `<p><b>Common mistakes:</b></p><ul>${h.mistakes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}` }).join('')
  const gl = GLOSSARY.map(x => `<dt>${esc(x.term)}</dt><dd>${esc(x.meaning)}</dd>`).join('')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(company)} user manual</title><style>body{font:12px/1.5 system-ui,sans-serif;color:#0f1b2d;margin:28px;max-width:820px}h1{font-size:24px}h2{font-size:18px;border-bottom:2px solid #0f766e;padding-bottom:4px;margin-top:28px;break-before:page}h3{font-size:14px;margin:18px 0 4px}h4{font-size:12px;margin:10px 0 2px}i{color:#4a5568}dt{font-weight:700;margin-top:6px}dd{margin:0 0 0 14px}</style></head><body>
<div style="display:flex;align-items:center;gap:12px;margin-bottom:8px">${logoSvg(44)}<span style="font-size:26px;color:#101f3d">${BRAND_HTML}<span data-print="tagline" style="display:block;font-size:10px;line-height:1.2;color:#5a6678">${tagline()}</span></span></div><h1>${esc(company)}: user manual</h1><p>For people using an ERP for the first time. Click-by-click steps for every screen, the full workflows and a glossary.</p>
<h2>1. Getting started</h2>${g}<h2>2. Workflows</h2>${f}<h2>3. Screen by screen</h2>${sc}<h2>4. Glossary</h2><dl>${gl}</dl></body></html>`
}
