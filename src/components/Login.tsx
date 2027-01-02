import { ss } from '../lib/tenants'
import { AiBadge } from './AiBadge'
import { ArrowRight, Boxes, Eye, EyeOff, Globe2, IdCard, Landmark, Lock, ShieldCheck, UserRound, Users } from 'lucide-react'
import { useApp } from '../lib/store'
import { t, tAttr } from '../lib/i18n'
import { Art, Wordmark } from './Art'
import { TAGLINE, tagline } from '../lib/brand'
import { updateCompany } from '../lib/engine'
import { COUNTRY_PACKS, countryOf, setCountry, type CountryId } from '../lib/country'
import { EDITIONS, editionOf, industriesOf, industryDefaults, type IndustryId } from '../lib/industry'
import { OPEN_KEY } from './DemoGuide'
import { EditionCompare } from './EditionCompare'
import { useState } from 'react'
import { PlayCircle, Sparkles } from 'lucide-react'
import { LoginOrgBar, MultiCompanyPromo } from './Tenancy'
import { IsoCube, Logo3D, LoginScene } from './LoginScene'

const IND_AR: Record<IndustryId, string> = { trading: 'تجارة وتوزيع', retail: 'تجزئة', services: 'خدمات', manufacturing: 'تصنيع', contracting: 'مقاولات' }
const IND_SHORT: Record<IndustryId, string> = { trading: 'Trading', retail: 'Retail', services: 'Services', manufacturing: 'Manufacturing', contracting: 'Contracting' }

const ROLE_ICON: Record<string, React.ReactNode> = { hr: <IdCard size={18} />, owner: <ShieldCheck size={18} />, finance: <Landmark size={18} />, warehouse: <Boxes size={18} />, sales: <Users size={18} /> }
const ROLE_AR: Record<string, string> = { owner: 'المالك', finance: 'المدير المالي', warehouse: 'مشرف المستودع', sales: 'المبيعات', hr: 'الموارد البشرية' }

