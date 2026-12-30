import { useLoadOnce } from '../lib/useLoadOnce'
import { plainAttr, t, tf, tAttr } from '../lib/i18n'
import { FieldLabel } from '../components/FieldHelp'
import { profileChanges } from '../lib/profileForm'
import { EditionCompare } from '../components/EditionCompare'
import { LogoField } from '../components/LogoField'
import { logoColour } from '../lib/logoColour'
import { paperSettings } from '../lib/customerPaper'
import { FactoryReset } from '../components/FactoryReset'
import { useTenant } from '../components/Tenancy'
import { updateTenant } from '../lib/tenants'
import { SERVER, paperOnServer, saveCompanyOnServer, setValuationOnServer, setBaseCurrencyOnServer, companyFeaturesOnServer, companyThemeOnServer, itemPicturesInReportsOnServer, partyPickOnlyOnServer, planningDaysOnServer, adjustLedgersOnServer, setAdjustLedgersOnServer, type SAdjustLedgers, ApiError } from '../lib/server'
import { THEMES, isHex, resolveTheme } from '../lib/theme'
import { useState } from 'react'
import { MasterSelect } from '../components/MasterSelect'
import { cx, currencyCode } from '../lib/util'
import { BASE_CURRENCIES } from '../lib/currency'
import { ArrowDown, ArrowUp, RotateCcw, Pin, Eye, EyeOff, Lock, Info } from 'lucide-react'
import { SectionIndex } from '../components/SectionIndex'
import { updateCompany } from '../lib/engine'
import { useApp, MODULES, SHORTCUTS, QUICK_ACTIONS, defaultPrefs, moduleById } from '../lib/store'
import { isReportGroup } from '../lib/transactions'
import type { Data, ModuleId, QuickActionId } from '../lib/types'
import { Btn, Modal, PageHeader, Section, Field } from '../components/ui'
import { MODULE_ICON } from '../Shell'
import { DEMO } from '../lib/seed'
import { EDITIONS, EDITION_HIDES, INDUSTRIES, editionOf, industriesOf, toggleIndustry, pageKey, serverLacksPage } from '../lib/industry'

const move = <T,>(a: T[], i: number, d: number) => { const b = [...a]; const j = i + d; if (j < 0 || j >= b.length) return a; [b[i], b[j]] = [b[j], b[i]]; return b }

