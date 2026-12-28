import { tAttr } from '../lib/i18n'
import { useOnRefresh } from '../lib/useOnRefresh'
import { useCallback, useEffect, useState } from 'react'
import { Lock, Plus } from 'lucide-react'
import { useApp } from '../lib/store'
import { createCompanyOnServer, groupCompaniesOnServer, groupSummaryOnServer, type SGroupCompany } from '../lib/server'
import { fmtAED, currencyCode } from '../lib/util'
import { BASE_CURRENCIES } from '../lib/currency'
import { Btn, Field, Modal, PageHeader, Section } from './ui'
import { CompanyLogo } from './LogoField'

const empty = { name: '', trn: '', baseCurrency: '', branchCode: '', branchName: '', city: '', ownerName: '', email: '', password: '', other: false }

/** Server mode: the companies in this group, like WB ERP's company list. Each company keeps its own books, users
 *  and numbering; an Owner adds a sister company from a small popup, with that company's own first Owner. */
export function ServerCompaniesPage() {
  const { data, role, serverAct, navigate, switchCompany, can, busy } = useApp()
  const [list, setList] = useState<SGroupCompany[] | null>(null)
  const [sum, setSum] = useState<Awaited<ReturnType<typeof groupSummaryOnServer>> | null>(null)
  const mine = new Set((data.myCompanies ?? []).map(c => c.id))
  const [adding, setAdding] = useState(false)
  const [f, setF] = useState(empty)
  const [err, setErr] = useState('')
  const load = useCallback(() => {
    groupCompaniesOnServer().then(setList).catch(() => setList([]))
    if (can('finance', 'view')) groupSummaryOnServer().then(setSum).catch(() => setSum(null))
  }, [can])
  useEffect(load, [load])
  useOnRefresh(load)
  const isOwner = role.id === 'owner'
  const set = (k: Exclude<keyof typeof empty, 'other'>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setErr(''); setF({ ...f, [k]: e.target.value }) }
  const save = async () => {
    const problem = f.name.trim().length < 2 ? 'Enter the company name.' : f.other && !f.ownerName.trim() ? "Enter the new company's Owner." : f.other && !/^\S+@\S+\.\S+$/.test(f.email) ? 'Enter a valid email for the Owner.'
      : f.other && f.password.length < 10 || f.other && (!/[A-Za-z]/.test(f.password) || !/\d/.test(f.password)) ? 'The password needs at least 10 characters, with letters and a number.'
      : f.trn && !/^\d{15}$/.test(f.trn) ? 'A UAE TRN has 15 digits.' : (f.branchCode || f.branchName) && !(f.branchCode && f.branchName) ? 'Give the first branch a code and a name, or leave both empty.' : ''
    if (problem) { setErr(problem); return }
    const r = await serverAct(() => createCompanyOnServer({
      name: f.name.trim(), trn: f.trn || undefined, baseCurrency: f.baseCurrency || currencyCode(), ...(f.other ? { owner: { name: f.ownerName.trim(), email: f.email.trim(), password: f.password } } : {}),
      ...(f.branchCode ? { branch: { code: f.branchCode.trim(), name: f.branchName.trim(), city: f.city.trim() } } : {}),
    }), r => `${r.sameSignIn ? `${f.name.trim()} created with its own books. You own it: pick it under Company at the top to work in it.` : `${f.name.trim()} created with its own books. ${f.ownerName.trim()} signs in with ${r.ownerEmail}.`} Its books are kept in ${r.baseCurrency ?? (f.baseCurrency || currencyCode())}.`)
    if (r) { setAdding(false); setF(empty); load() }
  }
  return (
    <div className="settings" data-testid="srv-companies">
      <PageHeader title="Companies" subtitle={<span className="muted">The companies in your group. Each one has its own books, users, document numbers and logo.</span>}
        actions={isOwner ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => { setErr(''); setAdding(true) }} data-testid="co-add">Add company</Btn> : undefined} />
      <Section title="This company">
        <div className="org-row" data-testid="co-current">
          <CompanyLogo logo={data.company.logo} name={data.company.name} size={44} />
          <div className="grow"><b>{data.company.name}</b><span className="muted small">{data.company.legalName}{data.company.trn ? ` · TRN ${data.company.trn}` : ''}</span></div>
          <Btn size="sm" onClick={() => navigate({ module: 'settings', page: 'company' })} data-testid="co-logo-link">{data.company.logo ? 'Change logo' : 'Add logo'}</Btn>
        </div>
      </Section>
      <Section title="Companies in your group">
        {list === null ? <p className="muted">Loading…</p> : <div className="org-list" data-testid="co-list">{list.map(c => (
          <div key={c.id} className="org-row" data-testid={`co-${c.id}`}>
            <CompanyLogo logo={c.logoUrl || undefined} name={c.name} size={34} />
            <div className="grow"><b>{c.name}</b><span className="muted small">{c.id}{c.active ? '' : ' · closed'}</span></div>
            {c.current ? <span className="pchip">You are here</span> : mine.has(c.id) ? <Btn size="sm" variant="primary" disabled={busy} onClick={() => void switchCompany(c.id)} data-testid={`co-open-${c.id}`}>Open</Btn> : <span className="muted small">You have no access</span>}
          </div>))}</div>}
        <p className="muted small iso-note"><Lock size={14} /> Users of one company never see another company's records, and its reports never mix them. With one sign-in you switch to any company you have been given access to, from Company at the top; each company's Owner gives that access in Settings › Users & Roles.</p>
      </Section>
      {sum && sum.companies.length > 0 && <Section title={`Group at a glance · ${sum.month}`}>
        <div className="table-wrap"><table className="dt" data-testid="group-summary">
          <thead><tr><th>Company</th><th className="num">Customers owe</th><th className="num">We owe suppliers</th><th className="num">Cash and bank</th><th className="num">Stock</th><th className="num">Income this month</th><th className="num">Profit this month</th></tr></thead>
          <tbody>{sum.companies.map(c => <tr key={c.id}><td>{c.name}{c.current ? <span className="muted small"> · here</span> : ''}</td>
            {(['receivable', 'payable', 'cash', 'stock', 'monthIncome', 'monthProfit'] as const).map(k => <td key={k} className="num">{fmtAED(Number(c[k]))}</td>)}</tr>)}</tbody>
          <tfoot><tr><th>Group total</th>{(['receivable', 'payable', 'cash', 'stock', 'monthIncome', 'monthProfit'] as const).map(k => <th key={k} className="num" data-testid={`group-total-${k}`}>{fmtAED(Number(sum.total[k]))}</th>)}</tr></tfoot>
        </table></div>
        <p className="muted small">Each company's figures come from its own books; amounts between group companies are not netted off yet.{sum.hidden > 0 ? ` ${sum.hidden} compan${sum.hidden === 1 ? 'y' : 'ies'} where you have no finance access ${sum.hidden === 1 ? 'is' : 'are'} left out.` : ''}</p>
      </Section>}
      {!isOwner && <p className="demo-note">Only an Owner can add a company.</p>}
      {adding && <Modal help="settings:organization#Another company" entry title="Add company" onClose={() => setAdding(false)}
        actions={<><Btn variant="ghost" onClick={() => setAdding(false)}>Cancel</Btn><Btn variant="primary" onClick={() => void save()} data-testid="co-save">Create company</Btn></>}>
        <div className="form-grid flat" data-testid="co-form">
          <Field label="Company name"><input autoFocus value={f.name} onChange={set('name')} placeholder={tAttr('e.g. Delmon Electricals')} data-testid="co-name" /></Field>
          <Field label="TRN (optional)" hint="15 digits"><input value={f.trn} onChange={set('trn')} inputMode="numeric" data-check={(f.baseCurrency || currencyCode()) === 'AED' ? undefined : 'off'} data-testid="co-trn" /></Field>
          <Field label="Base currency" required hint="The books, reports and every amount are kept in it. Documents and bank accounts can still be in other currencies. It locks after the first posting.">
            <select value={f.baseCurrency || currencyCode()} onChange={set('baseCurrency')} data-testid="co-base-currency">
              {BASE_CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</select></Field>
          <Field label="First branch code (optional)"><input value={f.branchCode} onChange={set('branchCode')} placeholder="AJM" data-testid="co-branch-code" /></Field>
          <Field label="Branch name"><input value={f.branchName} onChange={set('branchName')} placeholder={tAttr('Ajman')} data-testid="co-branch-name" /></Field>
          <Field label="City"><input value={f.city} onChange={set('city')} data-testid="co-city" /></Field>
          <Field label="Owner" wide><div className="seg" role="radiogroup" aria-label={tAttr('Owner')}>
            <button type="button" role="radio" aria-checked={!f.other} className={!f.other ? 'on' : ''} onClick={() => setF({ ...f, other: false })} data-testid="co-owner-me">Me, with my sign-in</button>
            <button type="button" role="radio" aria-checked={f.other} className={f.other ? 'on' : ''} onClick={() => setF({ ...f, other: true })} data-testid="co-owner-other">Someone else</button></div></Field>
          {f.other && <>
          <Field label="Owner's name"><input value={f.ownerName} onChange={set('ownerName')} data-testid="co-owner" /></Field>
          <Field label="Owner's email" hint="They sign in to the new company with it"><input type="email" value={f.email} onChange={set('email')} data-testid="co-email" /></Field>
          <Field label="First password" hint="10+ characters, letters and a number"><input type="password" value={f.password} onChange={set('password')} data-testid="co-password" /></Field>
          </>}
        </div>
        <p className="muted small">The new company starts with the standard chart of accounts, units, tax codes and roles. Add its logo after opening it, in Settings › Company Profile.</p>
        {err && <p className="neg small" role="alert" data-testid="co-error">{err}</p>}
      </Modal>}
    </div>
  )
}