/** Branded sign-in for the demo: pick one of the seeded accounts. There is no password check in the prototype. */
export function Login({ onChangeIndustry }: { onChangeIndustry?: () => void } = {}) {
  const { data, signIn, prefs, setPrefs, act } = useApp()
  const ar = prefs.lang === 'ar'
  const inds = industriesOf(data.company), ed = editionOf(data.company)
  const users = data.users.filter(u => u.active)
  const [cmp, setCmp] = useState(false)
  const owner = users.find(u => u.roleId === 'owner') ?? users[0]
  /** One click into the UAE trading scenario as the Owner, with the three-step client demo open. Industry, edition and role can be changed afterwards. */
  const startDemo = () => {
    if (!act(d => { updateCompany(d, { ...industryDefaults(inds), edition: 'business' }); if (countryOf(d.company).id !== 'ae') setCountry(d, 'ae') })) return
    try { ss.set(OPEN_KEY, '1') } catch { /* ignore */ }
    setPrefs(p => ({ ...p, demoGuide: true, tourDone: true }))
    signIn(owner.id, { noTour: true })
  }
  return (
    <div className="login" data-testid="login">
      <section className="login-brand">
        <div className="login-logo login-logo-lg" data-testid="login-logo"><Wordmark height={64} /></div>
        <p className="login-tagline" data-testid="login-tagline">{tagline(ar ? 'ar' : 'en')}</p>
        <h1>{ar ? 'كل أعمالك في مكان واحد' : 'Your whole business, in one place.'}</h1>
        <p>{ar ? 'المبيعات والمشتريات والمخزون والمالية والموارد البشرية لشركات الإمارات، من المتجر الصغير إلى المجموعة' : 'Sales, buying, stock, finance and HR for UAE businesses of every kind, from a small shop to a group.'}</p>
        <div className="login-art"><Art name="warehouse" size={210} /></div>
        <MultiCompanyPromo />
        <ul className="login-points">
          <li className="login-ai" data-testid="login-ai"><AiBadge />{ar ? ' يقرأ الفواتير والهوية الإماراتية، ويعدّ عروض الأسعار، ويطابق البنك، ويتوقع النقد' : ' Reads bills and Emirates IDs, drafts quotes on request, matches the bank, forecasts cash'}</li>
          <li>{ar ? 'اختر نشاطك: تجارة، تجزئة، خدمات، تصنيع أو مقاولات' : 'Set up for trading, retail, services, manufacturing or contracting'}</li>
          <li>{ar ? 'ضريبة القيمة المضافة 5٪ والعملة بالدرهم' : '5% VAT and AED built in'}</li>
          <li>{ar ? 'صلاحيات حسب الدور ولوحات لكل فريق' : 'Role-based access and dashboards for each team'}</li>
          <li>{ar ? 'باقات للشركات الصغيرة والمتوسطة والكبيرة' : 'Starter, Business and Enterprise editions'}</li>
          <li>{ar ? 'عدة شركات بدفاتر منفصلة تمامًا' : 'Many companies, each with completely separate books'}</li>
        </ul>
        <div className="login-org">{data.company.name}</div>
      </section>
      <section className="login-panel">
        <div className="login-top">
          <LoginOrgBar />
          <button className="btn btn-ghost" onClick={() => setPrefs(p => ({ ...p, lang: ar ? 'en' : 'ar' }))} data-testid="login-lang"><Globe2 size={16} /> {ar ? 'English' : 'العربية'}</button>
        </div>
        <div className="login-box">
          <button className="login-quick" onClick={startDemo} data-testid="login-start-demo"><PlayCircle size={28} aria-hidden />
            <span><b>{ar ? `ابدأ عرض ${inds.map(i => IND_AR[i]).join(' + ')}` : `Start ${inds.map(i => IND_SHORT[i]).join(' + ')} Demo`}</b><span>{ar ? 'شركة في الإمارات، باقة الأعمال، الدخول كمالك' : `UAE ${inds.length > 1 ? 'company' : IND_SHORT[inds[0]].toLowerCase() + ' company'}, Business edition, signed in as the Owner`}</span></span>
            <ArrowRight size={20} className="login-go" aria-hidden /></button>
          <p className="login-or">{ar ? 'أو جهّز بنفسك' : 'or set it up yourself'}</p>
          <div className="login-setup" data-testid="login-setup">
            <div className="login-step"><span className="login-num">1</span><b>{ar ? 'نوع النشاط' : 'Industry'}</b></div>
            <div className="login-inds" data-testid="login-industries">
              {inds.map(i => <span key={i} className="chip-toggle on" data-testid={`login-industry-${i}`}>✓ {ar ? IND_AR[i] : IND_SHORT[i]}</span>)}
              {onChangeIndustry && <button className="link small" onClick={onChangeIndustry} data-testid="login-change-industry">{ar ? 'تغيير' : 'Change'}</button>}
            </div>
            <div className="login-step"><span className="login-num">2</span><b>{ar ? 'الباقة' : 'Edition'}</b></div>
            <div className="seg" role="radiogroup" aria-label={tAttr('Edition')}>
              {EDITIONS.map(e => (
                <button key={e.id} role="radio" aria-checked={ed === e.id} className={`seg-btn${ed === e.id ? ' on' : ''}`} data-testid={`login-edition-${e.id}`}
                  onClick={() => act(d => updateCompany(d, { edition: e.id }))}><b>{e.name}</b><span>{e.who}</span></button>))}
            </div>
            <p className="small muted login-edblurb">{EDITIONS.find(e => e.id === ed)!.blurb} <button className="link" onClick={() => setCmp(true)} data-testid="login-compare">{ar ? 'قارن الباقات' : 'Compare editions'}</button></p>
            {cmp && <EditionCompare onClose={() => setCmp(false)} current={ed} company={data.company.name} />}
            <div className="login-step"><span className="login-num">3</span><b>{ar ? 'الدولة' : 'Country'}</b></div>
            <select className="login-country" value={countryOf(data.company).id} onChange={e => act(d => setCountry(d, e.target.value as CountryId))} aria-label={tAttr('Country')} data-testid="login-country">
              {COUNTRY_PACKS.map(c => <option key={c.id} value={c.id}>{c.flag} {c.name} · {c.currency}{c.depth === 'full' ? ' (full pack)' : ''}</option>)}
            </select>
            <div className="login-step"><span className="login-num">4</span><b>{ar ? 'ادخل باسم' : 'Sign in as'}</b></div>
          </div>
          <h2 className="sr-only">{t('Welcome back')}</h2>
          <div className="login-users">
            {users.map((u, i) => {
              const r = data.roles.find(x => x.id === u.roleId)
              const scope = u.branches === 'all' ? (ar ? 'كل الفروع' : 'All branches') : u.branches.map(b => data.branches.find(x => x.id === b)?.name).join(', ')
              return (
                <button key={u.id} className="login-user" style={{ animationDelay: `${i * 60}ms` }} onClick={() => signIn(u.id)} data-testid={`login-${u.roleId}`}>
                  <span className="login-ico" aria-hidden>{ROLE_ICON[u.roleId] ?? <Users size={18} />}</span>
                  <span className="login-who"><b>{u.name}</b><span>{ar ? ROLE_AR[u.roleId] ?? r?.name : r?.name} · {scope}</span></span>
                  <ArrowRight size={18} className="login-go" aria-hidden />
                </button>
              )
            })}
          </div>
          <p className="login-note small muted">{ar ? 'نسخة تجريبية: لا حاجة لكلمة مرور. تُحفظ البيانات في هذا المتصفح فقط.' : 'Demo build: no password needed. Data stays in this browser.'}</p>
        </div>
      </section>
    </div>
  )
}

