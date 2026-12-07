/* Multi-tenant SaaS layer (demo).
   Every company (tenant) gets its own completely separate set of books: its own chart of accounts, ledgers,
   stock, customers, suppliers, users and roles, document numbering, fiscal year, saved views and preferences.
   Nothing is shared between tenants. In this browser build each tenant's records live under their own
   storage keys (`t.<tenantId>.<key>`); in production each tenant would get its own database or schema.
   The first company, Marwa Coast Trading, keeps the original unprefixed keys so data saved before
   multi-tenancy arrived is kept. */
import { strFromU8, strToU8, unzlibSync, zlibSync } from 'fflate'
import type { Data, Prefs } from './types'
import type { CountryId } from './country'
import type { EditionId, IndustryId } from './industry'

export type TenantStatus = 'active' | 'trial' | 'suspended'
export interface Tenant {
  id: string
  /** Company (organization) name shown in the switcher and the admin console. */
  name: string
  /** Workspace address: ?org=<slug>. Lowercase letters, digits and dashes. */
  slug: string
  plan: EditionId
  status: TenantStatus
  industries: IndustryId[]
  country: CountryId
  brandColor?: string
  /** The company's logo (data URI), shown in the switcher and the admin console. */
  logo?: string
  owner: { name: string; email: string }
  /** How the books were started: the sample company or empty books. */
  start: 'sample' | 'blank'
  createdOn: string
  trialEnds?: string
  lastActive?: string
  /** Why it was suspended, shown on the sign-in screen. */
  suspendedReason?: string
  /** Filled in from the tenant's own books each time it is used. */
  stats?: TenantStats
}
export interface TenantStats { users: number; items: number; customers: number; suppliers: number; documents: number; accounts: number; branches: number; currency: string }

export const DEFAULT_TENANT_ID = 'marwa'
const REG = 'profix.tenants'
const CUR = 'profix.tenant'

/** Illustrative monthly price per company and user limits for each plan (AED). */
export const PLAN_PRICE: Record<EditionId, number> = { starter: 149, business: 449, enterprise: 1290 }
export const PLAN_USERS: Record<EditionId, number> = { starter: 5, business: 50, enterprise: Infinity }
export const TRIAL_DAYS = 14

/* ---------- storage, scoped to the active tenant ---------- */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>
let current = DEFAULT_TENANT_ID
const mem = new Map<string, string>()
const memStore: Store = {
  getItem: k => mem.get(k) ?? null, setItem: (k, v) => { mem.set(k, String(v)) }, removeItem: k => { mem.delete(k) },
  key: i => [...mem.keys()][i] ?? null, get length() { return mem.size },
}
let localOverride: Store | null = null
/** Tests swap in an in-memory store. */
export function setStorageForTests(s: Store | null) { localOverride = s }
export function local(): Store { if (localOverride) return localOverride; try { return localStorage } catch { return memStore } }
function session(): Store { if (localOverride) return localOverride; try { return sessionStorage } catch { return memStore } }

export const currentTenantId = () => current
/** The storage key for this tenant. The original company keeps its unprefixed keys. */
export const keyFor = (tid: string, k: string) => (tid === DEFAULT_TENANT_ID ? k : `t.${tid}.${k}`)
export const tk = (k: string) => keyFor(current, k)
/** localStorage and sessionStorage, scoped to the active tenant. */
export const ls = {
  get: (k: string) => { try { return local().getItem(tk(k)) } catch { return null } },
  set: (k: string, v: string) => { try { local().setItem(tk(k), v) } catch { /* full or blocked */ } },
  remove: (k: string) => { try { local().removeItem(tk(k)) } catch { /* ignore */ } },
}
export const ss = {
  get: (k: string) => { try { return session().getItem(tk(k)) } catch { return null } },
  set: (k: string, v: string) => { try { session().setItem(tk(k), v) } catch { /* ignore */ } },
  remove: (k: string) => { try { session().removeItem(tk(k)) } catch { /* ignore */ } },
}