/** 27 Dec (Arabic): a group still under the name PROfix gave it reads in the screen's language; a name typed here stays as typed. */
const SHIPPED_GROUPS = new Set(defaultPrefs().sections.map(x => x.label))
export function NavigationSettings() {
  const { prefs, setPrefs, idx, toast } = useApp()
  const [confirm, setConfirm] = useState(false)
  const togglePin = (id: string) => setPrefs(p => {
    if (p.pinned.includes(id)) return { ...p, pinned: p.pinned.filter(x => x !== id) }
    if (p.pinned.length >= 4) { toast('err', 'You can pin up to four shortcuts. Unpin one first.'); return p }
    return { ...p, pinned: [...p.pinned, id] }
  })
  return (
    <div className="settings">
      <PageHeader title="Navigation Settings" subtitle={<span className="muted">Changes apply immediately and are remembered on this device after reload.</span>}
        actions={<Btn icon={<RotateCcw size={16} />} onClick={() => setConfirm(true)} data-testid="restore-defaults">Restore defaults</Btn>} />
      <div className="settings-grid">
        <Section title="What the menu shows" className="span-2">
          <div className="layout-pick" role="radiogroup" aria-label={tAttr('What the menu shows')}>
            {([['simple', 'Four menus', 'Masters, Transactions, Reports and Settings. Together they open every screen.'], ['full', 'Every module (default)', 'Adds Inventory, Sales, Finance, HR and the other module menus, in the groups below.']] as const).map(([v, l, d]) => (
              <label key={v} className={`layout-opt ${(prefs.menu ?? 'full') === v ? 'on' : ''}`} data-testid={`menu-${v}`}>
                <input type="radio" name="menuMode" checked={(prefs.menu ?? 'full') === v} onChange={() => setPrefs(p => ({ ...p, menu: v }))} />
                <span><b>{t(l)}</b><span className="muted small">{t(d)}</span></span>
              </label>
            ))}
          </div>
        </Section>
        <Section title="Menu layout and groups" className="span-2">
          <div className="layout-pick" role="radiogroup" aria-label={tAttr('Menu layout')}>
            {([['sidebar', 'Sidebar', 'Dark navy menu on the left, collapsible'], ['top', 'Top menu', 'Horizontal menu with one dropdown per group']] as const).map(([v, l, d]) => (
              <label key={v} className={`layout-opt ${prefs.navLayout === v ? 'on' : ''}`} data-testid={`layout-${v}`}>
                <input type="radio" name="navLayout" checked={prefs.navLayout === v} onChange={() => setPrefs(p => ({ ...p, navLayout: v }))} />
                <span className={`layout-thumb thumb-${v}`} aria-hidden><i /><i /><i /></span>
                <span><b>{t(l)}</b><span className="muted small">{t(d)}</span></span>
              </label>
            ))}
          </div>
          <p className="muted small">{t('Both layouts use these groups when the menu shows every module. Rename a group, move modules between groups, reorder them, and hide optional modules. In the top menu each group becomes a dropdown. Reports and Settings always stay available.')}</p>
          {prefs.sections.map((sec, si) => (
            <div key={sec.id} className="nav-sec">
              <div className="nav-sec-head">
                <input className="sec-name" value={SHIPPED_GROUPS.has(sec.label) ? t(sec.label) : sec.label} aria-label={plainAttr(tf('Rename group {name}', { name: t(sec.label) }))} data-testid={`group-name-${sec.id}`}
                  onChange={e => setPrefs(p => ({ ...p, sections: p.sections.map(x => x.id === sec.id ? { ...x, label: e.target.value } : x) }))} />
                {!sec.modules.length && <button className="link small" onClick={() => setPrefs(p => ({ ...p, sections: p.sections.filter(x => x.id !== sec.id) }))}>{t('Remove empty group')}</button>}
                <span className="nav-move">
                  <button className="icon-btn" aria-label={plainAttr(tf('Move section {name} up', { name: t(sec.label) }))} disabled={si === 0} onClick={() => setPrefs(p => ({ ...p, sections: move(p.sections, si, -1) }))}><ArrowUp size={16} /></button>
                  <button className="icon-btn" aria-label={plainAttr(tf('Move section {name} down', { name: t(sec.label) }))} disabled={si === prefs.sections.length - 1} onClick={() => setPrefs(p => ({ ...p, sections: move(p.sections, si, 1) }))}><ArrowDown size={16} /></button>
                </span>
              </div>
              {sec.modules.map((id, mi) => {
                const m = moduleById(id); const hidden = prefs.hidden.includes(id)
                return (
                  <div key={id} className={`nav-row ${hidden ? 'is-hidden' : ''}`} data-testid={`navrow-${id}`}>
                    <span className="nav-name">{MODULE_ICON[id]} {t(m.label)}{!m.optional && <span className="muted small"><Lock size={11} /> {t('always shown')}</span>}</span>
                    <span className="nav-ctrls">
                      <select className="move-group" value={sec.id} aria-label={plainAttr(tf('Group for {name}', { name: t(m.label) }))} data-testid={`group-of-${id}`}
                        onChange={e => { const to = e.target.value; setPrefs(p => ({ ...p, sections: p.sections.map(x => x.id === sec.id ? { ...x, modules: x.modules.filter(y => y !== id) } : x.id === to ? { ...x, modules: [...x.modules, id] } : x) })) }}>
                        {prefs.sections.map(x => <option key={x.id} value={x.id}>{t(x.label || 'Untitled group')}</option>)}
                      </select>
                      <button className="icon-btn" aria-label={plainAttr(tf('Move {name} up', { name: t(m.label) }))} disabled={mi === 0} onClick={() => setPrefs(p => ({ ...p, sections: p.sections.map((s, k) => k === si ? { ...s, modules: move(s.modules, mi, -1) } : s) }))}><ArrowUp size={16} /></button>
                      <button className="icon-btn" aria-label={plainAttr(tf('Move {name} down', { name: t(m.label) }))} disabled={mi === sec.modules.length - 1} onClick={() => setPrefs(p => ({ ...p, sections: p.sections.map((s, k) => k === si ? { ...s, modules: move(s.modules, mi, 1) } : s) }))}><ArrowDown size={16} /></button>
                      <button className={`btn btn-sm ${hidden ? '' : 'btn-ghost'}`} disabled={!m.optional} aria-pressed={!hidden} onClick={() => setPrefs(p => ({ ...p, hidden: hidden ? p.hidden.filter(x => x !== id) : [...p.hidden, id], landing: p.landing === id ? 'reports' : p.landing }))}>
                        {hidden ? <><EyeOff size={14} /> {t('Hidden')}</> : <><Eye size={14} /> {t('Shown')}</>}</button>
                      <button className={`btn btn-sm ${prefs.pinned.includes(id) ? 'btn-on' : ''}`} aria-pressed={prefs.pinned.includes(id)} onClick={() => togglePin(id)} data-testid={`pin-toggle-${id}`}><Pin size={14} /> {t(prefs.pinned.includes(id) ? 'Pinned' : 'Pin')}</button>
                    </span>
                  </div>
                )
              })}
            </div>
          ))}
          <Btn size="sm" onClick={() => setPrefs(p => ({ ...p, sections: [...p.sections, { id: `grp-${Date.now().toString(36)}`, label: 'New group', modules: [] }] }))} data-testid="add-group">Add group</Btn>
        </Section>
        <Section title={tf('Top-bar shortcuts ({count})', { count: `${prefs.pinned.length}/4` })}>
          <p className="muted small">{t('Pin up to four modules or reports to the top menu.')}</p>
          {SHORTCUTS.filter(s => !MODULES.some(m => m.id === s.id) || !prefs.hidden.includes(s.id as ModuleId)).map(s => (
            <label key={s.id} className="check"><input type="checkbox" checked={prefs.pinned.includes(s.id)} disabled={!prefs.pinned.includes(s.id) && prefs.pinned.length >= 4} onChange={() => togglePin(s.id)} data-testid={`shortcut-${s.id}`} /> {t(s.label)}{s.route.page ? <span className="muted small"> · {t(moduleById(s.route.module).label)}</span> : null}</label>
          ))}
        </Section>
        <Section title="Quick Create actions">
          <p className="muted small">{t('Choose what appears under Quick Create.')}</p>
          {QUICK_ACTIONS.map(q => (
            <label key={q.id} className="check"><input type="checkbox" checked={prefs.quickCreate.includes(q.id as QuickActionId)} onChange={e => setPrefs(p => ({ ...p, quickCreate: e.target.checked ? QUICK_ACTIONS.map(x => x.id).filter(x => x === q.id || p.quickCreate.includes(x)) as QuickActionId[] : p.quickCreate.filter(x => x !== q.id) }))} /> {t(q.label)}</label>
          ))}
        </Section>
        <Section title="Defaults">
          <label className="field"><FieldLabel text="Default branch" />
            <select value={prefs.defaultBranch} onChange={e => setPrefs(p => ({ ...p, defaultBranch: e.target.value }))} data-testid="default-branch"><option value="all">{t('All branches')}</option>{idx.data.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
            <span className="field-hint">{t('Used when a new browser session starts.')}</span></label>
          <label className="field"><FieldLabel text="Landing page" />
            <select value={prefs.landing} onChange={e => setPrefs(p => ({ ...p, landing: e.target.value as ModuleId }))} data-testid="landing-page">{MODULES.filter(m => !prefs.hidden.includes(m.id)).map(m => <option key={m.id} value={m.id}>{t(m.label)}</option>)}</select>
            <span className="field-hint">{t('Opens when you launch the app.')}</span></label>
          <label className="check"><input type="checkbox" checked={prefs.demoGuide} onChange={e => setPrefs(p => ({ ...p, demoGuide: e.target.checked }))} /> {t('Show the demo checklist')}</label>
        </Section>
      </div>
      {confirm && <Modal ask title="Restore default navigation?" onClose={() => setConfirm(false)}
        actions={<><Btn onClick={() => setConfirm(false)}>Cancel</Btn><Btn variant="primary" data-testid="confirm-restore" onClick={() => { setPrefs(p => ({ ...defaultPrefs(), branch: p.branch, warehouse: p.warehouse, presentation: p.presentation })); setConfirm(false); toast('ok', 'Navigation restored to defaults.') }}>Restore defaults</Btn></>}>
        <p>{t('Menu layout, groups and order, hidden modules, pinned shortcuts, Quick Create actions, default branch and landing page go back to their original settings. Your data and saved views are not affected.')}</p>
      </Modal>}
    </div>
  )
}

export function DemoSettings() {
  const { resetDemo, navigate } = useApp()
  const [confirm, setConfirm] = useState(false)
  const [withPrefs, setWithPrefs] = useState(true)
  return (
    <div className="settings">
      <PageHeader title="Sample Data" subtitle={<span className="muted">{SERVER ? 'The three-minute demo script and sample barcodes. Your real books on the server are never reset from here.' : 'Sample company and transactions for evaluation and client demos, stored in this browser.'}</span>}
        actions={SERVER ? undefined : <Btn variant="danger" icon={<RotateCcw size={16} />} onClick={() => setConfirm(true)} data-testid="reset-demo">Reset demo data</Btn>} />
      <div className="settings-grid">
        <Section title="Three-minute client demo" className="span-2">
          <ol className="script">
            <li><b>Spot the issue.</b> Open Reports, choose <b>Sharjah</b> in the branch selector and click the <b>Items low on stock</b> KPI. Click <b>LED-12</b> to see its movement history and 84 units available in Dubai Main.</li>
            <li><b>Start a transfer.</b> Click <b>Transfer</b> on the LED-12 row (or in the item panel). Item, source and destination are preselected. Set the quantity to <b>20</b> and save the draft.</li>
            <li><b>Dispatch.</b> Click <b>Dispatch now</b>. Dubai Main shows 64, Sharjah still 6, and 20 units in transit.</li>
            <li><b>Receive.</b> Click <b>Receive quantities</b>. Sharjah shows 26, in transit is 0 and LED-12 drops off Sharjah's low-stock list. Click <b>View in movement ledger</b> to see the matching dispatch and receipt.</li>
            <li><b>Save and share.</b> Choose Sharjah, click <b>Save view</b>, name it <b>Sharjah Operations</b>, and click <b>Export</b>, then <b>CSV</b>. In Settings › Navigation pin <b>Reports</b> and one other module, then reload the page.</li>
          </ol>
          <Btn variant="primary" onClick={() => navigate({ module: 'reports', page: 'overview' })}>Go to Reports</Btn>
        </Section>
        <Section title="Sample barcodes">
          <table className="dt compact-table"><thead><tr><th>Barcode</th><th>SKU</th></tr></thead>
            <tbody><tr><td><b>{DEMO.barcode}</b></td><td>LED-12 LED Panel 12W</td></tr><tr><td>100003</td><td>LED-18 LED Panel 18W</td></tr><tr><td>200010</td><td>CBL-25 Copper Cable 2.5mm²</td></tr><tr><td>300011</td><td>SKT-13A Switched Socket</td></tr></tbody></table>
          <p className="muted small">Type a barcode into global search or any scan box and press Enter. A keyboard-style scanner works anywhere on the page.</p>
        </Section>
        {/* the server has no reset, so nothing to explain there (usability audit leftover) */}
        {!SERVER && <>        <Section title="What reset does">
          <p className="small">Reloads the fictional master data and about four months of transactions, dated relative to today, and removes saved views. LED-12 returns to 84 units in Dubai Main and 6 in Sharjah, with nothing in transit between them.</p>
        </Section></>}
      </div>
      {confirm && <Modal title="Reset demo data?" onClose={() => setConfirm(false)}
        actions={<><Btn onClick={() => setConfirm(false)}>Cancel</Btn><Btn variant="danger" data-testid="confirm-reset" onClick={() => { resetDemo(withPrefs); setConfirm(false); navigate({ module: 'reports', page: 'overview' }) }}>Reset demo data</Btn></>}>
        <p>All transactions you posted, and all saved views, will be replaced with the original demo dataset. This cannot be undone.</p>
        <label className="check"><input type="checkbox" checked={withPrefs} onChange={e => setWithPrefs(e.target.checked)} /> Also restore navigation preferences and pinned shortcuts</label>
      </Modal>}
    </div>
  )
}

/** The bank details box's hint (UX review 11 Dec): plainly an example, not a company's real account. */
const BANK_HINT = 'e.g. Bank name and branch\ne.g. Account name\ne.g. IBAN AE07 0331 … · SWIFT code'
export function CompanySettings() {
  const { data, act, prefs, setPrefs, idx, server, serverAct, allPagesOf, navigate } = useApp()
  const { tenantId, refresh } = useTenant()
  const [f, setF] = useState(data.company)
  // what was last saved, so the foot's Save bar shows only while the form holds a change (retest review 11 Dec)
  const [saved, setSaved] = useState(data.company)
  const changed = profileChanges(saved, f)
  // a new logo's own colour, offered for this company's documents and saved with the profile (26 Dec)
  const [tint, setTint] = useState<{ colour: string; on: boolean } | null>(null)
  const pickLogo = (v: string) => { setF(x => ({ ...x, logo: v || undefined })); setTint(null); if (v) void logoColour(v).then(colour => { if (colour) setTint({ colour, on: true }) }) }
  const saveProfile = () => {
    const sent = f, paper = tint?.on && f.logo ? { ...paperSettings(data.company.paper, data.company.brandColor), accent: tint.colour } : undefined
    if (server) { void serverAct(async () => { const r = await saveCompanyOnServer(sent); if (paper) await paperOnServer(paper); return r }, 'Company profile saved.').then(r => { if (r !== undefined) { setSaved(sent); setTint(null) } }); return }
    const { theme: _t, brandColor: _b, ...rest } = f; void _t; void _b
    if (act(d => { updateCompany(d, rest); if (!rest.logo) delete d.company.logo; if (paper) d.company.paper = paper }, 'Company profile saved.')) { updateTenant(tenantId, { logo: rest.logo || undefined }); refresh(); setSaved(sent); setTint(null) }
  }
  const s = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })
  const enabled = MODULES.filter(m => m.optional)
  return (
    <div className="settings">
      <PageHeader title="Company Profile" subtitle={<span className="muted">Your company details appear on the menu, printed reports and documents.</span>}
        actions={<Btn variant="primary" data-testid="company-save" onClick={saveProfile}>Save profile</Btn>} />
      {/* round 8: a small index of the page's sections, to jump to one without scrolling the whole page */}
      <SectionIndex testid="company-index" />
      <div className="settings-grid">
        <Section title="Company details" className="span-2">
          <div className="form-grid flat">
            <Field label="Trade name"><input value={f.name} onChange={s('name')} data-testid="company-name" /></Field>
            <Field label="Legal name"><input value={f.legalName} onChange={s('legalName')} /></Field>
            <Field label="TRN (VAT registration)" hint="15 digits"><input value={f.trn} onChange={s('trn')} inputMode="numeric" data-check={currencyCode() === 'AED' ? undefined : 'off'} /></Field>
            <Field label="Phone"><input value={f.phone} onChange={s('phone')} /></Field>
            <Field label="Email"><input type="email" value={f.email} onChange={s('email')} /></Field>
            <Field label="Fiscal year starts (DD-MM)"><input value={f.fiscalYearStart} onChange={s('fiscalYearStart')} /></Field>
{server && <ServerBaseCurrency />}
{server ? <ServerValuation /> :             <Field label="Stock valuation" hint="Changes every cost from the first movement on; the books follow."><select value={data.company.valuation ?? 'average'} onChange={e => act(d => { d.company.valuation = e.target.value as 'average' | 'fifo' }, e.target.value === 'fifo' ? 'Stock is now valued first in, first out.' : 'Stock is now valued at moving average cost.')} data-testid="company-valuation">
              <option value="average">Moving average</option><option value="fifo">First in, first out (FIFO)</option></select></Field>}
            <Field label="Address" wide><input value={f.address} onChange={s('address')} /></Field>
            <Field label="Document footer" wide><input value={f.docFooter} onChange={s('docFooter')} /></Field>
          </div>
          {/* the server is the real product: its line states the VAT rate the books use, with no demo wording (UX review 11 Dec) */}
          {/* round 8: the demo line reads as an example (a hint with its mark), not as a setting to change */}
          <p className={cx('muted small', !server && 'hint-note')} data-testid="company-vat-note">{server ? tf('Currency is {cc} and the VAT rate is {pct}%. VAT returns, corporate tax and post-dated cheques are under Finance.', { cc: currencyCode(), pct: Math.round(data.company.vatRate * 100) })
            : <><Info size={14} aria-hidden className="hint-note-mark" /> {tf('Example only: this demo shows amounts in {cc} and VAT at {pct}%. It is not a setting. VAT returns, corporate tax and post-dated cheques are under Finance.', { cc: currencyCode(), pct: Math.round(data.company.vatRate * 100) })}</>}</p>
        </Section>
        <Section title="Company logo">
          <LogoField value={f.logo} name={f.name} onChange={pickLogo} testid="company-logo" />
          {tint && f.logo && <label className="check" data-testid="logo-colour"><input type="checkbox" checked={tint.on} onChange={e => setTint({ ...tint, on: e.target.checked })} data-testid="logo-colour-on" /> <span aria-hidden style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 4, background: tint.colour, verticalAlign: '-2px' }} /> {t("Use the logo's colour on this company's documents")}</label>}
          <p className="muted small">Save the profile to keep the logo.</p>
        </Section>
        <Section title="On printed documents" className="span-2">
          <p className="muted small">Shown on printed tax invoices, proformas, quotations and sales orders. Save the profile to keep them.</p>
          <div className="form-grid flat">
            <Field label="Bank details" wide hint="Bank, account name, account number, IBAN and SWIFT, as customers should pay"><textarea rows={4} value={f.printBank ?? ''} onChange={s('printBank')} placeholder={t(BANK_HINT)} className="ph-hint" aria-describedby="company-bank-example" data-testid="company-print-bank" /></Field>
            {!f.printBank?.trim() && <p className="small muted bank-example-note" id="company-bank-example" data-testid="company-bank-example">{t('The grey lines in the box are only an example. Type your own bank details.')}</p>}
            <Field label="Notes and terms" wide hint="Printed above the signatures on every document, e.g. payment terms or warranty"><textarea rows={3} value={f.printNotes ?? ''} onChange={s('printNotes')} data-testid="company-print-notes" /></Field>
          </div>
          <LogoField value={f.signature} name={f.name} what="signature" onChange={v => setF({ ...f, signature: v || undefined })} testid="company-signature"
            help="An image of the authorised signature (and stamp, if you use one), printed above Authorised signatory. Keep it to the signature on a white or transparent background." />
        </Section>
        {server && <ItemPicturesSetting />}
        <PartyNewSetting />
        {server && <AdjustLedgersSetting />}
        {server && <PlanningDaysSetting />}
        <ThemePicker />
        <IndustryFeatures />
        <Section title="Modules in my menu">
          <p className="muted small">Hide modules from your own menu only. Other users are not affected; data is kept.</p>
          {enabled.filter(m => !(data.company.hiddenModules ?? []).includes(m.id)).map(m => (
            <label key={m.id} className="check"><input type="checkbox" checked={!prefs.hidden.includes(m.id)} data-testid={`module-${m.id}`}
              onChange={e => setPrefs(p => ({ ...p, hidden: e.target.checked ? p.hidden.filter(x => x !== m.id) : [...p.hidden, m.id], landing: !e.target.checked && p.landing === m.id ? 'reports' : p.landing }))} /> {m.label}</label>
          ))}
        </Section>
        <Section title="Locations">
          <p className="small">{idx.data.branches.length} branches and {idx.data.warehouses.length} warehouses. Manage them under Branches.</p>
        </Section>
      </div>
      {/* UAT check 11 Dec: Save only at the top. Retest 11 Dec: the foot's Save is a bar that stays in view at the bottom of
          the screen while the form holds an unsaved change, with Discard beside it; with nothing to save it is not shown */}
      {changed.length > 0 && <div className="settings-foot save-bar save-bar-sticky" role="region" aria-label={t('Unsaved changes')} data-testid="company-save-bar">
        <span data-testid="company-unsaved">{changed.length === 1 ? t('One unsaved change') : tf('{n} unsaved changes', { n: changed.length })}</span>
        <Btn variant="ghost" data-testid="company-discard" onClick={() => setF(saved)}>Discard changes</Btn>
        <Btn variant="primary" data-testid="company-save-foot" onClick={saveProfile}>Save profile</Btn></div>}
      {/* review 11 Dec, batch 6: Factory reset has its own screen under Settings › Data tools › Danger zone (Owner only, same
          checks). Retest 11 Dec: the way to it is a separate Danger zone section at the very bottom, apart from everyday settings */}
      {server && allPagesOf('settings').some(p => p.id === 'danger') && <section className="danger-section" aria-labelledby="company-danger-h" data-testid="company-danger">
        <h3 id="company-danger-h">{t('Danger zone')}</h3>
        <p className="muted small danger-moved">{t('Factory reset is under Settings › Data tools.')} <button type="button" className="link" onClick={() => navigate({ module: 'settings', page: 'danger' })} data-testid="danger-zone-link">{t('Open Danger zone')}</button></p>
      </section>}
    </div>
  )
}

