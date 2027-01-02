/* Multi-company (multi-tenant) screens: the company switcher, sign-up for a new company, the
   suspended / trial-ended screen, the Organization & Plan settings page and the platform Admin console. */
import { tAttr } from '../lib/i18n'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { FieldHelp, FieldLabel } from './FieldHelp'
import { FIELD_HELP } from '../lib/help/fields'
import { CompanyLogo, LogoField } from './LogoField'
import { ArrowLeft, ArrowRight, Building2, Check, ChevronDown, Copy, Download, ExternalLink, KeyRound, Layers, Lock, Palette, Plus, RotateCcw, Search, ShieldCheck, Sparkles, Trash2, Users, X } from 'lucide-react'
import { bookMakers, useApp } from '../lib/store'
import {
  accessBlock, checkSlug, createTenant, DEFAULT_TENANT_ID, deleteTenant, ensureBooks, isEmail, keyFor, listTenants, monthlyRevenue, PLAN_PRICE, PLAN_USERS,
  readTenantData, removeTenantData, resolveInitialTenant, setCurrentTenant, slugify, ss, statsOf, tenantBytes, tenantById, tenantKeys, trialDaysLeft, TRIAL_DAYS,
  updateTenant, buildBooks, writeTenantData, type NewTenant, type Tenant,
} from '../lib/tenants'
import { EDITIONS, INDUSTRIES, type EditionId, type IndustryId } from '../lib/industry'
import { COUNTRY_PACKS, type CountryId } from '../lib/country'
import { Badge, Btn, PageHeader, Section, KV, PopupBack } from './ui'
import { Tagline, Wordmark } from './Art'
import { cx, fmtDate, tabTitle } from '../lib/util'

/* ---------- which company is open ---------- */
interface TenantCtx { tenant: Tenant; tenantId: string; switchTo: (id: string, o?: { signIn?: boolean }) => void; reload: () => void; refresh: () => void; version: number }
const TC = createContext<TenantCtx | null>(null)
export const useTenant = () => useContext(TC)!

/** Holds the open company. Each company's app state is mounted fresh under its own key, so nothing carries over between companies. */
export function TenantRoot({ children }: { children: (key: string) => ReactNode }) {
  const [tid, setTid] = useState(() => { const id = resolveInitialTenant(); setCurrentTenant(id); ensureBooks(id, bookMakers()); return id })
  const [nonce, setNonce] = useState(0)
  const [version, setVersion] = useState(0)
  const tenant = useMemo(() => tenantById(tid) ?? listTenants()[0], [tid, version]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // the company's own address: ?org=<slug>, so a link opens the right books
    try { const u = new URL(location.href); if (u.searchParams.get('org') !== tenant.slug) { u.searchParams.set('org', tenant.slug); history.replaceState(history.state, '', u) } } catch { /* ignore */ }
  }, [tenant.slug])
  const switchTo = useCallback((id: string, o?: { signIn?: boolean }) => {
    setCurrentTenant(id); ensureBooks(id, bookMakers())
    if (o?.signIn) ss.set('qanat.auth', 'u1')
    const h = o?.signIn ? '#/reports' : '#/'
    if (location.hash !== h) location.hash = h
    setTid(id); setVersion(v => v + 1); setNonce(n => n + 1)
  }, [])
  const reload = useCallback(() => { setVersion(v => v + 1); setNonce(n => n + 1) }, [])
  const refresh = useCallback(() => setVersion(v => v + 1), [])
  return <TC.Provider value={{ tenant, tenantId: tid, switchTo, reload, refresh, version }}>{children(`${tid}:${nonce}`)}</TC.Provider>
}

/** The browser tab names the company that is open, by the trade name in Company Profile, as the menu does (27 Dec: it used to
 * read this browser's own saved list of sample companies, so a renamed company kept its old name in the tab). On the server
 * nobody's company is known before sign-in or after sign-out, so the tab then says only what the product is. */
export function useTabTitle() {
  const { server, serverReady, signedIn, sessionHeld, data } = useApp()
  const { tenant } = useTenant()
  const name = server ? (serverReady && (signedIn || sessionHeld) ? data.company.name : '') : signedIn ? data.company.name : tenant.name
  useEffect(() => { document.title = tabTitle(name) }, [name])
}

/** #/admin opens the platform console. */
export function useAdminRoute() {
  const is = () => location.hash.startsWith('#/admin')
  const [on, set] = useState(is)
  useEffect(() => { const f = () => set(is()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f) }, [])
  return on
}
export const openAdmin = () => { location.hash = '#/admin' }