/* ---------- packing the books: compressed so several companies fit in one browser ---------- */
function toB64(u: Uint8Array) { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }
function fromB64(s: string) { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u }
export function pack(v: unknown) { return 'z:' + toB64(zlibSync(strToU8(JSON.stringify(v)), { level: 4 })) }
export function unpack<T>(raw: string): T { return JSON.parse(raw.startsWith('z:') ? strFromU8(unzlibSync(fromB64(raw.slice(2)))) : raw) as T }

/* ---------- the tenant registry ---------- */
const iso = (d: Date) => d.toISOString().slice(0, 10)
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d) }

/** Companies a new browser starts with, so the admin console has something to manage. Their books are created the first time each is opened. */
export function starterTenants(): Tenant[] {
  return [
    { id: DEFAULT_TENANT_ID, name: 'Marwa Coast Trading', slug: 'marwa-coast', plan: 'business', status: 'active', industries: ['trading', 'contracting'], country: 'ae', owner: { name: 'Layla Haddad', email: 'layla@marwacoast.example' }, start: 'sample', createdOn: plusDays(-120) },
    { id: 'alnoor', name: 'Al Noor Home Retail', slug: 'al-noor-retail', plan: 'starter', status: 'trial', industries: ['retail'], country: 'ae', brandColor: '#7c3aed', owner: { name: 'Huda Salem', email: 'huda@alnoor.example' }, start: 'sample', createdOn: plusDays(-5), trialEnds: plusDays(TRIAL_DAYS - 5) },
    { id: 'gulfbuild', name: 'Gulf Build Contracting', slug: 'gulf-build', plan: 'enterprise', status: 'active', industries: ['contracting', 'manufacturing'], country: 'ae', brandColor: '#b45309', owner: { name: 'Omar Farouk', email: 'omar@gulfbuild.example' }, start: 'sample', createdOn: plusDays(-60) },
    { id: 'desertbloom', name: 'Desert Bloom Services', slug: 'desert-bloom', plan: 'starter', status: 'suspended', industries: ['services'], country: 'sa', brandColor: '#be185d', owner: { name: 'Noura Al Qahtani', email: 'noura@desertbloom.example' }, start: 'blank', createdOn: plusDays(-40), suspendedReason: 'Subscription unpaid since last month.' },
  ]
}

export function listTenants(): Tenant[] {
  try { const raw = local().getItem(REG); if (raw) { const v = JSON.parse(raw) as Tenant[]; if (Array.isArray(v) && v.length) return v } } catch { /* ignore */ }
  const s = starterTenants(); saveTenants(s); return s
}
export function saveTenants(list: Tenant[]) { try { local().setItem(REG, JSON.stringify(list)) } catch { /* ignore */ } }
export const tenantById = (id: string) => listTenants().find(t => t.id === id)
export function updateTenant(id: string, patch: Partial<Tenant>) {
  const list = listTenants().map(t => (t.id === id ? { ...t, ...patch } : t)); saveTenants(list); return list.find(t => t.id === id)
}

/** Which company this browser opens: ?org=<slug> in the address wins, then the last one used. */
export function resolveInitialTenant(search = typeof location !== 'undefined' ? location.search : ''): string {
  const list = listTenants()
  const org = new URLSearchParams(search).get('org')
  const bySlug = org ? list.find(t => t.slug === org || t.id === org) : undefined
  if (bySlug) return bySlug.id
  let last: string | null = null; try { last = local().getItem(CUR) } catch { /* ignore */ }
  return list.some(t => t.id === last) ? last! : (list[0]?.id ?? DEFAULT_TENANT_ID)
}
export function setCurrentTenant(id: string) {
  current = id
  try { local().setItem(CUR, id) } catch { /* ignore */ }
}

/* ---------- validation ---------- */
export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30)
export function checkSlug(slug: string, list = listTenants(), except?: string): string | null {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/.test(slug)) return 'Use 3 to 30 lowercase letters, digits or dashes, starting and ending with a letter or digit.'
  if (['admin', 'app', 'api', 'www', 'login', 'signup'].includes(slug)) return 'That address is reserved. Pick another.'
  if (list.some(t => t.slug === slug && t.id !== except)) return 'Another company already uses this address.'
  return null
}
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())

