import { tAttr } from '../lib/i18n'
import { ArrowRight, Briefcase, Check, Factory, Globe2, HardHat, Store, Truck } from 'lucide-react'
import { useState } from 'react'
import { useApp } from '../lib/store'
import { updateCompany } from '../lib/engine'
import { INDUSTRIES, industriesOf, industryDefaults, type IndustryId } from '../lib/industry'
import { ss } from '../lib/tenants'
import { Tagline, Wordmark } from './Art'

/** Session flag: the industry screen has been passed in this tab, so the sign-in screen shows next. */
export const INDUSTRY_PICKED = 'profix.industry-picked'
export const industryPicked = () => ss.get(INDUSTRY_PICKED) === '1'

const ICON: Record<IndustryId, React.ReactNode> = {
  trading: <Truck size={26} />, retail: <Store size={26} />, services: <Briefcase size={26} />, manufacturing: <Factory size={26} />, contracting: <HardHat size={26} />,
}
const AR: Record<IndustryId, { name: string; blurb: string }> = {
  trading: { name: 'تجارة وتوزيع', blurb: 'شراء وبيع البضائع من المستودعات: المخزون والتحويلات والاستلام والمرتجعات.' },
  retail: { name: 'تجزئة', blurb: 'محلات ومعارض تبيع من المخزون: نقاط البيع وقوائم الأسعار والورديات.' },
  services: { name: 'خدمات', blurb: 'بيع الوقت أو العقود أو المشاريع: مشاريع وساعات عمل وطلبات خدمة. بدون شاشات مخزون.' },
  manufacturing: { name: 'تصنيع', blurb: 'قوائم المواد وأوامر العمل وخطط الإنتاج: مواد خام تدخل ومنتجات تامة تخرج.' },
  contracting: { name: 'مقاولات', blurb: 'مقاولو الكهروميكانيك والتشطيبات والحديد: التقدير وجداول الكميات والمشاريع.' },
}
/** A few everyday screens each industry brings, so the prospect sees what they will get. */
const SEES: Record<IndustryId, string[]> = {
  trading: ['Sales order → invoice → delivery note', 'Stock in every warehouse', 'Purchase orders and landed cost', 'Letters of credit'],
  retail: ['Point of sale and Z-report', 'Price lists and promotions', 'Shifts and cash-up', 'Stock and returns'],
  services: ['Projects and timesheets', 'Service calls', 'Contracts and recurring invoices', 'HR and payroll'],
  manufacturing: ['Bills of materials', 'Work orders', 'Production plan', 'Quality checks'],
  contracting: ['Estimation and BOQ', 'Projects and site costs', 'Material requests to site', 'Site muster and timesheets'],
}

/** The first screen of the demo: what kind of business is this? Trading leads, since most prospects are trading firms. One or several can be picked. */
export function IndustryPick({ onDone }: { onDone: () => void }) {
  const { data, act, prefs, setPrefs } = useApp()
  const ar = prefs.lang === 'ar'
  const cur = industriesOf(data.company)
  const [sel, setSel] = useState<IndustryId[]>(cur.includes('trading') ? ['trading'] : cur)
  const toggle = (id: IndustryId) => setSel(s => s.includes(id) ? (s.length > 1 ? s.filter(x => x !== id) : s) : [...s, id])
  const names = INDUSTRIES.filter(i => sel.includes(i.id)).map(i => ar ? AR[i.id].name : i.name.replace(' and distribution', ''))
  const go = () => {
    if (!act(d => updateCompany(d, industryDefaults(sel)))) return
    ss.set(INDUSTRY_PICKED, '1')
    onDone()
  }
  return (
    <div className="ipick" data-testid="industry-pick" dir={ar ? 'rtl' : undefined}>
      <header className="ipick-top">
        <div className="ipick-logo logo-tagged"><Wordmark height={32} /><Tagline /></div>
        <ol className="ipick-steps" aria-label={tAttr('Setup steps')}>
          <li className="on"><span>1</span>{ar ? 'النشاط' : 'Industry'}</li>
          <li><span>2</span>{ar ? 'الباقة والدخول' : 'Edition and sign in'}</li>
        </ol>
        <button className="btn btn-ghost" onClick={() => setPrefs(p => ({ ...p, lang: ar ? 'en' : 'ar' }))} data-testid="ipick-lang"><Globe2 size={16} /> {ar ? 'English' : 'العربية'}</button>
      </header>
      <main className="ipick-main">
        <h1>{ar ? 'ما نوع نشاط هذه الشركة؟' : 'What kind of business is this?'}</h1>
        <p className="ipick-sub">{ar ? 'اختر نشاطًا واحدًا أو أكثر. ستظهر فقط الشاشات والقوائم التي يستخدمها.' : 'Pick one, or several if the company does more than one thing. You will only see the menus and forms it uses.'}</p>
        <div className="ipick-grid" role="group" aria-label={tAttr('Industries')}>
          {INDUSTRIES.map((i, n) => { const on = sel.includes(i.id); return (
            <button key={i.id} type="button" className={`ipick-card${on ? ' on' : ''}${i.id === 'trading' ? ' lead' : ''}`} aria-pressed={on} onClick={() => toggle(i.id)}
              data-testid={`ipick-${i.id}`} style={{ animationDelay: `${n * 50}ms` }}>
              {i.id === 'trading' && <span className="ipick-pop">{ar ? 'الأكثر شيوعًا' : 'Most common'}</span>}
              <span className="ipick-tick" aria-hidden>{on && <Check size={14} strokeWidth={3} />}</span>
              <span className="ipick-ico" aria-hidden>{ICON[i.id]}</span>
              <b className="ipick-name">{ar ? AR[i.id].name : i.name}</b>
              <span className="ipick-blurb">{ar ? AR[i.id].blurb : i.blurb}</span>
              {!ar && <ul className="ipick-sees">{SEES[i.id].map(s => <li key={s}>{s}</li>)}</ul>}
            </button>) })}
        </div>
      </main>
      <footer className="ipick-bar">
        <span className="ipick-chosen" data-testid="ipick-chosen"><span className="muted">{ar ? 'المختار:' : 'Selected:'}</span> <b>{names.join(' + ')}</b>
          {sel.length === 1 && <span className="muted small"> · {ar ? 'يمكنك اختيار أكثر من نشاط' : 'tap another card to add it'}</span>}</span>
        <button className="btn btn-primary ipick-go" onClick={go} data-testid="industry-continue">{ar ? 'التالي: الباقة والدخول' : 'Continue to edition and sign in'} <ArrowRight size={18} /></button>
      </footer>
    </div>
  )
}