/** Settings › Data tools › Danger zone (review 11 Dec, batch 6): the server's Factory reset, apart from everyday settings.
 *  Owner only (the menu lists it only for the Owner, and the server checks the role again). */
export function DangerZonePage() {
  return (
    <div className="settings">
      <PageHeader title="Danger zone" subtitle={<span className="muted">{t('Tools that clear data. Only for a test company.')}</span>} />
      <div className="danger-area danger-page" data-testid="danger-zone"><h3>{t('Danger zone')}</h3><p className="muted small">{t('Only for a test company. It asks for the company name and your password first.')}</p><FactoryReset /></div>
    </div>
  )
}

function IndustryFeatures() {
  const { data, act: localAct, role, server, serverAct } = useApp()
  // on the server the choice is kept for the company there; in the demo it stays in the browser
  const act = (fn: (d: Data) => void, msg: string) => {
    if (!server) return localAct(fn, msg)
    const draft = structuredClone(data); fn(draft)
    const c2 = draft.company
    void serverAct(() => companyFeaturesOnServer(data.company, { industries: c2.industries ?? ['trading'], hiddenPages: c2.hiddenPages ?? [], hiddenModules: c2.hiddenModules ?? [], edition: c2.edition ?? 'business' }), msg)
    return true
  }
  const c = data.company
  const cur = industriesOf(c)
  const owner = role.id === 'owner'
  const hm = c.hiddenModules ?? [], hp = c.hiddenPages ?? []
  const edHides = EDITION_HIDES[editionOf(c)]
  const [cmp, setCmp] = useState(false)
  const toggleModule = (id: ModuleId, on: boolean) => act(d => updateCompany(d, { hiddenModules: on ? hm.filter(x => x !== id) : [...hm, id] }), `${moduleById(id).label} switched ${on ? 'on' : 'off'} for the company.`)
  const togglePage = (k: string, label: string, on: boolean) => act(d => updateCompany(d, { hiddenPages: on ? hp.filter(x => x !== k) : [...hp, k] }), `${label} switched ${on ? 'on' : 'off'} for the company.`)
  return (
    <Section title="Industry and features" className="span-2">
      <p className="muted small">Tick every industry this company works in. Screens that none of them use are hidden for everyone; you can then switch single screens on or off below. Data is never deleted.{!owner && ' Only an Owner can change this.'}</p>
      <div className="industries">
        {INDUSTRIES.map(i => { const on = cur.includes(i.id); return (
          <button key={i.id} className={cx('industry-card', on && 'on')} aria-pressed={on} disabled={!owner || (on && cur.length === 1)} data-testid={`industry-${i.id}`}
            onClick={() => act(d => updateCompany(d, toggleIndustry(d.company, i.id)), `${i.name} ${on ? 'removed' : 'added'}.`)}>
            <span className="industry-head"><span className={cx('industry-tick', on && 'on')} aria-hidden>{on ? '✓' : ''}</span><b>{i.name}</b></span>
            <span className="small muted">{i.blurb}</span>{i.later && <span className="small industry-later">{i.later}</span>}
          </button>) })}
      </div>
      <div className="editions">
        <b className="small">Edition</b> <button className="link small" onClick={() => setCmp(true)} data-testid="settings-compare">Compare editions</button>
        {cmp && <EditionCompare onClose={() => setCmp(false)} current={editionOf(c)} company={c.name} />}
        <div className="edition-row">
          {EDITIONS.map(e => { const on = editionOf(c) === e.id; return (
            <button key={e.id} className={cx('industry-card', on && 'on')} aria-pressed={on} disabled={!owner} data-testid={`edition-${e.id}`}
              onClick={() => act(d => updateCompany(d, { edition: e.id }), `Edition changed to ${e.name}.`)}>
              <span className="industry-head"><span className={cx('industry-tick', on && 'on')} aria-hidden>{on ? '✓' : ''}</span><b>{e.name}</b><span className="small muted">{e.who}</span></span>
              <span className="small muted">{e.blurb}</span>
            </button>) })}
        </div>
      </div>
      <details className="features" data-testid="features">
        <summary>Fine-tune modules and screens</summary>
        <div className="features-grid">
          {MODULES.filter(m => m.optional).map(m => {
            const mOn = !hm.includes(m.id)
            return (
              <div key={m.id} className="feature-mod">
                <label className="check"><input type="checkbox" disabled={!owner} checked={mOn} onChange={e => toggleModule(m.id, e.target.checked)} data-testid={`feature-${m.id}`} /> <b>{m.label}</b></label>
                {m.pages.length > 1 && mOn && m.pages.filter(p => !serverLacksPage(m.id, p.id)).map(p => { const k = pageKey(m.id, p.id); return (
                  <label key={k} className="check sub" title={edHides.includes(k) ? 'Not in this edition' : undefined}><input type="checkbox" disabled={!owner || edHides.includes(k)} checked={!hp.includes(k) && !edHides.includes(k)} onChange={e => togglePage(k, p.label, e.target.checked)} data-testid={`feature-${m.id}-${p.id}`} /> {p.label}{edHides.includes(k) && <span className="small muted"> · not in {EDITIONS.find(x => x.id === editionOf(c))!.name}</span>}</label>) })}
              </div>
            )
          })}
          <div className="feature-mod">
            <b className="small">Reports</b>
            {moduleById('reports').pages.filter(p => !['home', 'insights', 'overview', 'approvals', 'library', 'builder'].includes(p.id) && !isReportGroup(p.id)).map(p => { const k = pageKey('reports', p.id); return (
              <label key={k} className="check sub"><input type="checkbox" disabled={!owner} checked={!hp.includes(k)} onChange={e => togglePage(k, p.label, e.target.checked)} data-testid={`feature-reports-${p.id}`} /> {p.label}</label>) })}
          </div>
        </div>
      </details>
    </Section>
  )
}