/* ---------- reading and writing one tenant's books from outside it (admin console) ---------- */
export const DATA_KEY = 'qanat.data'
export const PREFS_KEY = 'qanat.prefs'
export function readTenantData(id: string): Data | null {
  try { const raw = local().getItem(keyFor(id, DATA_KEY)); return raw ? unpack<Data>(raw) : null } catch { return null }
}
export function writeTenantData(id: string, d: Data) { local().setItem(keyFor(id, DATA_KEY), pack(d)) }
/** Every storage key that belongs to this tenant, in this browser. */
export function tenantKeys(id: string): string[] {
  const s = local(), out: string[] = []
  const other = new Set(listTenants().map(t => t.id))
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i); if (!k) continue
    if (id === DEFAULT_TENANT_ID ? (k.startsWith('qanat') && !k.startsWith('t.')) : k.startsWith(`t.${id}.`)) out.push(k)
  }
  other.delete(id)
  return out.sort()
}
export function tenantBytes(id: string) { const s = local(); return tenantKeys(id).reduce((n, k) => n + k.length + (s.getItem(k)?.length ?? 0), 0) * 2 }

export function statsOf(d: Data): TenantStats {
  const docs = d.pos.length + d.transfers.length + d.salesOrders.length + d.invoices.length + d.quotations.length + d.bills.length + d.payments.length + d.journals.length + (d.salesReturns?.length ?? 0)
  return { users: d.users.filter(u => u.active).length, items: d.items.length, customers: d.customers.length, suppliers: d.suppliers.length, documents: docs, accounts: d.accounts.length, branches: d.branches.length, currency: d.company.currency }
}
/** Keep the registry in step with the tenant's own books (name, plan, branding, counts). */
export function syncTenantFromData(id: string, d: Data) {
  const t = tenantById(id); if (!t) return
  const patch: Partial<Tenant> = { name: d.company.name, plan: d.company.edition ?? t.plan, industries: (d.company.industries ?? t.industries) as IndustryId[], country: (d.company.country ?? t.country) as CountryId, brandColor: d.company.brandColor, stats: statsOf(d), lastActive: iso(new Date()) }
  if (JSON.stringify({ ...t, ...patch }) !== JSON.stringify(t)) updateTenant(id, patch)
}

export function removeTenantData(id: string) {
  const s = local(); for (const k of tenantKeys(id)) s.removeItem(k)
  try { const ses = sessionStorage; const pre = id === DEFAULT_TENANT_ID ? null : `t.${id}.`; if (pre) for (let i = ses.length - 1; i >= 0; i--) { const k = ses.key(i); if (k?.startsWith(pre)) ses.removeItem(k) } } catch { /* ignore */ }
}
export function deleteTenant(id: string) {
  if (id === DEFAULT_TENANT_ID) throw new Error('The original sample company cannot be deleted. Reset its data instead.')
  removeTenantData(id); saveTenants(listTenants().filter(t => t.id !== id))
}

/* ---------- making a new tenant's books ---------- */
export interface NewTenant {
  name: string; legalName?: string; slug: string; plan: EditionId; trial: boolean
  industries: IndustryId[]; country: CountryId; brandColor?: string; logo?: string
  owner: { name: string; email: string }; start: 'sample' | 'blank'
}
export interface BookMakers {
  seedData: () => Data; emptyData: () => Data
  industryDefaults: (ids: IndustryId[]) => Partial<Data['company']>
  setCountry: (d: Data, id: CountryId) => void
  defaultPrefs: () => Prefs
}