const initials = (s: string) => s.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase()
export function OrgAvatar({ t, size = 28 }: { t: Pick<Tenant, 'name' | 'brandColor' | 'logo'>; size?: number }) {
  if (t.logo) return <CompanyLogo logo={t.logo} name={t.name} size={size} />
  return <span className="org-av" style={{ width: size, height: size, background: t.brandColor || 'var(--teal-solid, var(--teal))', fontSize: size * 0.4 }} aria-hidden>{initials(t.name)}</span>
}
const planName = (p: EditionId) => EDITIONS.find(e => e.id === p)?.name ?? p
export function StatusChip({ t }: { t: Tenant }) {
  const left = trialDaysLeft(t)
  if (t.status === 'suspended') return <Badge tone="red">Suspended</Badge>
  if (t.status === 'trial') return <Badge tone={left != null && left < 0 ? 'red' : 'amber'}>{left != null && left < 0 ? 'Trial ended' : `Trial · ${left} day${left === 1 ? '' : 's'} left`}</Badge>
  return <Badge tone="green">Active</Badge>
}

/* ---------- the company switcher in the top bar (like Zoho's organization switcher) ---------- */
export function OrgSwitcher({ compact }: { compact?: boolean }) {
  const { server } = useApp()
  // the server signs in to one company; switching companies is the demo's multi-company preview
  return server ? null : <OrgSwitcherDemo compact={compact} />
}
function OrgSwitcherDemo({ compact }: { compact?: boolean }) {
  const { tenant, switchTo } = useTenant()
  const { navigate, can } = useApp()
  const [open, setOpen] = useState(false)
  const [signup, setSignup] = useState(false)
  const list = open ? listTenants() : []
  return (
    <div className="popover-anchor">
      <button className={cx('org-btn', compact && 'org-btn-c')} onClick={() => setOpen(o => !o)} aria-expanded={open} data-testid="org-switcher" title={tAttr('Switch company: each company has its own separate books')}>
        <OrgAvatar t={tenant} size={26} /><span className="org-btn-name hide-sm">{tenant.name}</span><ChevronDown size={14} />
      </button>
      {open && <>
        <div className="click-away" onClick={() => setOpen(false)} />
        <div className="popover menu right org-pop" role="menu" data-testid="org-menu">
          <div className="org-pop-head"><b>Your companies</b><span className="muted small">Each has its own separate books, users and settings.</span></div>
          {list.map(t => {
            const blocked = accessBlock(t)
            return (
              <button key={t.id} role="menuitemradio" aria-checked={t.id === tenant.id} className={cx('org-row', t.id === tenant.id && 'on')} data-testid={`org-${t.slug}`}
                onClick={() => { setOpen(false); if (t.id !== tenant.id) switchTo(t.id, { signIn: !blocked }) }}>
                <OrgAvatar t={t} size={30} />
                <span className="org-row-text"><b>{t.name}</b><span className="muted small">{planName(t.plan)} · ?org={t.slug}</span></span>
                {t.id === tenant.id ? <Check size={16} className="org-tick" /> : <StatusChip t={t} />}
              </button>)
          })}
          <div className="menu-sep" />
          <button role="menuitem" onClick={() => { setOpen(false); setSignup(true) }} data-testid="org-new"><Plus size={15} /> Create a new company</button>
          {can('settings', 'view') && <button role="menuitem" onClick={() => { setOpen(false); navigate({ module: 'settings', page: 'organization' }) }} data-testid="org-settings"><Building2 size={15} /> Organization & plan</button>}
          <button role="menuitem" onClick={() => { setOpen(false); openAdmin() }} data-testid="org-admin"><ShieldCheck size={15} /> Admin console (all companies)</button>
        </div>
      </>}
      {signup && <SignupWizard onClose={() => setSignup(false)} />}
    </div>
  )
}