function ThemePicker() {
  const { data, act, setPrefs, server, serverAct, can } = useApp()
  const cur = data.company.theme ?? THEMES[0].id
  const [brand, setBrand] = useState(data.company.brandColor ?? '#0f766e')
  // on the server the theme is the company's, so only someone with the settings right changes it (as the server checks)
  const admin = !server || can('settings', 'create')
  // Daylight is everyone's look until they pick another (10 Dec), so picking the company's theme here also switches this user to it, to show it.
  // On the server it is saved for the company there (UAT 14 Dec: it said "not connected to the server yet")
  const apply = (patch: { theme: string; brandColor?: string }, name: string) => {
    if (!server) { setPrefs(p => ({ ...p, look: 'company' })); act(d => updateCompany(d, patch), `Theme changed to ${name}.`); return }
    void serverAct(() => companyThemeOnServer(patch.theme, patch.brandColor), `Theme changed to ${name}.`).then(r => { if (r !== undefined) setPrefs(p => ({ ...p, look: 'company' })) })
  }
  const valid = isHex(brand)
  const used = valid ? resolveTheme('custom', brand).accent : ''
  return (
    <Section title="Theme and brand colour" className="span-2">
      <p className="muted small">Pick a look for the whole app: menus, buttons, highlights and charts. It applies to every user of this company straight away.{!admin && ` ${t('Only an administrator can change this.')}`}</p>
      <div className="themes">
        {THEMES.filter(t => t.id !== 'classic').map(t => (
          <button key={t.id} className={cx('theme-card', cur === t.id && 'on')} aria-pressed={cur === t.id} disabled={!admin} onClick={() => apply({ theme: t.id }, t.name)} data-testid={`theme-${t.id}`}>
            <span className="theme-prev"><span style={{ background: t.navy }}><i /><i style={{ background: t.accent }} /><i /></span><span><b style={{ background: t.accent }} /><em /><em /></span></span>
            <span className="theme-name">{t.name}</span>
          </button>
        ))}
      </div>
      <div className="brand-row">
        <span className="small"><b>Your brand colour</b></span>
        <input type="color" value={valid ? brand : '#0f766e'} disabled={!admin} onChange={e => setBrand(e.target.value)} aria-label={tAttr('Brand colour')} />
        <input type="text" value={brand} disabled={!admin} onChange={e => setBrand(e.target.value.trim())} data-testid="brand-color" aria-label={tAttr('Brand colour hex code')} />
        <Btn variant={cur === 'custom' ? 'default' : 'primary'} disabled={!valid || !admin} onClick={() => apply({ theme: 'custom', brandColor: brand }, 'your brand colour')} data-testid="brand-apply">Use this colour</Btn>
        {valid && used.toLowerCase() !== brand.toLowerCase() && <span className="muted small">Darkened slightly to {used} so white text stays readable.</span>}
        {cur === 'custom' && <span className="muted small">In use now.</span>}
      </div>
    </Section>
  )
}