/** Server mode: sign in with email and password against the PROfixs server. */
export function ServerLogin() {
  const { serverSignIn, prefs, setPrefs, busy } = useApp()
  const ar = prefs.lang === 'ar'
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [wait, setWait] = useState(false)
  const [show, setShow] = useState(false)
  // a new user (or one whose password was reset) sets their own password before going in
  const [change, setChange] = useState<{ next: string; again: string; err: string } | null>(null)
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); if (wait) return
    if (change) {
      if (change.next !== change.again) { setChange({ ...change, err: ar ? 'كلمتا المرور غير متطابقتين.' : 'The two new passwords do not match.' }); return }
      if (change.next === pw) { setChange({ ...change, err: ar ? 'اختر كلمة مرور مختلفة عن المؤقتة.' : 'Choose a password different from the starting one.' }); return }
    }
    setWait(true)
    const r = await serverSignIn(email.trim(), pw, change?.next)
    if (r === 'change') setChange({ next: '', again: '', err: '' })
    setWait(false)
  }
  return (
    <div className="login login-srv login-v2" data-testid="login">
      <section className="login-brand">
        <div className="login-logo login-logo-lg" data-testid="login-logo"><Logo3D height={64} /></div>
        <p className="login-tagline" data-testid="login-tagline">{TAGLINE[ar ? 'ar' : 'en'][0]} <em>{TAGLINE[ar ? 'ar' : 'en'][1]}</em></p>
        <h1>{ar ? 'كل أعمالك في مكان واحد' : 'Your whole business, in one place.'}</h1>
        <ul className="login-chips-srv" aria-hidden>{(ar ? ['المخزون', 'المبيعات', 'المشتريات', 'المالية وضريبة القيمة المضافة'] : ['Inventory', 'Sales', 'Purchasing', 'Finance & VAT']).map(x => <li key={x}>{x}</li>)}</ul>
        <div className="lv-promise" data-testid="login-promise">
          <p className="lv-promise-big">{ar ? <><span className="lv-grad">نحن نتكيّف معك.</span> لا أن تتكيّف أنت معنا.</> : <><span className="lv-grad">We adapt to you.</span> Not the other way round.</>}</p>
          <p className="lv-promise-sub">{ar ? 'طريقة عملك، موافقاتك، تقاريرك. يُجهَّز PROfixs حول الطريقة التي تعمل بها شركتك اليوم.' : 'Your workflow, your approvals, your reports. PROfixs is set up around the way your business already works.'}</p>
          <ul className="lv-promise-tags" aria-hidden>{(ar ? ['حسب نشاطك', 'العربية والإنجليزية', 'كل الفروع بدخول واحد'] : ['Shaped to your industry', 'English & العربية', 'Every branch, one login']).map(x => <li key={x}><Sparkles size={13} />{x}</li>)}</ul>
        </div>
        <LoginScene ar={ar} />
        <ul className="login-feats" aria-label={ar ? 'ما يقدمه PROfixs' : 'What PROfixs does'}>
          {([[Boxes, ar ? 'مخزون لكل فرع ومستودع' : 'Stock for every branch and store', ar ? 'استلام وصرف وتحويل لحظي' : 'Receive, issue and transfer in real time'],
            [Landmark, ar ? 'فواتير جاهزة لضريبة القيمة المضافة' : 'VAT-ready invoicing', ar ? 'المبيعات والمقبوضات والحسابات معًا' : 'Sales, receipts and accounts together'],
            [ShieldCheck, ar ? 'صلاحيات حسب الدور' : 'Role-based access', ar ? 'كل مستخدم يرى ما يخصه فقط' : 'Everyone sees only what is theirs']] as const).map(([I, t, d]) =>
            <li key={t}><span className="login-feat-ico"><I size={18} /></span><span><b>{t}</b><small>{d}</small></span></li>)}
        </ul>
        <p className="login-foot">© {new Date().getFullYear()} PROfixs · {ar ? 'اتصال آمن ومشفّر' : 'Secure, encrypted connection'}</p>
        <span className="login-glow g1" aria-hidden /><span className="login-glow g2" aria-hidden />
      </section>
      <section className="login-panel">
        <div className="login-top"><span /><button className="btn btn-ghost" onClick={() => setPrefs(p => ({ ...p, lang: ar ? 'en' : 'ar' }))} data-testid="login-lang"><Globe2 size={16} /> {ar ? 'English' : 'العربية'}</button></div>
        <IsoCube size={78} tone="violet" className="lv-iso-a" /><IsoCube size={46} tone="teal" className="lv-iso-b" /><IsoCube size={34} tone="amber" className="lv-iso-c" />
        <form className="login-box" onSubmit={go} data-testid="server-login">
          <div className="login-head"><span className="login-mark lv-mark" data-testid="login-card-logo"><Wordmark height={30} /></span>
            <div>{!change && <span className="lv-eyebrow" data-testid="login-eyebrow"><Sparkles size={12} />{ar ? 'نتكيّف معك' : 'Built around you'}</span>}<h2>{change ? (ar ? 'اختر كلمة مرور جديدة' : 'Choose a new password') : ar ? 'تسجيل الدخول' : 'Sign in'}</h2>
              {!change && <p className="small muted">{ar ? 'مرحبًا بعودتك. أدخل بياناتك للمتابعة.' : 'Welcome back. Enter your details to continue.'}</p>}</div></div>
          {change ? <>
            <p className="small" data-testid="login-change-note">{ar ? 'هذه أول مرة تدخل فيها. اختر كلمة مرور خاصة بك: 10 أحرف على الأقل، بحروف ورقم.' : 'This is your first sign-in. Choose your own password: at least 10 characters, with letters and a number.'}</p>
            <label className="field"><span className="field-label">{ar ? 'كلمة المرور الجديدة' : 'New password'}</span><input type="password" autoComplete="new-password" value={change.next} onChange={e => setChange({ ...change, next: e.target.value, err: '' })} required data-testid="login-new-password" /></label>
            <label className="field"><span className="field-label">{ar ? 'أعد كتابتها' : 'New password again'}</span><input type="password" autoComplete="new-password" value={change.again} onChange={e => setChange({ ...change, again: e.target.value, err: '' })} required data-testid="login-new-password2" /></label>
            {change.err && <p className="small neg" data-testid="login-change-err">{change.err}</p>}
          </> : <>
          <label className="field"><span className="field-label">{ar ? 'اسم المستخدم أو البريد الإلكتروني' : 'Username or email'}</span><span className="login-input"><UserRound size={17} aria-hidden /><input type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} value={email} onChange={e => setEmail(e.target.value)} required placeholder={ar ? 'مثال: admin' : 'e.g. admin'} data-testid="login-email" /></span></label>
          <label className="field"><span className="field-label">{ar ? 'كلمة المرور' : 'Password'}</span><span className="login-input"><Lock size={17} aria-hidden /><input type={show ? 'text' : 'password'} autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} required data-testid="login-password" />
            <button type="button" className="login-eye" onClick={() => setShow(v => !v)} aria-label={show ? (ar ? 'إخفاء كلمة المرور' : 'Hide password') : (ar ? 'إظهار كلمة المرور' : 'Show password')} data-testid="login-show">{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>
          </>}
          <button className="btn btn-primary" type="submit" disabled={wait || busy} data-testid="login-submit">{wait ? (ar ? 'جارٍ الدخول…' : 'Signing in…') : change ? (ar ? 'حفظ والدخول' : 'Save and sign in') : (ar ? 'دخول' : 'Sign in')}</button>
          {/* what the server does (server/src/throttle.ts): the account is never locked; after many wrong tries the network waits */}
          <p className="login-note small muted" data-testid="login-note"><ShieldCheck size={15} aria-hidden /> {ar ? 'كثرة كلمات المرور الخاطئة توقف الدخول مؤقتًا حتى 15 دقيقة.' : 'Too many wrong passwords pause sign-in for up to 15 minutes.'}</p>
        </form>
        <p className="login-help small muted">{ar ? 'تحتاج إلى حساب؟ اطلب من مسؤول النظام في شركتك.' : 'Need an account? Ask your company administrator.'}</p>
      </section>
    </div>
  )
}