/* ---------- sign-up: a new company with its own books ---------- */
const SWATCHES = ['#0f766e', '#1d4ed8', '#7c3aed', '#be185d', '#b45309', '#15803d', '#334155']
export function SignupWizard({ onClose, onCreated }: { onClose: () => void; onCreated?: (t: Tenant) => void }) {
  const { switchTo } = useTenant()
  const [step, setStep] = useState(0)
  const [f, setF] = useState<NewTenant>({ name: '', legalName: '', slug: '', plan: 'business', trial: true, industries: ['trading'], country: 'ae', brandColor: SWATCHES[1], owner: { name: '', email: '' }, start: 'sample' })
  const [slugEdited, setSlugEdited] = useState(false)
  const [err, setErr] = useState('')
  const set = (p: Partial<NewTenant>) => { setErr(''); setF(x => ({ ...x, ...p })) }
  const slugErr = f.slug ? checkSlug(f.slug) : null
  const stepErr = step === 0 ? (f.name.trim().length < 2 ? 'Enter the company name.' : !f.slug ? 'Choose a workspace address.' : slugErr ?? (!f.industries.length ? 'Pick at least one industry.' : ''))
    : step === 2 ? (!f.owner.name.trim() ? "Enter the owner's name." : !isEmail(f.owner.email) ? 'Enter a valid email for the owner.' : '') : ''
  const next = () => { if (stepErr) { setErr(stepErr); return } setErr(''); setStep(s => s + 1) }
  const create = () => {
    try {
      const t = createTenant(f, bookMakers())
      onCreated?.(t); onClose()
      switchTo(t.id, { signIn: true })
      ss.set('qanat.welcome', t.name)
    } catch (e) { setErr((e as Error).message) }
  }
  const STEPS = ['Company', 'Plan', 'Owner & look', 'Review']
  const country = COUNTRY_PACKS.find(c => c.id === f.country)!
  return (
    <div className="modal-wrap" onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="modal signup modal-full" role="dialog" aria-modal="true" aria-label={tAttr('Create a new company')} data-testid="signup">
        <div className="signup-head"><PopupBack onBack={onClose} />
          <div><h2>Create a new company</h2><p className="muted small">It gets its own separate books: chart of accounts, ledgers, stock, customers, suppliers, users and document numbers. Nothing is shared with your other companies.</p></div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label={tAttr('Close')}><X size={18} /></button>
        </div>
        <ol className="signup-steps">{STEPS.map((s, i) => <li key={s} className={cx(i === step && 'on', i < step && 'done')}><span>{i < step ? <Check size={12} /> : i + 1}</span>{s}</li>)}</ol>
        <div className="signup-body">
          {step === 0 && <div className="signup-grid">
            <label className="field"><FieldLabel text="Company name" />
              <input autoFocus value={f.name} placeholder={tAttr('e.g. Blue Dune Trading')} data-testid="su-name" onChange={e => set({ name: e.target.value, ...(slugEdited ? {} : { slug: slugify(e.target.value) }) })} /></label>
            <label className="field"><FieldLabel text="Legal name (optional)" />
              <input value={f.legalName} placeholder={f.name ? `${f.name} LLC` : 'As on the trade licence'} onChange={e => set({ legalName: e.target.value })} /></label>
            <label className="field field-wide"><FieldLabel text="Workspace address" />
              <span className="slug-in"><span className="muted">profix.app/?org=</span><input value={f.slug} data-testid="su-slug" onChange={e => { setSlugEdited(true); set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') }) }} /></span>
              <span className={cx('field-hint', slugErr && 'neg')}>{slugErr ?? (f.slug ? 'Available. Your team opens the company at this address.' : 'Filled in from the company name.')}</span></label>
            <div className="field field-wide"><FieldLabel text="What does the company do? Pick one or more" />
              <div className="login-chips">{INDUSTRIES.map(i => { const on = f.industries.includes(i.id); return (
                <button key={i.id} type="button" className={cx('chip-toggle', on && 'on')} aria-pressed={on} title={i.blurb} data-testid={`su-ind-${i.id}`}
                  onClick={() => set({ industries: on ? f.industries.filter(x => x !== i.id) : [...f.industries, i.id] as IndustryId[] })}>{on ? '✓ ' : ''}{i.name}</button>) })}</div></div>
            <label className="field field-wide"><FieldLabel text="Country: sets the currency, tax and payroll rules" />
              <select value={f.country} onChange={e => set({ country: e.target.value as CountryId })} data-testid="su-country">
                {COUNTRY_PACKS.map(c => <option key={c.id} value={c.id}>{c.flag} {c.name} · {c.currency}</option>)}</select></label>
          </div>}
          {step === 1 && <>
            <div className="plan-cards">{EDITIONS.map(e => (
              <button key={e.id} type="button" className={cx('plan-card', f.plan === e.id && 'on')} aria-pressed={f.plan === e.id} onClick={() => set({ plan: e.id })} data-testid={`su-plan-${e.id}`}>
                <b>{e.name}</b><span className="plan-price">AED {PLAN_PRICE[e.id].toLocaleString()}<small> / month</small></span>
                <span className="muted small">{PLAN_USERS[e.id] === Infinity ? 'Unlimited users' : `Up to ${PLAN_USERS[e.id]} users`}</span><span className="small">{e.blurb}</span>
              </button>))}</div>
            <label className="check signup-trial"><input type="checkbox" checked={f.trial} onChange={e => set({ trial: e.target.checked })} data-testid="su-trial" /> Start with a {TRIAL_DAYS}-day free trial. No card needed; choose to pay when it ends.</label>
            <p className="muted small">Prices are illustrative for the demo. Change plan any time in Settings › Organization & plan.</p>
          </>}
          {step === 2 && <div className="signup-grid">
            <label className="field"><FieldLabel text="Owner's name" /><input autoFocus value={f.owner.name} data-testid="su-owner" placeholder={tAttr('Full name')} onChange={e => set({ owner: { ...f.owner, name: e.target.value } })} /></label>
            <label className="field"><FieldLabel text="Owner's email" /><input type="email" value={f.owner.email} data-testid="su-email" placeholder={tAttr('name@company.com')} onChange={e => set({ owner: { ...f.owner, email: e.target.value } })} /></label>
            <div className="field field-wide"><span className="field-label"><Palette size={13} /> Brand colour: used for the menu, buttons and printed documents<FieldHelp label="Brand colour" hkey="brand-colour" text={FIELD_HELP['brand-colour']} /></span>
              <div className="swatches">{SWATCHES.map(c => <button key={c} type="button" className={cx('swatch', f.brandColor === c && 'on')} style={{ background: c }} aria-label={`Colour ${c}`} aria-pressed={f.brandColor === c} onClick={() => set({ brandColor: c })} />)}</div></div>
            <div className="field field-wide"><FieldLabel text="Company logo (optional): you can add or change it later in Settings › Company Profile" />
              <LogoField value={f.logo} name={f.name} onChange={v => set({ logo: v || undefined })} testid="su-logo" /></div>
            <div className="field field-wide"><FieldLabel text="How do you want to start?" />
              <div className="start-cards">
                <button type="button" className={cx('plan-card', f.start === 'sample' && 'on')} onClick={() => set({ start: 'sample' })} data-testid="su-start-sample"><b>With sample data</b><span className="small">Items, customers, suppliers and four months of transactions, renamed for your company. Good for trying things out.</span></button>
                <button type="button" className={cx('plan-card', f.start === 'blank' && 'on')} onClick={() => set({ start: 'blank' })} data-testid="su-start-blank"><b>Empty books</b><span className="small">The standard chart of accounts, one branch and warehouse, and you as Owner. Add your own items and parties.</span></button>
              </div></div>
          </div>}
          {step === 3 && <div className="signup-review" data-testid="su-review">
            <div className="signup-preview"><OrgAvatar t={{ name: f.name, brandColor: f.brandColor, logo: f.logo }} size={44} /><div><b>{f.name}</b><div className="muted small">profix.app/?org={f.slug}</div></div></div>
            <KV items={[
              ['Plan', `${planName(f.plan)} · AED ${PLAN_PRICE[f.plan].toLocaleString()} / month${f.trial ? ` · ${TRIAL_DAYS}-day free trial` : ''}`],
              ['Industry', f.industries.map(i => INDUSTRIES.find(x => x.id === i)?.name).join(', ')],
              ['Country', `${country.flag} ${country.name} · ${country.currency}, ${country.tax.name} ${Math.round(country.tax.rate * 100)}%`],
              ['Owner', `${f.owner.name} · ${f.owner.email}`],
              ['Start', f.start === 'sample' ? 'With sample data' : 'Empty books'],
            ]} />
            <div className="iso-note"><Lock size={15} /><span>The new company's books are kept apart from every other company. Users of one company cannot see another's records, and reports never mix them.</span></div>
          </div>}
          {err && <p className="neg small" role="alert" data-testid="su-error">{err}</p>}
        </div>
        <div className="modal-actions">
          {step > 0 && <button className="btn btn-default" onClick={() => setStep(s => s - 1)}><ArrowLeft size={15} /> Back</button>}
          <span style={{ flex: 1 }} />
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          {step < 3 ? <button className="btn btn-primary" onClick={next} data-testid="su-next">Next <ArrowRight size={15} /></button>
            : <button className="btn btn-primary" onClick={create} data-testid="su-create"><Sparkles size={15} /> Create company</button>}
        </div>
      </div>
    </div>
  )
}

/* ---------- company suspended or trial ended ---------- */
export function BlockedCompany({ reason }: { reason: string }) {
  const { tenant, switchTo } = useTenant()
  const others = listTenants().filter(t => t.id !== tenant.id && !accessBlock(t))
  return (
    <div className="blocked" data-testid="blocked">
      <div className="blocked-card">
        <div className="login-logo logo-tagged"><Wordmark height={34} /><Tagline /></div>
        <OrgAvatar t={tenant} size={52} />
        <h1>{tenant.name}</h1>
        <StatusChip t={tenant} />
        <p>{reason}</p>
        <p className="muted small">The books are kept safe and nothing is deleted. The company opens again as soon as the platform admin reactivates it or a plan is chosen.</p>
        <div className="blocked-actions">
          <Btn variant="primary" icon={<ShieldCheck size={16} />} onClick={openAdmin} data-testid="blocked-admin">Open Admin console</Btn>
          {others[0] && <Btn onClick={() => switchTo(others[0].id)} data-testid="blocked-switch">Go to {others[0].name}</Btn>}
        </div>
      </div>
    </div>
  )
}

/* ---------- the login screen's company bar ---------- */
export function LoginOrgBar() {
  const { tenant, switchTo } = useTenant()
  const [signup, setSignup] = useState(false)
  const list = listTenants()
  return (
    <div className="login-org-bar" data-testid="login-org-bar">
      <OrgAvatar t={tenant} size={34} />
      <label className="login-org-sel"><span className="muted small">Company</span>
        <select value={tenant.id} onChange={e => switchTo(e.target.value)} data-testid="login-org-select" aria-label={tAttr('Company')}>
          {list.map(t => <option key={t.id} value={t.id}>{t.name}{t.status === 'suspended' ? ' (suspended)' : t.status === 'trial' ? ' (trial)' : ''}</option>)}
        </select></label>
      <button className="btn btn-default btn-sm" onClick={() => setSignup(true)} data-testid="login-new-company"><Plus size={14} /> New company</button>
      <button className="btn btn-ghost btn-sm" onClick={openAdmin} title={tAttr('Platform admin: every company, plans, trials and suspensions')} data-testid="login-admin"><ShieldCheck size={14} /> Admin</button>
      {signup && <SignupWizard onClose={() => setSignup(false)} />}
    </div>
  )
}

/** Promotion on the start screen. */
export function MultiCompanyPromo() {
  const items: [ReactNode, string, string][] = [
    [<Layers size={16} />, 'Completely separate books', 'Each company has its own chart of accounts, ledgers, stock, parties, numbering and fiscal year.'],
    [<Users size={16} />, 'Own users, roles and branding', 'Each company invites its own team and has its own colours and web address.'],
    [<Sparkles size={16} />, 'Sign up in a minute', `Pick a plan, start with sample data or empty books, and try it free for ${TRIAL_DAYS} days.`],
    [<ShieldCheck size={16} />, 'One console for every company', 'See plans, trials and usage; suspend, reactivate, export or reset any company.'],
  ]
  return (
    <div className="mc-promo" data-testid="mc-promo">
      <div className="mc-head"><span className="mc-new">New</span> Multi-company: run many businesses on one PROfixs</div>
      <div className="mc-grid">{items.map(([ic, h, p]) => <div key={h} className="mc-item"><span className="mc-ic">{ic}</span><div><b>{h}</b><span>{p}</span></div></div>)}</div>
    </div>
  )
}

/* ---------- Settings › Organization & plan ---------- */
export function OrganizationPage() {
  const { data, can, role } = useApp()
  const { tenant, switchTo } = useTenant()
  const [signup, setSignup] = useState(false)
  const st = statsOf(data)
  const left = trialDaysLeft(tenant)
  const others = listTenants().filter(t => t.id !== tenant.id)
  const fy = data.company.fiscalYearStart
  const keys = tenantKeys(tenant.id)
  const limit = PLAN_USERS[tenant.plan]
  const nextNos = Object.entries(data.counters).slice(0, 6)
  const addr = `${location.origin}${location.pathname}?org=${tenant.slug}`
  return (
    <div className="settings" data-testid="org-page">
      <PageHeader title="Organization & plan" subtitle={<span className="muted">This company's workspace, subscription and separate books. Signed in with the {role.name} role.</span>}
        actions={<><Btn icon={<Plus size={16} />} onClick={() => setSignup(true)} data-testid="org-page-new">New company</Btn><Btn icon={<ShieldCheck size={16} />} onClick={openAdmin}>Admin console</Btn></>} />
      <div className="org-top">
        <Section title="This company">
          <div className="org-ident"><OrgAvatar t={tenant} size={48} /><div><h2>{tenant.name}</h2><div className="muted small">{data.company.legalName}</div></div><StatusChip t={tenant} /></div>
          <KV items={[
            ['Workspace address', <span className="org-addr"><code>?org={tenant.slug}</code><button className="btn btn-ghost btn-sm" title={tAttr('Copy link')} onClick={() => navigator.clipboard?.writeText(addr)}><Copy size={13} /></button></span>],
            ['Plan', <span>{planName(tenant.plan)} · AED {PLAN_PRICE[tenant.plan].toLocaleString()} / month <span className="muted small">(illustrative)</span></span>],
            ['Status', tenant.status === 'trial' ? `Free trial, ${left} day${left === 1 ? '' : 's'} left (ends ${fmtDate(tenant.trialEnds!)})` : tenant.status === 'active' ? 'Active, paid' : 'Suspended'],
            ['Users', `${st.users} of ${limit === Infinity ? 'unlimited' : limit} on this plan`],
            ['Owner', `${tenant.owner.name} · ${tenant.owner.email}`],
            ['Created', fmtDate(tenant.createdOn)],
          ]} />
        </Section>
        <Section title={<span className="iso-title"><Lock size={15} /> Separate books</span>}>
          <p className="small muted" style={{ marginTop: 0 }}>Everything below belongs to <b>{tenant.name}</b> only. Other companies on PROfixs cannot see it, and their records never appear here.</p>
          <ul className="iso-list" data-testid="iso-list">
            <li><Check size={14} /> Chart of accounts: <b>{st.accounts}</b> accounts, own ledgers and journals</li>
            <li><Check size={14} /> Currency <b>{st.currency}</b>, fiscal year from <b>{fy}</b>{data.company.lockDate ? <>, books closed to {fmtDate(data.company.lockDate)}</> : null}</li>
            <li><Check size={14} /> Stock: <b>{st.items}</b> items in <b>{data.warehouses.length}</b> warehouses across <b>{st.branches}</b> branches</li>
            <li><Check size={14} /> Parties: <b>{st.customers}</b> customers and <b>{st.suppliers}</b> suppliers</li>
            <li><Check size={14} /> <b>{st.documents.toLocaleString()}</b> documents with their own numbering{nextNos.length ? <span className="muted small"> ({nextNos.map(([k, v]) => `${k} ${v}`).join(', ')})</span> : null}</li>
            <li><Check size={14} /> <b>{st.users}</b> users, <b>{data.roles.length}</b> roles, own saved views and menu preferences</li>
            <li><KeyRound size={14} /> Stored apart under {keys.length} key{keys.length === 1 ? '' : 's'}: <code className="small">{keyFor(tenant.id, '…')}</code></li>
          </ul>
        </Section>
      </div>
      <Section title="Your other companies" actions={<Btn size="sm" icon={<Plus size={14} />} onClick={() => setSignup(true)}>Create company</Btn>}>
        {others.length ? <div className="org-cards">{others.map(t => (
          <div key={t.id} className="org-card"><OrgAvatar t={t} size={34} /><div className="org-card-text"><b>{t.name}</b><span className="muted small">{planName(t.plan)} · ?org={t.slug}</span></div><StatusChip t={t} />
            <Btn size="sm" disabled={!!accessBlock(t)} onClick={() => switchTo(t.id, { signIn: true })} data-testid={`org-open-${t.slug}`}>Switch</Btn></div>))}</div>
          : <p className="muted">No other companies yet.</p>}
      </Section>
      {!can('settings', 'post') && <p className="demo-note">Only an Owner can change the plan or create companies in a real deployment.</p>}
      <p className="demo-note">Demo build: each company's books are kept in this browser under their own storage keys. In production each company gets its own database schema, with access checked on the server for every request.</p>
      {signup && <SignupWizard onClose={() => setSignup(false)} />}
    </div>
  )
}

/* ---------- the platform Admin console ---------- */
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
export function AdminConsole() {
  const { tenant: cur, switchTo, reload, refresh, version } = useTenant()
  const { toast } = useApp()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'all' | Tenant['status']>('all')
  const [plan, setPlan] = useState<'all' | EditionId>('all')
  const [sel, setSel] = useState<string | null>(null)
  const [signup, setSignup] = useState(false)
  const [confirmDel, setConfirmDel] = useState('')
  // counts come from each company's own books; fill in any the registry has not seen yet
  const list = useMemo(() => listTenants().map(t => { if (t.stats) return t; const d = readTenantData(t.id); return d ? updateTenant(t.id, { stats: statsOf(d) }) ?? t : t }), [version]) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = list.filter(t => (status === 'all' || t.status === status) && (plan === 'all' || t.plan === plan) && (!q || `${t.name} ${t.slug} ${t.owner.name} ${t.owner.email}`.toLowerCase().includes(q.toLowerCase())))
  const s = sel ? list.find(t => t.id === sel) : undefined
  const users = list.reduce((n, t) => n + (t.stats?.users ?? 0), 0)
  const back = () => { location.hash = '#/reports' }
  // the open company saves its books just after this screen first draws: read the counts again
  useEffect(() => { const id = setTimeout(refresh, 50); return () => clearTimeout(id) }, [refresh])
  /** Change a company's books from outside it. If it is the open company, its screens reload from storage. */
  const editBooks = (t: Tenant, fn: (d: NonNullable<ReturnType<typeof readTenantData>>) => void) => {
    ensureBooks(t.id, bookMakers())
    const d = readTenantData(t.id); if (!d) return
    fn(d); writeTenantData(t.id, d); updateTenant(t.id, { stats: statsOf(d) })
  }
  const done = (msg: string, books = false) => { if (books && s?.id === cur.id) reload(); else refresh(); toast('ok', msg) }
  const setPlanOf = (t: Tenant, p: EditionId) => { updateTenant(t.id, { plan: p }); editBooks(t, d => { d.company.edition = p }); done(`${t.name} moved to ${planName(p)}.`, t.id === cur.id) }
  const exportBooks = (t: Tenant) => {
    ensureBooks(t.id, bookMakers()); const d = readTenantData(t.id); if (!d) return
    const blob = new Blob([JSON.stringify({ tenant: t, books: d }, null, 1)], { type: 'application/json' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${t.slug}-books.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    toast('ok', `Exported ${t.name}'s books.`)
  }
  return (
    <div className="admin" data-testid="admin-console">
      <header className="admin-top">
        <div className="login-logo logo-tagged"><Wordmark height={28} /><Tagline /></div>
        <span className="admin-tag"><ShieldCheck size={14} /> Admin console</span>
        <span style={{ flex: 1 }} />
        <Btn icon={<Plus size={16} />} variant="primary" onClick={() => setSignup(true)} data-testid="admin-new">New company</Btn>
        <Btn icon={<ArrowLeft size={16} />} onClick={back} data-testid="admin-back">Back to {cur.name}</Btn>
      </header>
      <main className="admin-main">
        <div className="admin-intro"><h1>All companies</h1><p className="muted">Every company (tenant) on this PROfixs platform. Each one has completely separate books; this console sees plans, status and usage, and can act on a whole company. <span className="small">Demo: anyone can open it here. In production only platform staff can.</span></p></div>
        <div className="admin-kpis">
          <div className="akpi"><span>Companies</span><b data-testid="akpi-total">{list.length}</b></div>
          <div className="akpi"><span>Active, paying</span><b>{list.filter(t => t.status === 'active').length}</b></div>
          <div className="akpi"><span>On free trial</span><b data-testid="akpi-trial">{list.filter(t => t.status === 'trial').length}</b></div>
          <div className="akpi"><span>Suspended</span><b>{list.filter(t => t.status === 'suspended').length}</b></div>
          <div className="akpi"><span>Users, all companies</span><b>{users}</b></div>
          <div className="akpi"><span>Monthly revenue (illustrative)</span><b>AED {monthlyRevenue(list).toLocaleString()}</b></div>
        </div>
        <div className="admin-filters">
          <label className="admin-search"><Search size={15} /><input placeholder={tAttr('Search company, address or owner')} value={q} onChange={e => setQ(e.target.value)} data-testid="admin-search" /></label>
          <select value={status} onChange={e => setStatus(e.target.value as typeof status)} aria-label={tAttr('Status')}><option value="all">All statuses</option><option value="active">Active</option><option value="trial">Trial</option><option value="suspended">Suspended</option></select>
          <select value={plan} onChange={e => setPlan(e.target.value as typeof plan)} aria-label={tAttr('Plan')}><option value="all">All plans</option>{EDITIONS.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
        </div>
        <div className={cx('admin-body', s && 'with-detail')}>
          <div className="card table-card"><div className="table-wrap"><table className="dt" data-testid="admin-table">
            <thead><tr><th>Company</th><th>Plan</th><th>Status</th><th className="col-owner">Owner</th><th className="num">Users</th><th className="num">Items</th><th className="num">Documents</th><th className="num">Storage</th><th className="col-created">Created</th><th></th></tr></thead>
            <tbody>{rows.map(t => (
              <tr key={t.id} className={cx('clickable', sel === t.id && 'row-sel')} onClick={() => setSel(t.id)} data-testid={`admin-row-${t.slug}`}>
                <td><span className="admin-co"><OrgAvatar t={t} size={28} /><span><b>{t.name}</b><span className="muted small">?org={t.slug}{t.id === cur.id && <span className="admin-open"> · open now</span>}</span></span></span></td>
                <td>{planName(t.plan)}</td><td><StatusChip t={t} /></td>
                <td className="col-owner"><span className="small">{t.owner.name}<br /><span className="muted">{t.owner.email}</span></span></td>
                <td className="num">{t.stats ? `${t.stats.users}/${PLAN_USERS[t.plan] === Infinity ? '∞' : PLAN_USERS[t.plan]}` : '—'}</td>
                <td className="num">{t.stats?.items ?? '—'}</td><td className="num">{t.stats?.documents.toLocaleString() ?? '—'}</td>
                <td className="num">{t.stats ? kb(tenantBytes(t.id)) : <span className="muted small">not opened</span>}</td>
                <td className="nowrap col-created">{fmtDate(t.createdOn)}</td>
                <td><Btn size="sm" disabled={!!accessBlock(t)} onClick={e => { e.stopPropagation(); switchTo(t.id, { signIn: true }) }} data-testid={`admin-open-${t.slug}`}>Open <ExternalLink size={13} /></Btn></td>
              </tr>))}
              {!rows.length && <tr><td colSpan={10} className="muted">No companies match.</td></tr>}
            </tbody></table></div></div>
          {s && <aside className="card admin-detail" data-testid="admin-detail">
            <div className="admin-dhead"><OrgAvatar t={s} size={40} /><div><h2>{s.name}</h2><span className="muted small">?org={s.slug}</span></div><button className="btn btn-ghost btn-sm" onClick={() => setSel(null)} aria-label={tAttr('Close')}><X size={16} /></button></div>
            <StatusChip t={s} />
            <KV items={[
              ['Owner', `${s.owner.name} · ${s.owner.email}`],
              ['Industry', s.industries.map(i => INDUSTRIES.find(x => x.id === i)?.name).join(', ')],
              ['Country', `${COUNTRY_PACKS.find(c => c.id === s.country)?.flag ?? ''} ${COUNTRY_PACKS.find(c => c.id === s.country)?.name ?? s.country}${s.stats ? ` · ${s.stats.currency}` : ''}`],
              ['Started with', s.start === 'sample' ? 'Sample data' : 'Empty books'],
              ['Created', fmtDate(s.createdOn)], ['Last used', s.lastActive ? fmtDate(s.lastActive) : 'Not yet'],
              ...(s.status === 'trial' && s.trialEnds ? [['Trial ends', fmtDate(s.trialEnds)] as [string, string]] : []),
              ...(s.stats ? [['Books', `${s.stats.accounts} accounts · ${s.stats.items} items · ${s.stats.customers} customers · ${s.stats.suppliers} suppliers · ${s.stats.documents.toLocaleString()} documents`] as [string, string]] : []),
            ]} />
            <label className="field"><FieldLabel text="Plan" />
              <select value={s.plan} onChange={e => setPlanOf(s, e.target.value as EditionId)} data-testid="admin-plan">{EDITIONS.map(e => <option key={e.id} value={e.id}>{e.name} · AED {PLAN_PRICE[e.id].toLocaleString()}/month</option>)}</select></label>
            <div className="admin-actions">
              {s.status === 'trial' && <Btn size="sm" onClick={() => { updateTenant(s.id, { trialEnds: new Date(Date.parse(s.trialEnds ?? new Date().toISOString()) + TRIAL_DAYS * 864e5).toISOString().slice(0, 10) }); done(`Trial extended by ${TRIAL_DAYS} days.`) }} data-testid="admin-extend">Extend trial {TRIAL_DAYS} days</Btn>}
              {s.status === 'trial' && <Btn size="sm" variant="primary" onClick={() => { updateTenant(s.id, { status: 'active', trialEnds: undefined }); done(`${s.name} is now a paying company.`) }} data-testid="admin-convert">Convert to paid</Btn>}
              {s.status !== 'suspended' ? <Btn size="sm" variant="danger" onClick={() => { updateTenant(s.id, { status: 'suspended', suspendedReason: 'Suspended by the platform admin.' }); done(`${s.name} suspended. Its users cannot sign in; the books are kept.`) }} data-testid="admin-suspend">Suspend</Btn>
                : <Btn size="sm" variant="primary" onClick={() => { updateTenant(s.id, { status: 'active', suspendedReason: undefined }); done(`${s.name} reactivated.`) }} data-testid="admin-reactivate">Reactivate</Btn>}
              <Btn size="sm" icon={<Download size={14} />} onClick={() => exportBooks(s)} data-testid="admin-export">Export books</Btn>
              <Btn size="sm" icon={<RotateCcw size={14} />} onClick={() => { removeTenantData(s.id); if (s.id !== DEFAULT_TENANT_ID) { const d = buildBooks(s, bookMakers()); writeTenantData(s.id, d); updateTenant(s.id, { stats: statsOf(d) }) } else updateTenant(s.id, { stats: undefined }); done(`${s.name}'s books reset to how they started.`, true) }} data-testid="admin-reset">Reset books</Btn>
            </div>
            <div className="admin-iso"><Lock size={14} /><span>Stored apart under <code>{keyFor(s.id, '…')}</code>{s.stats ? `, ${tenantKeys(s.id).length} keys, ${kb(tenantBytes(s.id))}` : ''}. No other company reads these keys.</span></div>
            {s.id !== DEFAULT_TENANT_ID && <div className="admin-danger">
              <b><Trash2 size={14} /> Delete company</b>
              <span className="small muted">Removes {s.name} and all its books from this browser. Type the workspace address <code>{s.slug}</code> to confirm.</span>
              <div className="admin-del"><input value={confirmDel} onChange={e => setConfirmDel(e.target.value)} placeholder={s.slug} data-testid="admin-del-confirm" />
                <Btn size="sm" variant="danger" disabled={confirmDel !== s.slug} onClick={() => { const wasCur = s.id === cur.id; deleteTenant(s.id); setSel(null); setConfirmDel(''); if (wasCur) switchTo(DEFAULT_TENANT_ID); else refresh(); toast('ok', `${s.name} deleted.`) }} data-testid="admin-delete">Delete</Btn></div>
            </div>}
          </aside>}
        </div>
      </main>
      {signup && <SignupWizard onClose={() => setSignup(false)} />}
    </div>
  )
}