/** Server mode: the base currency the books are kept in, chosen when the company was created. The Owner may still
 *  change it until the first posting; after that it is locked and shown read-only. */
function ServerBaseCurrency() {
  const { data, serverAct } = useApp()
  const cur = data.company.currency || 'AED'
  const locked = data.company.baseCurrencyLocked !== false
  const opts = BASE_CURRENCIES.some(c => c.code === cur) ? BASE_CURRENCIES : [{ code: cur, name: cur }, ...BASE_CURRENCIES]
  return <Field label="Base currency" hint={locked ? 'Locked: entries have been posted in it. Other currencies can still be used on documents and bank accounts.' : 'Every amount and report is kept in it. It locks after the first posting.'}>
    <select value={cur} disabled={locked} onChange={e => void serverAct(() => setBaseCurrencyOnServer(e.target.value), `The books are now kept in ${e.target.value}.`)} data-testid="company-base-currency">
      {opts.map(c => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</select></Field>
}

/** BR-61: item pictures in item lists and item reports, for the whole company. Off by default, so reports stay
 *  compact; an administrator switches it, and switching it off keeps every picture stored. */
function ItemPicturesSetting() {
  const { data, serverAct, can } = useApp()
  const on = !!data.company.itemPicturesInReports
  const admin = can('settings', 'create')
  return (
    <Section title="Item pictures">
      <label className="check"><input type="checkbox" checked={on} disabled={!admin} data-testid="company-item-pictures"
        onChange={e => void serverAct(() => itemPicturesInReportsOnServer(e.target.checked), e.target.checked ? 'Item pictures now show in item lists and item reports.' : 'Item pictures are no longer shown in lists and reports. The pictures stay on the items.')} /> {t('Show item pictures in item lists and reports')}</label>
      <p className="muted small">{t('A small picture beside each item on Items, stock and sales reports, for everyone in the company. Not printed and not exported. Pictures are added on the item itself (JPG, PNG or WebP).')}{!admin && ` ${t('Only an administrator can change this.')}`}</p>
    </Section>
  )
}

/** 20 Dec: "+ New customer" and "+ New supplier" on documents, for the whole company. On by default; switching it off
 *  is BRD BR-07 (customers and suppliers are only picked on documents and made in Masters). Contacts and tasks always offer it. */
function PartyNewSetting() {
  const { data, act, server, serverAct, can } = useApp()
  const on = !data.company.partyPickOnly
  const admin = can('settings', 'create')
  const msg = (v: boolean) => v ? 'Documents now offer "+ New customer" and "+ New supplier".' : 'Customers and suppliers are now only picked on documents. Add new ones in Masters.'
  return (
    <Section title="Customers and suppliers">
      <label className="check"><input type="checkbox" checked={on} disabled={!admin} data-testid="company-party-new"
        onChange={e => { const v = e.target.checked; if (server) void serverAct(() => partyPickOnlyOnServer(!v), msg(v)); else act(d => { d.company.partyPickOnly = !v || undefined }, msg(v)) }} /> {t('Allow "+ New customer" and "+ New supplier" on documents')}</label>
      <p className="muted small">{t('Lets a user who may create customers or suppliers add one in a popup without leaving the invoice, order or bill. Switch it off to have them set up only in Masters.')}{!admin && ` ${t('Only an administrator can change this.')}`}</p>
    </Section>
  )
}

/** Client, 26 Dec: the ledgers the discount on a whole document and the round-off are posted to. Blank: the standard one. */
function AdjustLedgersSetting() {
  const { data, serverAct, can } = useApp()
  const admin = can('settings', 'create')
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof adjustLedgersOnServer>> | null>(null)
  const [f, setF] = useState<SAdjustLedgers | null>(null)
  useLoadOnce(() => { adjustLedgersOnServer().then(r => { setSaved(r); setF({ salesDiscountAccount: r.salesDiscountAccount, purchaseDiscountAccount: r.purchaseDiscountAccount, roundOffAccount: r.roundOffAccount }) }, () => undefined) }, [])
  if (!saved || !f) return null
  const name = (code: string | null) => { const a = data.accounts.find(x => x.code === code); return a ? `${a.code} · ${t(a.name)}` : code ?? '' }
  const rows = [['salesDiscountAccount', 'salesDiscountStandard', 'Discount on sales documents', 'adj-ledger-sales'], ['purchaseDiscountAccount', 'purchaseDiscountStandard', 'Discount on purchase documents', 'adj-ledger-purchase'], ['roundOffAccount', 'roundOffStandard', 'Round off', 'adj-ledger-round-off']] as const
  const changed = rows.some(([k]) => f[k] !== saved[k])
  return (
    <Section title="Total discount and round-off ledgers">
      <div className="form-grid">{rows.map(([k, std, label, id]) => <Field key={k} label={label} wide><MasterSelect kind="account" newOnServer accountType={k === 'purchaseDiscountAccount' ? 'Income' : 'Expense'} value={f[k] ?? ''} disabled={!admin} onChange={v => setF({ ...f, [k]: v || null })} testid={id}>
        <option value="">{tf('Standard: {account}', { account: name(saved[std]) })}</option>
        {data.accounts.filter(a => ['Income', 'Expense'].includes(a.type) && !a.bank && (!a.system || a.code === f[k]) && a.code !== saved[std]).map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect></Field>)}</div>
      {admin && <Btn variant="primary" disabled={!changed} onClick={() => void serverAct(() => setAdjustLedgersOnServer(f), 'Ledgers saved. Documents posted from now on use them.').then(r => { if (r) setSaved({ ...saved, ...f }) })} data-testid="adj-ledger-save">{t('Save')}</Btn>}
      <p className="muted small">{t('A discount on the whole document and a round-off are each posted as their own ledger entry, to the ledger chosen here. Documents already posted do not change.')}{!admin && ` ${t('Only an administrator can change this.')}`}</p>
    </Section>
  )
}

/** 21 Dec (smart item preview): the days of demand a suggested purchase quantity covers, for the whole company. */
function PlanningDaysSetting() {
  const { data, serverAct, can, reload } = useApp()
  const cur = data.company.planningDays ?? 14
  const [days, setDays] = useState(String(cur))
  const admin = can('settings', 'create')
  const n = Number(days), ok = Number.isInteger(n) && n >= 1 && n <= 365
  return (
    <Section title="Purchase planning">
      <label className="field-inline">{t('Suggest purchase quantities for')} <input type="number" min={1} max={365} step={1} className="amt" value={days} disabled={!admin} onChange={e => setDays(e.target.value)} aria-label={t('Planning days')} data-testid="company-planning-days" /> {t('days of demand')}</label>
      {admin && <Btn variant="primary" disabled={!ok || n === cur} onClick={() => void serverAct(() => planningDaysOnServer(n), `Purchase quantities are now suggested for ${n} days of demand.`).then(r => { if (r) void reload() })} data-testid="company-planning-days-save">{t('Save')}</Btn>}
      <p className="muted small">{t('On a purchase document, the item preview suggests a quantity: daily sales over the last 30 days times these days, less stock available and on order, and never below the reorder level.')}{!admin && ` ${t('Only an administrator can change this.')}`}</p>
    </Section>
  )
}

/** Server mode: the valuation method. Before any stock moves it changes straight away; after that only from
 *  1 January of a year with no movements yet, after a warning, and the earlier dates are closed for stock. */
function ServerValuation() {
  const { data, serverAct, reload, toast } = useApp()
  const [ask, setAsk] = useState<'average' | 'fifo' | null>(null)
  const year = new Date().getFullYear()
  const cur = data.company.valuation ?? 'average'
  const change = async (m: 'average' | 'fifo') => {
    try { await setValuationOnServer(m); await reload(); toast('ok', m === 'fifo' ? 'Stock is now valued first in, first out.' : 'Stock is now valued at weighted average cost.') }
    catch (e) { if (e instanceof ApiError && /start of a financial year/.test(e.message)) setAsk(m); else toast('err', e instanceof Error ? e.message : String(e)) }
  }
  return <>
    <Field label="Stock valuation" hint="Set before the first stock movement. After that it can change only from 1 January of a new year."><select value={cur} onChange={e => void change(e.target.value as 'average' | 'fifo')} data-testid="company-valuation">
      <option value="average">Weighted average</option><option value="fifo">First in, first out (FIFO)</option></select></Field>
    {ask && <Modal ask title="Change the valuation method?" onClose={() => setAsk(null)}
      actions={<><Btn variant="ghost" onClick={() => setAsk(null)}>Keep {cur === 'fifo' ? 'FIFO' : 'weighted average'}</Btn><Btn variant="primary" data-testid="valuation-confirm"
        onClick={() => { const m = ask; setAsk(null); void serverAct(() => setValuationOnServer(m, `${year}-01-01`), m === 'fifo' ? `Stock is valued first in, first out from 1 January ${year}.` : `Stock is valued at weighted average cost from 1 January ${year}.`) }}>Change from 1 January {year}</Btn></>}>
      <p data-testid="valuation-warning">Stock has already moved, so the method can change only from the start of a financial year. It takes effect from <b>1 January {year}</b>, and stock entries dated before then are closed, so costs already worked out never change.</p>
      <p className="muted small">This works only while nothing has moved in stock since 1 January {year}. If something has, the change waits for the next year.</p>
    </Modal>}
  </>
}
