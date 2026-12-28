import { GLOSSARY } from '../lib/help/basics'
import type { Click } from '../lib/help/workflows'
import type { ScreenHelp } from '../lib/help/screens'
import { t } from '../lib/i18n'

export function Clicks({ clicks, start = 1 }: { clicks: Click[]; start?: number }) {
  return <ol className="help-clicks" start={start}>{clicks.map((c, i) => <li key={i}><span dir="auto">{t(c.do)}</span>{c.see && <span className="help-see">{t("You'll see:")} <bdi>{t(c.see)}</bdi></span>}</li>)}</ol>
}
function Terms({ terms }: { terms?: string[] }) {
  const list = (terms ?? []).map(x => GLOSSARY.find(g => g.term === x)).filter(Boolean) as typeof GLOSSARY
  if (!list.length) return null
  return <div className="help-terms"><h4>{t('Words on this screen')}</h4><dl>{list.map(g => <div key={g.term}><dt>{t(g.term)}</dt><dd>{t(g.meaning)}</dd></div>)}</dl></div>
}
export function ScreenBody({ h }: { h: ScreenHelp }) {
  return <>
    <p className="help-purpose">{t(h.purpose)}</p>
    {h.steps.map((s, i) => <div key={i} className="help-block"><h4>{t(s.title)}</h4><Clicks clicks={s.clicks} /></div>)}
    {h.tips?.length ? <div className="help-block help-tip"><h4>{t('Tips')}</h4><ul>{h.tips.map((x, i) => <li key={i}>{t(x)}</li>)}</ul></div> : null}
    {h.mistakes?.length ? <div className="help-block help-warn"><h4>{t('Common mistakes')}</h4><ul>{h.mistakes.map((x, i) => <li key={i}>{t(x)}</li>)}</ul></div> : null}
    <Terms terms={h.terms} />
  </>
}