/** A full, separate set of books for one tenant: sample company or empty books, with the tenant's own name, owner and settings. */
export function buildBooks(t: Pick<Tenant, 'name' | 'slug' | 'plan' | 'industries' | 'country' | 'brandColor' | 'logo' | 'owner' | 'start'> & { legalName?: string }, mk: BookMakers): Data {
  const d = t.start === 'sample' ? mk.seedData() : mk.emptyData()
  const domain = `${t.slug.replace(/-/g, '')}.example`
  d.company = { ...d.company, ...mk.industryDefaults(t.industries), name: t.name, legalName: t.legalName?.trim() || `${t.name} LLC`, email: `accounts@${domain}`, edition: t.plan, brandColor: t.brandColor, ...(t.logo ? { logo: t.logo } : {}), trn: t.start === 'blank' ? '' : d.company.trn }
  mk.setCountry(d, t.country)
  if (t.start === 'blank') {
    // Empty books: one branch and warehouse, the standard chart of accounts, the owner as the only user. No items, parties or transactions.
    d.branches = [{ id: 'BR-HO', code: 'HO', name: 'Head Office', city: '' }]
    d.warehouses = [{ id: 'WH-MAIN', code: 'MAIN', name: 'Main Warehouse', branchId: 'BR-HO' }]
    d.items = []; d.customers = []; d.suppliers = []
    d.company.address = ''; d.company.phone = ''
    d.users = [{ id: 'u1', name: t.owner.name, email: t.owner.email, roleId: 'owner', branches: 'all', active: true }]
  } else {
    d.users = d.users.map(u => (u.roleId === 'owner' ? { ...u, name: t.owner.name, email: t.owner.email } : { ...u, email: u.email.replace(/@.*$/, '@' + domain) }))
  }
  return d
}

/** Register a tenant and write its first books. Returns the new tenant. */
export function createTenant(input: NewTenant, mk: BookMakers): Tenant {
  const list = listTenants()
  const name = input.name.trim()
  if (name.length < 2) throw new Error('Enter the company name.')
  const bad = checkSlug(input.slug, list); if (bad) throw new Error(bad)
  if (!input.owner.name.trim()) throw new Error("Enter the owner's name.")
  if (!isEmail(input.owner.email)) throw new Error('Enter a valid email for the owner.')
  if (!input.industries.length) throw new Error('Pick at least one industry.')
  let id = input.slug.replace(/-/g, '').slice(0, 16) || 'co'
  while (list.some(t => t.id === id)) id += Math.floor(Math.random() * 10)
  const t: Tenant = {
    id, name, slug: input.slug, plan: input.plan, status: input.trial ? 'trial' : 'active', industries: input.industries, country: input.country, brandColor: input.brandColor, ...(input.logo ? { logo: input.logo } : {}),
    owner: { name: input.owner.name.trim(), email: input.owner.email.trim() }, start: input.start, createdOn: iso(new Date()), trialEnds: input.trial ? plusDays(TRIAL_DAYS) : undefined,
  }
  const d = buildBooks({ ...t, legalName: input.legalName }, mk)
  t.stats = statsOf(d)
  local().setItem(keyFor(id, DATA_KEY), pack(d))
  if (t.start === 'blank') local().setItem(keyFor(id, PREFS_KEY), JSON.stringify({ ...mk.defaultPrefs(), demoGuide: false }))
  saveTenants([...list, t])
  return t
}
/** The first time a starter tenant is opened, its books are made. */
export function ensureBooks(id: string, mk: BookMakers) {
  if (id === DEFAULT_TENANT_ID) return
  try { if (local().getItem(keyFor(id, DATA_KEY))) return } catch { return }
  const t = tenantById(id); if (!t) return
  const d = buildBooks(t, mk)
  local().setItem(keyFor(id, DATA_KEY), pack(d))
  if (t.start === 'blank') local().setItem(keyFor(id, PREFS_KEY), JSON.stringify({ ...mk.defaultPrefs(), demoGuide: false }))
  updateTenant(id, { stats: statsOf(d) })
}

/** Days left in a trial (negative once it has ended). */
export function trialDaysLeft(t: Tenant, today = iso(new Date())) {
  if (t.status !== 'trial' || !t.trialEnds) return null
  return Math.round((Date.parse(t.trialEnds) - Date.parse(today)) / 86400000)
}
/** Can people sign in to this company? */
export function accessBlock(t: Tenant | undefined): string | null {
  if (!t) return 'This company does not exist.'
  if (t.status === 'suspended') return t.suspendedReason || 'This company is suspended.'
  const left = trialDaysLeft(t); if (left != null && left < 0) return 'The free trial has ended. Choose a plan to keep using PROfix.'
  return null
}
export const monthlyRevenue = (list: Tenant[]) => list.filter(t => t.status === 'active').reduce((n, t) => n + PLAN_PRICE[t.plan], 0)
