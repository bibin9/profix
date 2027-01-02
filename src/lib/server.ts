/* Server mode. When the page is served next to the PROfixs server (its /api answers), the screens read and write the
   company's PostgreSQL database through the API instead of keeping the books in this browser. The GitHub Pages demo
   has no /api, so it keeps running on the browser data exactly as before.
   Flow by flow, a screen's save calls the API and then reloads what changed. A screen not moved yet refuses to save
   in server mode (see store.act), so nothing is ever kept only in one browser. */
import { mapBom, mapWo, mapSco, type SBom, type SWo, type SSco } from './mfgMap'
import { deliverBody, pickBody, pickOf, type OutBatch, type StockBatch } from './batchPick'
import { noteSave } from './saves'
import type { Freeze } from './freeze'
import type { CustomField } from './customize'
import type { BranchOrders, SaleOrderId, BuyOrderId } from './docOrder'
import { lotQtys, partsOf, type Lot, type LotPart, type SavedLot } from './lots'
import { tellOtherTabs } from './dataRefresh'
import type { FollowUp, Outcome } from './outcomes'
import { KeptBooks, mergeNews, mergeRows, type BookChanges } from './keptBooks'
import { unpack, type Packed } from './unpack'
import { seesStockCostPerms, serverWithheldCost } from './costAccess'
import { pathRefused, permsCan } from './screens'
import type { ExpenseClaim, PDC, Data, Item, Party, Invoice, SalesOrder, Movement, MovementKind, DocType, AppUser, Role, Account, AccountType, PurchaseOrder, Bill, CompanyProfile, Transfer, TransferStatus, StockEntry, Quotation, QuoteStatus, SalesReturn, ManualJournal, Payment, Enquiry, Deal, DealStage, ListDef, ListValue, BankAccountRec, PurchaseReturn, LandedCost, CustomerPrice } from './types'
import type { PosTerminal, PosShift, PosSale } from './pos'
import { mapUses } from './deposits'
import type { SupplierAdvance } from './terms'
import type { CustomerAdvance, RecurringProfile, RecurKind, Frequency, RecurInput, BankRule, RuleDirection } from './books'
import type { FeedLine, Suggestion } from './cashai'
import type { StatementLine } from './bankformats'
import { emptyData } from './seed'
import { withFields, orApproval, procOf, type ApprovalView } from './process'
import type { Contra } from './counterparts'
import type { Amortization } from './trade'
import type { Asset, GoodsReceiptDoc, CostAdjustment, CatNode, CatAttr, Perms, PermAction, BuilderSpec, ReceivedLot } from './types'
import { PARTY_PROFILE_KEYS } from './types'
import type { JobOpening, Applicant } from './talent'
import type { Estimate } from './estimate'
import type { Contact, Campaign, Lead, Activity } from './crm'
import type { Ticket } from './tickets'
import type { LeadItem } from './crm'
import type { Alike, LeadRow } from './leadTools'
import type { BulkOutcome } from './selection'
import type { CrmSetup, CrmTeam, DealStageDef } from './stages'
import { DEFAULT_UNITS } from './units'
import type { JournalEntry, SourceKind } from './accounting'
import { currencyCode, round2 } from './util'

/** Built for the server (VITE_SERVER=1): the GitHub Pages demo build never sets it, so the demo is unchanged. */
export const SERVER = import.meta.env?.VITE_SERVER === '1'
/** The server build is the real product: words written for the offline demo ("demo scope", "illustrative", "the
 *  prototype") are left out there, so a prospect or an employee never reads the product as unfinished (usability audit
 *  9 Dec). The demo build keeps every word as it was. */
export const productWording = (s: string) => !SERVER ? s : s
  .replace(/ Accounting entries and VAT are illustrative demo scope\./g, '')
  .replace(/ \(demo scope\)/g, '').replace(/ \(illustrative\)/g, '')
  .replace(/, and see the illustrative finance posting\./g, ', and see the finance posting.')
  .replace(/^Demo scope: /, 'Note: ').replace(/the prototype /g, 'PROfixs ')
/** The VAT label on documents: the demo says it is a demo rate; the server build posts real VAT. */
export const VAT_LABEL = SERVER ? 'VAT 5%' : 'VAT 5% (demo)'

export class ApiError extends Error {
  status: number; code?: string
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code }
}

/** Requests asked for and answered so far, and how long each took: the loading screen shows the count, and the
 *  timings are kept in the browser (window.__profixLoad) so a slow sign-in can be traced to the list that held it up. */
/** One kind of record in a global search answer (GET /api/search). */
export interface SearchGroup { type: string; label: string; hits: { id: string; title: string; sub: string; date: string | null; ref: string | null }[] }
export const loadStats = { asked: 0, done: 0, timings: [] as { path: string; ms: number; kb: number }[] }
/** Changes on their way to the server, by what they send: a second press of Save while the first is still on its way
 *  waits for the first one's answer instead of sending the change again (financial review 9 Dec). */
const inFlight = new Map<string, Promise<unknown>>()
/** Save keys of changes sent whose answer was lost, by what they send. */
const unanswered = new Map<string, string>()
const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`)
/** Screen-level access (16 Dec): the signed-in role's screen list, or null for every screen its modules allow. */
let limitPerms: Perms | null = null
export function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  // a list of a screen the role may not open is not asked for: the server would refuse it, and the screens get it empty
  if (method === 'GET' && pathRefused(limitPerms, method, path)) return Promise.reject(new ApiError(403, 'Your role cannot open this screen.', 'forbidden'))
  if (method === 'GET') return send<T>(method, path, body)
  // BR-104 stage 3: a posting screen's Save, wrapped in asDraft, keeps the posting as a draft instead of sending it
  if (draftCapture && method === 'POST') { const c = draftCapture; draftCapture = null; return keepAsDraft(c, path, body).then(v => { noteSave(path); return v }) as Promise<T> }
  const sig = `${method} ${path} ${body === undefined ? '' : JSON.stringify(body)}`
  const running = inFlight.get(sig)
  if (running) return running as Promise<T>
  // one save key per change, kept for its retry: the server posts it once however often it arrives. A change whose answer
  // never came back (connection lost) keeps its key, so pressing Save again once the connection is back cannot post it
  // twice: the server answers with the first save if it got there (stream J draft protection)
  const key = unanswered.get(sig) ?? newKey()
  const p = send<T>(method, path, body, key).then(v => { unanswered.delete(sig); noteSave(path); return v }, e => {
    if (e instanceof ApiError && e.code !== 'in_progress') unanswered.delete(sig); else unanswered.set(sig, key)
    throw e
  }).finally(() => inFlight.delete(sig))
  inFlight.set(sig, p)
  return p
}
async function send<T>(method: string, path: string, body?: unknown, key?: string, keep?: (tables: string[] | null) => void): Promise<T> {
  const t0 = performance.now(); loadStats.asked++
  let text = ''
  let r: Response
  try {
    const headers: Record<string, string> = body === undefined ? {} : { 'content-type': 'application/json' }
    if (key) headers['idempotency-key'] = key
    if (keep) headers['x-books-keep'] = '1'
    const init: RequestInit = { method, credentials: 'same-origin', headers, body: body === undefined ? undefined : JSON.stringify(body) }
    try {
      r = await fetch('/api' + path, init)
    } catch (e) {
      // the connection dropped: a change is sent once more with the same key (if the first one was saved, the server
      // answers with it rather than saving it again)
      if (!key) throw e
      await new Promise(res => setTimeout(res, 800))
      r = await fetch('/api' + path, init)
    }
    // "Too many requests" (429) is refused before the server does anything, so the same request is safe to send again:
    // wait as the server asks and retry, instead of treating it as a lost session (audit 9 Dec: quick reloads signed people out)
    // A longer wait than that (sign-in paused for minutes) cannot be waited out here: its message shows at once.
    for (let tries = 0; r.status === 429 && tries < 4 && !(Number(r.headers.get('retry-after')) > 8); tries++) {
      const wait = Math.min(8, Number(r.headers.get('retry-after')) || 2) * 1000 + Math.random() * 500
      await new Promise(res => setTimeout(res, wait))
      r = await fetch('/api' + path, init)
    }
    text = await r.text()
  } finally {
    loadStats.done++
    if (method === 'GET' && loadStats.timings.length < 200) loadStats.timings.push({ path, ms: Math.round(performance.now() - t0), kb: Math.round(text.length / 1024) })
  }
  let j: unknown = undefined
  try { j = text ? JSON.parse(text) : undefined } catch { /* not JSON */ }
  if (!r.ok) {
    const e = j as { message?: string; code?: string; error?: string; issues?: { message: string }[] } | undefined
    // the server names the error in `error` (such as credit_limit); `code` is kept for older answers
    throw new ApiError(r.status, (e?.issues?.[0] ? friendlyIssue(e.issues[0] as ZIssue) : undefined) ?? e?.message ?? `The server answered ${r.status}.`, e?.code ?? e?.error)
  }
  keep?.(r.headers.get('x-books-tables')?.split(',') ?? null)
  tellOtherTabs(method, path, books.key)
  return j as T
}

type ZIssue = { message: string; code?: string; path?: (string | number)[]; minimum?: number; origin?: string }
/** Field names the server checks, as the screens call them. */
const FIELD_LABELS: Record<string, string> = { supplierInvoiceNo: 'supplier invoice number', supplierId: 'supplier', customerId: 'customer', bankAccount: 'bank or cash account',
  unitPrice: 'unit price', qty: 'quantity', sku: 'item', account: 'account', branchId: 'branch', wh: 'warehouse', date: 'date', amount: 'amount', name: 'name', code: 'code', lines: 'lines' }
/** A server validation message in plain words, naming the field (UAT review F11): never a schema message such as
 *  "Too small: expected string to have >=1 characters". The server's own wording is kept when it already says what to do. */
export function friendlyIssue(i: ZIssue): string {
  const raw = i.message ?? ''
  if (!/^(Too small|Too big|Invalid|Required|Expected|String must|Number must|Array must)/i.test(raw)) return raw
  const path = (i.path ?? []).filter(x => typeof x === 'string') as string[]
  const key = path[path.length - 1] ?? ''
  const label = FIELD_LABELS[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  const line = (i.path ?? []).find(x => typeof x === 'number')
  const where = path[0] === 'lines' && typeof line === 'number' ? ` on line ${line + 1}` : ''
  if (!label) return 'Some fields are missing or invalid.'
  if (key === 'lines' && (i.code === 'too_small' || /too small/i.test(raw))) return 'Add at least one line.'
  if (i.code === 'too_small' || /too small|required|expected string/i.test(raw)) return `Enter the ${label}${where}.`
  return `Check the ${label}${where}.`
}

/** True when the PROfixs server answers next to this page. */
export async function detectServer(): Promise<boolean> {
  try {
    const r = await fetch('/api/health', { credentials: 'same-origin' })
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return false
    const j = await r.json() as { ok?: boolean }
    return j.ok === true
  } catch { return false }
}

export interface Me { user: { id: string; name: string; email: string; username?: string | null; roleId: string; roleName?: string | null; roleDocsOnly?: boolean; crmScope?: 'all' | 'team' | 'own'; branches: 'all' | string[]; lastBranch?: string | null }; perms: Role['perms']; company: { id: string; name: string; base_currency: string }; mustChangePassword?: boolean; platformAdmin?: boolean }
/** One document's history (its audit trail and the documents linked to it), oldest first. */
export type HistoryKind = 'ticket' | 'sales_invoice' | 'sales_order' | 'quotation' | 'credit_note' | 'customer_receipt' | 'enquiry' | 'deal' | 'purchase_order' | 'purchase_bill'
  | 'supplier_payment' | 'purchase_return' | 'transfer' | 'adjustment' | 'journal' | 'contra' | 'pdc' | 'material_request' | 'rfq' | 'letter_of_credit' | 'payroll_run' | 'return_request' | 'goods_receipt' | 'posting_draft' | 'lead' | 'activity' | 'bom' | 'work_order' | 'subcontract_order'
export interface SHistory { at: string; action: string; entity: string; userName: string | null; roleName: string | null; before: unknown; after: unknown; fromDoc?: { kind: HistoryKind; id: string; docNo: string }; stamp?: true; dateOnly?: true }
export const historyOnServer = (kind: HistoryKind, id: string) => api<SHistory[]>('GET', `/history/${kind}/${encodeURIComponent(id)}`)
export const serverMe = () => api<Me>('GET', '/auth/me')
/** Set a new password (also clears the first sign-in change). */
export const serverChangePassword = (current: string, next: string) => api<{ ok: true }>('POST', '/auth/change-password', { current, next })
export const serverLogin = (email: string, password: string) => api<{ ok: true; mustChangePassword: boolean }>('POST', '/auth/login', { email, password })
export const serverLogout = () => api('POST', '/auth/logout', {})
/** Keep the branch this user is working in with their account, so their next sign-in starts there on any browser. */
export const serverSaveBranch = (branch: string) => api<{ ok: true }>('PUT', '/auth/branch', { branch })

const n = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? 0 : Number(v))
type Rows<T> = { total: number; rows: T[] }
/** A whole list that the server gives in pages. The first page says how many there are, and the others are asked for at once:
 *  one after another, 5,000 customers were eleven trips to the server before Home could show (25 Dec). */
const PAGE = 5000
async function all<T>(path: string, read: <R>(method: 'GET', path: string) => Promise<R> = api, page = 500): Promise<T[]> {
  const at = (off: number) => read<Rows<T> | T[]>('GET', `${path}${path.includes('?') ? '&' : '?'}limit=${page}&offset=${off}`)
  const first = await at(0)
  if (Array.isArray(first)) return first
  const rest = await Promise.all(Array.from({ length: Math.max(0, Math.ceil(first.total / page) - 1) }, (_, i) => at((i + 1) * page)))
  return rest.length ? [first, ...rest].flatMap(r => (Array.isArray(r) ? r : r.rows)) : first.rows
}
const safe = async <T>(p: Promise<T>, fallback: T): Promise<T> => { try { return await p } catch (e) { if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return fallback; throw e } }

interface SItem { variantOf?: string | null; moreBarcodes?: { uom: string; barcode: string }[] | null; unapproved?: boolean; ledgers?: import('./itemLedgers').ItemLedgers | null; hasVariants?: boolean; pictureId?: string | null; familyPictureId?: string | null; catId?: string | null; spec?: Record<string, string> | null; paper?: import('./paper').PaperSpec | null; costCentre?: string | null; attrs?: Record<string, string> | null; oldCode?: string | null; partNumber?: string; description?: string; shelfLifeDays?: number; serialTracked?: boolean; serialPrefix?: string; buyUom?: string | null; sellUom?: string | null; bin?: string; color?: string; finish?: string; size?: string; hasExpiry?: boolean
  units?: { uom: string; factor: string | number; barcode: string | null; price: string | number | null }[]; sku: string; name: string; barcode: string | null; uom: string; category: string; group: string; stdCost: string | null; salePrice: string; minPrice: string; reorderLevel: string; hsCode: string | null; origin: string | null; batchTracked: boolean; active: boolean; kind: string; taxCode?: string | null; brand?: string; division?: string; department?: string; itemType?: string }
type SFreeze = Omit<Freeze, 'late'> & { late?: { days: number; count: number; amount: string; docNo: string } }
interface SParty extends Partial<Record<typeof PARTY_PROFILE_KEYS[number], string>> { department?: string; freezeDays?: number | null; onStop?: boolean; freeze?: SFreeze | null; unapproved?: boolean; mergedInto?: string | null; mergedOn?: string | null; priceListId?: string | null; defaultDiscount?: string | null; customerGroupId?: string | null; paymentTermsId?: string | null; salesmanId?: string | null; costCentre?: string | null; attrs?: Record<string, string> | null; address?: string; address2?: string; state?: string; poBox?: string; postalCode?: string; id: string; code: string; name: string; contact: string; phone: string; email: string; city: string; trn: string | null; creditDays: number; creditLimit: string; vatTreatment: 'standard' | 'zero' | 'overseas'; currency: string; allowedCurrencies?: string[]; stage: string | null; country: string; counterpartId: string | null; active: boolean; category?: string; customerType?: string; slab?: string; area?: string; bankName?: string; bankAccountName?: string; bankAccountNo?: string; iban?: string; swift?: string }
interface SBranch { id: string; code: string; name: string; city: string; active: boolean; warehouses: { id: string; code: string; name: string; branchId: string; active: boolean; subcontractor?: string }[] }
interface SCostAdj { id: string; date: string; sku: string; amount: string; qty?: string; afterMoveId: string; sourceType: CostAdjustment['source']; docNo: string }
interface SMove { id: string; date: string; sku: string; wh: string; kind: string; qtyIn: string; qtyOut: string; unitCost: string; docType: string; docId: string; docNo: string; batchNo: string | null }
interface SInvList { id: string; docNo: string; date: string; dueDate: string; customerId: string; total: string; paid: string; credited: string; opening: boolean; delivered?: boolean; payFirst?: boolean }
interface SReportInv { termsId?: string | null; currency?: string | null; fxRate?: string | null; id: string; docNo: string; date: string; dueDate: string; customerId: string; branchId: string; soId: string | null; subtotal: string; vat: string; total: string; paid: string; credited: string; opening: boolean; saleType: 'cash' | 'credit'; salesmanId: string | null; lines: { sku: string; qty: string; unitPrice: string; discount: string; net?: string; vat?: string; docDiscount?: string | null; soId?: string | null; uom?: string | null; uomFactor?: string; uomMix?: boolean; description?: string }[]; roundOff?: string; deliveries?: { id: string; docNo: string }[] }
interface SSalesman { id: string; name: string; email: string; roleId: string; code: string; area: string; branchId: string | null; phone: string; target: string; active: boolean; profile: boolean; sold: boolean; empId: string | null; empName: string | null; kind: string | null; agent?: boolean; costCentre?: string | null }
interface SEnquiry extends SOwn { id: string; docNo: string; date: string; customerId: string; source: string; subject: string; owner: string; wh: string | null; status: 'Draft' | 'Open' | 'Quoted' | 'Lost'; quoteId: string | null; lostReason: string | null; campaignId?: string | null; lines: { sku: string; qty: string; unitPrice: string; uom?: string | null; uomFactor?: string; uomMix?: boolean; description?: string }[] }
interface SDeal extends SOwn { id: string; docNo: string; title: string; customerId: string; owner: string; stage: DealStage; created: string; expectedClose: string; wh: string | null; amount: string | null; source: string; lostReason: string | null; nextStep: string; soId: string | null; quoteId: string | null; currency: string | null; fxRate: string | null; competitor: string; contactId: string | null; members: string[]; version: number; lastTouch: string; lines: { sku: string; qty: string; unitPrice: string; uom?: string | null; uomFactor?: string; uomMix?: boolean; description?: string }[]; history: { date: string; stage: DealStage }[] }
interface SReceipt { reversed?: boolean; advance?: string | null; currency?: string | null; fxRate?: string | null; fxAmount?: string | null; fxDiff?: string | null; id: string; docNo: string; date: string; customerId: string; bankAccount: string; amount: string; reference: string; payMethod?: SalePayment['method'] | null; branchId?: string | null; allocations: { invoiceId: string; amount: string }[] }
interface SSupPay { reversed?: boolean; currency?: string | null; fxRate?: string | null; fxAmount?: string | null; fxDiff?: string | null; id: string; docNo: string; date: string; supplierId: string; bankAccount: string; amount: string; reference: string; allocations: { billId: string; amount: string }[] }
interface SInv extends SInvList { currency?: string | null; fxRate?: string | null; fxTotal?: string | null; branchId: string; subtotal: string; vat: string; soId: string | null; salesmanId: string | null; roundOff?: string; lines: { sku: string; qty: string; unitPrice: string; discount: string; docDiscount?: string | null; net?: string; vat?: string; uom?: string | null; uomFactor?: string; uomMix?: boolean; description?: string }[]; deliveries?: { id: string; docNo: string }[] }
interface SSO { costCentre?: string | null; subtotal?: string; vat?: string; total?: string; roundOff?: string; roundOffLeft?: string; saleOrder?: SaleOrderId[]; creditHeld?: boolean; customerRef?: string; salesmanId?: string | null; salesmanSet?: boolean; approval?: ApprovalView; currency?: string | null; fxRate?: string | null; id: string; docNo: string; date: string; customerId: string; wh: string; status: string; actions?: string[]; lines?: { costCentre?: string | null; uom?: string | null; uomFactor?: string; uomMix?: boolean; description?: string; lineNo?: number; sku: string; qty: string; unitPrice: string; discount?: string; docDiscount?: string | null; net?: string; vat?: string; invoiced?: string; taxCode?: string; kind?: string; reserved?: string; delivered?: string; toDeliver?: string; toInvoice?: string; toInvoiceAhead?: string; onInvoice?: string; backOrdered?: string; boSourceType?: 'po' | 'transfer' | null; boSourceId?: string | null; boSourceNo?: string | null; boExpected?: string | null; /** 27 Dec: the batches chosen for it, and what of them is still to go out */ batchChoice?: SBatchQty[] | null; batchLeft?: SBatchQty[] | null }[]
  deliveries?: { id: string; docNo: string; date: string; invoiceId: string | null; lines: { sku: string; qty: string }[] }[] }
interface SPO { costCentre?: string | null; buyOrder?: BuyOrderId[]; approval?: ApprovalView; actions?: string[]; currency?: string | null; fxRate?: string | null; id: string; docNo: string; date: string; expectedDate?: string; supplierId: string; wh: string; status: string; createdBy?: string | null; lines?: { costCentre?: string | null; lineNo: number; sku: string; qty: string; unitPrice: string; received: string; billed: string; toBill: string; taxCode?: string
    discountPct?: string | null; lineDiscount?: string; docDiscount?: string; netUnit?: string; net?: string; uom?: string | null; uomFactor?: string; uomMix?: boolean; description?: string; transitQty?: string; transitValue?: string }[]
  subtotal?: string; vat?: string; total?: string; docDiscount?: string; roundOff?: string; roundOffLeft?: string; supplierRef?: string; notes?: string
  grns?: { id: string; docNo: string; date: string; wh: string; deliveryNote: string; lines: { sku: string; qty: string }[] }[] }
interface SPdc { id: string; no: string; direction: 'in' | 'out'; partyId: string; chequeNo: string; bankName: string | null; chequeDate: string; receivedOn: string; amount: string; bankAccount: string; branchId: string; status: string
  depositedOn: string | null; clearedOn: string | null; bouncedOn: string | null; cancelledOn: string | null; reason: string | null; allocations: { docId: string; amount: string }[]; history: { date: string; status: string; by: string | null; note: string | null }[] }
interface SFiledVat { id: string; no: string; period: string; label: string; from: string; to: string; filedOn: string; by: string | null; outVat: string; inVat: string; payable: string; journalId: string | null; paidOn: string | null; paymentJournalId: string | null }
interface SBankRec { account: string; statementDate: string; statementBalance: string; version: number; cleared: string[] }
interface SBill { skus?: string[] | null; costCentre?: string | null; source?: Bill['source'] | null; receiptNo?: string | null; poIds?: string[] | null; landedFor?: string | null; termsId?: string | null; poId?: string | null; opening?: boolean; branchId?: string; currency?: string | null; fxRate?: string | null; fxTotal?: string | null; id: string; docNo: string; date: string; dueDate: string; supplierInvoiceNo: string; supplierId: string; subtotal: string; vat: string; total: string; paid: string; docDiscount?: string; roundOff?: string }

const KIND: Record<string, MovementKind> = { opening: 'OPENING', receipt: 'RECEIPT', issue: 'ISSUE', return_in: 'RETURN_IN', return_out: 'RETURN_OUT', adjust_in: 'ADJUST_IN', adjust_out: 'ADJUST_OUT', transfer_out: 'TRANSFER_OUT', transfer_in: 'TRANSFER_IN' }
const DOC: Record<string, DocType> = { OPN: 'OPEN', GRN: 'PO', PO: 'PO', BILL: 'PO', DN: 'SO', INV: 'SO', SO: 'SO', TRF: 'TRF', ADJ: 'STE', CN: 'SRN', PRN: 'PRN', WO: 'WO', SCO: 'SCO' }
const PO_STATUS: Record<string, PurchaseOrder['status']> = { draft: 'Awaiting approval', open: 'Open', partly_received: 'Partially Received', received: 'Received', closed: 'Received' }
const SO_STATUS: Record<string, SalesOrder['status']> = { draft: 'On credit hold', confirmed: 'Confirmed', partly_invoiced: 'Partly delivered', invoiced: 'Delivered', closed: 'Delivered', cancelled: 'Cancelled' }
/** An invoiced order's delivery state from what actually went out: nothing out yet stays Confirmed (its stock is still
 *  reserved), part out is Partly delivered, all out is Delivered. */
export function soDeliveryStatus(so: Pick<SalesOrder, 'status' | 'serverFlow' | 'serverDeliveries'>, goodsToFollow: boolean): SalesOrder['status'] {
  // a closed order gave up what was not delivered, so only an order that can still deliver counts what is left
  const left = goodsToFollow || (!!so.serverFlow?.actions.includes('deliver') && so.serverFlow.lines.some(l => l.kind === 'stock' && l.toDeliver > 0.0001))
  if (!left) return so.status
  return so.serverDeliveries?.length ? 'Partly delivered' : 'Confirmed'
}

export const mapItem = (i: SItem): Item => ({ sku: i.sku, name: i.name, barcode: i.barcode ?? '', uom: i.uom, category: i.category, group: i.group, cost: n(i.stdCost), price: n(i.salePrice), reorderLevel: n(i.reorderLevel), ...(i.stdCost === null ? { costHidden: true } : {}), ...(i.unapproved ? { unapproved: true } : {}), ...(i.hasVariants ? { hasVariants: true } : {}),
  ...(n(i.minPrice) > 0 ? { minPrice: n(i.minPrice) } : {}), ...(i.taxCode ? { taxCode: i.taxCode } : {}), ...(i.hsCode ? { hsCode: i.hsCode } : {}), ...(i.origin ? { origin: i.origin } : {}), ...(i.batchTracked ? { batchTracked: true } : {}),
  ...(i.brand ? { brand: i.brand } : {}), ...(i.division ? { division: i.division } : {}), ...(i.department ? { department: i.department } : {}), ...(i.itemType ? { itemType: i.itemType } : {}),
  ...(i.oldCode ? { oldCode: i.oldCode } : {}), ...(i.partNumber ? { partNumber: i.partNumber } : {}), ...(i.description ? { description: i.description } : {}), ...(i.hasExpiry ? { hasExpiry: true } : {}),
  ...(i.shelfLifeDays ? { shelfLifeDays: i.shelfLifeDays } : {}), ...(i.serialTracked ? { serialTracked: true } : {}), ...(i.serialPrefix ? { serialPrefix: i.serialPrefix } : {}),
  ...(i.buyUom ? { buyUom: i.buyUom } : {}), ...(i.sellUom ? { sellUom: i.sellUom } : {}), ...(i.bin ? { bin: i.bin } : {}),
  ...(i.color ? { color: i.color } : {}), ...(i.finish ? { finish: i.finish } : {}), ...(i.size ? { size: i.size } : {}),
  ...(i.costCentre ? { costCentre: i.costCentre } : {}), ...(i.attrs && Object.keys(i.attrs).length ? { fields: i.attrs } : {}),
  ...(i.kind === 'service' || i.kind === 'nonstock' ? { kind: i.kind } : {}), ...(i.ledgers && Object.keys(i.ledgers).length ? { ledgers: i.ledgers } : {}), ...(i.paper ? { paper: i.paper } : {}),
  ...(i.catId ? { catId: i.catId } : {}), ...(i.spec && Object.keys(i.spec).length ? { spec: i.spec } : {}),
  ...(i.moreBarcodes?.length ? { moreBarcodes: i.moreBarcodes } : {}),
  ...(i.variantOf ? { familySku: i.variantOf } : {}),
  // BR-59: the item's own picture, and its family's (shown when a variant has none of its own)
  ...(i.pictureId ? { pictureId: i.pictureId } : {}), ...(i.familyPictureId ? { familyPictureId: i.familyPictureId } : {}),
  ...(i.units?.length ? { uoms: i.units.map(u => ({ uom: u.uom, factor: n(u.factor), ...(u.barcode ? { barcode: u.barcode } : {}), ...(u.price != null ? { price: n(u.price) } : {}) })) } : {}) })
const mapFreeze = (f: SFreeze): Freeze => ({ ...f, late: f.late && { ...f.late, amount: n(f.late.amount) } })
export const mapParty = (p: SParty): Party => ({ id: p.id, code: p.code, name: p.name, contact: p.contact, phone: p.phone, email: p.email, city: p.city, trn: p.trn ?? '', creditDays: p.creditDays, ...(p.unapproved ? { unapproved: true } : {}), ...(p.mergedInto ? { mergedInto: p.mergedInto, ...(p.mergedOn ? { mergedOn: p.mergedOn } : {}) } : {}),
  ...(p.freezeDays != null ? { freezeDays: p.freezeDays } : {}), ...(p.onStop ? { onStop: true } : {}), ...(p.freeze ? { freeze: mapFreeze(p.freeze) } : {}),
  ...(n(p.creditLimit) > 0 ? { creditLimit: n(p.creditLimit) } : {}), vatTreatment: p.vatTreatment, ...(p.country ? { country: p.country } : {}), ...(p.currency && p.currency !== currencyCode() ? { currency: p.currency } : {}), ...(p.allowedCurrencies?.length ? { allowedCurrencies: p.allowedCurrencies } : {}),
  ...(p.stage ? { stage: p.stage as Party['stage'] } : {}), ...(p.counterpartId ? { counterpartId: p.counterpartId } : {}),
  ...(p.category ? { category: p.category } : {}), ...(p.customerType ? { customerType: p.customerType } : {}), ...(p.slab ? { slab: p.slab } : {}), ...(p.department ? { department: p.department } : {}), ...(p.area ? { area: p.area } : {}),
  ...(p.address ? { address: p.address } : {}), ...(p.address2 ? { address2: p.address2 } : {}), ...(p.state ? { state: p.state } : {}), ...(p.poBox ? { poBox: p.poBox } : {}), ...(p.postalCode ? { postalCode: p.postalCode } : {}),
  ...(p.costCentre ? { costCentre: p.costCentre } : {}), ...(p.attrs && Object.keys(p.attrs).length ? { fields: p.attrs } : {}), ...(p.salesmanId ? { salesmanId: p.salesmanId } : {}),
  ...(p.priceListId ? { priceListId: p.priceListId } : {}), ...(p.paymentTermsId ? { paymentTermsId: p.paymentTermsId } : {}),
  ...(n(p.defaultDiscount ?? 0) > 0 ? { defaultDiscount: n(p.defaultDiscount) } : {}), ...(p.customerGroupId ? { customerGroupId: p.customerGroupId } : {}),
  ...Object.fromEntries((['bankName', 'bankAccountName', 'bankAccountNo', 'iban', 'swift'] as const).filter(k => p[k]).map(k => [k, p[k]])),
  // BRD BR-02/03/10: a company is the default, so only an individual says so
  ...Object.fromEntries(PARTY_PROFILE_KEYS.filter(k => p[k] && !(k === 'partyType' && p[k] === 'company')).map(k => [k, p[k]])) })

/** Worked out by the form where the record has none. */
const FORM_OWN = ['phoneCode', 'vatStatus', 'country', 'state']
/** What was entered for a record and not approved, over the form's own values. What this role is never shown (cost, bank) stays as the form has it. */
const over = <T extends object>(form: T, was: object, mine: string[]): T => {
  const out = { ...form } as Record<string, unknown>, x = was as Record<string, unknown>
  for (const k of new Set([...Object.keys(out), ...Object.keys(x)])) if (!mine.includes(k) && !(x[k] === undefined && FORM_OWN.includes(k))) out[k] = x[k]
  return out as T
}
export const keptItem = (form: Item, row: Record<string, unknown>): Item => over(form, mapItem(row as unknown as SItem), ['sku', 'reserved', 'unapproved', 'inactive', 'pictureId', 'familyPictureId', ...('stdCost' in row ? [] : ['cost', 'costHidden'])])
export const keptParty = <T extends Omit<Party, 'id' | 'code'>>(form: T, row: Record<string, unknown>): T => over(form, mapParty(row as unknown as SParty), ['id', 'code', 'counterpartId', 'unapproved', 'onStop', 'freeze', ...(['bankName', 'bankAccountName', 'bankAccountNo', 'iban', 'swift'].filter(k => !(k in row)))])
/** UAT 14 Dec: how a saved line was entered, as the screens keep it: mixed units, or a pack bigger than the stock unit; nothing for the stock unit. */
export const unitIn = (l: { uom?: string | null; uomFactor?: string | number | null; uomMix?: boolean | null; description?: string | null }) =>
  ({ ...(l.uomMix ? { mix: true } : l.uom && n(l.uomFactor ?? 1) !== 1 ? { uom: l.uom } : {}), ...descIn(l) })
/** 25 Dec (client): the line's own item description as the screens keep it, and as it is sent. None: the item master's is shown. */
const descIn = (l: { description?: string | null }) => (l.description ? { desc: l.description } : {})
const descBody = (l: { desc?: string }) => (l.desc?.trim() ? { description: l.desc.trim() } : {})
/** BR-38/BR-42 (server): a purchase order line's unit and discount, only when it has one, so an order without either maps as before. */
function poLineExtra(l: NonNullable<SPO['lines']>[number]) {
  const disc = n(l.lineDiscount ?? 0) + n(l.docDiscount ?? 0)
  return { ...unitIn(l), ...(n(l.transitQty ?? 0) > 0 ? { transitQty: n(l.transitQty), transitValue: n(l.transitValue ?? 0) } : {}),
    ...(disc > 0 ? { ...(n(l.discountPct ?? 0) > 0 ? { discPct: n(l.discountPct) } : {}), lineDiscount: n(l.lineDiscount ?? 0), docShare: n(l.docDiscount ?? 0), netUnit: n(l.netUnit ?? l.unitPrice), net: n(l.net ?? 0) } : {}) }
}
/** The round-off typed on a document (26 Dec), part of its total, and on an order what of it no invoice or bill has taken yet. */
const roundIn = (x: { roundOff?: string; roundOffLeft?: string }) => ({ ...(n(x.roundOff ?? 0) ? { roundOff: n(x.roundOff) } : {}), ...(n(x.roundOffLeft ?? 0) ? { roundOffLeft: n(x.roundOffLeft) } : {}) })
/** The discount on the whole document: the sum of its lines' shares. */
const docDiscIn = (ls: { docDiscount?: string | null }[]) => Math.round(ls.reduce((t, l) => t + n(l.docDiscount ?? 0), 0) * 100) / 100
/** The order's own amounts and references (server), for its panel and its printed copy. */
function poExtra(p: SPO) {
  return { ...(p.subtotal !== undefined ? { amounts: { net: n(p.subtotal), vat: n(p.vat ?? 0), total: n(p.total ?? 0) } } : {}), ...(n(p.docDiscount ?? 0) > 0 ? { docDiscount: n(p.docDiscount) } : {}), ...roundIn(p),
    ...(p.supplierRef ? { supplierRef: p.supplierRef } : {}), ...(p.notes ? { notes: p.notes } : {}) }
}
/** The batches a posted document's line moved (28 Dec). */
const lotsIn = (l: { batches?: SavedLot[] | null }) => (l.batches?.length ? { batches: l.batches } : {})
/** The batches of a line, where the seller chose them (27 Dec). */
type SBatchQty = { batchNo: string; qty: string; expiryDate?: string | null }
const batchesIn = (b: SBatchQty[] | null | undefined) => { const batches = pickOf(b); return batches ? { batches } : {} }
/** 29 Dec: the cost centre chosen for the whole document. */
const ccIn = (x: { costCentre?: string | null }) => (x.costCentre ? { costCentre: x.costCentre } : {})
/** A line's own one: left out when the form has none, null when one was taken off. */
const lineCc = (l: { cc?: string }) => (l.cc !== undefined ? { costCentre: l.cc || null } : {})
const ccBody = (cc?: string) => (cc !== undefined ? { costCentre: cc || null } : {})
/** A sales order as the screens keep it. */
const mapSO = (s: SSO, wh0: string): SalesOrder => ({ id: s.id, no: s.docNo, date: s.date, customerId: s.customerId, wh: s.wh ?? wh0, status: s.status === 'draft' && s.approval ? (s.approval.status === 'pending' ? 'Awaiting approval' : 'Draft') : s.status === 'draft' && s.creditHeld === false ? 'Draft' : SO_STATUS[s.status] ?? 'Confirmed', ...procOf(s), ...(s.subtotal != null && s.total != null ? { amounts: { net: n(s.subtotal), vat: n(s.vat ?? 0), total: n(s.total) } } : {}), ...roundIn(s), ...ccIn(s), ...(docDiscIn(s.lines ?? []) ? { discount: docDiscIn(s.lines ?? []) } : {}), lines: (s.lines ?? []).map(l => ({ sku: l.sku, qty: n(l.qty), ...netLine({ ...l, discount: l.discount ?? '0' }), ...(l.lineNo ? { lineNo: l.lineNo } : {}), ...(l.net != null ? { lineNet: n(l.net) } : {}), ...lineTotals(l), ...(l.costCentre ? { cc: l.costCentre } : {}), ...(l.taxCode ? { tax: l.taxCode } : {}), ...soLineBackOrder(l), ...unitIn(l), ...batchesIn(l.batchChoice) })), ...fxOf(s),
    // round 8: the salesman saved on the order (none: Not tagged)
    ...(s.salesmanId ? { salesmanId: s.salesmanId } : {}),
    // client feedback 16 Dec (5b): the customer's LPO number
    ...(s.customerRef ? { customerRef: s.customerRef } : {}),
    ...(s.actions && s.lines?.length ? { serverFlow: { actions: s.actions, lines: s.lines.map(l => ({ lineNo: l.lineNo ?? 0, sku: l.sku, kind: l.kind ?? 'stock', delivered: n(l.delivered), toDeliver: n(l.toDeliver), toInvoice: n(l.toInvoice) + n(l.toInvoiceAhead), ...(l.invoiced != null ? { invoiced: n(l.invoiced) } : {}), ...(n(l.toInvoiceAhead) > 0 ? { ahead: n(l.toInvoiceAhead) } : {}), ...(n(l.onInvoice) > 0 ? { onInvoice: n(l.onInvoice) } : {}), ...batchesIn(l.batchLeft) })) } } : {}),
    ...(s.saleOrder ? { saleOrder: s.saleOrder } : {}), ...(s.status === 'closed' ? { closedShort: true as const } : {}),
    ...(s.deliveries?.length ? { serverDeliveries: s.deliveries.map(x => ({ invoiceId: x.invoiceId ?? '', event: { id: x.id, no: x.docNo, date: String(x.date).slice(0, 10), wh: s.wh ?? wh0, lines: x.lines.map(l => ({ sku: l.sku, qty: n(l.qty) })) } })) } : {}) })
/** A purchase order as the screens keep it. */
const mapPO = (p: SPO, wh0: string): PurchaseOrder => ({ id: p.id, no: p.docNo, date: p.date, expected: p.expectedDate ?? p.date, supplierId: p.supplierId, wh: p.wh ?? wh0, status: PO_STATUS[p.status] ?? 'Open', ...procOf(p), lines: (p.lines ?? []).map(l => ({ sku: l.sku, qty: n(l.qty), cost: n(l.unitPrice), received: n(l.received), ...(l.billed != null ? { billed: n(l.billed), toBill: n(l.toBill ?? 0) } : {}), ...(l.taxCode ? { tax: l.taxCode } : {}), ...(l.costCentre ? { cc: l.costCentre } : {}), ...poLineExtra(l) })), receipts: poReceipts(p), note: '', ...fxOf(p), ...ccIn(p), ...poExtra(p), ...(p.buyOrder ? { buyOrder: p.buyOrder } : {}),
    ...(p.createdBy ? { createdBy: p.createdBy } : {}), ...(p.status === 'cancelled' ? { cancelled: true as const } : {}), ...(p.status === 'closed' ? { closedShort: true as const } : {}), ...(p.status === 'draft' && p.approval?.status !== 'pending' ? { draft: true as const } : {}),
    ...(p.grns?.length ? { grns: p.grns.map(g => ({ id: g.id, no: g.docNo, date: String(g.date).slice(0, 10), wh: g.wh, deliveryNote: g.deliveryNote, lines: g.lines.map(l => ({ sku: l.sku, qty: n(l.qty) })) })) } : {}) })
/** What has come in on a purchase order, as the screens expect it: one receipt already billed and one still to bill. */
function poReceipts(p: SPO) {
  const ls = p.lines ?? [], out: { id: string; no: string; date: string; lines: { sku: string; qty: number }[]; wh: string; billed?: boolean }[] = []
  // goods billed before they came (Goods in Transit) are not received yet
  const billed = ls.map(l => ({ sku: l.sku, qty: Math.round((n(l.billed) - n(l.transitQty ?? 0)) * 1e4) / 1e4 })).filter(l => l.qty > 0), toBill = ls.filter(l => n(l.toBill) > 0).map(l => ({ sku: l.sku, qty: n(l.toBill) }))
  if (billed.length) out.push({ id: `${p.id}-billed`, no: `${p.docNo} received`, date: p.date, lines: billed, wh: p.wh, billed: true })
  if (toBill.length) out.push({ id: `${p.id}-tobill`, no: `${p.docNo} received`, date: p.date, lines: toBill, wh: p.wh })
  return out
}

/** The company row on the server: profile, letterhead and its group. */
export type CompanyFeatures = Required<Pick<CompanyProfile, 'industries' | 'hiddenPages' | 'hiddenModules' | 'edition'>>
export interface SCompany { noStockAt?: string[]; controls?: import('./trade').TradeControls; id: string; name: string; legalName: string; trn: string; address: string; phone: string; email: string; logoUrl: string; baseCurrency: string; baseCurrencyLocked?: boolean; groupId: string; docOrders?: BranchOrders; version: number; valuation: 'average' | 'fifo'; valuationFrom: string | null; features?: (CompanyFeatures & { theme?: string; brandColor?: string; partyPickOnly?: boolean; planningDays?: number }) | null; printBank?: string; printNotes?: string; signatureUrl?: string; docFooter?: string; itemPicturesInReports?: boolean }

/** Save the company profile and logo (the Owner). */
export async function saveCompanyOnServer(c: Pick<CompanyProfile, 'name' | 'legalName' | 'trn' | 'address' | 'phone' | 'email' | 'logo'> & Partial<Pick<CompanyProfile, 'printBank' | 'printNotes' | 'signature' | 'docFooter'>>) {
  const cur = await api<SCompany>('GET', '/company')
  const r = await api<SCompany>('PUT', '/company', { version: cur.version, name: c.name, legalName: c.legalName ?? '', trn: c.trn ?? '', address: c.address ?? '', phone: c.phone ?? '', email: c.email ?? '', logoUrl: c.logo ?? '',
    printBank: c.printBank ?? '', printNotes: c.printNotes ?? '', signatureUrl: c.signature ?? '', docFooter: c.docFooter ?? '' })
  return r
}
/** Change the stock valuation method (the Owner). Once stock has moved, only from 1 January of a year with no movements yet. */
/** Change the base currency (the Owner); refused once anything has been posted. */
export const setBaseCurrencyOnServer = (currency: string) => api<SCompany>('PUT', '/company/base-currency', { currency })
export const setValuationOnServer = (method: 'average' | 'fifo', from?: string) => api<SCompany>('PUT', '/company/valuation', { method, ...(from ? { from } : {}) })
export interface SGroupCompany { id: string; name: string; logoUrl: string; active: boolean; createdAt: string; current: boolean }
/** The companies in this group. */
export const groupCompaniesOnServer = () => api<SGroupCompany[]>('GET', '/companies')
/** An Owner adds a sister company: with its own first Owner (who signs in with their own email), or, with no
 *  owner given, owned by the Owner adding it, who then switches to it with the same sign-in. */
export const createCompanyOnServer = (b: { name: string; trn?: string; baseCurrency?: string; owner?: { name: string; email: string; password: string }; branch?: { code: string; name: string; city: string } }) =>
  api<{ id: string; groupId: string; ownerEmail: string; sameSignIn?: boolean; baseCurrency?: string }>('POST', '/companies', b)
/** The group's companies this person may open with their one sign-in. */
export const myCompaniesOnServer = () => api<NonNullable<Data['myCompanies']>>('GET', '/auth/companies')
/** Open another company of the group; the session moves there. */
export const switchCompanyOnServer = (companyId: string) => api<{ ok: true; companyId: string }>('POST', '/auth/switch', { companyId })
export interface SGroupRow { id: string; name: string; logoUrl: string; role: string; current: boolean; receivable: string; payable: string; cash: string; stock: string; monthIncome: string; monthProfit: string }
/** The group at a glance, over the companies this person may see with finance rights. */
export const groupSummaryOnServer = () => api<{ month: string; companies: SGroupRow[]; total: Record<'receivable' | 'payable' | 'cash' | 'stock' | 'monthIncome' | 'monthProfit', string>; hidden: number }>('GET', '/group/summary')

/* ---------------- the ledger and stock moves, refreshed by what is new ----------------
 * Journals and stock moves never change once posted (the database refuses any update or delete), so after a save the
 * screens ask only for those posted since the last read and add them to what they hold (speed review 9 Dec: the whole
 * ledger and every stock move came down again after each save, 4.3 MB compressed for a year of a mid-size trader).
 * The server sends the count of all of them too: when the count does not match (anything missed or out of scope), the
 * full list is read again, so the screens always hold exactly what a full read would give, in the same order. */
const books: { key: string; gl?: { rows: JournalEntry[]; asOf: string }; moves?: HeldMoves; items?: HeldItems } = { key: '' }
/** Forget what was read (sign-out); a different company, user, role or branch access starts afresh by itself. */
/** The company and person the books on screen belong to (dataRefresh: a tab takes news only of the same books). */
export const booksOf = () => books.key
export function forgetBooks() { booksRun++; olderIds.clear(); books.key = ''; books.gl = undefined; books.moves = undefined; books.items = undefined; kept.forget() }

/** Counts each time the books are forgotten: a list still on its way for the person before is then thrown away, never kept for the next one. */
let booksRun = 0
async function readOf<T>(run: number, path: string, keep: (tables: string[] | null) => void): Promise<T> {
  const left = () => { if (run !== booksRun) throw new ApiError(0, 'These books were closed.', 'books_closed') }
  left()
  const v = await send<T>('GET', path, undefined, undefined, keep)
  left()
  return v
}

/* The lists kept between reads (keptBooks.ts): each is read again only when a table it was made from changed. */
const kept = new KeptBooks()
/** Ask what changed since the lists kept were read. An older server, or no answer: nothing is kept and all is read, as before. */
export const booksChanged = (): Promise<BookChanges | null> => {
  const since = kept.since()
  return send<BookChanges>('GET', `/books/changes${since ? `?since=${since}` : ''}`).catch(() => null)
}
type Read = <T>(method: 'GET', path: string) => Promise<T>
/** Reads a list, or gives the one kept when nothing it was made from changed. */
const keptRead = (c: BookChanges | null, asked?: AskedFor, run = booksRun): Read => async <T,>(method: 'GET', path: string) => {
  if (pathRefused(limitPerms, method, path)) throw new ApiError(403, 'Your role cannot open this screen.', 'forbidden')
  const had = kept.look<T>(path, c)
  if (had?.stands) return had.kept.value
  const read = async () => {
    let tables: string[] | null = null
    const v = await readOf<T>(run, path, t => { tables = t })
    kept.keep(path, v, tables, c)
    return v
  }
  if (!asked) return read()
  let p = asked.get(path) as Promise<T> | undefined
  if (!p) { p = read(); asked.set(path, p) }
  return p
}
/** The lists asked for while the books open: the small ones and the whole books are read side by side, each list once. */
export type AskedFor = Map<string, Promise<unknown>>
/** A list with its own way of reading only what is new (the ledger, stock moves, items): asked only when something it is made from changed. */
async function keptAs<T>(name: string, c: BookChanges | null, read: (get: Read) => Promise<T>): Promise<T> {
  const had = kept.look<T>(name, c)
  if (had?.stands) return had.kept.value
  const tables = new Set<string>()
  let known = true
  const run = booksRun
  const v = await read((_method, path) => readOf(run, path, t => { if (t) for (const x of t) tables.add(x); else known = false }))
  kept.keep(name, v, known ? [...tables] : null, c)
  return v
}
/** What the screens use, made from a list as read: made again only when that list was read again, as the items are. */
const madeOf = new WeakMap<object, { from: unknown[]; out: unknown }>()
function made<T>(from: [object, ...unknown[]], make: () => T): T {
  const was = madeOf.get(from[0])
  if (was && was.from.length === from.length && was.from.every((x, i) => x === from[i])) return was.out as T
  const out = make()
  madeOf.set(from[0], { from, out })
  return out
}
/** Documents older than the newest 500 of their list, asked for by opening them (from a search, a report or a link). They stay with
 *  the books until the person signs out or changes company; the latest 50 of each list. */
export type OlderKind = 'so' | 'po' | 'quote' | 'transfer' | 'grn' | 'ste' | 'srn'
const olderIds = new Map<OlderKind, string[]>()
export function askOlder(kind: OlderKind, id: string) { olderIds.set(kind, [...(olderIds.get(kind) ?? []).filter(x => x !== id), id].slice(-50)) }
/** The newest documents of a list, and the older ones that were opened. */
async function withOlder<T extends { id: string }>(kind: OlderKind, path: string, get: Read): Promise<T[]> {
  const ids = olderIds.get(kind)
  if (!ids?.length) return get<T[]>('GET', path)
  const [newest, older] = await Promise.all([get<T[]>('GET', path), get<T[]>('GET', `${path}${path.includes('?') ? '&' : '?'}ids=${ids.map(encodeURIComponent).join(',')}`)])
  const held = new Set(newest.map(x => x.id))
  return [...newest, ...older.filter(x => !held.has(x.id))]
}
/** Documents read whole once, then only those written since, checked against the server's counts of all of them. */
const keptDocs = <T extends { id: string; date: string; docNo: string }>(path: string, c: BookChanges | null, partsOf: (x: T) => number, pack = false): Promise<T[]> => {
  if (pathRefused(limitPerms, 'GET', path)) return Promise.reject(new ApiError(403, 'Your role cannot open this screen.', 'forbidden'))
  const had = kept.look<T[]>(path, c)
  return keptAs(path, c, async get => {
    if (had && !c?.all) {
      const rows = mergeNews(had.kept.value, await get<{ rows: T[]; total: number; parts: number }>('GET', `${path}?changedSince=${had.kept.at}`), partsOf)
      if (rows) return rows
    }
    return pack ? unpack(await get<Packed | T[]>('GET', `${path}?pack=1`)) : get<T[]>('GET', path)
  })
}
/** Leads and activities (CRM stage 2e): read whole once, then only what was written since, so a save among 50,000 leads reads one row. */
const keptRows = <T extends { id: string; no: string; version: number }>(path: string, c: BookChanges | null, day: (x: T) => string): Promise<T[]> => {
  if (pathRefused(limitPerms, 'GET', path)) return Promise.reject(new ApiError(403, 'Your role cannot open this screen.', 'forbidden'))
  const had = kept.look<T[]>(path, c), order = (a: T, b: T) => (day(a) < day(b) ? -1 : day(a) > day(b) ? 1 : a.no < b.no ? -1 : a.no > b.no ? 1 : 0)
  return keptAs(path, c, async get => {
    if (had && !c?.all) {
      const rows = mergeRows(had.kept.value, await get<{ rows: T[]; total: number; parts: number }>('GET', `${path}?changedSince=${had.kept.at}`), order)
      if (rows) return rows
    }
    return get<T[]>('GET', path)
  })
}
/** The item list as read (stream J, BR-35 and BR-69), in the server's order, with the screens' items made from it; those
 *  are kept as they are while no item changed, so a save does not rebuild 50,000 items. */
interface HeldItems { bySku: Map<string, SItem>; asOf: string; mapped?: { items: Item[]; inactive: Item[] } }
type ItemsPage = { total: number; asOf: string; rows: SItem[]; next: string | null; bounds?: string[] }
const itemsUrl = (after: string, changedSince?: string, bounds?: boolean) =>
  `/items/bulk?limit=5000&after=${encodeURIComponent(after)}${changedSince ? `&changedSince=${encodeURIComponent(changedSince)}` : ''}${bounds ? '&bounds=1' : ''}`
async function itemPages(api: Read, changedSince?: string): Promise<{ total: number; asOf: string; rows: SItem[] }> {
  // the first page says where every other page starts, and those are asked for all at once
  const first = await api<ItemsPage>('GET', itemsUrl('', changedSince, !changedSince))
  const rows: SItem[] = [...first.rows]
  if (first.next && first.bounds?.length) {
    const starts = first.bounds
    const rest = await Promise.all(starts.map(b => api<ItemsPage>('GET', itemsUrl(b))))
    for (const r of rest) rows.push(...r.rows)
    // an item added while the pages were read: read them one after another instead
    if (new Set(rows.map(x => x.sku)).size === rows.length && !rest.some(r => r.next && !starts.includes(r.next))) return { total: first.total, asOf: String(first.asOf), rows }
    rows.length = 0; rows.push(...first.rows)
  }
  let after = first.next
  for (let k = 0; after && k < 1000; k++) {
    const r = await api<ItemsPage>('GET', itemsUrl(after, changedSince))
    rows.push(...r.rows)
    after = r.next
  }
  return { total: first.total, asOf: String(first.asOf), rows }
}
/** Every item, active or not. After the first read only the items changed since (ten minutes back, for a save still being
 *  written when the last read ran) are read again. A new item, or a count that does not add up, reads the whole list
 *  again, so the list keeps the server's order. A server without the bulk read gives the list the old way. */
async function readItems(api: Read): Promise<HeldItems> {
  const held = books.items
  if (held) {
    const since = new Date(Date.parse(held.asOf) - 10 * 60_000).toISOString()
    const r = await itemPages(api, since)
    if (r.rows.every(x => held.bySku.has(x.sku)) && held.bySku.size === r.total) {
      const changed = r.rows.filter(x => JSON.stringify(held.bySku.get(x.sku)) !== JSON.stringify(x))
      const bySku = changed.length ? new Map(held.bySku) : held.bySku
      for (const x of changed) bySku.set(x.sku, x)
      books.items = { bySku, asOf: r.asOf, ...(changed.length ? {} : { mapped: held.mapped }) }
      return books.items
    }
  }
  try {
    const r = await itemPages(api)
    books.items = { bySku: new Map(r.rows.map(x => [x.sku, x])), asOf: r.asOf }
    return books.items
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e
    // without the bulk read nothing is kept between reads
    books.items = undefined
    return { bySku: new Map((await all<SItem>('/items?active=all')).map(x => [x.sku, x])), asOf: '' }
  }
}
/* The ledger and stock moves are kept only as the screens use them. What the server sent is let go once it is turned into
 * that, so the two largest lists do not stand in memory twice (performance report, 25 Dec). */
const glOrder = (a: JournalEntry, b: JournalEntry) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.docNo < b.docNo ? 1 : a.docNo > b.docNo ? -1 : 0)
type GlRead = { rows: SGl[]; total: number; asOf: string }
async function readGl(api: Read): Promise<JournalEntry[]> {
  const held = books.gl
  if (held) {
    // ten minutes back, so a save still being written when the last read ran is picked up too
    const since = new Date(Date.parse(held.asOf) - 10 * 60_000).toISOString()
    const r = await api<GlRead>('GET', `/gl?postedSince=${encodeURIComponent(since)}`)
    const byId = new Map(held.rows.map(j => [j.id, j]))
    for (const j of r.rows) byId.set(j.id, mapGl(j))
    if (byId.size === r.total) {
      const rows = r.rows.length ? [...byId.values()].sort(glOrder) : held.rows
      books.gl = { rows, asOf: r.asOf }
      return rows
    }
  }
  const r = await api<GlRead | (Packed & { asOf: string })>('GET', '/gl?postedSince=1970-01-01T00:00:00.000Z&pack=1')
  const rows = unpack<SGl, JournalEntry>('pack' in r ? r : r.rows, mapGl)
  books.gl = { rows, asOf: r.asOf }
  return rows
}
interface HeldMoves { rows: Movement[]; /** the server held back the cost of a move: this role may not see it */ noCost: boolean }
const mapMove = (m: SMove, i: number): Movement => ({ id: `mv-${m.id}`, seq: i + 1, date: m.date, sku: m.sku, wh: m.wh, qty: n(m.qtyIn) - n(m.qtyOut), kind: KIND[m.kind] ?? 'ADJUST_IN', docType: DOC[m.docType] ?? 'STE', docId: m.docId, docNo: m.docNo, refNo: m.docNo, unitCost: n(m.unitCost), srvId: Number(m.id), src: m.docType, ...(m.batchNo ? { batch: m.batchNo } : {}) })
const moveOrder = (a: Movement, b: Movement) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.srvId! - b.srvId!)
async function readMoves(api: Read): Promise<HeldMoves> {
  const held = books.moves
  if (held?.rows.length) {
    // the last thousand again as well, for a save that was still being written when the last read ran
    const after = Math.max(0, held.rows.reduce((m, x) => Math.max(m, x.srvId!), 0) - 1000)
    const r = await api<{ rows: SMove[]; total: number }>('GET', `/stock-moves?afterId=${after}`)
    const byId = new Map(held.rows.map(m => [m.srvId!, m]))
    for (const m of r.rows) byId.set(Number(m.id), mapMove(m, 0))
    if (byId.size === r.total) {
      // a move's place in the list: only those that got another place are made again, the ones on screen stay as they are
      const rows = [...byId.values()].sort(moveOrder).map((m, i) => (m.seq === i + 1 ? m : { ...m, seq: i + 1 }))
      return books.moves = { rows, noCost: held.noCost || serverWithheldCost(null, r.rows) }
    }
  }
  const r = await api<{ rows: SMove[] } | Packed>('GET', '/stock-moves?pack=1')
  let noCost = false
  const rows = unpack<SMove, Movement>('pack' in r ? r : r.rows, (m, i) => { if (m.unitCost === null) noCost = true; return mapMove(m, i) })
  return books.moves = { rows, noCost }
}

/** The screens that show nothing from the books themselves (Workflow Studio, My Tasks): opened fresh, they show as soon as the
 *  small lists are here (people, branches, value lists, customers and suppliers) and the books follow behind them (24 Dec). */
export const LIGHT_SCREENS = ['settings/process', 'reports/approvals']
export const isLightScreen = (r: { module: string; page?: string }) => LIGHT_SCREENS.includes(`${r.module}/${(r.page ?? '').split('?')[0]}`)
/** The company's books from the server, in the shape the screens use. light: only the small lists, for a first look at one of
 *  the screens above; the rest stays empty, and whoever asks for it must read the whole books next. */
export async function loadServerData(me: Me, changes: BookChanges | null = null, light = false, asked?: AskedFor): Promise<Data> {
  const d = emptyData()
  limitPerms = me.perms as Perms
  const key = JSON.stringify([me.company.id, me.user.id, me.user.roleId, me.user.branches, me.perms, me.user.crmScope])
  if (books.key !== key) { forgetBooks(); books.key = key }
  // every list below is read through these: one kept from the last read is used again while nothing it is made from changed
  kept.start(changes)
  const api = keptRead(changes, asked)
  // round 14 (15 Dec role review): a list the role may not open is not asked for at all. The server would only refuse it
  // (403), which put about 28 refused calls and console errors on every page for Sales, HR and Warehouse and slowed phones.
  // The checks are the same ones the server makes for each list; the screens get the same empty list as before.
  const may = (m: string, a = 'view') => permsCan(me.perms as Perms, m, a as PermAction) // a module tick or any of its screens' (16 Dec)
  const has = (m: string) => !light && may(m) // a list of the books themselves: left out of a light read
  const fin = has('finance'), proc = has('procurement'), sets = may('settings'), hrv = has('hr')
  const inv = has('inventory'), sal = has('sales'), crm = has('crm')
  const only = <T,>(ok: boolean, read: () => Promise<T>, fallback: T): Promise<T> => ok ? safe(read(), fallback) : Promise.resolve(fallback)
  // Every list is asked for at once, so the books arrive in one round trip instead of eight one after another
  // (on a distant server each round trip costs seconds: UAT "Loading your books…").
  const early = {
    catalogue: only(inv || sal || proc, () => api<NonNullable<Data['catalogue']>>('GET', '/item-categories'), null),
    lists: safe(api<ListDef[]>('GET', '/lists'), []), listValues: safe(api<ListValue[]>('GET', '/list-values'), []), banks: only(fin, () => api<BankAccountRec[]>('GET', '/bank-accounts'), []),
    gl: only(fin, () => keptAs('gl', changes, readGl), null),
    groups: only(fin, () => api<{ id: string; name: string; parentId: string; type: AccountType }[]>('GET', '/account-groups'), []), compounds: safe(api<{ code: string; first: string; factor: string; second: string }[]>('GET', '/uom-compounds'), []),
    batches: safe(api<{ batchTracking: boolean }>('GET', '/settings/batches'), null),
    pos: only(sal || fin, () => api<{ terminals: PosTerminal[]; shifts: PosShift[]; sales: PosSale[] }>('GET', '/pos'), null),
    rdata: only(sal || fin, () => keptDocs<SReportInv>('/report-data/sales', changes, i => i.lines.length + (i.deliveries?.length ?? 0), true), null), rcpts: only(fin || sal, () => keptDocs<SReceipt>('/customer-receipts', changes, r => r.allocations.length + (r.reversed ? 1 : 0)), []), spays: only(fin, () => keptDocs<SSupPay>('/supplier-payments', changes, r => r.allocations.length + (r.reversed ? 1 : 0)), []),
    customReports: only(may('reports'), () => api<SCustomReports>('GET', '/custom-reports'), null),
    salesmen: only(sal || fin, () => api<SSalesman[]>('GET', '/salesmen'), []), targets: only(sal || fin, () => api<{ salesmanId: string; month: string; amount: string }[]>('GET', '/salesman-targets'), []),
    enquiries: only(sal || crm, () => api<SEnquiry[]>('GET', '/enquiries'), []), deals: only(crm || sal, () => api<SDeal[]>('GET', '/deals'), []),
    crmSetup: only(crm || sal, () => api<CrmSetup>('GET', '/crm-setup'), null),
    salesGoals: only(crm || sal, () => api<{ goals: SGoal[]; teams: import('./goals').GoalTeam[] }>('GET', '/sales-goals'), null),
    preturns: only(proc, () => api<SPReturn[]>('GET', '/purchase-returns'), []),
    customerPrices: only(sal || fin, () => api<SCustomerPrice[]>('GET', '/customer-prices?status=current'), []),
    customerGroups: only(sal || fin, () => api<SCustomerGroup[]>('GET', '/customer-groups'), []),
    priceLists: only(sal || fin, () => api<SPriceList[]>('GET', '/price-lists'), []), salesHistory: only(sal || fin, () => api<{ id: string; date: string; voucherNo: string; customerId: string; sku: string; qty: string; rate: string; discount: string; amount: string }[]>('GET', '/sales-history'), []), terms: only(fin || sal || proc, () => api<STerms[]>('GET', '/payment-terms'), []),
    pdcs: only(fin, () => api<SPdc[]>('GET', '/pdcs'), []), vatReturns: only(fin, () => api<SFiledVat[]>('GET', '/vat-returns'), []), bankRecs: only(fin, () => api<SBankRec[]>('GET', '/bank-recs'), []),
    recurring: only(fin, () => api<SRecurring[]>('GET', '/recurring'), []),
    amortizations: only(fin, () => api<SAmortization[]>('GET', '/amortizations'), []),
    assets: only(fin, () => api<SAsset[]>('GET', '/assets'), []),
    claims: only(fin || hrv, () => api<SClaim[]>('GET', '/expense-claims'), []),
    // estimates need Projects (the server's rule): a role without it does not ask (16 Dec, no refused call on every load)
    estimates: only(has('projects'), () => api<SEstimate[]>('GET', '/estimates'), null),
    crmContacts: only(crm, () => api<Contact[]>('GET', '/contacts'), null), crmCampaigns: only(crm, () => api<SCampaign[]>('GET', '/campaigns'), null),
    crmLeads: only(crm, () => keptRows<SLead>('/leads', changes, l => l.created), null), leadRouting: only(crm, () => api<LeadRoutingS>('GET', '/lead-routing'), null), budgets: only(fin, () => api<{ rows: { year: string; account: string; cc: string; amount: string }[] }>('GET', '/budgets'), null), crmActs: only(crm, () => keptRows<SActivity>('/activities', changes, a => a.due), null),
    crmTickets: only(crm, () => keptRows<Ticket>('/tickets', changes, x => x.opened), null),
    bankRules: only(fin, () => api<BankRule[]>('GET', '/bank-rules'), null), bankFeed: only(fin, () => api<SFeedLine[]>('GET', '/bank-feed'), null),
    recruit: only(hrv, () => api<{ openings: SJob[]; applicants: SApplicant[] }>('GET', '/recruitment'), null),
    sadvs: only(fin || proc, () => api<SAdvance[]>('GET', '/supplier-advances'), []), cadvs: only(fin, () => api<SAdvance[]>('GET', '/customer-advances'), []),
    landed: only(proc, () => api<SLanded[]>('GET', '/landed-costs'), []), landedOpen: only(proc, () => api<SLandedReceipt[]>('GET', '/landed-costs/receipts'), []),
    totals: only(sal || fin || proc || inv, () => api<NonNullable<Data['listTotals']>>('GET', '/books/totals'), {}),
    counts: only(hrv || sal || fin || proc || inv || has('projects'), () => api<NonNullable<Data['screenCounts']>>('GET', '/books/counts'), {}),
    grns: only(proc, () => withOlder<SGrn>('grn', '/goods-receipts', api), []),
    // 31 Dec: the fields the company added to its records, and what was filled in
    customs: safe(api<{ fields: CustomField[]; values: Record<string, Record<string, string | number | boolean>> }>('GET', '/custom-fields'), null),
    // 31 Dec: manufacturing
    boms: only(has('manufacturing'), () => api<SBom[]>('GET', '/boms'), []), wos: only(has('manufacturing'), () => api<SWo[]>('GET', '/work-orders'), []), scos: only(has('manufacturing'), () => api<SSco[]>('GET', '/subcontract-orders'), []),
    costAdj: only(inv, () => api<SCostAdj[]>('GET', '/stock-cost-adjustments'), []),
  }
  // when the read is given up (signed out, or the session ended), those not waited for yet fail quietly with it
  for (const p of Object.values(early)) (p as Promise<unknown>).catch(() => undefined)
  const [branches, items, customers, suppliers, accounts, users, roles, moves, invs, sos, pos, bills, co, trfs, adjs, qts, cns, ctrs, uoms, mjs, myCos, fxr] = await Promise.all([
    api<SBranch[]>('GET', '/branches'),
    only(inv, () => keptAs('items', changes, readItems), null),
    only(may('crm') || may('sales'), () => all<SParty>('/customers?active=all', api, PAGE), []),
    only(may('crm') || may('procurement'), () => all<SParty>('/suppliers?active=all', api, PAGE), []),
    only(fin, () => api<{ code: string; name: string; type: AccountType; bank: boolean; system: boolean; groupId?: string | null; purpose?: string | null; itemUse?: string[] | null; own?: boolean }[]>('GET', '/accounts'), []),
    only(sets, () => api<{ id: string; email: string | null; username?: string | null; name: string; roleId: string; active: boolean; allBranches: boolean; branches: string[] }[]>('GET', '/users'), []),
    only(sets, () => api<Role[]>('GET', '/roles'), []),
    only(inv, () => keptAs('moves', changes, readMoves), null),
    only(sal || fin, () => api<SInvList[]>('GET', '/sales-invoices'), []),
    only(sal || fin, () => withOlder<SSO>('so', '/sales-orders?full=1', api), []),
    only(proc, () => withOlder<SPO>('po', '/purchase-orders?full=1', api), []),
    only(fin, () => api<SBill[]>('GET', '/purchase-bills'), []),
    safe(api<SCompany | null>('GET', '/company'), null),
    only(inv, () => withOlder<STransfer>('transfer', '/transfers?full=1', api), []),
    only(inv, () => withOlder<SAdj>('ste', '/adjustments', api), []),
    only(sal || fin, () => withOlder<SQuote>('quote', '/quotations?full=1', api), []),
    only(sal || fin, () => withOlder<SCredit>('srn', '/credit-notes', api), []),
    only(fin, () => api<SContra[]>('GET', '/contras'), []),
    safe(api<{ code: string; name: string; decimals: number; uqc?: string; active: boolean }[]>('GET', '/uoms'), []),
    only(fin, () => api<SJournalRow[]>('GET', '/journals?sourceType=manual&limit=500'), []),
    safe(asked ? api<NonNullable<Data['myCompanies']>>('GET', '/auth/companies') : myCompaniesOnServer(), []),
    safe(api<{ currency: string; date: string; rate: number }[]>('GET', '/fx-rates'), []),
  ])
  d.company = { ...d.company, name: me.company.name.replace(/ LLC$/, ''), legalName: me.company.name, currency: me.company.base_currency }
  if (co) {
    d.company = { ...d.company, currency: co.baseCurrency || d.company.currency, baseCurrencyLocked: co.baseCurrencyLocked ?? true, legalName: co.legalName || co.name, trn: co.trn, address: co.address, phone: co.phone, email: co.email, ...(co.docOrders ? { docOrders: co.docOrders } : {}), noStockAt: co.noStockAt, ...(co.logoUrl ? { logo: co.logoUrl } : {}), valuation: co.valuation, ...(co.features ?? {}), ...(co.controls ? { controls: co.controls } : {}),
      printBank: co.printBank ?? '', printNotes: co.printNotes ?? '', ...(co.signatureUrl ? { signature: co.signatureUrl } : {}), ...(co.docFooter ? { docFooter: co.docFooter } : {}), itemPicturesInReports: !!co.itemPicturesInReports }
  }
  d.branches = branches.map(b => ({ id: b.id, code: b.code, name: b.name, city: b.city }))
  d.warehouses = branches.flatMap(b => b.warehouses.map(w => ({ id: w.id, code: w.code, name: w.name, branchId: w.branchId, ...(w.subcontractor ? { subcontractor: w.subcontractor } : {}) })))
    // our goods at a subcontractor's come after our own stores, so no form starts on one
    .sort((a, b) => Number(!!a.subcontractor) - Number(!!b.subcontractor))
  // the screens' items, made again only when an item changed since the last read
  const held = items?.mapped ?? (items ? { items: [...items.bySku.values()].filter(i => i.active).map(mapItem), inactive: [...items.bySku.values()].filter(i => !i.active).map(i => ({ ...mapItem(i), inactive: true as const })) } : { items: [], inactive: [] })
  if (items) items.mapped = held
  d.items = held.items
  d.customers = customers.filter(c => c.active).map(mapParty)
  d.suppliers = suppliers.filter(c => c.active).map(mapParty)
  // inactive ones: out of lists and new documents, but still named on old documents and reports
  d.inactiveItems = held.inactive
  d.inactiveCustomers = customers.filter(c => !c.active).map(c => ({ ...mapParty(c), inactive: true as const }))
  d.inactiveSuppliers = suppliers.filter(c => !c.active).map(c => ({ ...mapParty(c), inactive: true as const }))
  if (accounts.length) d.accounts = accounts.map((a): Account => ({ code: a.code, name: a.name, type: a.type, ...(a.bank ? { bank: true } : {}), ...(a.system ? { system: true } : {}), ...(a.groupId ? { groupId: a.groupId } : {}), ...(a.purpose ? { purpose: a.purpose } : {}), ...(a.own ? { own: true } : {}), ...(a.itemUse?.length ? { itemUse: a.itemUse } : {}) }))
  if (roles.length) d.roles = roles.map(r => ({ id: r.id, name: r.name, description: r.description ?? '', locked: r.locked, perms: r.perms, ...(r.roleDocsOnly ? { roleDocsOnly: true } : {}), ...(r.deliverNoStock ? { deliverNoStock: true } : {}), ...(r.showItemCost === false ? { showItemCost: false } : {}), ...(r.crmScope && r.crmScope !== 'all' ? { crmScope: r.crmScope } : {}) }))
  else d.roles = d.roles.map(r => (r.id === me.user.roleId ? { ...r, ...(me.user.roleName ? { name: me.user.roleName } : {}), perms: me.perms, ...(me.user.roleDocsOnly ? { roleDocsOnly: true } : {}) } : r))
  // a role made in this company (not one of the starting roles) is not in the list a user without Settings gets: add it from
  // the session, so the screens follow that role's own rights and screens and never fall back to another role's
  if (!d.roles.some(r => r.id === me.user.roleId)) d.roles.push({ id: me.user.roleId, name: me.user.roleName || me.user.roleId, description: '', perms: me.perms, ...(me.user.roleDocsOnly ? { roleDocsOnly: true } : {}) })
  const us: AppUser[] = users.length ? users.map(u => ({ id: u.id, name: u.name, email: u.email ?? '', ...(u.username ? { username: u.username } : {}), roleId: u.roleId, branches: u.allBranches ? 'all' : u.branches, active: u.active }))
    : [{ id: me.user.id, name: me.user.name, email: me.user.email, roleId: me.user.roleId, branches: me.user.branches, active: true }]
  if (!us.some(u => u.id === me.user.id)) us.push({ id: me.user.id, name: me.user.name, email: me.user.email, roleId: me.user.roleId, branches: me.user.branches, active: true })
  d.users = us
  // the role's rule, and the server's own signal (a cost it sent as null): either way no figure is worked out from cost
  d.costRestricted = !seesStockCostPerms(me.perms) || serverWithheldCost(items ? [...items.bySku.values()] : [], null) || !!moves?.noCost
  d.movements = moves?.rows ?? []
  // stock value changed without goods moving (bill price differences, landed charges): the screens' average cost and
  // stock value then match the ledger (retest 11 Dec: Items 3,000 against Inventory 3,024)
  d.costAdjustments = (await early.costAdj).map(a => ({ date: a.date, sku: a.sku, amount: n(a.amount), afterMoveId: Number(a.afterMoveId), source: a.sourceType, docNo: a.docNo, ...(n(a.qty ?? 0) ? { qty: n(a.qty!) } : {}) }))
  d.seq = d.movements.length
  // exchange rates set on the server (AED for 1 unit, from a date)
  d.fxRates = fxr.map((r, i) => ({ id: `fx-${i}`, currency: r.currency, date: String(r.date).slice(0, 10), rate: r.rate }))
  // value lists (stock categories and groups, cost centres, brands, countries …, and the company's own) and bank accounts
  const [ldefs, lvals, banks] = await Promise.all([early.lists, early.listValues, early.banks])
  d.lists = { defs: ldefs, values: lvals }
  // the item category tree and its attributes (BR-17 to BR-19)
  const cat = await early.catalogue
  if (cat) d.catalogue = cat
  // the general ledger as posted (finance users): trial balance, P&L, balance sheet and ledgers are built from it
  // Never worked out again in the browser on the server: without the server's ledger (no finance access) the books are
  // empty rather than a partial copy that leaves out invoices and deliveries (UAT review F02).
  const gl = await early.gl
  d.serverJournal = gl ?? []
  // account groups and compound units kept on the server
  const [grps, cus] = await Promise.all([early.groups, early.compounds])
  d.accountGroups = grps.map(g => ({ id: g.id, name: g.name, type: g.type, parentId: g.parentId }))
  d.bankAccounts = banks
  const bt = await early.batches
  if (bt) d.company = { ...d.company, batchTracking: bt.batchTracking }
  // point of sale: tills, shifts and till sales
  const posData = await early.pos
  if (posData) {
    d.posTerminals = posData.terminals
    d.posShifts = posData.shifts.map(s => ({ ...s, openedOn: String(s.openedOn).slice(0, 10), ...(s.closedOn ? { closedOn: String(s.closedOn).slice(0, 10) } : {}),
      ...(s.counted == null ? { counted: undefined, expected: undefined, variance: undefined } : {}), journalNo: s.journalNo ?? undefined }))
    d.posSales = posData.sales.map(s => ({ ...s, date: String(s.date).slice(0, 10), cardRef: s.cardRef ?? undefined }))
  }
  // Report data: every invoice with lines, salesman and cash or credit (no row cap), and receipts and payments with what they settled.
  const [rdata, rcpts, spays] = await Promise.all([early.rdata, early.rcpts, early.spays])
  // purchase returns with their debit notes
  d.purchaseReturns = (await early.preturns).map(mapPReturn)
  d.payments = made([rcpts, spays], () => [
    ...rcpts.map((r): Payment => ({ id: r.id, no: r.docNo, date: r.date, kind: 'receipt', partyId: r.customerId, bankAccount: r.bankAccount, amount: n(r.amount), ...(r.advance != null ? { advance: n(r.advance) } : {}), ref: r.reference, ...(r.payMethod ? { method: r.payMethod } : {}), allocations: r.allocations.map(a => ({ docId: a.invoiceId, amount: n(a.amount) })), ...(r.branchId ? { branchId: r.branchId } : {}), ...(r.reversed ? { reversed: true as const } : {}), ...payFx(r) })),
    ...spays.map((r): Payment => ({ id: r.id, no: r.docNo, date: r.date, kind: 'supplier', partyId: r.supplierId, bankAccount: r.bankAccount, amount: n(r.amount), ref: r.reference, allocations: r.allocations.map(a => ({ docId: a.billId, amount: n(a.amount) })), ...(r.reversed ? { reversed: true as const } : {}), ...payFx(r) })),
  ])
  // invoices whose goods have not gone out yet (raised with goods to follow): the delivery note is their next step
  const toFollow = new Set(invs.filter(i => i.delivered === false && !i.opening).map(i => i.id))
  // Workflow Studio 2A: those of them whose goods go out only once they are paid
  const payFirst = new Set(invs.filter(i => i.payFirst).map(i => i.id))
  const later = (id: string) => (toFollow.has(id) ? { deliverLater: true, ...(payFirst.has(id) ? { payFirst: true } : {}) } : {})
  // the delivery notes that took an invoice's goods out, so the profit figures find the cost their stock issue posted
  const issued = (ds?: { id: string; docNo: string }[]) => (ds?.length ? { issueDocs: ds.flatMap(x => [x.id, x.docNo]) } : {})
  // 20 Dec: the company's saved Report Builder reports and their folders (everyone's, and this person's own),
  // for every role that opens reports, whatever else it may see
  const crs = await early.customReports
  if (crs) {
    d.customReports = crs.reports.map(r => ({ ...(r.spec as object), id: r.id, name: r.name, source: r.source, visibility: r.visibility, folderId: r.folderId ?? undefined, createdBy: r.createdBy, createdByName: r.createdByName ?? undefined, createdAt: r.createdAt, version: r.version }) as BuilderSpec)
    d.reportFolders = crs.folders.map(f => ({ id: f.id, name: f.name, visibility: f.visibility, createdBy: f.createdBy }))
    d.reportCanShare = crs.canShare
  }
  if (rdata) {
    d.invoices = made([rdata, invs], () => rdata.map((i): Invoice => ({ ...later(i.id), id: i.id, no: i.docNo, date: i.date, dueDate: i.dueDate, customerId: i.customerId, branchId: i.branchId, net: n(i.subtotal), vat: n(i.vat), total: n(i.total), paid: n(i.paid),
      ...(n(i.credited) ? { credits: n(i.credited) } : {}), ...(i.opening ? { opening: true } : {}), ...(i.soId ? { soId: i.soId } : {}), ...(i.salesmanId ? { salesmanId: i.salesmanId } : {}), saleType: i.saleType, ...roundIn(i), ...(docDiscIn(i.lines) ? { docDiscount: docDiscIn(i.lines) } : {}), ...fxOf(i), ...(i.termsId ? { termsId: i.termsId } : {}), ...issued(i.deliveries),
      ...soIdsOf(i.soId, i.lines), lines: i.lines.map(l => ({ sku: l.sku, qty: n(l.qty), ...netLine(l), ...lineTotals(l), ...(l.soId ? { soId: l.soId } : {}), ...unitIn(l) })) })))
    // salesmen: users with a salesman profile, credited with sales, or in the sales role; their area, branch and targets
    const [sms, tgts] = await Promise.all([early.salesmen, early.targets])
    d.salesmen = sms.filter(u => u.profile || u.sold || u.roleId === 'sales').map(u => ({ id: u.id, code: u.code || u.email.split('@')[0].toUpperCase(), name: u.name, phone: u.phone, email: u.email, area: u.area,
      target: n(u.target), active: u.active, ...(u.branchId ? { branchId: u.branchId } : {}), ...(u.empName ? { empName: u.empName } : {}), ...(u.kind === 'staff' ? { waiting: true } : {}), ...(u.agent ? {} : { user: true }), ...(u.costCentre ? { costCentre: u.costCentre } : {}) }))
    d.salesmanTargets = tgts.map(t => ({ salesmanId: t.salesmanId, month: t.month, amount: n(t.amount) }))
  } else {
  // invoices with their lines (the list has none)
  const full = await Promise.all(invs.slice(0, 300).map(i => safe(api<SInv>('GET', `/sales-invoices/${i.id}`), null)))
  d.invoices = invs.map((i, k): Invoice => {
    const f = full[k]
    return { ...later(i.id), id: i.id, no: i.docNo, date: i.date, dueDate: i.dueDate, customerId: i.customerId, branchId: f?.branchId ?? d.branches[0]?.id ?? '', net: n(f?.subtotal ?? i.total), vat: n(f?.vat), total: n(i.total), paid: n(i.paid),
      ...(n(i.credited) ? { credits: n(i.credited) } : {}), ...(i.opening ? { opening: true } : {}), ...(f?.soId ? { soId: f.soId } : {}), ...(f ? { ...fxOf(f), ...roundIn(f), ...(docDiscIn(f.lines) ? { docDiscount: docDiscIn(f.lines) } : {}) } : {}), ...issued(f?.deliveries),
      ...(f ? { lines: f.lines.map(l => ({ sku: l.sku, qty: n(l.qty), ...netLine(l), ...lineTotals(l), ...unitIn(l) })) } : {}) }
  })
  }
  // orders with their warehouse and lines (the lists have neither)
  // (the lists come with ?full=1, so each order already has its warehouse and lines: one request per list, not per order)
  const wh0 = d.warehouses[0]?.id ?? ''
  d.salesOrders = sos.map(s => mapSO(s, wh0))
  // an order the server calls invoiced may still have goods to go out (invoice raised with goods to follow): it is not
  // Delivered until every stock line has left the warehouse (UAT check 11 Dec: SO-00006 Delivered, INV-00005 not delivered)
  const owedSos = new Set(d.invoices.filter(i => i.deliverLater).flatMap(i => [...(i.soId ? [i.soId] : []), ...(i.soIds ?? [])]))
  for (const so of d.salesOrders) if (so.status === 'Delivered' || so.status === 'Partly delivered') so.status = soDeliveryStatus(so, owedSos.has(so.id))
  d.pos = pos.map(p => mapPO(p, wh0))
  d.bills = bills.map((b): Bill => ({ ...(b.skus ? { skus: b.skus } : {}), id: b.id, no: b.docNo, supplierRef: b.supplierInvoiceNo, date: b.date, dueDate: b.dueDate, supplierId: b.supplierId, branchId: d.branches[0]?.id ?? '', receiptIds: b.poId ? [`${b.poId}-billed`] : [], ...(b.poId ? { poId: b.poId } : {}), ...(b.poIds && b.poIds.length > 1 ? { poIds: b.poIds } : {}), memo: '', net: n(b.subtotal), vat: n(b.vat), total: n(b.total), paid: n(b.paid), ...ccIn(b), ...roundIn(b), ...(n(b.docDiscount ?? 0) ? { docDiscount: n(b.docDiscount) } : {}), ...(b.opening ? { opening: true } : {}), ...(b.branchId ? { branchId: b.branchId } : {}), ...fxOf(b), ...(b.termsId ? { termsId: b.termsId } : {}), ...(b.landedFor ? { landedFor: b.landedFor } : {}), ...(b.source ? { source: b.source } : {}), ...(b.receiptNo ? { receiptNo: b.receiptNo } : {}) }))
  // transfers with their lines (the list has none); a cancelled draft is left out
  const trFull = trfs.filter(t => t.status !== 'cancelled')
  d.transfers = trFull.map(mapTransfer)
  const qFull = qts
  d.quotations = qFull.map(q => mapQuote(q, q.wh || (d.warehouses.find(w => w.branchId === q.branchId)?.id ?? wh0)))
  // CRM: enquiries and pipeline deals
  const [enqs, dls] = await Promise.all([early.enquiries, early.deals])
  const ln = (ls: { sku: string; qty: string; unitPrice: string; uom?: string | null; uomFactor?: string; uomMix?: boolean; description?: string }[]) => ls.map(l => ({ sku: l.sku, qty: n(l.qty), price: n(l.unitPrice), ...unitIn(l) }))
  // none chosen: the main (or first) store of the record's own branch, never another branch's while its own has one
  const storeOf = (wh: string | null | undefined, branchId: string | null | undefined) => { if (wh) return wh; const own = d.warehouses.filter(w => w.branchId === branchId); return (own.find(w => /\bmain\b/i.test(w.name)) ?? own[0])?.id ?? wh0 }
  d.enquiries = enqs.map((e): Enquiry => ({ id: e.id, no: e.docNo, date: e.date, customerId: e.customerId, source: e.source as Enquiry['source'], subject: e.subject, owner: e.owner, ...crmOwn(e), wh: storeOf(e.wh, e.branchId),
    lines: ln(e.lines), status: e.status, ...(e.quoteId ? { quoteId: e.quoteId } : {}), ...(e.lostReason ? { lostReason: e.lostReason } : {}), ...(e.campaignId ? { campaignId: e.campaignId } : {}) }))
  for (const e of d.enquiries) if (e.quoteId) { const q = d.quotations.find(x => x.id === e.quoteId); if (q) q.enquiryId = e.id }
  { const cs = await early.crmSetup; if (cs) d.crmSetup = cs }
  { const g = await early.salesGoals; if (g) { d.salesGoals = g.goals.map(x => ({ ...x, amount: n(x.amount), members: x.members ?? undefined })); d.salesGoalTeams = g.teams } }
  d.targetsBySalesman = true
  d.deals = dls.map((x): Deal => ({ id: x.id, no: x.docNo, title: x.title, customerId: x.customerId, owner: x.owner, ...crmOwn(x), stage: x.stage, created: x.created, expectedClose: x.expectedClose, wh: storeOf(x.wh, x.branchId),
    lines: ln(x.lines), history: x.history, ...(x.soId ? { soId: x.soId } : {}), ...(x.amount != null && !x.lines.length ? { amount: n(x.amount) } : {}), ...(x.source ? { source: x.source } : {}),
    ...(x.lostReason ? { lostReason: x.lostReason } : {}), ...(x.nextStep ? { nextStep: x.nextStep } : {}),
    ...(x.quoteId ? { quoteId: x.quoteId } : {}), ...(x.currency ? { fx: { currency: x.currency, rate: n(x.fxRate ?? '1') } } : {}), ...(x.competitor ? { competitor: x.competitor } : {}), ...(x.contactId ? { contactId: x.contactId } : {}), members: x.members, version: x.version, lastTouch: x.lastTouch, ...(x.wh ? {} : { noStore: true }) }))
  // the stock moves of the credit notes, found in one pass over the moves
  const backOf = new Map(cns.map(c => [c.id, [] as Movement[]]))
  if (cns.length) for (const m of d.movements) backOf.get(m.docId)?.push(m)
  d.salesReturns = cns.map((c): SalesReturn => {
    const back = backOf.get(c.id)!
    return { id: c.id, no: c.docNo, creditNoteNo: c.docNo, date: String(c.date).slice(0, 10), invoiceId: c.invoiceId ?? '', customerId: c.customerId, wh: c.returnWh ?? c.wh, reason: c.reason, by: c.postedBy ?? '',
      lines: c.lines.map(l => ({ sku: l.sku, qty: n(l.qty), price: n(l.qty) ? n(l.net) / n(l.qty) : 0, cost: back.find(m => m.sku === l.sku)?.unitCost ?? 0, ...descIn(l), ...lotsIn(l) })), net: n(c.subtotal), vat: n(c.vat), total: n(c.total), ...roundIn(c), ...(docDiscIn(c.lines) ? { docDiscount: docDiscIn(c.lines) } : {}), ...(c.returnGroup ? { group: c.returnGroup } : {}), ...ccIn(c) }
  })
  d.stockEntries = adjs.map(mapAdjustment).filter((e): e is StockEntry => !!e)
  d.contras = ctrs.map((c): Contra => ({ id: c.id, no: c.docNo, date: String(c.date).slice(0, 10), customerId: c.customerId, supplierId: c.supplierId, amount: n(c.amount), journalId: '', invoices: [], bills: [], by: '',
    ...(c.notes ? { note: c.notes } : {}), ...(c.journalNo ? { journalNo: c.journalNo } : {}) }))
  // manual journals (documents post their own entries, which the screens work out from the documents)
  d.journals = journalsFrom(mjs).reverse()
  // units: the standard list, plus any the company added on the server
  const extra = uoms.filter(u => u.active !== false && !DEFAULT_UNITS.some(x => x.code === u.code))
  // the starter units the company still has: one deleted, or cleared by a factory reset, is not offered (23 Dec); all of them if the list could not be read
  const starters = uoms.length ? DEFAULT_UNITS.filter(x => uoms.some(u => u.code === x.code)) : DEFAULT_UNITS
  if (extra.length || starters.length < DEFAULT_UNITS.length) d.units = [...starters, ...extra.map(u => ({ code: u.code, name: u.name, whole: u.decimals === 0 }))]
  // BRD BR-11: each unit's UQC (and a standard unit's own description) as kept on the server
  const srvUnit = new Map(uoms.map(u => [u.code, u]))
  if (uoms.some(u => u.uqc)) d.units = (d.units ?? DEFAULT_UNITS).map(u => { const s = srvUnit.get(u.code); return s?.uqc ? { ...u, uqc: s.uqc } : u })
  // and the compound units (DZN of 12 PCS)
  if (cus.length) {
    const base = d.units ?? DEFAULT_UNITS
    const nm = (c: string) => base.find(u => u.code === c)?.name ?? c
    d.units = [...base, ...cus.map(c => ({ code: c.code, name: `${nm(c.first)} of ${n(c.factor)} ${nm(c.second)}`, whole: base.find(u => u.code === c.first)?.whole ?? true, compound: { first: c.first, factor: n(c.factor), second: c.second } }))]
  }
  // price lists (active ones; a customer is never left on one that is off) and payment terms
  const [pls, tms] = await Promise.all([early.priceLists, early.terms])
  d.priceLists = pls.filter(l => l.active).map(l => ({ id: l.id, name: l.name, ...(l.note ? { note: l.note } : {}), prices: Object.fromEntries(Object.entries(l.prices).map(([k, v]) => [k, n(v)])) }))
  d.salesHistory = (await early.salesHistory).map(r => ({ id: r.id, date: r.date, voucherNo: r.voucherNo, customerId: r.customerId, sku: r.sku, qty: n(r.qty), rate: n(r.rate), discount: n(r.discount), amount: n(r.amount) }))
  // BR-103: customer prices that apply now or start later; sales lines take them on the document's date
  d.customerPrices = (await early.customerPrices).map(customerPriceOf)
  // 22 Dec: customer groups: a discount % and a price list for everyone in the group without their own
  d.customerGroups = (await early.customerGroups).map(g => ({ id: g.id, name: g.name, ...(g.note ? { note: g.note } : {}), discount: n(g.discount), ...(g.priceListId ? { priceListId: g.priceListId } : {}), version: g.version }))
  d.paymentTerms = tms.filter(t => t.active).map(t => ({ id: t.id, name: t.name, lines: t.lines.map(l => ({ label: l.label, pct: n(l.pct), days: l.days })) }))
  // post-dated cheques, filed VAT returns and bank reconciliations (functionality list, item 2)
  const [pdcs, vrs, recs] = await Promise.all([early.pdcs, early.vatReturns, early.bankRecs])
  d.pdcs = pdcs.map((c): PDC => ({ id: c.id, no: c.no, direction: c.direction, partyId: c.partyId, chequeNo: c.chequeNo, bankName: c.bankName ?? '', chequeDate: c.chequeDate, receivedOn: c.receivedOn,
    amount: n(c.amount), bankAccount: c.bankAccount, ...(c.branchId ? { branchId: c.branchId } : {}), status: c.status as PDC['status'], allocations: c.allocations.map(a => ({ docId: a.docId, amount: n(a.amount) })),
    history: c.history.map(h => ({ date: h.date, status: h.status as PDC['status'], by: h.by ?? '', ...(h.note ? { note: h.note } : {}) })),
    ...(c.depositedOn ? { depositedOn: c.depositedOn } : {}), ...(c.clearedOn ? { clearedOn: c.clearedOn } : {}), ...(c.bouncedOn ? { bouncedOn: c.bouncedOn } : {}), ...(c.cancelledOn ? { cancelledOn: c.cancelledOn } : {}), ...(c.reason ? { reason: c.reason } : {}) }))
  d.vatReturns = vrs.map(v => ({ id: v.id, no: v.no, period: v.period, label: v.label, from: v.from, to: v.to, filedOn: v.filedOn, by: v.by ?? '', outVat: n(v.outVat), inVat: n(v.inVat), payable: n(v.payable), journalId: v.journalId ?? '',
    ...(v.paidOn ? { paidOn: v.paidOn } : {}), ...(v.paymentJournalId ? { paymentJournalId: v.paymentJournalId } : {}) }))
  d.bankRecs = Object.fromEntries(recs.map(r => [r.account, { statementDate: r.statementDate, statementBalance: n(r.statementBalance), cleared: r.cleared }]))
  // landed cost vouchers on goods receipts, and the receipts that can still take one
  const customs = await early.customs
  d.customFields = customs?.fields ?? []; d.customValues = customs?.values ?? {}
  const [boms, wos, scos] = await Promise.all([early.boms, early.wos, early.scos])
  d.boms = boms.map(mapBom); d.workOrders = wos.map(mapWo).reverse(); d.subcontractOrders = scos.map(mapSco)
  const [landed, landedOpen] = await Promise.all([early.landed, early.landedOpen])
  // goods receipts as posted (with or without an order), with what is still to bill on lines not on an order
  d.grns = (await early.grns).map(mapGrn)
  d.landedCosts = landed.map(mapLanded)
  d.landedReceipts = landedOpen.map(r => ({ id: r.id, no: r.docNo, date: r.date, poId: r.poId ?? '', poNo: r.poNo, supplierId: r.supplierId }))
  // supplier and customer advances as their own documents, with what was set against bills and invoices or refunded
  const [sadvs, cadvs] = await Promise.all([early.sadvs, early.cadvs])
  d.supplierAdvances = sadvs.map(mapSupplierAdvance)
  d.customerAdvances = cadvs.map(mapCustomerAdvance)
  d.recurring = (await early.recurring).map(mapRecurring)
  d.amortizations = (await early.amortizations).map(mapAmortization)
  d.assets = (await early.assets).map(mapAsset)
  d.claims = (await early.claims).map(mapClaim)
  // CRM: contacts, campaigns, leads and their follow-ups (only for roles that see CRM)
  const [cons, cmps, lds, acts] = await Promise.all([early.crmContacts, early.crmCampaigns, early.crmLeads, early.crmActs])
  if (cons) d.contacts = cons.map(c => ({ ...c, ...(c.lastContact ? {} : { lastContact: undefined }), ...(c.note ? {} : { note: undefined }) }))
  if (cmps) d.campaigns = cmps.map(mapCampaign)
  if (lds) d.leads = made([lds], () => lds.map(mapLead))
  { const bs = await early.budgets; if (bs) d.budgets = bs.rows.map(b => ({ id: `${b.year}:${b.account}:${b.cc}`, year: b.year, account: b.account, cc: b.cc, amount: Number(b.amount) })) }
  { const lr = await early.leadRouting; if (lr) d.leadRouting = { mode: lr.mode, owners: lr.owners, cityOwners: lr.cityOwners, next: lr.next, rules: lr.rules, ruleNext: lr.ruleNext } }
  if (acts) d.activities = made([acts], () => acts.map(mapActivity))
  { const tks = await early.crmTickets; if (tks) d.tickets = tks }
  // bank rules and the bank statement lines read on Bank & Cash (finance)
  const [brs, feed] = await Promise.all([early.bankRules, early.bankFeed])
  if (brs) d.bankRules = brs
  if (feed) d.bankFeed = feed.map(mapFeedLine)
  const ests = await early.estimates
  if (ests) d.estimates = ests.map(mapEstimate)
  const recruit = await early.recruit
  if (recruit) { d.jobOpenings = recruit.openings.map(mapJob); d.applicants = recruit.applicants.map(mapApplicant) }
  d.listTotals = await early.totals
  d.screenCounts = await early.counts
  d.myCompanies = myCos
  d.counters = {}
  d.seededOn = new Date().toISOString().slice(0, 10)
  return d
}

/* ---------------- CRM: contacts, campaigns, leads, tasks, calls and meetings ---------------- */
export interface SCampaign { id: string; no: string; name: string; channel: Campaign['channel']; start: string; end: string; budget: number; spent: number; stages: string[]; cities: string[]; message: string; subject: string; templateId: string | null; segment: Campaign['segment']; sentOn: string | null; reached: number | null; by: string | null }
export const mapCampaign = (c: SCampaign): Campaign => ({ id: c.id, no: c.no, name: c.name, channel: c.channel, start: c.start, end: c.end, budget: c.budget, spent: c.spent, stages: c.stages, cities: c.cities, message: c.message, subject: c.subject, templateId: c.templateId, segment: c.segment ?? {}, by: c.by ?? '',
  ...(c.sentOn ? { sentOn: c.sentOn } : {}), ...(c.reached != null ? { reached: c.reached } : {}) })
/** The user a CRM record belongs to and its branch, as the server names them (CRM stage 0). */
interface SOwn { ownerId?: string | null; branchId?: string | null }
const crmOwn = (x: SOwn) => ({ ...(x.ownerId ? { ownerId: x.ownerId } : {}), ...(x.branchId ? { branchId: x.branchId } : {}) })
/** What a form sends: the user when one is chosen, else the name; the branch only when it was chosen (null: every branch). */
const ownBody = (x: { owner: string; ownerId?: string; branchId?: string | null }) => ({ owner: x.owner, ...(x.ownerId ? { ownerId: x.ownerId } : {}), ...(x.branchId !== undefined ? { branchId: x.branchId } : {}) })
export const crmStagesOnServer = (stages: DealStageDef[]) => api<{ stages: DealStageDef[] }>('PUT', '/crm-setup/stages', { stages })
export const crmTeamOnServer = (t: Omit<CrmTeam, 'id'> & { id?: string }) => api<CrmTeam>(t.id ? 'PUT' : 'POST', `/crm-setup/teams${t.id ? `/${t.id}` : ''}`, { name: t.name, managerId: t.managerId, members: t.members, active: t.active })
export interface SUnmatched { owner: string; leads: number; deals: number; activities: number; enquiries: number }
export const crmUnmatchedOnServer = () => api<SUnmatched[]>('GET', '/crm-setup/unmatched')
export const crmMatchOwnerOnServer = (owner: string, userId: string) => api<{ records: number }>('POST', '/crm-setup/match-owner', { owner, userId })
export interface SLead extends SOwn { id: string; no: string; name: string; company: string; designation: string; email: string; phone: string; city: string; industry: string; source: string; status: Lead['status']; rating: Lead['rating']; owner: string
  assignedBy: string | null; estValue: number; campaignId: string | null; notes: string | null; created: string; lastActivity: string | null; disqualifyReason: string | null; convertedOn: string | null; customerId: string | null; contactId: string | null; dealId: string | null; version: number
  partyType: 'company' | 'individual'; trn: string; items: LeadItem[]; mergedFrom: NonNullable<Lead['mergedFrom']>; optIn: boolean; optedOut: boolean; consentOn: string | null; consentHow: string }
export const mapLead = (l: SLead): Lead & { version: number } => ({ id: l.id, no: l.no, name: l.name, company: l.company, email: l.email, phone: l.phone, city: l.city, source: l.source, status: l.status, rating: l.rating, owner: l.owner, ...crmOwn(l), estValue: l.estValue, created: l.created, version: l.version, optIn: l.optIn, optedOut: l.optedOut, consentOn: l.consentOn, consentHow: l.consentHow,
  ...(l.designation ? { designation: l.designation } : {}), ...(l.industry ? { industry: l.industry } : {}), ...(l.assignedBy ? { assignedBy: l.assignedBy } : {}), ...(l.campaignId ? { campaignId: l.campaignId } : {}), ...(l.notes ? { notes: l.notes } : {}),
  ...(l.lastActivity ? { lastActivity: l.lastActivity } : {}), ...(l.disqualifyReason ? { disqualifyReason: l.disqualifyReason } : {}), ...(l.convertedOn ? { convertedOn: l.convertedOn } : {}),
  ...(l.customerId ? { customerId: l.customerId } : {}), ...(l.contactId ? { contactId: l.contactId } : {}), ...(l.dealId ? { dealId: l.dealId } : {}),
  partyType: l.partyType, ...(l.trn ? { trn: l.trn } : {}), ...(l.items.length ? { items: l.items } : {}), ...(l.mergedFrom.length ? { mergedFrom: l.mergedFrom } : {}) })
export interface SActivity extends SOwn { id: string; no: string; type: Activity['type']; subject: string; due: string; time: string | null; owner: string; priority: Activity['priority']; status: Activity['status']; relKind: Activity['related']['kind']; relId: string
  direction: 'Outbound' | 'Inbound' | null; minutes: number | null; location: string | null; notes: string | null; outcome: string | null; doneOn: string | null; created: string; by: string | null; repeat: Activity['repeat'] | null; repeatFrom: string | null; repeatUntil: string | null; remindMin: number | null; version: number }
export const mapActivity = (a: SActivity): Activity => ({ id: a.id, no: a.no, type: a.type, subject: a.subject, due: a.due, owner: a.owner, ...crmOwn(a), priority: a.priority, status: a.status, related: { kind: a.relKind, id: a.relId }, created: a.created, by: a.by ?? '',
  ...(a.time ? { time: a.time } : {}), ...(a.direction ? { direction: a.direction } : {}), ...(a.minutes != null ? { minutes: a.minutes } : {}), ...(a.location ? { location: a.location } : {}), ...(a.notes ? { notes: a.notes } : {}),
  ...(a.outcome ? { outcome: a.outcome } : {}), ...(a.doneOn ? { doneOn: a.doneOn } : {}),
  ...(a.repeat ? { repeat: a.repeat } : {}), ...(a.repeatFrom ? { repeatFrom: a.repeatFrom } : {}), ...(a.repeatUntil ? { repeatUntil: a.repeatUntil } : {}), ...(a.remindMin != null ? { remindMin: a.remindMin } : {}) })
export const contactOnServer = (b: Omit<Contact, 'id'>) => api<Contact>('POST', '/contacts', { name: b.name, partyId: b.partyId, role: b.role, email: b.email, phone: b.phone, optIn: b.optIn, primary: !!b.primary })
export const contactEditOnServer = (id: string, b: Pick<Contact, 'name' | 'role' | 'email' | 'phone'>) => api<Contact>('PUT', `/contacts/${id}`, { name: b.name, role: b.role, email: b.email, phone: b.phone })
export const contactStepOnServer = (id: string, step: 'primary' | 'opt-in' | 'touch', body: object = {}) => api<Contact>('POST', `/contacts/${id}/${step}`, body)
export const campaignOnServer = (b: Pick<Campaign, 'name' | 'channel' | 'start' | 'end' | 'budget' | 'stages' | 'cities' | 'message' | 'subject' | 'templateId' | 'segment'> & { id?: string }) => { const { id, ...x } = b; return api<SCampaign>(id ? 'PUT' : 'POST', `/campaigns${id ? `/${id}` : ''}`, x) }
export const campaignStepOnServer = (id: string, step: 'send' | 'spend', body: object = {}) => api<SCampaign>('POST', `/campaigns/${id}/${step}`, body)
export const leadOnServer = (b: Omit<Lead, 'id' | 'no' | 'status' | 'created' | 'branchId'> & { branchId?: string | null; id?: string; version?: number; followUp?: string }) => {
  const body = { name: b.name, company: b.company, designation: b.designation ?? '', email: b.email, phone: b.phone, city: b.city, industry: b.industry ?? '', source: b.source, rating: b.rating, ...ownBody(b), assignedBy: b.assignedBy ?? null,
    estValue: b.estValue || 0, campaignId: b.campaignId ?? null, notes: b.notes ?? null, partyType: b.partyType ?? 'company', trn: b.trn ?? '', items: b.items ?? [], ...(b.optIn !== undefined ? { optIn: b.optIn } : {}), ...(b.id ? {} : { followUp: b.followUp || null }) }
  return b.id ? api<SLead>('PUT', `/leads/${b.id}`, { ...body, version: b.version ?? 1 }) : api<SLead>('POST', '/leads', body)
}
export const leadStatusOnServer = (id: string, status: Lead['status'], reason = '') => api<SLead>('POST', `/leads/${id}/status`, { status, reason })
export const leadCheckOnServer = (b: { id?: string; company: string; email: string; phone: string; trn: string }) => api<{ stop: string | null; similar: Alike[] }>('POST', '/leads/check', b)
export const leadImportOnServer = (rows: { line: number; values: Record<string, string> }[], save: boolean) => api<{ rows: LeadRow[]; added: number }>('POST', '/leads/import', { rows, save })
export const leadBulkOnServer = (ids: string[], c: { ownerId?: string; status?: string; reason?: string; campaignId?: string | null }) => api<BulkOutcome[]>('POST', '/leads/bulk', { ids, ...c })
export const leadMergeOnServer = (id: string, from: string, take: string[]) => api<SLead>('POST', `/leads/${id}/merge`, { from, take })
export const convertLeadOnServer = (id: string, b: { customerId?: string; deal?: { title: string; amount: number; stage: string; expectedClose: string; wh: string; items?: boolean } }) =>
  api<{ customerId: string; dealId: string | null; dealNo: string | null }>('POST', `/leads/${id}/convert`, b)
export const activityOnServer = (b: { id?: string; type: Activity['type']; subject: string; due: string; time?: string; owner: string; ownerId?: string; branchId?: string | null; priority: Activity['priority']; related: Activity['related']; direction?: string; minutes?: number; location?: string; notes?: string; done?: boolean; outcome?: string; repeat?: Activity['repeat']; repeatUntil?: string; remindMin?: number; /** For one that has happened. */ outcomeId?: string; followUp?: FollowUp | null }) => {
  const body = { repeat: b.repeat ?? null, repeatUntil: b.repeatUntil || null, remindMin: b.remindMin ?? null, type: b.type, subject: b.subject, due: b.due, time: b.time || null, ...ownBody(b), priority: b.priority, related: b.related, direction: b.direction ?? null, minutes: b.minutes ?? null, location: b.location || null, notes: b.notes || null, done: !!b.done, outcome: b.outcome || null, ...(b.done ? { outcomeId: b.outcomeId || null, followUp: b.followUp ?? null } : {}) }
  return b.id ? api<SActivity>('PUT', `/activities/${b.id}`, body) : api<SActivity>('POST', '/activities', body)
}
export const completeActivityOnServer = (id: string, outcome: string, followUp?: FollowUp, outcomeId?: string) => api<{ activity: SActivity }>('POST', `/activities/${id}/complete`, { outcome, outcomeId: outcomeId || null, followUp: followUp ?? null })
export const cancelActivityOnServer = (id: string, skip = false) => api<SActivity>('POST', `/activities/${id}/cancel`, { skip })

/* ---------------- estimates and BOQ ---------------- */
export interface SEstimate { id: string; no: string; rev: number; parentId: string | null; date: string; branchId: string; customerId: string; title: string; trade: Estimate['trade']; site: string; supply: Estimate['supply']
  overheadPct: number; contingencyPct: number; markupPct: number; validDays: number; lines: Estimate['lines']; status: Estimate['status']; approvedBy: string | null; notes: string | null; lostReason: string | null
  customerPo: string | null; start: string | null; end: string | null; mrId: string | null; mrNo: string | null; projectId: string | null; projectNo: string | null; version: number }
export const mapEstimate = (e: SEstimate): Estimate => ({ id: e.id, no: e.no, rev: e.rev, date: e.date, customerId: e.customerId, title: e.title, trade: e.trade, site: e.site, supply: e.supply, overheadPct: e.overheadPct,
  contingencyPct: e.contingencyPct, markupPct: e.markupPct, validDays: e.validDays, lines: e.lines, status: e.status, branchId: e.branchId, version: e.version,
  ...(e.approvedBy ? { approvedBy: e.approvedBy } : {}), ...(e.parentId ? { parentId: e.parentId } : {}), ...(e.notes ? { notes: e.notes } : {}), ...(e.lostReason ? { lostReason: e.lostReason } : {}),
  ...(e.customerPo ? { customerPo: e.customerPo } : {}), ...(e.mrId ? { mrId: e.mrId } : {}), ...(e.mrNo ? { mrNo: e.mrNo } : {}), ...(e.projectId ? { projectId: e.projectId } : {}), ...(e.projectNo ? { projectNo: e.projectNo } : {}) })
export const estimateOnServer = (b: { customerId: string; title: string; trade: Estimate['trade']; site: string; branchId?: string }) => api<SEstimate>('POST', '/estimates', b)
export const estimateEditOnServer = (e: { id: string; version?: number }, b: { customerId: string; title: string; trade: Estimate['trade']; site: string }) => api<SEstimate>('PUT', `/estimates/${e.id}/details`, { customerId: b.customerId, title: b.title, trade: b.trade, site: b.site, version: e.version ?? 1 })
export const saveEstimateOnServer = (e: Estimate) => api<SEstimate>('PUT', `/estimates/${e.id}`, { overheadPct: e.overheadPct, contingencyPct: e.contingencyPct, markupPct: e.markupPct, supply: e.supply, validDays: e.validDays, lines: e.lines, version: e.version ?? 1 })
export const estimateStepOnServer = (id: string, step: 'submit' | 'approve' | 'send' | 'revise' | 'lose' | 'win', body: object = {}) => api<SEstimate>('POST', `/estimates/${id}/${step}`, body)

/* ---------------- recruitment ---------------- */
export interface SJob { id: string; no: string; title: string; department: string; branchId: string; positions: number; payMin: string; payMax: string; minYears: number; skills: string[]; description: string
  status: JobOpening['status']; opened: string; createdBy: string | null; hired: number; rev?: string }
export interface SApplicant { id: string; jobId: string; name: string; nationality: string; email: string; phone: string; source: Applicant['source']; applied: string; years: number; skills: string[]; expected: string
  stage: Applicant['stage']; ivDate: string | null; ivWith: string | null; ivScore: number | null; ivNote: string | null; offerBasic: string | null; offerHousing: string | null; offerTransport: string | null
  offerJoin: string | null; offerSent: string | null; rejectReason: string | null; empId: string | null; empNo: string | null; rev?: string }
export const mapJob = (j: SJob): JobOpening => ({ id: j.id, no: j.no, title: j.title, department: j.department, branchId: j.branchId, positions: j.positions, payMin: n(j.payMin), payMax: n(j.payMax), minYears: j.minYears,
  skills: j.skills, description: j.description, status: j.status, opened: j.opened, by: j.createdBy ?? '', ...(j.rev ? { rev: j.rev } : {}) })
export const mapApplicant = (a: SApplicant): Applicant => ({ ...(a.rev ? { rev: a.rev } : {}), id: a.id, jobId: a.jobId, name: a.name, nationality: a.nationality, email: a.email, phone: a.phone, source: a.source, applied: a.applied, years: a.years,
  skills: a.skills, expected: n(a.expected), stage: a.stage,
  ...(a.ivDate ? { interview: { date: a.ivDate, with: a.ivWith ?? '', ...(a.ivScore ? { score: a.ivScore } : {}), ...(a.ivNote ? { note: a.ivNote } : {}) } } : {}),
  ...(a.offerJoin ? { offer: { basic: n(a.offerBasic), housing: n(a.offerHousing), transport: n(a.offerTransport), joinDate: a.offerJoin, sentOn: a.offerSent ?? '' } } : {}),
  ...(a.rejectReason ? { rejectReason: a.rejectReason } : {}), ...(a.empId ? { empId: a.empId } : {}) })
export const jobOnServer = (b: Omit<JobOpening, 'id' | 'no' | 'status' | 'opened' | 'by'>) => api<SJob>('POST', '/job-openings', { ...b, payMin: dec(b.payMin, 2), payMax: dec(b.payMax, 2) })
export const jobEditOnServer = (id: string, rev: string, b: Parameters<typeof jobOnServer>[0]) => api<SJob>('PUT', `/job-openings/${id}`, { ...b, payMin: dec(b.payMin, 2), payMax: dec(b.payMax, 2), rev })
export const jobStatusOnServer = (id: string, status: JobOpening['status']) => api<SJob>('POST', `/job-openings/${id}/status`, { status })
export const applicantOnServer = (jobId: string, b: Omit<Applicant, 'id' | 'jobId' | 'stage' | 'applied'>) => api<SApplicant>('POST', `/job-openings/${jobId}/applicants`, { ...b, expected: dec(b.expected, 2) })
export const applicantEditOnServer = (id: string, rev: string, b: Parameters<typeof applicantOnServer>[1]) => api<SApplicant>('PUT', `/applicants/${id}`, { ...b, expected: dec(b.expected, 2), rev })
export const applicantStepOnServer = (id: string, step: 'shortlist' | 'interview' | 'score' | 'offer' | 'hire' | 'reject', body: object = {}) => api<SApplicant>('POST', `/applicants/${id}/${step}`, body)

/* ---------------- expense claims ---------------- */
export interface SClaim { id: string; no: string; empId: string; empName: string; branchId: string; date: string; status: ExpenseClaim['status']; subtotal: string; vat: string; total: string; createdBy: string | null
  decidedBy: string | null; decidedOn: string | null; note: string; journalNo: string | null; paidOn: string | null; bankAccount: string | null; payJournalNo: string | null; lines: { account: string; description: string; amount: string; vat: string }[] }
export const mapClaim = (c: SClaim): ExpenseClaim => ({ id: c.id, no: c.no, empId: c.empId, empName: c.empName, branchId: c.branchId, date: c.date, status: c.status,
  lines: c.lines.map(l => ({ account: l.account, description: l.description, amount: n(l.amount), vat: n(l.vat) })),
  ...(c.decidedBy ? { decidedBy: c.decidedBy } : {}), ...(c.decidedOn ? { decidedOn: c.decidedOn } : {}), ...(c.note ? { note: c.note } : {}), ...(c.paidOn ? { paidOn: c.paidOn } : {}), ...(c.bankAccount ? { bankAccount: c.bankAccount } : {}) })
export const claimEmployeesOnServer = () => api<{ id: string; name: string; branchId: string }[]>('GET', '/expense-claims/employees')
export const claimOnServer = (b: { empId: string; lines: { account: string; description: string; amount: number; withVat: boolean }[] }) =>
  api<SClaim>('POST', '/expense-claims', { empId: b.empId, lines: b.lines.filter(l => l.description.trim() || l.amount).map(l => ({ account: l.account, description: l.description.trim(), amount: dec(l.amount, 2), withVat: l.withVat })) })
export const decideClaimOnServer = (id: string, approve: boolean, note: string) => api<SClaim>('POST', `/expense-claims/${id}/${approve ? 'approve' : 'reject'}`, { note })
export const payClaimOnServer = (id: string, bankAccount: string) => api<SClaim>('POST', `/expense-claims/${id}/pay`, { bankAccount })

/* ---------------- amortization of costs paid in advance ---------------- */
export interface SAmortization { id: string; no: string; name: string; expenseAccount: string; prepaidAccount: string; amount: string; start: string; months: number; branchId: string; costCentre: string | null
  paidFrom: string | null; openJournalNo: string | null; createdOn: string; createdBy: string | null; posted: { month: string; amount: string; journalNo: string | null }[]
  rev?: string; canEdit?: boolean; locks?: string[] }
export const mapAmortization = (a: SAmortization): Amortization => ({ rev: a.rev, canEdit: a.canEdit, locks: a.locks, branchId: a.branchId, id: a.id, no: a.no, name: a.name, expenseAccount: a.expenseAccount, prepaidAccount: a.prepaidAccount, amount: n(a.amount), start: a.start, months: a.months,
  ...(a.costCentre ? { cc: a.costCentre } : {}), ...(a.paidFrom ? { paidFrom: a.paidFrom } : {}), ...(a.openJournalNo ? { openJournalId: a.openJournalNo } : {}),
  posted: a.posted.map(x => ({ month: x.month, amount: n(x.amount), journalId: x.journalNo ?? '' })), by: a.createdBy ?? '', createdOn: a.createdOn })
export const amortizationOnServer = (b: { name: string; expenseAccount: string; amount: number; start: string; months: number; costCentre?: string; branchId: string; paidFrom?: string }) =>
  api<SAmortization>('POST', '/amortizations', { name: b.name.trim(), expenseAccount: b.expenseAccount, amount: dec(b.amount, 2), start: b.start, months: b.months, costCentre: b.costCentre || null, branchId: b.branchId, paidFrom: b.paidFrom || null })
export const amortizationEditOnServer = (id: string, rev: string, b: Omit<Parameters<typeof amortizationOnServer>[0], 'paidFrom'>) =>
  api<SAmortization>('PUT', `/amortizations/${id}`, { name: b.name.trim(), expenseAccount: b.expenseAccount, amount: dec(b.amount, 2), start: b.start, months: b.months, costCentre: b.costCentre || null, branchId: b.branchId, rev })
export const postAmortizationOnServer = (month: string) => api<{ month: string; date: string; posted: number }>('POST', '/amortizations/post', { month })

/* ---------------- recurring invoices, bills and journals ---------------- */
export interface SRecurring { id: string; no: string; name: string; kind: RecurKind; frequency: Frequency; start: string; end: string | null; nextRun: string; status: RecurringProfile['status']; branchId: string; memo: string
  customerId: string | null; supplierId: string | null; account: string | null; net: string | null; supplierRef: string; lines: { sku: string; description: string; qty: string; price: string }[] | null
  journal: { account: string; debit: string; credit: string; partyId?: string; taxCode?: string; narration?: string; costCentre?: string }[] | null; currency?: string | null; fxRate?: string | null; createdBy: string | null; created: { forDate: string; date: string; docId: string; docNo: string; total: string }[]; waiting?: { forDate: string; draftId: string; draftNo: string }[] }
export const mapRecurring = (r: SRecurring): RecurringProfile => ({ id: r.id, no: r.no, name: r.name, kind: r.kind, frequency: r.frequency, start: r.start, ...(r.end ? { end: r.end } : {}), nextRun: r.nextRun, status: r.status, branchId: r.branchId,
  memo: r.memo, by: r.createdBy ?? '', ...(r.currency && r.fxRate ? { fx: { currency: r.currency, rate: n(r.fxRate) } } : {}), ...(r.customerId ? { customerId: r.customerId } : {}), ...(r.lines ? { lines: r.lines.map(l => ({ sku: l.sku, description: l.description, qty: n(l.qty), price: n(l.price) })) } : {}),
  ...(r.supplierId ? { supplierId: r.supplierId, account: r.account ?? '', net: n(r.net), supplierRef: r.supplierRef } : {}), ...(r.journal ? { journal: r.journal.map(l => ({ account: l.account, debit: n(l.debit), credit: n(l.credit), ...(l.partyId ? { partyId: l.partyId } : {}), ...(l.taxCode ? { taxCode: l.taxCode } : {}), ...(l.narration ? { narration: l.narration } : {}), ...(l.costCentre ? { costCentre: l.costCentre } : {}) })) } : {}),
  ...(r.waiting?.length ? { waiting: r.waiting.map(w => ({ date: w.forDate, draftId: w.draftId, draftNo: w.draftNo })) } : {}),
  created: r.created.map(c => ({ date: c.forDate, docId: c.docId, docNo: c.docNo, total: n(c.total) })) })
export const recurringOnServer = (id: string | undefined, b: RecurInput & { branchId: string }) => api<SRecurring>(id ? 'PUT' : 'POST', id ? `/recurring/${id}` : '/recurring', {
  name: b.name.trim(), kind: b.kind, frequency: b.frequency, start: b.start, end: b.end || null, branchId: b.branchId, memo: (b.memo ?? '').trim(),
  ...(b.kind === 'invoice' ? { customerId: b.customerId, lines: (b.lines ?? []).filter(l => l.description.trim() || l.price || l.sku).map(l => ({ ...(l.sku ? { sku: l.sku } : {}), description: l.description.trim(), qty: dec(l.qty), price: dec(l.price, 4) })) } : {}),
  ...(b.kind === 'bill' ? { supplierId: b.supplierId, account: b.account, net: dec(b.net ?? 0, 2), supplierRef: (b.supplierRef ?? '').trim() } : {}),
  ...(b.kind === 'journal' ? { fx: b.fx ? { currency: b.fx.currency, rate: String(b.fx.rate) } : null, journal: (b.journal ?? []).filter(l => l.account && (l.debit || l.credit)).map(l => ({ account: l.account, debit: dec(l.debit || 0, 2), credit: dec(l.credit || 0, 2), ...(l.partyId ? { partyId: l.partyId } : {}), ...(l.taxCode ? { taxCode: l.taxCode } : {}), ...(l.narration ? { narration: l.narration } : {}), ...(l.costCentre ? { costCentre: l.costCentre } : {}) })) } : {}) })
type RecurMade = { made: { profile: string; forDate: string; date: string; docId: string; docNo: string; total: string; /** kept as a draft that waits for approval */ waiting?: string }[] }
export const runRecurringOnServer = (id?: string, mode: 'due' | 'now' = 'due') => api<RecurMade>('POST', id ? `/recurring/${id}/run` : '/recurring/run-due', id ? { mode } : {})
export const recurringStatusOnServer = (id: string, status: RecurringProfile['status']) => api<SRecurring>('POST', `/recurring/${id}/status`, { status })
export const skipRecurringOnServer = (id: string) => api<SRecurring>('POST', `/recurring/${id}/skip`, {})

/* ---------------- supplier and customer advances ---------------- */
export interface SAdvance { id: string; docNo: string; kind: 'customer' | 'supplier'; date: string; partyId: string; branchId: string; amount: string; bankAccount: string; recoveryPct: string | null; orderId: string | null; orderNo: string | null
  ref: string; note: string; postedBy: string | null; left: string; vat?: string; vatLeft?: string; uses: { id: string; kind: 'apply' | 'refund' | 'release'; reverses?: string | null; auto?: boolean; docId: string | null; docNo: string | null; date: string; amount: string; bankAccount: string | null; reason: string }[] }
export const mapSupplierAdvance = (a: SAdvance): SupplierAdvance => ({ id: a.id, no: a.docNo, date: a.date, supplierId: a.partyId, ...(a.orderId ? { poId: a.orderId } : {}), amount: n(a.amount), bankAccount: a.bankAccount, ...(a.ref ? { ref: a.ref } : {}),
  recoveryPct: n(a.recoveryPct ?? 100), note: a.note, by: a.postedBy ?? '', uses: mapUses(a.uses), recoveries: a.uses.filter(u => u.kind !== 'refund').map(u => ({ id: u.id, billId: u.docId ?? '', date: u.date, amount: n(u.amount) })) })
export const mapCustomerAdvance = (a: SAdvance): CustomerAdvance => ({ id: a.id, no: a.docNo, date: a.date, customerId: a.partyId, amount: n(a.amount), bankAccount: a.bankAccount, ref: a.ref, note: a.note, by: a.postedBy ?? '',
  ...(n(a.vat ?? 0) > 0 ? { vat: n(a.vat) } : {}),
  ...(a.orderId ? { soId: a.orderId } : {}), uses: mapUses(a.uses), applied: a.uses.filter(u => u.kind !== 'refund').map(u => ({ id: u.id, invoiceId: u.docId ?? '', date: u.date, amount: n(u.amount) })),
  refunds: a.uses.filter(u => u.kind === 'refund').map(u => ({ id: u.id, date: u.date, amount: n(u.amount), bankAccount: u.bankAccount ?? '', reason: u.reason })) })
/** Pay an advance to a supplier, or receive one from a customer. Against an order it takes the order's branch. */
export const partyAdvanceOnServer = (kind: 'supplier' | 'customer', b: { partyId: string; amount: number; bankAccount: string; branchId?: string; orderId?: string; recoveryPct?: number; ref?: string; note?: string; withVat?: boolean }) =>
  api<SAdvance>('POST', `/${kind}-advances`, { partyId: b.partyId, amount: dec(b.amount, 2), bankAccount: b.bankAccount, ...(b.orderId ? { orderId: b.orderId } : { branchId: b.branchId }),
    ...(kind === 'supplier' ? { recoveryPct: b.recoveryPct ?? 100 } : {}), ...(kind === 'customer' && b.withVat ? { withVat: true } : {}), ref: (b.ref ?? '').trim(), note: (b.note ?? '').trim() })
/** Set part of an advance against one of the party's open bills (supplier) or invoices (customer). */
export const applyPartyAdvanceOnServer = (kind: 'supplier' | 'customer', id: string, docId: string, amount: number) => api<SAdvance>('POST', `/${kind}-advances/${id}/apply`, { docId, amount: dec(amount, 2) })
/** Client list 23 Dec (DA-03): take an allocation back, or move it to another open document at once. */
export const releaseAdvanceOnServer = (kind: 'supplier' | 'customer', id: string, b: { useId: string; reason: string; toDocId?: string }) =>
  api<SAdvance & { movedAmount: string | null }>('POST', `/${kind}-advances/${id}/release`, { useId: b.useId, reason: b.reason.trim(), ...(b.toDocId ? { toDocId: b.toDocId } : {}) })
export const refundCustomerAdvanceOnServer = (id: string, b: { amount: number; bankAccount: string; reason: string }) => api<SAdvance>('POST', `/customer-advances/${id}/refund`, { amount: dec(b.amount, 2), bankAccount: b.bankAccount, reason: b.reason.trim() })

/* ---------------- landed cost vouchers ---------------- */
export interface SLandedReceipt { id: string; docNo: string; date: string; poId: string | null; poNo: string; supplierId: string; wh: string; branchId: string }
export interface SLanded { id: string; docNo: string; date: string; receiptId: string; receiptNo: string; poId: string | null; poNo: string; goodsSupplierId: string | null; supplierId: string | null; supplierInvoiceNo: string; chargeBillId: string | null; chargeBillNo: string | null
  allocateBy: 'value' | 'qty'; total: string; createdBy: string | null; payableAccount?: string | null; charges: { label: string; amount: string; vat: boolean }[]
  alloc: { poId: string | null; poLineNo: number | null; lineNo: number | null; sku: string; qty: string; unitCost: string; amount: string; toStock: string; toCogs: string }[] }
export const mapLanded = (l: SLanded): LandedCost => ({ id: l.id, no: l.docNo, date: l.date, poId: l.poId ?? '', poNo: l.poNo, goodsSupplierId: l.goodsSupplierId ?? '', receiptNo: l.receiptNo, receiptId: l.receiptId, supplierId: l.supplierId ?? '', billId: l.chargeBillId ?? '', supplierRef: l.supplierInvoiceNo, ...(l.payableAccount ? { payableAccount: l.payableAccount } : {}),
  charges: l.charges.map(c => ({ label: c.label, amount: n(c.amount), vat: c.vat })), method: l.allocateBy, by: l.createdBy ?? '',
  alloc: l.alloc.map(a => ({ movementId: `${l.id}-${a.poId ?? ''}-${a.poLineNo ?? `x${a.lineNo}`}`, poId: a.poId, poLineNo: a.poLineNo, lineNo: a.lineNo, sku: a.sku, qty: n(a.qty), amount: n(a.amount), perUnit: n(a.qty) ? Math.round(n(a.amount) / n(a.qty) * 10000) / 10000 : 0, unitCost: n(a.unitCost) })) })
/** Landed costs that go with a goods receipt as it is posted: freight, customs duty and clearing, each from its own supplier. */
export interface LandedIn { allocateBy: 'value' | 'qty'; charges: { supplierId: string; supplierInvoiceNo: string; label: string; amount: string; vat: boolean; chargeType?: string }[] }
/** The vouchers a receipt made of them. */
export interface LandedMade { docNo: string; chargeBillNo: string | null; supplierId: string | null; payableAccount?: string | null; total: string }
const landedIn = (l: LandedIn) => ({ allocateBy: l.allocateBy, charges: l.charges.map(c => ({ ...c, supplierInvoiceNo: c.supplierInvoiceNo.trim(), label: c.label.trim(), amount: dec(Number(c.amount), 2) })) })
const landedBody = (l?: LandedIn) => l?.charges.length ? { landed: landedIn(l) } : {}
/** Landed costs added to a goods receipt afterwards: one voucher for each supplier invoice, the first one answered with all of them in it. */
export const landedCostOnServer = (receiptId: string, l: LandedIn) => api<SLanded & { vouchers: LandedMade[] }>('POST', '/landed-costs', { receiptId, ...landedIn(l) })

/* ---------------- customer that is also a supplier: link and contra ---------------- */
export interface SContra { id: string; docNo: string; date: string; customerId: string; supplierId: string; amount: string; notes: string; journalNo: string | null }
/** Mark a customer as also a supplier (or the other way round): link an existing record, or create one with the same details. */
export const linkPartyOnServer = (type: 'customers' | 'suppliers', id: string, counterpartId?: string) =>
  api<Record<string, SParty>>('POST', `/${type}/${id}/link`, counterpartId ? { counterpartId } : {})
/** Undo the link while nothing has been set off between the two. */
export const unlinkPartyOnServer = (type: 'customers' | 'suppliers', id: string) => api('POST', `/${type}/${id}/unlink`, {})
/** Set off what they owe us against what we owe them: oldest invoices against oldest bills, Dr Payable, Cr Receivable. */
export const contraOnServer = (b: { partyId: string; amount: number; date: string; notes: string }) =>
  api<{ docNo: string; amount: string; journal: string | null }>('POST', '/contras', { partyId: b.partyId, amount: dec(b.amount, 2), date: b.date, notes: b.notes })

/* ---------------- extra addresses and merging customers ---------------- */
export interface PartyAddress { id: string; label: string; address: string; address2: string; area: string; city: string; state: string; country: string; poBox: string; postalCode: string; contact: string; phone: string; defaultDelivery: boolean; active: boolean; version: number }
export type PartyAddressIn = Omit<PartyAddress, 'id' | 'active' | 'version'>
export const partyAddressesOnServer = (kind: 'customers' | 'suppliers', id: string) => api<PartyAddress[]>('GET', `/${kind}/${encodeURIComponent(id)}/addresses`)
export const partyAddressSaveOnServer = (kind: 'customers' | 'suppliers', id: string, a: PartyAddressIn, was?: { id: string; version: number; active: boolean }) =>
  api<PartyAddress>(was ? 'PUT' : 'POST', `/${kind}/${encodeURIComponent(id)}/addresses${was ? `/${was.id}` : ''}`, was ? { ...a, active: was.active, version: was.version } : a)

export type CustomerTake = 'contact' | 'phone' | 'email' | 'trn' | 'address' | 'licence' | 'category' | 'customerType'
export interface MergeCounts { moves: { contacts: number; addresses: number; activities: number; deals: number; enquiries: number }; stays: { quotations: number; orders: number; invoices: number } }
export const customerMergeCheckOnServer = (id: string, from: string) => api<MergeCounts>('GET', `/customers/${encodeURIComponent(id)}/merge?from=${encodeURIComponent(from)}`)
export const customerMergeOnServer = (id: string, from: string, take: CustomerTake[]) => api<MergeCounts & { waiting?: { message: string } }>('POST', `/customers/${encodeURIComponent(id)}/merge`, { from, take })

/* ---------------- active / inactive masters ---------------- */
/** Switch an item, customer or supplier on or off. Inactive ones leave lists and new documents; history and reports keep them. */
export async function setActiveOnServer(kind: 'items' | 'customers' | 'suppliers', id: string, active: boolean) {
  const cur = await api<Record<string, unknown> & { version: number }>('GET', `/${kind}/${encodeURIComponent(id)}`)
  return api('PUT', `/${kind}/${encodeURIComponent(id)}`, { ...cur, active })
}

/* ---------------- the general ledger ---------------- */
interface SGl { id: string; docNo: string; date: string; sourceType: string; sourceId: string; sourceNo?: string | null; narration: string; branchId: string; currency?: string | null; fxRate?: string | number | null; lines: { account: string; debit: string | number; credit: string | number; costCentre: string | null; partyId: string | null; branchId: string; narration?: string | null; fxAmount?: string | number | null }[] }
const GL_SOURCE: Record<string, SourceKind> = { sales_invoice: 'invoice', purchase_bill: 'bill', customer_receipt: 'payment', supplier_payment: 'payment', manual: 'journal', purchase_return: 'prn', pdc: 'pdc', supplier_advance: 'advance', customer_advance: 'cadvance', expense_claim: 'claim', work_order: 'wo', subcontract_order: 'sco' }
/** A server journal as the finance screens use it; the cost centre of a line is its own, else its branch. */
const mapGl = (j: SGl): JournalEntry => ({ id: j.id, date: String(j.date).slice(0, 10), docNo: j.docNo, ref: j.sourceNo || j.docNo, memo: j.narration,
  source: GL_SOURCE[j.sourceType] ? { kind: GL_SOURCE[j.sourceType]!, id: j.sourceId } : null, ...(j.sourceType === 'manual' ? { manual: true } : {}), cc: j.branchId,
  // a journal entered in a foreign currency: each line's amount as typed, or worked out from the rate where it was not kept
  ...(j.sourceType === 'manual' && j.currency && n(j.fxRate) > 0 ? { currency: j.currency } : {}),
  lines: j.lines.map(l => ({ account: l.account, debit: n(l.debit), credit: n(l.credit), ...(j.sourceType === 'manual' && j.currency && n(j.fxRate) > 0 ? { fx: l.fxAmount != null ? n(l.fxAmount) : round2((n(l.debit) + n(l.credit)) / n(j.fxRate)) } : {}), ...(l.costCentre ? { cc: l.costCentre } : {}), ...(l.branchId ? { br: l.branchId } : {}), ...(l.partyId ? { party: l.partyId } : {}), ...(l.narration ? { note: l.narration } : {}) })) })

/* ---------------- manual journals ---------------- */
interface SJournalRow { docNo: string; date: string; sourceType: string; sourceId: string; narration: string; account: string; debit: string; credit: string; branchId: string
  /** entered in a foreign currency: the currency, its rate and the line's amount in it */ currency?: string | null; fxRate?: string | null; fxAmount?: string | null; costCentre?: string | null }
/** The journals behind the ledger's rows, in the order they came, each one's lines in the order they were entered. */
function journalsFrom(rows: SJournalRow[]): ManualJournal[] {
  const byJv = new Map<string, ManualJournal>()
  for (const r of rows) {
    const j = byJv.get(r.docNo) ?? { id: r.sourceId, no: r.docNo, date: String(r.date).slice(0, 10), memo: r.narration, lines: [], ...(r.currency && r.fxRate ? { fx: { currency: r.currency, rate: n(r.fxRate), lines: [] } } : {}) }
    j.lines.push({ account: r.account, debit: n(r.debit), credit: n(r.credit), ...(r.costCentre ? { costCentre: r.costCentre } : {}) })
    j.fx?.lines.push({ debit: n(r.debit) ? n(r.fxAmount) : 0, credit: n(r.credit) ? n(r.fxAmount) : 0 })
    byJv.set(r.docNo, j)
  }
  return [...byJv.values()]
}
/** One journal by its number or id: an older one, or one a document or a month's depreciation posted, is not in the list kept on this screen. */
export const oneJournalOnServer = async (ref: string): Promise<(ManualJournal & { manual: boolean }) | null> => {
  const rows = await api<SJournalRow[]>('GET', `/journals?ref=${encodeURIComponent(ref)}&limit=500`)
  const j = journalsFrom(rows)[0]
  return j ? { ...j, manual: rows[0].sourceType === 'manual' } : null
}
/** A manual journal: debits must equal credits; the branch is the one in view, else the user's first. */
export const journalOnServer = (j: { date: string; narration: string; branchId?: string; costCentre?: string; lines: { account: string; debit: number; credit: number; partyId?: string; taxCode?: string; narration?: string; costCentre?: string }[]; fx?: { currency: string; rate: number } }) =>
  api<{ id: string; docNo: string; sourceId: string; total: string }>('POST', '/journals', { date: j.date, narration: j.narration.trim(), ...(j.branchId ? { branchId: j.branchId } : {}), ...(j.costCentre ? { costCentre: j.costCentre } : {}),
    lines: j.lines.filter(l => l.debit || l.credit).map(l => ({ account: l.account, debit: dec(l.debit, 2), credit: dec(l.credit, 2), ...(l.partyId ? { partyId: l.partyId } : {}), ...(l.taxCode ? { taxCode: l.taxCode } : {}), ...(l.narration?.trim() ? { narration: l.narration.trim() } : {}), ...(l.costCentre ? { costCentre: l.costCentre } : {}) })), ...(j.fx ? { fx: { currency: j.fx.currency, rate: String(j.fx.rate) } } : {}) })

/* ---------------- setup: branches, warehouses, accounts, units, users, roles ---------------- */
/** The modules the server knows for permissions; other screens follow these. */
export const SERVER_MODULES = ['reports', 'inventory', 'procurement', 'sales', 'finance', 'crm', 'hr', 'projects', 'manufacturing', 'branches', 'settings'] as const
export const branchOnServer = (b: { code: string; name: string; city: string }) => api<{ id: string }>('POST', '/branches', { code: b.code.trim(), name: b.name.trim(), city: b.city.trim() })
export const branchEditOnServer = (id: string, b: { name: string; city: string }) => api<{ ok: true }>('PATCH', `/branches/${id}`, { name: b.name.trim(), city: b.city.trim() })
export const warehouseEditOnServer = (id: string, name: string) => api<{ ok: true }>('PATCH', `/warehouses/${id}`, { name: name.trim() })
export const warehouseOnServer = (w: { code: string; name: string; branchId: string }) => api<{ id: string }>('POST', '/warehouses', { code: w.code.trim(), name: w.name.trim(), branchId: w.branchId })
/** A new ledger account. Leave the code out and the server gives it the next code of its group. */
export const accountOnServer = (a: { code?: string; name: string; type: AccountType; groupId?: string }) => api<{ code: string }>('POST', '/accounts', { ...(a.code?.trim() ? { code: a.code.trim() } : {}), name: a.name.trim(), type: a.type, ...(a.groupId ? { groupId: a.groupId } : {}) })
/** Rename an account; its type, bank flag and active state stay as they are. */
/** type: the nature of the group it moves to; left out = unchanged. */
export async function renameAccountOnServer(code: string, name: string, groupId?: string, type?: AccountType) {
  const cur = (await api<{ code: string; name: string; type: AccountType; bank: boolean; active: boolean; version: number }[]>('GET', '/accounts')).find(a => a.code === code)
  if (!cur) throw new ApiError(404, `No account ${code}.`)
  return api('PUT', `/accounts/${code}`, { name: name.trim(), type: type ?? cur.type, bank: cur.bank, active: cur.active, version: cur.version, ...(groupId !== undefined ? { groupId } : {}) })
}
/** Account groups (Tally style): your own groups and sub-groups under the fixed main groups. */
export const groupCreateOnServer = (g: { name: string; parentId: string }) => api<{ id: string; name: string }>('POST', '/account-groups', { name: g.name.trim(), parentId: g.parentId })
export async function groupUpdateOnServer(id: string, g: { name: string; parentId: string }) {
  const cur = (await api<{ id: string; version: number }[]>('GET', '/account-groups')).find(x => x.id === id)
  if (!cur) throw new ApiError(404, 'Group not found.')
  return api('PUT', `/account-groups/${encodeURIComponent(id)}`, { name: g.name.trim(), parentId: g.parentId, version: cur.version })
}
export const groupDeleteOnServer = (id: string) => api('DELETE', `/account-groups/${encodeURIComponent(id)}`)
/** A compound unit such as DZN of 12 PCS. */
export const compoundUnitEditOnServer = (code: string, c: { first: string; factor: number; second: string }) => api<{ code: string }>('PUT', `/uom-compounds/${encodeURIComponent(code)}`, c)
export const compoundUnitOnServer = (c: { first: string; factor: number; second: string }) => api<{ code: string }>('POST', '/uom-compounds', c)
export const unitOnServer = (u: { code: string; name: string; whole: boolean; uqc?: string }) => api<{ code: string }>('POST', '/uoms', { code: u.code.trim().toUpperCase(), name: (u.name.trim() || u.code.trim()).slice(0, 40), decimals: u.whole ? 0 : 3, ...(u.uqc?.trim() ? { uqc: u.uqc.trim().toUpperCase() } : {}) })
/** BRD BR-11: a unit's description and UQC (its code and conversions stay). */
export const unitUpdateOnServer = (code: string, u: { name?: string; uqc?: string; whole?: boolean }) => api<{ code: string }>('PUT', `/uoms/${encodeURIComponent(code)}`, { ...(u.name?.trim() ? { name: u.name.trim().slice(0, 40) } : {}), ...(u.uqc !== undefined ? { uqc: u.uqc.trim().toUpperCase() } : {}), ...(u.whole !== undefined ? { decimals: u.whole ? 0 : 3 } : {}) })
export const userOnServer = (u: { name: string; email: string; username?: string; roleId: string; branches: 'all' | string[]; password: string }) => api<{ id: string; sameSignIn?: string | null }>('POST', '/users', u)
/** A new starting password for someone who forgot theirs: they change it at the next sign-in, and their sessions end. */
export const resetUserPasswordOnServer = (id: string, password: string) => api<{ ok: true }>('POST', `/users/${id}/reset-password`, { password })
export const patchUserOnServer = (id: string, patch: { roleId?: string; active?: boolean; branches?: 'all' | string[] }) => api('PATCH', `/users/${id}`, patch)
/** Save a role whole (creates it when new); only the modules the server knows are sent, with their screens' own ticks
 *  (16 Dec, like WB ERP). */
export const roleOnServer = (r: Role) => api('PUT', `/roles/${r.id}`, { name: r.name.trim() || 'Role', description: r.description ?? '',
  perms: { ...Object.fromEntries(SERVER_MODULES.map(m => [m, r.perms[m as keyof Role['perms']] ?? []])),
    ...Object.fromEntries(Object.entries(r.perms).filter(([k, v]) => k.includes(':') && (SERVER_MODULES as readonly string[]).includes(k.split(':')[0]!) && (v ?? []).length > 0)) },
  ...(r.roleDocsOnly !== undefined ? { roleDocsOnly: r.roleDocsOnly } : {}), ...(r.deliverNoStock !== undefined ? { deliverNoStock: r.deliverNoStock } : {}), ...(r.showItemCost !== undefined ? { showItemCost: r.showItemCost } : {}), ...(r.crmScope !== undefined ? { crmScope: r.crmScope } : {}) })
/** A customer's lead stage. */
export async function partyStageOnServer(id: string, stage: NonNullable<Party['stage']>) {
  const cur = await api<Record<string, unknown> & { version: number }>('GET', `/customers/${id}`)
  const keep = ['name', 'contact', 'phone', 'email', 'address', 'address2', 'area', 'city', 'state', 'poBox', 'postalCode', 'country', 'trn', 'creditDays', 'creditLimit', 'vatTreatment', 'currency', 'active']
  return api('PUT', `/customers/${id}`, { ...Object.fromEntries(keep.filter(k => cur[k] !== undefined && cur[k] !== null).map(k => [k, cur[k]])), stage, version: cur.version })
}

/* ---------------- sales returns (credit notes) ---------------- */
export interface SCredit { costCentre?: string | null; id: string; docNo: string; date: string; invoiceId: string | null; customerId: string; reason: string; returnWh: string | null; wh: string; subtotal: string; vat: string; total: string; roundOff?: string; postedBy: string | null; returnGroup?: string | null
  lines: { lineNo: number; sku: string; description?: string; qty: string; returnedQty: string; net: string; vat: string; docDiscount?: string; batches?: SavedLot[] }[] }
/** Goods back from the customer and a credit note against the invoice; the goods come back into stock where they were delivered from. */
export async function creditNoteOnServer(invoiceId: string, lines: { sku: string; qty: number }[], reason: string, warranty = false, roundOff?: number) {
  const inv = await api<SInv>('GET', `/sales-invoices/${invoiceId}`)
  const want = inv.lines.map((l, i) => ({ lineNo: (l as { lineNo?: number }).lineNo ?? i + 1, service: (l as { stock?: boolean }).stock === false, q: lines.find(x => x.sku === l.sku)?.qty ?? 0 })).filter(l => l.q > 0)
  return api<{ creditNote: { id: string; docNo: string; total: string; refundDue?: string } }>('POST', `/sales-invoices/${invoiceId}/credit-note`, { reason, ...adjOver({ roundOff }), /* a service is credited only: nothing of it was delivered, so nothing comes back into stock */ lines: want.map(l => ({ lineNo: l.lineNo, qty: dec(l.q), returnQty: l.service ? '0' : dec(l.q) })), ...warrantyOf(warranty) })
}

/* ---------------- quotations ---------------- */
export interface SQuote { createdBy?: string | null; acceptedBy?: string | null; acceptedOn?: string | null; versions?: { id: string; docNo: string; date: string; total: string; status: string }[] | null; sentOn?: string | null; sentVia?: string | null; sentTo?: string | null; version?: number; approval?: ApprovalView; wh?: string | null; currency?: string | null; fxRate?: string | null; id: string; docNo: string; date: string; validUntil: string; customerId?: string; branchId?: string; status: string; salesOrderId?: string | null; actions?: string[]
  vat?: string; roundOff?: string
  lines?: { lineNo?: number; sku: string; qty: string; unitPrice: string; discount: string; docDiscount?: string | null; net?: string; vat?: string; taxCode?: string; uom?: string | null; uomFactor?: string; uomMix?: boolean; description?: string }[]
  declines?: { lineNo: number; sku: string; qty: string; value: string; reason: string; at?: string }[] }
// BRD 20 Dec (BR-104, BR-107): a draft is submitted (ready to send), and is Sent only once it went to the customer
const Q_STATUS: Record<string, QuoteStatus> = { draft: 'Draft', ready: 'Ready to send', sent: 'Sent', accepted: 'Accepted', lost: 'Declined', revised: 'Revised' }
/** A document's currency as the screens keep it: nothing for AED. */
const fxOf = (x: { currency?: string | null; fxRate?: string | null; fxTotal?: string | null }) => (x.currency && x.fxRate ? { fx: { currency: x.currency, rate: n(x.fxRate), ...(x.fxTotal != null ? { total: n(x.fxTotal) } : {}) } } : {})
const payFx = (x: { currency?: string | null; fxRate?: string | null; fxAmount?: string | null; fxDiff?: string | null }) =>
  (x.currency && x.fxRate ? { fx: { currency: x.currency, rate: n(x.fxRate), amount: n(x.fxAmount), diff: n(x.fxDiff) } } : {})
function mapQuote(q: SQuote, wh: string): Quotation {
  return { id: q.id, no: q.docNo, date: String(q.date).slice(0, 10), validUntil: String(q.validUntil).slice(0, 10), customerId: q.customerId ?? '', wh, owner: '', ...(q.createdBy ? { madeBy: q.createdBy } : {}), ...(q.acceptedBy || q.acceptedOn ? { accepted: { ...(q.acceptedBy ? { by: q.acceptedBy } : {}), ...(q.acceptedOn ? { on: q.acceptedOn } : {}) } } : {}),
    ...(q.versions?.length ? { versions: q.versions.map(v => ({ id: v.id, no: v.docNo, date: v.date, total: n(v.total), status: Q_STATUS[v.status] ?? 'Sent' })) } : {}), status: Q_STATUS[q.status] ?? 'Sent',
    lines: (q.lines ?? []).map(l => ({ sku: l.sku, qty: n(l.qty), ...(l.lineNo ? { lineNo: l.lineNo } : {}), ...netLine(l), ...lineTotals(l), ...(l.taxCode ? { tax: l.taxCode } : {}), ...unitIn(l) })), ...(q.vat != null ? { vat: n(q.vat) } : {}), ...roundIn(q), ...(docDiscIn(q.lines ?? []) ? { discount: docDiscIn(q.lines ?? []) } : {}), ...(q.salesOrderId ? { soId: q.salesOrderId } : {}), ...(q.actions ? { actions: q.actions } : {}), ...fxOf(q), ...procOf(q),
    ...(q.sentOn && q.sentVia ? { sent: { on: String(q.sentOn).slice(0, 10), via: q.sentVia, ...(q.sentTo ? { to: q.sentTo } : {}) } } : {}), ...(q.version ? { version: q.version } : {}),
    ...(q.declines?.length ? { declines: q.declines.map(x => ({ lineNo: x.lineNo, sku: x.sku, qty: n(x.qty), value: n(x.value), reason: x.reason, ...(x.at ? { on: String(x.at).slice(0, 10) } : {}) })) } : {}) }
}
/** BRD 20 Dec (BR-104): a draft quotation submitted, ready to send. */
export const submitQuoteOnServer = (id: string) => api<SQuote>('POST', `/quotations/${id}/submit`, {})
/** BRD 20 Dec (BR-107): the quotation went to the customer (email, WhatsApp, by hand, by phone or other). */
export const markQuoteSentOnServer = (id: string, via: 'email' | 'whatsapp' | 'hand' | 'phone' | 'other', to = '', note = '') => api<SQuote>('POST', `/quotations/${id}/sent`, { via, to, note })
/** A quotation to a customer, from the branch of the warehouse chosen. */
type QLineIn = { sku: string; qty: number; price?: number; disc?: number; uom?: string; mix?: boolean; tax?: string; desc?: string }
const quoteLinesBody = (lines: QLineIn[]) => lines.map(l => ({ ...(l.price != null ? pctLine({ sku: l.sku, qty: l.qty, price: l.price, disc: l.disc, uom: l.uom, mix: l.mix, desc: l.desc }) : { sku: l.sku, qty: dec(l.qty), ...unitBody(l) }), ...(l.tax ? { taxCode: l.tax } : {}) }))
export const quotationOnServer = (q: { customerId: string; branchId: string; wh?: string; lines: QLineIn[]; docDisc?: number; roundOff?: number; fx?: { currency: string; rate: number }; draft?: boolean; validDays?: number; dealId?: string; /** the quotation this is a new version of */ revises?: string }) =>
  // client answer 15 Dec (4.2): each quoted line carries the tax code chosen on it, which goes on to its sales order
  // BRD 20 Dec (BR-104): draft saves it as a draft; left out, it is submitted (ready to send)
  api<SQuote & { autoSubmit?: AutoSubmit }>('POST', '/quotations', { customerId: q.customerId, branchId: q.branchId, ...(q.wh ? { wh: q.wh } : {}), lines: quoteLinesBody(q.lines), ...adjBody(q), ...saleFx(q.fx), ...(q.draft ? { draft: true } : {}), ...(q.validDays ? { validDays: q.validDays } : {}), ...(q.dealId ? { dealId: q.dealId } : {}), ...(q.revises ? { revises: q.revises } : {}) })
/** BRD 20 Dec (BR-105): change a quotation that is not accepted or declined; customer and branch stay, validity keeps its length. */
export const updateQuoteOnServer = (id: string, q: { customerId: string; branchId: string; wh?: string; date: string; validDays: number; version: number; lines: QLineIn[]; docDisc?: number; roundOff?: number; fx?: { currency: string; rate: number } }) =>
  api<SQuote>('PUT', `/quotations/${id}`, { customerId: q.customerId, branchId: q.branchId, ...(q.wh ? { wh: q.wh } : {}), date: q.date, validDays: Math.min(365, Math.max(1, q.validDays)), version: q.version, lines: quoteLinesBody(q.lines), ...adjBody(q), ...saleFx(q.fx) })
/** The customer accepted: a sales order with the quoted lines, shipped from the warehouse given. */
/** CRM: an enquiry (list prices filled in when left blank); closed as lost; marked quoted once its quotation is made. */
const enquiryBody = (e: { customerId: string; source: string; subject: string; owner: string; ownerId?: string; branchId?: string | null; wh?: string; campaignId?: string; lines: { sku: string; qty: number; price?: number; uom?: string; mix?: boolean; desc?: string }[] }) =>
  ({ customerId: e.customerId, source: e.source, subject: e.subject, ...ownBody(e), ...(e.wh ? { wh: e.wh } : {}), campaignId: e.campaignId ?? null, lines: e.lines.map(l => ({ sku: l.sku, qty: dec(l.qty), unitPrice: dec(l.price ?? 0), ...unitBody(l) })) })
export const enquiryOnServer = (e: Parameters<typeof enquiryBody>[0] & { draft?: boolean }) =>
  api<{ id: string; docNo: string; autoSubmit?: AutoSubmit }>('POST', '/enquiries', { ...enquiryBody(e), ...(e.draft ? { draft: true } : {}) })
/** BRD 20 Dec (BR-104, BR-105): change a draft or open enquiry; submit a draft (it is Open, ready to quote). */
export const updateEnquiryOnServer = (id: string, e: Parameters<typeof enquiryBody>[0]) => api<{ id: string; docNo: string }>('PUT', `/enquiries/${id}`, enquiryBody(e))
export const submitEnquiryOnServer = (id: string) => api<{ id: string; docNo: string }>('POST', `/enquiries/${id}/submit`, {})
export const loseEnquiryOnServer = (id: string, reason: string) => api('POST', `/enquiries/${id}/lose`, { reason })
/** Quote an enquiry: the quotation with its lines, then the enquiry marked quoted. */
export async function quoteEnquiryOnServer(e: { id: string; customerId: string; branchId: string; wh?: string; lines: { sku: string; qty: number; price: number; uom?: string; mix?: boolean; tax?: string; desc?: string }[]; draft?: boolean; validDays?: number; fx?: DFx } & Adjust) {
  const q = await quotationOnServer({ docDisc: e.docDisc, roundOff: e.roundOff, fx: e.fx, validDays: e.validDays, customerId: e.customerId, branchId: e.branchId, wh: e.wh, lines: e.lines, draft: e.draft })
  await api('POST', `/enquiries/${e.id}/quoted`, { quoteId: q.id })
  return q
}
/** CRM: a pipeline deal, with item lines or an estimated amount. */
export interface SDealIn { title: string; customerId: string; owner: string; ownerId?: string; branchId?: string | null; stage: string; expectedClose: string; wh?: string; amount?: number; source?: string; nextStep?: string
  lines: QLineIn[]; fx?: { currency: string; rate: number }; competitor?: string; contactId?: string; members?: string[] }
/** A new deal, or (with its id and version) the changes to one. */
export const dealOnServer = (x: SDealIn, was?: { id: string; version: number }) =>
  api<{ id: string; docNo: string }>(was ? 'PUT' : 'POST', was ? `/deals/${was.id}` : '/deals', { title: x.title, customerId: x.customerId, ...ownBody(x), ...(was ? { version: was.version } : { stage: x.stage }), expectedClose: x.expectedClose, ...(x.wh ? { wh: x.wh } : {}),
    ...(x.amount ? { amount: dec(x.amount, 2) } : {}), source: x.source ?? '', nextStep: x.nextStep ?? '', competitor: x.competitor ?? '', contactId: x.contactId || null, ...(x.members ? { members: x.members } : {}),
    ...(x.fx && x.fx.currency !== currencyCode() ? { fx: { currency: x.fx.currency, rate: String(x.fx.rate) } } : {}), lines: x.lines.map(l => ({ sku: l.sku, qty: dec(l.qty), unitPrice: dec(l.price ?? 0), ...unitBody(l) })) })
/** After how many quiet days an open deal is inactive, and after how many an overdue activity is reported to the manager. */
export const crmOutcomesOnServer = (outcomes: Outcome[]) => api('PUT', '/crm-setup/outcomes', { outcomes })
export const handOverOnServer = (ids: string[], ownerId: string, reason: string) => api<BulkOutcome[]>('POST', '/activities/hand-over', { ids, ownerId, reason })
export const crmLimitsOnServer = (x: { inactiveDays?: number; escalateDays?: number }) => api('PUT', '/crm-setup/limits', x)
export const dealStageOnServer = (id: string, stage: string, reason = '') => api('POST', `/deals/${id}/stage`, { stage, reason })
/** A won deal becomes a sales order with its lines; the deal is then closed. */
export async function convertDealOnServer(x: { id: string; customerId: string; wh: string; lines: { sku: string; qty: number; price: number }[] }) {
  const so = await api<{ id: string; docNo: string }>('POST', '/sales-orders', { customerId: x.customerId, wh: x.wh, ...saleBody(x.lines) })
  await api('POST', `/deals/${x.id}/stage`, { stage: 'Won', soId: so.id })
  return so
}
/** Accepted: a sales order with the quoted lines, from the quoted warehouse, then confirmed like any new order (stock
 *  reserved). Only an order over the customer's credit limit stays on credit hold (UAT review F04): a customer with no
 *  limit is never held. */
/** 21 Dec (client): a quoted line the customer declined on accepting: its line number, the quantity declined and why. */
export type QuoteDeclineIn = { lineNo: number; qty: number; reason: string }
export async function convertQuoteOnServer(id: string, wh?: string, edited?: { lines: SaleLine[]; docDisc?: number; roundOff?: number }, salesman?: { salesmanId?: string; customerRef?: string; costCentre?: string }, draft = false, declines: QuoteDeclineIn[] = [], accepted?: { by?: string; on?: string }, buyShort?: BuyShortBody) {
  // edited: the order as changed on accepting (lines edited, added or left out); the quotation stays as it was
  // Process Setup: where the company holds this step for approval, the document is sent for approval and says what it waits for
  const made = await orApproval('quotation', id, () => withFields(x => api<{ id: string; docNo: string; autoSubmit?: AutoSubmit; bought?: BoughtPO[] }>('POST', `/quotations/${id}/convert`, { ...(buyShort ? { buyShort } : {}), ...(accepted?.by?.trim() ? { acceptedBy: accepted.by.trim() } : {}), ...(accepted?.on ? { acceptedOn: accepted.on } : {}), ...(draft ? { draft: true } : {}), ...(wh ? { wh } : {}), ...(edited ? saleBody(edited.lines, edited.docDisc, edited.roundOff) : {}),
    ...(declines.length ? { declines: declines.map(x => ({ lineNo: x.lineNo, qty: dec(x.qty, 4), reason: x.reason.trim() })) } : {}), ...(salesman ? { salesmanId: salesman.salesmanId || null, ...ccBody(salesman.costCentre) } : {}), ...(salesman?.customerRef?.trim() ? { customerRef: salesman.customerRef.trim() } : {}), ...x })))
  if (made.waiting !== undefined) return { id: '', docNo: '', bought: undefined as BoughtPO[] | undefined, held: undefined as string | undefined, waiting: made.waiting as string | undefined }
  const so = made.done
  // 20 Dec (client): the order is saved as a draft; Confirm on the order submits it
  if (draft) return { ...so, held: undefined as string | undefined, waiting: undefined as string | undefined }
  try { const c = await orApproval('sales_order', so.id, () => api('POST', `/sales-orders/${so.id}/confirm`, {})); if (c.waiting !== undefined) return { ...so, held: undefined as string | undefined, waiting: c.waiting as string | undefined } }
  catch (e) {
    if (e instanceof ApiError && e.code === 'credit_limit') return { ...so, held: e.message, waiting: undefined as string | undefined }
    throw new ApiError(e instanceof ApiError ? e.status : 500, `Sales order ${so.docNo} was created but not confirmed: ${(e as Error).message}`)
  }
  return { ...so, held: undefined as string | undefined, waiting: undefined as string | undefined }
}
/** 21 Dec (client): declined quotation lines in a period, each with its reason, and the totals by reason. */
export const quoteDeclinesOnServer = (from?: string, to?: string) => api<{ rows: { quotationId: string; docNo: string; customerName: string; lineNo: number; sku: string; itemName: string | null; qty: string; value: string; reason: string; date: string }[]; byReason: { reason: string; lines: number; value: string }[] }>('GET', `/quotations/declined${from || to ? `?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}` : ''}`)
export const lostQuoteOnServer = (id: string, reason: string) => api('POST', `/quotations/${id}/lost`, { reason })

/* ---------------- stock adjustments: material issue and receipt, damage ---------------- */
export interface SAdj { id: string; docNo: string; date: string; wh: string; reason: string; notes: string; account: string | null; purpose: string | null; damageType: string | null; postedBy: string | null; projectId?: string | null; projectNo?: string | null; projectName?: string | null
  /** book, counted: on a stock count, what the system held and what was counted */
  lines: { sku: string; description?: string; qty: string; unitCost: string; book?: string; counted?: string }[] }
const ADJ_PURPOSE: Record<string, StockEntry['purpose']> = { issue: 'Material Issue', receipt: 'Material Receipt', damage: 'Damage', count: 'Stock Count' }
function mapAdjustment(a: SAdj): StockEntry | null {
  if (a.reason === 'opening') return null
  const purpose = ADJ_PURPOSE[a.purpose ?? ''] ?? (a.reason === 'damage' || a.reason === 'write_off' ? 'Damage' : a.reason === 'count' ? 'Stock Count' : a.lines.some(l => n(l.qty) > 0) ? 'Material Receipt' : 'Material Issue')
  return { id: a.id, no: a.docNo, date: String(a.date).slice(0, 10), purpose, wh: a.wh, account: a.account ?? '5100', reason: a.notes, by: a.postedBy ?? '',
    lines: a.lines.map(l => ({ sku: l.sku, qty: purpose === 'Stock Count' ? n(l.qty) : Math.abs(n(l.qty)), cost: n(l.unitCost), ...descIn(l), ...(l.counted != null ? { book: n(l.book), counted: n(l.counted) } : {}) })), ...(a.damageType ? { damageType: a.damageType } : {}), ...(a.projectId ? { projectId: a.projectId, projectName: `${a.projectNo} · ${a.projectName}` } : {}) }
}
/** Material issue (goods used), material receipt (goods in without an order) or damage, to the account chosen. */
export function stockEntryOnServer(e: { purpose: 'Material Issue' | 'Material Receipt' | 'Damage'; wh: string; account: string; reason: string; damageType?: string; projectId?: string; /** the account is the one the form starts with, so an item's own stock adjustment account comes first */ accountDefault?: boolean; lines: { sku: string; qty: number; cost?: number; desc?: string; lot?: LotIn }[] }) {
  const out = e.purpose !== 'Material Receipt'
  return api<{ id: string; docNo: string }>('POST', '/adjustments', {
    wh: e.wh, reason: e.purpose === 'Damage' ? 'damage' : out ? 'other' : 'found', purpose: e.purpose === 'Damage' ? 'damage' : out ? 'issue' : 'receipt',
    account: e.account, ...(e.accountDefault ? { accountDefault: true } : {}), notes: e.reason, ...(e.damageType ? { damageType: e.damageType } : {}), ...(e.projectId ? { projectId: e.projectId } : {}),
    lines: e.lines.map(l => ({ sku: l.sku, qty: dec(out ? -l.qty : l.qty), ...(!out ? { unitCost: dec(l.cost ?? 0), ...lotBody(l) } : {}), ...descBody(l) })),
  })
}

/* ---------------- stock transfers ---------------- */
export interface STransfer { approval?: ApprovalView; id: string; docNo: string; date: string; fromWh: string; toWh: string; fromName?: string; toName?: string; fromBranchName?: string; toBranchName?: string; status: string; notes?: string; dispatchedAt?: string | null; actions?: string[]
  kind?: string; neededBy?: string | null; reason?: string; rejectReason?: string | null; decidedByName?: string | null; vehicle?: string | null; driver?: string | null
  lines?: { lineNo: number; sku: string; description?: string; qty: string; dispatched: string; received: string; inTransit: string; sentValue?: string; receivedValue?: string
    requested?: string | null; approveReason?: string | null; short?: string; shortReason?: string | null; returned?: string; writtenOff?: string; returnedValue?: string; writtenOffValue?: string; batches?: SavedLot[] | null }[] }
const TR_STATUS: Record<string, TransferStatus> = { draft: 'Draft', dispatched: 'In Transit', partly_received: 'Partially Received', received: 'Received',
  requested: 'Requested', approved: 'Approved', part_approved: 'Part approved', rejected: 'Rejected' }
/** BR-109: stages before anything leaves the sender (a refused transfer had left, and came back). */
const NOT_SENT = new Set(['draft', 'requested', 'approved', 'part_approved'])
function mapTransfer(t: STransfer): Transfer {
  const lines = (t.lines ?? []).map(l => ({ sku: l.sku, qty: n(l.qty), received: n(l.received), ...descIn(l), ...lotsIn(l),
    ...(l.requested != null || l.short != null ? { lineNo: l.lineNo, requested: l.requested != null ? n(l.requested) : null, approveReason: l.approveReason ?? null, short: n(l.short ?? 0), shortReason: l.shortReason ?? null, returned: n(l.returned ?? 0), writtenOff: n(l.writtenOff ?? 0) } : {}),
    ...(l.sentValue != null && l.returnedValue != null ? { transitValue: round2(n(l.sentValue) - n(l.receivedValue ?? 0) - n(l.returnedValue) - n(l.writtenOffValue ?? 0)) } : {}) }))
  const at = (x?: string | null) => (x ? String(x).slice(0, 10) : t.date)
  // what the dispatch and receipts posted, to the fils (the panel's value card shows these, not today's average cost)
  const posted = (t.lines ?? []).some(l => l.sentValue != null)
    ? { value: { sent: round2((t.lines ?? []).reduce((s, l) => s + n(l.sentValue ?? 0), 0)), received: round2((t.lines ?? []).reduce((s, l) => s + n(l.receivedValue ?? 0), 0)) } } : {}
  return { id: t.id, no: t.docNo, date: String(t.date).slice(0, 10), fromWh: t.fromWh, toWh: t.toWh, status: TR_STATUS[t.status] ?? 'Draft', note: t.notes ?? '', lines, ...posted, ...procOf(t), ...(t.actions ? { actions: t.actions } : {}), ...(t.fromName ? { fromName: t.fromName } : {}), ...(t.toName ? { toName: t.toName } : {}), ...(t.fromBranchName ? { fromBranchName: t.fromBranchName } : {}), ...(t.toBranchName ? { toBranchName: t.toBranchName } : {}),
    ...(t.kind ? { kind: t.kind === 'request' ? 'request' as const : 'transfer' as const, neededBy: t.neededBy ?? null, reason: t.reason ?? '', rejectReason: t.rejectReason ?? null, decidedBy: t.decidedByName ?? null, vehicle: t.vehicle ?? null, driver: t.driver ?? null } : {}),
    ...(!NOT_SENT.has(t.status) && !(t.status === 'rejected' && !t.dispatchedAt) ? { dispatch: { id: `${t.id}-d`, no: t.docNo, date: at(t.dispatchedAt), lines: lines.map(l => ({ sku: l.sku, qty: l.qty })) } as Transfer['dispatch'] } : {}),
    receipts: lines.some(l => l.received > 0) ? [{ id: `${t.id}-r`, no: t.docNo, date: at(t.dispatchedAt), lines: lines.filter(l => l.received > 0).map(l => ({ sku: l.sku, qty: l.received })) } as Transfer['receipts'][number]] : [] }
}
/** A transfer between warehouses: saved as a draft, and dispatched straight away when asked. */
/** 22 Dec (PROfixs save concept): Save keeps the transfer as a draft; Submit on it dispatches it, or sends it for approval. */
export const transferOnServer = (t: { fromWh: string; toWh: string; note: string; lines: QtyLine[] }) =>
  withFields(x => api<STransfer & { autoSubmit?: AutoSubmit }>('POST', '/transfers', { fromWh: t.fromWh, toWh: t.toWh, notes: t.note, lines: t.lines.map(l => ({ sku: l.sku, qty: dec(l.qty), ...descBody(l) })), ...x, draft: true }))
/** Change a transfer (or a stock request) that is still a draft: it stays a draft until it is submitted. */
export async function updateTransferOnServer(id: string, t: { fromWh: string; toWh: string; note: string; lines: QtyLine[]; request?: { neededBy?: string; reason: string } }) {
  const cur = await api<STransfer & { version: number }>('GET', `/transfers/${id}`)
  return withFields(x => api<STransfer>('PUT', `/transfers/${id}`, { version: cur.version, date: String(cur.date).slice(0, 10), fromWh: t.fromWh, toWh: t.toWh, notes: t.note, lines: t.lines.map(l => ({ sku: l.sku, qty: dec(l.qty), ...descBody(l) })),
    ...(t.request ? { reason: t.request.reason, neededBy: t.request.neededBy || null } : {}), ...x }))
}
/** Submit a draft transfer: dispatched, or sent for approval where Process Setup asks for it. */
export async function submitTransferOnServer(id: string) {
  const g = await orApproval('transfer', id, () => dispatchTransferOnServer(id))
  return { waiting: g.waiting as string | undefined }
}
export const dispatchTransferOnServer = (id: string, carrier?: { vehicle?: string; driver?: string }) => api<STransfer>('POST', `/transfers/${id}/dispatch`, carrier ? { ...(carrier.vehicle ? { vehicle: carrier.vehicle } : {}), ...(carrier.driver ? { driver: carrier.driver } : {}) } : {})
/** Receive at the destination: the quantities given per item (a partial receipt leaves the rest in transit). */
export async function receiveTransferOnServer(id: string, lines: { sku: string; qty: number }[], shorts?: { sku: string; qty: number; reason: string }[]) {
  const cur = await api<STransfer>('GET', `/transfers/${id}`)
  // BR-109: a short or damaged quantity, with its reason, goes on the same line and stays in transit
  const want = (cur.lines ?? []).map(l => { const s = shorts?.find(x => x.sku === l.sku && x.qty > 0); return { lineNo: l.lineNo, qty: dec(lines.find(x => x.sku === l.sku)?.qty ?? 0), ...(s ? { short: dec(s.qty), shortReason: s.reason } : {}) } })
    .filter(l => Number(l.qty) > 0 || 'short' in l)
  return api<STransfer>('POST', `/transfers/${id}/receive`, { lines: want })
}
/* BR-109: transfer requests between branches */
export interface TransferSource { id: string; code: string; name: string; branchId: string; branchName: string }
export const transferSourcesOnServer = () => api<TransferSource[]>('GET', '/transfers/sources')
export const sourceStockOnServer = (wh: string) => api<{ sku: string; available: string; onHand: string }[]>('GET', `/stock?wh=${encodeURIComponent(wh)}`)
export const requestTransferOnServer = (r: { fromWh: string; toWh: string; neededBy?: string; reason: string; note: string; lines: QtyLine[] }) =>
  api<STransfer & { autoSubmit?: AutoSubmit }>('POST', '/transfers/request', { draft: true, fromWh: r.fromWh, toWh: r.toWh, reason: r.reason, notes: r.note, ...(r.neededBy ? { neededBy: r.neededBy } : {}), lines: r.lines.map(l => ({ sku: l.sku, qty: dec(l.qty), ...descBody(l) })) })
export const submitTransferRequestOnServer = (id: string) => api<STransfer>('POST', `/transfers/${id}/submit-request`, {})
export const approveTransferOnServer = (id: string, lines: { lineNo: number; qty: number; reason?: string }[]) =>
  api<STransfer>('POST', `/transfers/${id}/approve`, { lines: lines.map(l => ({ lineNo: l.lineNo, qty: dec(l.qty), ...(l.reason ? { reason: l.reason } : {}) })) })
export const rejectTransferOnServer = (id: string, reason: string) => api<STransfer>('POST', `/transfers/${id}/reject`, { reason })
export const refuseTransferOnServer = (id: string, reason: string) => api<STransfer>('POST', `/transfers/${id}/refuse`, { reason })
export const settleTransferOnServer = (id: string, how: 'return' | 'write-off', reason: string) => api<STransfer>('POST', `/transfers/${id}/${how}`, { reason })
export const cancelTransferOnServer = (id: string) => api('POST', `/transfers/${id}/cancel`, {})

/* ---------------- flows moved to the server ---------------- */
const dec = (x: number, dp = 4) => (Math.round(x * 10 ** dp) / 10 ** dp).toString()

export function itemBody(i: Item) {
  return { sku: i.sku.trim().toUpperCase(), name: i.name.trim(), barcode: i.barcode?.trim() || undefined, uom: i.uom,
    // filed in the category tree: the server fills the stock category and group from the node
    ...(i.catId !== undefined ? { catId: i.catId || null, category: i.catId ? '' : i.category, group: i.catId ? '' : i.group } : { category: i.category, group: i.group }),
    ...(i.spec ? { spec: i.spec } : {}), stdCost: dec(i.cost), salePrice: dec(i.price), minPrice: dec(i.minPrice ?? 0), reorderLevel: i.kind ? '0.00' : dec(i.reorderLevel),
    ...(i.hsCode ? { hsCode: i.hsCode } : {}), ...(i.origin ? { origin: i.origin } : {}), batchTracked: !i.kind && !!i.batchTracked, kind: i.kind ?? 'stock',
    brand: i.brand ?? '', division: i.division ?? '', department: i.department ?? '', itemType: i.itemType ?? '',
    ...(i.oldCode !== undefined ? { oldCode: i.oldCode.trim() || null } : {}), partNumber: i.partNumber?.trim() ?? '', description: i.description?.trim() ?? '', shelfLifeDays: i.batchTracked ? Math.max(0, Math.floor(i.shelfLifeDays ?? 0)) : 0,
    // only a stock item is tracked by serial (a service or non-stock item never is, even if the box was ticked before it changed)
    serialTracked: !i.kind && !!i.serialTracked, serialPrefix: !i.kind && i.serialTracked ? (i.serialPrefix ?? '').trim().toUpperCase() : '', bin: i.bin?.trim() ?? '',
    color: i.color ?? '', finish: i.finish ?? '', size: i.size ?? '',
    // the item's VAT (the item import fills it in): left out, a new item gets the standard rate and another keeps its own
    ...(i.taxCode ? { taxCode: i.taxCode } : {}),
    ...(i.hasExpiry !== undefined ? { hasExpiry: !!i.hasExpiry && !!i.batchTracked } : {}),
    ...(i.costCentre !== undefined ? { costCentre: i.costCentre } : {}), ...(i.fields ? { attrs: i.fields } : {}),
    // a unit's further barcodes: left out, the server keeps those the item has
    ...(i.moreBarcodes ? { moreBarcodes: i.moreBarcodes.filter(b => b.uom && b.barcode.trim()).map(b => ({ uom: b.uom, barcode: b.barcode.trim() })) } : {}),
    // packs: sent only when the screen knows them, so a save never drops packs it did not show
    ...(i.uoms ? { units: i.uoms.filter(u => u.uom && u.factor > 1).map(u => ({ uom: u.uom, factor: dec(u.factor, 6), barcode: u.barcode?.trim() || null, price: u.price != null ? dec(u.price) : null })),
      buyUom: i.buyUom && i.buyUom !== i.uom ? i.buyUom : null, sellUom: i.sellUom && i.sellUom !== i.uom ? i.sellUom : null } : {}) }
}
export function partyBody(p: Omit<Party, 'id' | 'code'>) {
  return { name: p.name.trim(), contact: p.contact, phone: p.phone, email: p.email, city: p.city, trn: p.trn?.trim() || null, creditDays: p.creditDays,
    ...('freezeDays' in p ? { freezeDays: p.freezeDays ?? null } : {}),
    ...(p.creditLimit !== undefined ? { creditLimit: dec(p.creditLimit, 2) } : {}), ...(p.vatTreatment ? { vatTreatment: p.vatTreatment } : {}), ...(p.stage ? { stage: p.stage } : {}),
    category: p.category ?? '', customerType: p.customerType ?? '', slab: p.slab ?? '', ...('department' in p ? { department: p.department ?? '' } : {}), ...(p.area !== undefined ? { area: p.area } : {}),
    // the billing currency picked on the form (round 3, 13 Dec: it was not sent, so a new party always got the base currency)
    ...(p.currency ? { currency: p.currency } : {}),
    // the currencies the customer may be sold in (25 Dec); blank = any
    ...('allowedCurrencies' in p ? { allowedCurrencies: p.allowedCurrencies ?? [] } : {}),
    ...(p.costCentre !== undefined ? { costCentre: p.costCentre } : {}), ...(p.fields ? { attrs: p.fields } : {}),
    // the customer's own salesman (UAT review F07): blank clears it
    ...('salesmanId' in p ? { salesmanId: p.salesmanId || null } : {}),
    // the customer's price list picked on the form (known gap, 14 Dec: it was not sent, so the choice was lost); blank = standard selling
    ...('priceListId' in p ? { priceListId: p.priceListId || null } : {}),
    // the customer's default discount % (21 Dec); blank = none
    ...('defaultDiscount' in p ? { defaultDiscount: dec(Math.max(0, Math.min(99, p.defaultDiscount ?? 0)), 2) } : {}),
    // the customer's group for pricing (22 Dec); blank = none
    ...('customerGroupId' in p ? { customerGroupId: p.customerGroupId || null } : {}),
    ...Object.fromEntries((['address', 'address2', 'state', 'poBox', 'postalCode', 'country'] as const).filter(k => p[k] !== undefined && (k !== 'country' || !!p[k])).map(k => [k, p[k] ?? ''])),
    // bank details (UAT 8 Dec): sent when the form has them, so a cleared field is saved as blank
    ...Object.fromEntries((['bankName', 'bankAccountName', 'bankAccountNo', 'iban', 'swift'] as const).filter(k => p[k] !== undefined).map(k => [k, (p[k] ?? '').trim()])),
    // BRD BR-02/03/10: profile and tax fields, sent when the form has them (left out = unchanged on the server)
    ...Object.fromEntries(PARTY_PROFILE_KEYS.filter(k => p[k] !== undefined).map(k => [k, String(p[k] ?? '').trim()])) }
}

/** New item, or changes to one (the server record is read first so fields the screen does not show are kept). */
export interface OpeningLine { wh: string; qty: number; cost: number; batch?: string; mfg?: string; expiry?: string }
/** Opening stock for the server: one store line per store, with its batches (number, manufacturing and expiry dates) when the item is tracked by batch. */
function openingBody(opening: { date: string; lines: OpeningLine[] }) {
  const qty = opening.lines.reduce((t, l) => t + l.qty, 0)
  const value = opening.lines.reduce((t, l) => t + l.qty * l.cost, 0)
  const stores = new Map<string, { wh: string; qty: number; value: number; batches: { batchNo: string; qty: string; mfgDate?: string; expiryDate?: string }[] }>()
  for (const l of opening.lines) {
    const st = stores.get(l.wh) ?? { wh: l.wh, qty: 0, value: 0, batches: [] }
    st.qty += l.qty; st.value += l.qty * l.cost
    if (l.batch?.trim()) st.batches.push({ batchNo: l.batch.trim().toUpperCase(), qty: dec(l.qty), ...(l.mfg ? { mfgDate: l.mfg } : {}), ...(l.expiry ? { expiryDate: l.expiry } : {}) })
    stores.set(l.wh, st)
  }
  return { date: opening.date, qty: dec(qty), unitCost: dec(qty ? value / qty : 0), stores: [...stores.values()].map(s => ({ wh: s.wh, qty: dec(s.qty), unitCost: dec(s.qty ? s.value / s.qty : 0), ...(s.batches.length ? { batches: s.batches } : {}) })) }
}
type LedgerWant = Partial<Record<import('./itemLedgers').LedgerKind, string | null>>
/** An item's own ledger accounts from its page (26 Dec): only the kinds that change, null for the usual account. */
export const itemLedgersOnServer = (sku: string, ledgers: LedgerWant, variants = false) =>
  api<{ sku: string; stockMovedOn: string | null; waiting?: { message: string } }>('PUT', `/items/${encodeURIComponent(sku)}/ledgers`, { ledgers, ...(variants ? { variants: true } : {}) })
/** A product family, for the accounts its variants share. */
export const familyItemOnServer = async (sku: string): Promise<Item> => ({ ...mapItem(await api<SItem>('GET', `/items/${encodeURIComponent(sku)}`)), hasVariants: true })
/** ledgers: only the kinds of entry whose account was changed on the form, so any other save leaves them alone. */
export async function saveItemOnServer(i: Item, isNew: boolean, opening?: { date: string; lines: OpeningLine[] }, ledgers?: LedgerWant) {
  const body = { ...itemBody(i), ...(ledgers ? { ledgers } : {}) }
  const hasOpening = !!opening && opening.lines.reduce((t, l) => t + l.qty, 0) > 0
  if (isNew) return api<{ sku: string }>('POST', '/items', { ...body, ...(hasOpening ? { openingStock: openingBody(opening!) } : {}) })
  const cur = await api<Record<string, unknown> & { version: number }>('GET', `/items/${encodeURIComponent(body.sku)}`)
  const { sku, ...rest } = body
  const keep = Object.fromEntries(['oldCode', 'hasExpiry', 'kind', 'taxCode', 'units', 'active'].filter(k => cur[k] !== undefined && cur[k] !== null).map(k => [k, cur[k]]))
  // an item set up earlier but never stocked: its opening stock goes in with the change
  return api<{ sku: string }>('PUT', `/items/${encodeURIComponent(sku)}`, { ...keep, ...rest, version: cur.version, ...(hasOpening ? { openingStock: openingBody(opening!) } : {}) })
}
/** Opening stock for many items at once (Inventory › Opening Stock): all posted together, or none. */
export const openingStockOnServer = (date: string, lines: { sku: string; wh: string; qty: number; cost: number; batch?: string; mfg?: string; expiry?: string }[]) =>
  api<{ docs: { docNo: string }[] }>('POST', '/opening-stock', { date, lines: lines.filter(l => l.qty > 0).map(l => ({ sku: l.sku, wh: l.wh, qty: dec(l.qty), cost: dec(l.cost),
    ...(l.batch?.trim() ? { batch: l.batch.trim().toUpperCase(), mfgDate: l.mfg || null, expiryDate: l.expiry || null } : {}) })) })
/** Company switch: batch and expiry tracking (an administrator turns it on before the first batch-tracked item). */
/** BR-59: upload (or replace) an item's picture; the browser has already made the preview and the thumbnail. */
export const itemPictureOnServer = (sku: string, p: { fileName: string; picture: string; thumb: string }) =>
  api<{ pictureId: string; replaced: boolean }>('POST', `/items/${encodeURIComponent(sku)}/picture`, p)
export const removeItemPictureOnServer = (sku: string) => api('POST', `/items/${encodeURIComponent(sku)}/picture/remove`, {})
/** BR-61: pictures in item lists and reports, for the whole company (an administrator). */
export const itemPicturesInReportsOnServer = (on: boolean) => api<{ inReports: boolean }>('PUT', '/company/item-pictures', { inReports: on })
/** The look of customer documents and statements, for the whole company (settings right). */
/** Settings, Print Templates (31 Dec): one template saved or deleted, and the template each document type uses ('' for the standard design). */
type SPrintTemplates = { paperTemplates: import('./paperTemplate').PaperTemplate[]; paperUse: Record<string, string> }
export const printTemplateOnServer = (t: import('./paperTemplate').PaperTemplate, use: string[] = []) => api<SPrintTemplates>('PUT', `/company/print-templates/${encodeURIComponent(t.id)}`, { name: t.name, rev: t.rev ?? 0, accent: t.accent, arabic: t.arabic, message: t.message, layout: t.layout, use })
export const printTemplateGoneOnServer = (id: string) => api<SPrintTemplates>('DELETE', `/company/print-templates/${encodeURIComponent(id)}`)
export const printTemplateUseOnServer = (use: Record<string, string>) => api<SPrintTemplates>('PUT', '/company/print-template-use', { use })
/** What saved documents' files are called, for the whole company (settings right). */
export const fileNamingOnServer = (n: import('./fileName').FileNaming) => api<{ fileNaming: import('./fileName').FileNaming }>('PUT', '/company/file-naming', n)
export const paperOnServer = (s: import('./customerPaper').PaperSettings) => api<{ paper: import('./customerPaper').PaperSettings }>('PUT', '/company/paper', s)
export const batchTrackingOnServer = (on: boolean) => api('PUT', '/settings/batches', { batchTracking: on })
/** A customer's or supplier's opening balance on the go-live date: an open opening invoice or bill. */
export const partyOpeningOnServer = (type: 'customers' | 'suppliers', id: string, o: { amount: number; date: string; ref: string; dueDays: number; branchId: string }) =>
  api<{ docNo: string }>('POST', `/${type}/${encodeURIComponent(id)}/opening-balance`, { ...o, amount: dec(o.amount, 2) })
export async function savePartyOnServer(type: 'customers' | 'suppliers', id: string | undefined, p: Omit<Party, 'id' | 'code'>) {
  const body = partyBody(p)
  if (type === 'suppliers') { delete (body as { stage?: string }).stage; delete (body as { priceListId?: string | null }).priceListId }
  if (!id) return api<{ id: string }>('POST', `/${type}`, body)
  const cur = await api<Record<string, unknown> & { version: number }>('GET', `/${type}/${id}`)
  const keep = Object.fromEntries(['address', 'address2', 'area', 'state', 'poBox', 'postalCode', 'country', 'currency', 'vatTreatment', 'active'].filter(k => cur[k] !== undefined && cur[k] !== null).map(k => [k, cur[k]]))
  return api<{ id: string }>('PUT', `/${type}/${id}`, { ...keep, ...body, version: cur.version })
}

/** A new salesman by name, who does not sign in (an outside agent, or staff with no login): sales managers only. */
/** The salesmen nothing uses, so each can be deleted; login: they sign in, and keep their login when taken off the list. */
export const salesmenDeletableOnServer = () => api<{ id: string; login: boolean }[]>('GET', '/salesmen/deletable')
export const salesmanDeleteOnServer = (id: string) => api<{ ok: boolean; deleted: string }>('DELETE', `/records/salesman/${encodeURIComponent(id)}`)
export const salesmanNewOnServer = (p: { name: string; code?: string; area: string; branchId?: string; phone: string; target: number; /** an employee whose record HR completes; else an outside agent */ staff?: boolean }) =>
  api<{ id: string; code: string; name: string }>('POST', '/salesmen', { name: p.name.trim(), code: p.code ?? '', area: p.area, branchId: p.branchId || null, phone: p.phone, target: dec(p.target, 2), staff: !!p.staff })
/** A user as a salesman: code, area or route, branch, phone and standing monthly target (sales managers only). */
export const salesmanOnServer = (userId: string, p: { code?: string; area: string; branchId?: string; phone: string; target: number; active: boolean }) =>
  api('PUT', `/salesmen/${encodeURIComponent(userId)}`, { code: p.code ?? '', area: p.area, branchId: p.branchId ?? null, phone: p.phone, target: dec(p.target, 2), active: p.active })
/** One salesman's target for one month. */
type SGoal = Omit<import('./goals').Goal, 'amount' | 'members'> & { amount: string; members: string[] | null }
export const saveGoalOnServer = (g: import('./goals').GoalIn, id?: string) => api<SGoal>(id ? 'PUT' : 'POST', `/sales-goals${id ? `/${id}` : ''}`, { ...g, amount: dec(g.amount, 2) })
export const removeGoalOnServer = (id: string) => api<{ ok: true }>('DELETE', `/sales-goals/${id}`)
export const salesTargetOnServer = (salesmanId: string, month: string, amount: number) => api('PUT', '/salesman-targets', { salesmanId, month, amount: dec(amount, 2) })

type SaleLine = { sku: string; qty: number; price: number; disc?: number; uom?: string; mix?: boolean; tax?: string; desc?: string; cc?: string; batches?: OutBatch[] }
/** A line of an order or invoice whose goods go out: how much, and from which batches when they are chosen (27 Dec). */
export type OutLine = { lineNo: number; qty: number; batches?: OutBatch[] }
const outBody = (l: OutLine) => ({ lineNo: l.lineNo, qty: dec(l.qty, 4), ...deliverBody(l) })
/** UAT 14 Dec: how a line was entered, for the server to keep: one of the item's units (CTN), or mixed units (2 CTN 10 PKT). */
const unitBody = (l: { uom?: string; mix?: boolean; desc?: string }) => ({ ...(l.mix ? { mix: true } : l.uom ? { uom: l.uom } : {}), ...descBody(l) })
/** A sales line as the screens enter it: list = unit price before discount, disc = line discount %. */
export type ScreenLine = { sku: string; qty: number; list: number; disc?: number
  /** Stream E: the line's own VAT rate (0.05, 0…) from its tax code; without it the document's rate is used. */
  rate?: number }
/** Lines for the server, whose discount is an amount in AED (net = qty × unit price − discount): the line discount % and the
 *  document discount become each line's discount amount, so the saved lines add up to exactly the net the screen showed
 *  (the fils left by rounding go on the last line). The unit price stays the list price, so the discount is kept visible. */
export function serverSaleLines(ls: ScreenLine[], docDisc = 0) {
  const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100
  const afterLine = r2(ls.reduce((t, l) => t + l.qty * l.list * (1 - (l.disc ?? 0) / 100), 0))
  const factor = afterLine && docDisc ? (afterLine - docDisc) / afterLine : 1
  const target = r2(ls.reduce((t, l) => t + l.qty * l.list * (1 - (l.disc ?? 0) / 100) * factor, 0))
  const out = ls.map(l => { const gross = r2(l.qty * Number(dec(l.list))); return { sku: l.sku, qty: l.qty, list: l.list, gross, discount: Math.max(0, r2(gross - r2(l.qty * l.list * (1 - (l.disc ?? 0) / 100) * factor))) } })
  const left = r2(out.reduce((t, l) => t + l.gross - l.discount, 0) - target)
  if (out.length && left) { const last = out[out.length - 1]!; last.discount = Math.max(0, r2(last.discount + left)) }
  return out.map(l => ({ sku: l.sku, qty: dec(l.qty), unitPrice: dec(l.list), ...(l.discount ? { discount: dec(l.discount, 2) } : {}) }))
}
/** A server line read back: price is the net unit price after its discount (what every total uses); list and disc % keep how it was given. */
function netLine(l: { qty: string; unitPrice: string; discount: string; docDiscount?: string | null }) {
  const q = n(l.qty), up = n(l.unitPrice), dsc = n(l.discount)
  if (!dsc || !q) return { price: up }
  // the line's own discount as its %, and apart from it the line's share of the discount on the whole document (26 Dec)
  const share = Math.min(n(l.docDiscount ?? 0), dsc)
  return { price: (q * up - dsc) / q, list: up, disc: Math.round((dsc - share) / (q * up) * 1e6) / 1e4, ...(share ? { docShare: share } : {}) }
}
/** The server's own net and VAT of a line, where it sends them (client list 23 Dec, QT-04). */
const lineTotals = (l: { net?: string; vat?: string }) => (l.net != null && l.vat != null ? { lineNet: n(l.net), lineVat: n(l.vat) } : {})
type DFx = { currency: string; rate: number } | undefined
/** A document's currency for the server: nothing for AED. */
const fxBody = (fx: DFx) => (fx && fx.currency !== currencyCode() && fx.rate > 0 ? { fx: { currency: fx.currency, rate: String(fx.rate) } } : {})
/** The same on a sale, purchase order or expense bill, where the home currency picked on the form is sent too: left out, the server takes the party's
 *  billing currency, so AED picked for a customer billed in EUR was saved in EUR (25 Dec). */
const saleFx = (fx: DFx) => (fx?.currency === currencyCode() ? { fx: { currency: fx.currency, rate: '1' } } : fxBody(fx))
/** The same on a change: the currency on the form is always said, and one left without a rate is refused by the server rather
 *  than dropped, which turned the document into AED (25 Dec). */
const changedFx = (fx: DFx) => (fx ? { fx: { currency: fx.currency, rate: fx.currency === currencyCode() ? '1' : String(fx.rate) } } : {})
/** Lines as sent to the server since the financial review (9 Dec): the list price with the line discount % as given; the server works out every amount. */
// BRD v1.3, stream E: a tax code chosen on the line goes with it; without one the server gives the item's (as before)
const pctLine = (l: { sku: string; qty: number; price: number; disc?: number; uom?: string; mix?: boolean; tax?: string; desc?: string; cc?: string }) => ({ sku: l.sku, qty: dec(l.qty), unitPrice: dec(l.price), ...(l.disc ? { discountPct: dec(l.disc, 4) } : {}), ...unitBody(l), ...(l.tax ? { taxCode: l.tax } : {}), ...lineCc(l) })
/** Client, 26 Dec: the discount on the whole document and the round-off (part of its total, up or down), when there is one. */
export interface Adjust { docDisc?: number; roundOff?: number }
const adjBody = (a: Adjust) => ({ ...(a.docDisc && a.docDisc > 0 ? { docDiscount: dec(a.docDisc, 2) } : {}), ...(a.roundOff ? { roundOff: dec(a.roundOff, 2) } : {}) })
/** The same on a document made from another, where a figure left out means that document's own: 0 typed is sent as 0. */
const adjOver = (a: Adjust) => ({ ...(a.docDisc !== undefined ? { docDiscount: dec(a.docDisc, 2) } : {}), ...(a.roundOff !== undefined ? { roundOff: dec(a.roundOff, 2) } : {}) })
const saleBody = (ls: SaleLine[], docDisc = 0, roundOff = 0) => ({ lines: ls.map(l => ({ ...pctLine(l), ...pickBody(l) })), ...adjBody({ docDisc, roundOff }) })
/** Change a confirmed order before anything went out or was invoiced (10 Dec): its lines replaced, confirmed again. */
export async function amendSOOnServer(id: string, edited: { lines: SaleLine[]; docDisc?: number; roundOff?: number; riskReason?: string; salesmanId?: string; customerRef?: string; costCentre?: string; fx?: DFx }) {
  const cur = await api<{ version: number; status: string; customerId: string; wh: string; date: string; customerRef?: string; notes?: string }>('GET', `/sales-orders/${id}`)
  // Process Setup: an order still in draft (sent back, rejected or not yet sent for approval) is changed as a draft;
  // if it no longer needs approval after the change it is confirmed, otherwise it says what it needs
  if (cur.status === 'draft') {
    const r = await withFields(x => api<{ id: string; docNo: string; approval?: ApprovalView }>('PUT', `/sales-orders/${id}`, { customerId: cur.customerId, wh: cur.wh, date: String(cur.date).slice(0, 10), customerRef: edited.customerRef !== undefined ? edited.customerRef.trim() : cur.customerRef ?? '', notes: cur.notes ?? '', ...saleBody(edited.lines, edited.docDisc, edited.roundOff), ...changedFx(edited.fx), ...ccBody(edited.costCentre), version: cur.version, ...('salesmanId' in edited ? { salesmanId: edited.salesmanId || null } : {}), ...x }))
    if (r.approval) return { id: r.id, docNo: r.docNo, shortages: [] as string[], approvalNeeded: r.approval.message as string | undefined }
    // PROfixs concept (20 Dec): a draft changed stays a draft; Submit on the order moves it on
    return { id: r.id, docNo: r.docNo, shortages: [] as string[], approvalNeeded: undefined as string | undefined, stillDraft: true }
  }
  return api<{ id: string; docNo: string; shortages: string[]; approvalNeeded?: string }>('POST', `/sales-orders/${id}/amend`, { ...saleBody(edited.lines, edited.docDisc, edited.roundOff), ...ccBody(edited.costCentre), version: cur.version, ...(edited.riskReason ? { riskReason: edited.riskReason } : {}), ...(edited.customerRef !== undefined ? { customerRef: edited.customerRef.trim() } : {}) })
}
/** The net and VAT the server will save for these lines, worked out its way in whole fils (half up): the line discount % on the
 *  rounded line amount, then the document discount spread by each line's net with the fils left on the last line, VAT per line. */
export function serverPreview(ls: ScreenLine[], docDisc = 0, vatRate = 0.05) {
  const big = (x: number, dp: number) => BigInt(Math.round(x * 10 ** dp))
  const half = (a: bigint, b: bigint) => (a * 2n + b) / (2n * b)
  const pre = ls.map(l => { const gross = half(big(l.qty, 4) * big(l.list, 4), 1000000n); const disc = l.disc ? half(gross * big(l.disc, 4), 1000000n) : 0n; return gross - disc })
  const total = pre.reduce((t, x) => t + x, 0n), dd = big(Math.max(0, docDisc), 2)
  let last = -1; pre.forEach((x, i) => { if (x > 0n) last = i })
  let given = 0n, net = 0n, vat = 0n
  pre.forEach((x, i) => {
    let share = 0n
    if (dd > 0n && x > 0n && total > 0n) { share = i === last ? dd - given : half(dd * x, total); given += share }
    const taxable = x - share
    net += taxable; vat += half(taxable * big(ls[i]!.rate ?? vatRate, 4), 10000n)
  })
  return { net: Number(net) / 100, vat: Number(vat) / 100 }
}
/** A customer's advance a new invoice can use: its own order's (own), and whether it is set off by itself (auto). */
export interface SUsableAdvance { id: string; docNo: string; date: string; left: string; branchId: string; orderNo: string | null; own: boolean; auto: boolean }
export const usableAdvancesOnServer = (q: { customerId: string; branchId: string; soIds: string }, a?: AmendRef) =>
  readFor<{ rows: SUsableAdvance[] }>(a, `/sales-invoices/usable-advances?customerId=${encodeURIComponent(q.customerId)}&branchId=${encodeURIComponent(q.branchId)}${q.soIds ? `&soIds=${encodeURIComponent(q.soIds)}` : ''}`)
/** How much of an advance to use on the invoice being raised; 0 keeps an order's own advance for later. */
export interface AdvanceUse { id: string; amount: number }
/** Client 31 Dec: the money of a cash sale taken on the invoice itself; its receipt is recorded with the invoice. */
export interface SalePayment { method: 'bank_transfer' | 'cheque' | 'card' | 'cash' | 'other'; bankAccount: string; amount: number; reference: string }
export interface SaleTerms { saleType?: 'cash' | 'credit'; payment?: SalePayment }
const saleTerms = (s?: SaleTerms) => s?.saleType !== 'cash' ? {} : { saleType: 'cash', ...(s.payment ? { payment: { ...s.payment, amount: dec(s.payment.amount, 2) } } : {}) }
const advancesBody = (a?: AdvanceUse[]) => a?.length ? { advances: a.map(x => ({ id: x.id, amount: dec(x.amount, 2) })) } : {}
/** Bill and deliver in one step: the tax invoice, then its delivery out of the warehouse. */
export async function directInvoiceOnServer(p: { customerId: string; wh: string; date: string; lines: SaleLine[]; docDisc?: number; roundOff?: number; riskReason?: string; salesmanId?: string; fx?: DFx; advances?: AdvanceUse[]; costCentre?: string } & SaleTerms) {
  // one call: the invoice and its delivery together, so short stock refuses both and nothing is left half done.
  // Round 2: Not tagged on the form goes as null, so the invoice has no salesman (not the user who posted it)
  return api<{ id: string; docNo: string; actions: string[]; delivery?: { id: string; docNo: string } }>('POST', '/sales-invoices', { customerId: p.customerId, wh: p.wh, date: p.date, ...saleBody(p.lines, p.docDisc, p.roundOff), deliver: true, ...saleFx(p.fx), ...(p.riskReason ? { riskReason: p.riskReason } : {}), salesmanId: p.salesmanId || null, ...saleTerms(p), ...(p.costCentre ? { costCentre: p.costCentre } : {}), ...advancesBody(p.advances) })
}
/** Finance or the Owner releases an order on credit hold; the reason goes in the audit trail. */
/** PROfixs concept (20 Dec): Submit on a draft order. Through the approval flow when one applies; over the credit limit the
 *  order stays on credit hold for Finance or the Owner to release; a customer rated D needs a reason (riskReason). */
export async function submitSOOnServer(id: string, riskReason?: string) {
  try {
    const g = await orApproval('sales_order', id, () => api<{ id: string; status: string; docNo: string; creditWarning?: string }>('POST', `/sales-orders/${id}/confirm`, riskReason ? { riskReason } : {}))
    if (g.waiting !== undefined) return { status: 'draft', waiting: g.waiting as string | undefined, held: undefined as string | undefined }
    return { status: g.done.status, waiting: undefined as string | undefined, held: undefined as string | undefined, creditWarning: g.done.creditWarning }
  } catch (e) {
    if (e instanceof ApiError && e.code === 'credit_limit') return { status: 'draft', waiting: undefined as string | undefined, held: e.message }
    throw e
  }
}
export const confirmSOOnServer = (id: string) => api<{ status: string; docNo: string }>('POST', `/sales-orders/${id}/confirm`, {})
export const releaseCreditHoldOnServer = (id: string, reason: string) => api<{ status: string; docNo: string }>('POST', `/sales-orders/${id}/confirm`, { release: reason.trim() })
/** Invoice a confirmed order on the server: all that is left, or the given order lines; with deliver, the delivery note goes in the same step. */
export const invoiceSOOnServer = (id: string, date: string, lines?: OutLine[], deliver = false, advances?: AdvanceUse[], /** the quantities are what it bills; only what has not gone out yet is sent */ sendRest = false, sale?: SaleTerms) =>
  api<{ id: string; docNo: string; delivery?: { id: string; docNo: string }; total?: string; lines?: { soLineNo?: number | null; stock: boolean; qty: string; toDeliver?: string }[] }>('POST', `/sales-orders/${id}/invoice`, { date, ...(lines?.length ? { lines: lines.map(l => ({ lineNo: l.lineNo, qty: l.qty, ...(deliver ? deliverBody(l) : {}) })) } : {}), ...(deliver ? { deliver: true, ...(sendRest ? { sendRest } : {}) } : {}), ...saleTerms(sale), ...advancesBody(advances) })
/** The order's invoice with changes (9 Dec): order lines at another quantity, rate or description, lines left out, and items the order did not have. The order is unchanged. */
export const invoiceSOEditedOnServer = (id: string, date: string, lines: (OutLine & { price?: number; description?: string })[], extra: { sku: string; qty: number; price: number; disc?: number; desc?: string; batches?: OutBatch[] }[], deliveryId?: string, advances?: AdvanceUse[], adj: Adjust = {}, /** its goods go out with it: what of each line has not left yet */ withGoods = false, sale?: SaleTerms) =>
  api<{ id: string; docNo: string; delivery?: { id: string; docNo: string } }>('POST', `/sales-orders/${id}/invoice`, { date, ...adjOver(adj), ...(deliveryId ? { deliveryId } : {}), ...saleTerms(sale), ...advancesBody(advances),
    lines: lines.filter(l => l.qty > 0).map(l => ({ lineNo: l.lineNo, qty: dec(l.qty, 4), ...(l.price != null ? { unitPrice: dec(l.price, 4) } : {}), ...(l.description ? { description: l.description } : {}), ...(withGoods ? deliverBody(l) : {}) })),
    ...(extra.length ? { extra: extra.filter(l => l.sku && l.qty > 0).map(l => ({ sku: l.sku, qty: dec(l.qty, 4), unitPrice: dec(l.price, 4), ...(l.disc ? { discountPct: dec(l.disc, 4) } : {}), ...descBody(l), ...pickBody(l) })), deliver: false } : {}), ...(withGoods ? { deliver: true, sendRest: true } : {}) })
/** The delivery note from a confirmed order, before its invoice (9 Dec): all that is left, or the given order lines, in part. */
export const deliverSOOnServer = (id: string, date: string, lines?: OutLine[]) =>
  api<{ delivery: { id: string; docNo: string } }>('POST', `/sales-orders/${id}/deliver`, { date, ...(lines?.length ? { lines: lines.map(outBody) } : {}) })
/** D14: an invoice that bills several orders names the others too (its lines say which order each one bills). */
const soIdsOf = (head: string | null, lines: { soId?: string | null }[]) => { const o = [...new Set(lines.map(l => l.soId).filter((x): x is string => !!x && x !== head))]; return o.length ? { soIds: o } : {} }
/** D14: what is open, line by line, on a customer's confirmed orders: to deliver, or delivered and not yet invoiced (and services). */
export interface SOpenSOLine { soId: string; docNo: string; date: string; customerId: string; customerName: string; branchId: string; wh: string; whName: string; currency: string | null; fxRate: string | null
  customerRef: string; status: string; lineNo: number; sku: string; name: string; description?: string; kind: string; qty: string; delivered: string; invoiced: string; left: string; /** Workflow Studio 2A: of left, goods still in the store */ ahead?: string; unitPrice: string; net: string; vat: string
  /** 14 Dec: stock still to deliver on the line (asked with withUndelivered), and the delivery notes whose goods on it are not yet invoiced */
  undelivered?: string; deliveryNotes?: string[]
  /** 26 Dec: the line's share of the order's discount, what is left to invoice of the line, the order's lines not fully invoiced, and the round-off left on it */
  docDiscount?: string; ofOrder?: string; openLines?: number; roundOffLeft?: string
  /** 27 Dec: of the batches chosen on the order, what is still to go out */
  batchLeft?: SBatchQty[] | null }
export const openSOLinesOnServer = (q: { customerId: string; for: 'deliver' | 'invoice'; withUndelivered?: boolean }, a?: AmendRef) =>
  readFor<SOpenSOLine[]>(a, `/sales-orders/open-lines?customerId=${encodeURIComponent(q.customerId)}&for=${q.for}${q.withUndelivered ? '&withUndelivered=1' : ''}`)
type MultiSO = { soId: string; lines: OutLine[] }[]
const multiBody = (orders: MultiSO) => orders.map(o => ({ soId: o.soId, lines: o.lines.filter(l => l.qty > 0).map(outBody) }))
/** D14: one delivery note for several confirmed orders of one customer. */
export const deliverManyOnServer = (b: { date: string; vehicle?: string; orders: MultiSO }) =>
  api<{ id: string; docNo: string; journal: string | null; orders: { id: string; docNo: string }[] }>('POST', '/sales-orders/deliver-many', { date: b.date, vehicle: b.vehicle ?? '', orders: multiBody(b.orders) })
/** D14: one tax invoice for several confirmed orders of one customer. */
export const invoiceManyOnServer = (b: { date: string; orders: MultiSO; deliver?: boolean; vehicle?: string; deliveryId?: string; advances?: AdvanceUse[] } & Adjust & SaleTerms) =>
  api<{ id: string; docNo: string; total: string; delivery?: { id: string; docNo: string } }>('POST', '/sales-orders/invoice-many', { date: b.date, orders: multiBody(b.orders), ...adjOver(b), ...(b.deliveryId ? { deliveryId: b.deliveryId } : {}), ...(b.deliver ? { deliver: true, vehicle: b.vehicle ?? '' } : {}), ...saleTerms(b), ...advancesBody(b.advances) })
/** 14 Dec: several open quotations of one customer into one sales order. */
/** Several quotations into one order, then confirmed like any new order, as convertQuoteOnServer does (stock reserved);
 *  only an order over the customer's credit limit stays on credit hold, or one the company holds for approval. */
export async function quotesToOrderOnServer(b: { ids: string[]; wh?: string; customerRef?: string } & Adjust) {
  const so = await api<{ id: string; docNo: string }>('POST', '/quotations/convert-many', { ids: b.ids, ...(b.wh ? { wh: b.wh } : {}), customerRef: b.customerRef ?? '', ...adjOver(b) })
  try { const c = await orApproval('sales_order', so.id, () => api('POST', `/sales-orders/${so.id}/confirm`, {})); if (c.waiting !== undefined) return { ...so, held: undefined as string | undefined, waiting: c.waiting as string | undefined } }
  catch (e) {
    if (e instanceof ApiError && e.code === 'credit_limit') return { ...so, held: e.message, waiting: undefined as string | undefined }
    throw new ApiError(e instanceof ApiError ? e.status : 500, `Sales order ${so.docNo} was created but not confirmed: ${(e as Error).message}`)
  }
  return { ...so, held: undefined as string | undefined, waiting: undefined as string | undefined }
}
/** Phase 3 (16 Dec): one return over several invoices of a customer; a credit note is posted per invoice, linked. */
export const creditManyOnServer = (b: { customerId: string; date: string; reason: string; warranty?: boolean; invoices: { invoiceId: string; roundOff?: number; lines: { lineNo: number; qty: number; back: number }[] }[] }) =>
  api<{ group: string; creditNotes: { id: string; docNo: string; invoiceId: string; invoiceNo: string; total: string; refundDue: string }[]; total: string; refundDue: string }>('POST', '/credit-notes/many',
    { customerId: b.customerId, date: b.date, reason: b.reason.trim(), invoices: b.invoices.map(x => ({ invoiceId: x.invoiceId, ...adjOver({ roundOff: x.roundOff }), lines: x.lines.filter(l => l.qty > 0).map(l => ({ lineNo: l.lineNo, qty: dec(l.qty, 4), returnQty: dec(l.back, 4) })) })).filter(x => x.lines.length), ...warrantyOf(b.warranty) })
/** Phase 3: one return over several purchase orders of a supplier; a return with its debit note is posted per order, linked. */
export const purchaseReturnManyOnServer = (b: { supplierId: string; date: string; reason: string; warranty?: boolean; orders: { poId: string; roundOff?: number; lines: { lineNo: number; qty: number }[] }[] }) =>
  api<{ group: string; returns: SPReturn[]; total: string; refundDue: string }>('POST', '/purchase-returns/many',
    { supplierId: b.supplierId, date: b.date, reason: b.reason.trim(), orders: b.orders.map(x => ({ poId: x.poId, ...adjOver({ roundOff: x.roundOff }), lines: x.lines.filter(l => l.qty > 0).map(l => ({ lineNo: l.lineNo, qty: dec(l.qty, 4) })) })).filter(x => x.lines.length), ...warrantyOf(b.warranty) })
/** 26 Dec: supplier advances set off on a bill as it is posted (an order's own advance goes by itself unless named here). */
export type BillAdvanceIn = { id: string; amount: number }
export type BillAdvanceOut = { no: string; amount: string }
const advBody = (a?: BillAdvanceIn[]) => a?.length ? { advances: a.map(x => ({ id: x.id, amount: dec(x.amount, 2) })) } : {}
/** 14 Dec: one supplier bill for goods received on several orders of the supplier, each line at the price billed. */
export const billOrdersOnServer = (b: { supplierId: string; supplierInvoiceNo: string; date: string; advances?: BillAdvanceIn[]; lines: { poId: string; lineNo: number; qty: number; price: number }[] } & Adjust) =>
  api<{ id: string; docNo: string; total: string; advances?: BillAdvanceOut[] }>('POST', '/purchase-bills', { supplierId: b.supplierId, supplierInvoiceNo: b.supplierInvoiceNo.trim(), date: b.date, ...adjOver(b), ...advBody(b.advances),
    poIds: [...new Set(b.lines.map(l => l.poId))], lines: b.lines.filter(l => l.qty > 0).map(l => ({ poId: l.poId, poLineNo: l.lineNo, qty: dec(l.qty, 4), unitPrice: dec(l.price, 4) })) })
/** A delivery note without a sales order (10 Dec): the goods go out now; an order is kept behind it to invoice them later. */
export const deliveryNoteOnServer = (b: { customerId: string; wh: string; date: string; vehicle?: string; customerRef?: string; quotationId?: string; lines: { sku: string; qty: number; price?: number; disc?: number; uom?: string; mix?: boolean; tax?: string; desc?: string; cc?: string; batches?: OutBatch[] }[]; costCentre?: string } & Adjust) =>
  api<{ id: string; docNo: string; soId: string; soNo: string; journal: string | null }>('POST', '/delivery-notes', { ...adjOver(b), customerId: b.customerId, wh: b.wh, date: b.date, vehicle: b.vehicle ?? '', customerRef: b.customerRef ?? '', ...(b.costCentre ? { costCentre: b.costCentre } : {}),
    // 21 Dec (stationery checklist 1.1): straight from a submitted quotation, which is accepted with it
    ...(b.quotationId ? { quotationId: b.quotationId } : {}),
    lines: b.lines.filter(l => l.sku && l.qty > 0).map(l => ({ sku: l.sku, qty: dec(l.qty, 4), ...(l.price != null ? { unitPrice: dec(l.price, 4) } : {}), ...(l.disc ? { discountPct: dec(l.disc, 4) } : {}), ...unitBody(l), ...(l.tax ? { taxCode: l.tax } : {}), ...lineCc(l), ...pickBody(l) })) })
/** One invoice as the server has it, with what each line delivered and what the customer has signed for. */
/** Client list 23 Dec (SI-05): what was set against the invoice, each with its document (useId: an allocation of a deposit that still stands). */
export interface SInvSettled { kind: 'receipt' | 'deposit' | 'credit' | 'contra'; id: string; docNo: string; date: string; amount: string; useId?: string | null; auto?: boolean | null; /** how a receipt was paid, when it says */ method?: SalePayment['method'] | null }
export interface SInvDetail { settled?: SInvSettled[]; id: string; wh: string; docNo: string; date: string; soId: string | null; actions: string[]; costCentre?: string | null
  lines: { costCentre?: string | null; lineNo: number; sku: string; name: string; description?: string; stock: boolean; qty: string; delivered: string; returned: string; received: string; toReceive: string; toDeliver: string; batchChoice?: SBatchQty[] | null; batchLeft?: SBatchQty[] | null }[]
  deliveries: { id: string; docNo: string; date: string; fromOrder: boolean }[]; receipts: { id: string; docNo: string; date: string; receivedBy: string; note: string; lines: { sku: string; qty: string }[] }[] }
export const invoiceDetailOnServer = (id: string, a?: AmendRef) => readFor<SInvDetail>(a, `/sales-invoices/${id}`)
/** A purchase order in full, with what is still to bill on each line. */
export const poFullOnServer = <T>(id: string, a?: AmendRef) => readFor<T>(a, `/purchase-orders/${id}`)
/** The customer's delivery receipt after the invoice: who signed, and what reached them per line (in part if need be). */
export const deliveryReceiptOnServer = (id: string, b: { date: string; receivedBy: string; note: string; lines: { lineNo: number; qty: number }[] }) =>
  api<SInvDetail & { receipt: { id: string; docNo: string }; short: string[] }>('POST', `/sales-invoices/${id}/delivery-receipt`, { date: b.date, receivedBy: b.receivedBy, note: b.note, lines: b.lines.map(l => ({ lineNo: l.lineNo, qty: dec(l.qty, 4) })) })
/** The delivery note for an invoice raised with goods to follow: the stock leaves the warehouse now. */
export const deliverInvoiceOnServer = (id: string, date: string, lines?: OutLine[]) =>
  api<{ delivery: { id: string; docNo: string } }>('POST', `/sales-invoices/${id}/deliver`, { date, ...(lines?.length ? { lines: lines.map(outBody) } : {}) })
/** A sales order, confirmed (stock reserved), and optionally invoiced straight away. */
/** 21 Dec: Process Setup can switch a document's draft off; the server then submits it on Save and says how that went. */
export interface AutoSubmit { ok: boolean; message?: string; approval?: boolean }
/** The message after Save: the draft as before, or submitted (or sent for approval) at once, or why that was refused. */
export const draftSaved = (r: object, label: string, asDraft: string, submitted: string) => {
  const a = (r as { autoSubmit?: AutoSubmit }).autoSubmit
  return !a ? asDraft : a.ok ? (a.approval ? `${label} saved and sent for approval.` : submitted) : `${label} was not submitted: ${a.message ?? ''}`
}
export async function salesOrderOnServer(p: { customerId: string; wh: string; date: string; lines: SaleLine[]; docDisc?: number; roundOff?: number; riskReason?: string; invoice?: boolean; salesmanId?: string; fx?: DFx; customerRef?: string; draft?: boolean; buyShort?: BuyShortBody; costCentre?: string }) {
  // round 8: the salesman (or Not tagged, as null) is kept with the order, so its invoice carries the same
  // client feedback 16 Dec (5b): the customer's LPO number, when typed (a Process Setup rule asking for it can still fill it)
  const ref = (p.customerRef ?? '').trim()
  const so = await withFields(x => api<{ id: string; docNo: string; status?: string; autoSubmit?: AutoSubmit; bought?: BoughtPO[] }>('POST', '/sales-orders', { ...(p.buyShort ? { buyShort: p.buyShort } : {}), customerId: p.customerId, wh: p.wh, date: p.date, ...saleBody(p.lines, p.docDisc, p.roundOff), ...saleFx(p.fx), salesmanId: p.salesmanId || null, ...(p.costCentre ? { costCentre: p.costCentre } : {}), ...(ref ? { customerRef: ref } : {}), ...(p.draft ? { draft: true } : {}), ...x }))
  // BRD 20 Dec (BR-104): Save draft keeps the order as a draft; Confirm on the order submits it later (21 Dec: unless Process Setup switches the draft off)
  if (p.draft) return { so: { ...so, status: so.status ?? 'draft' }, inv: undefined, held: undefined as string | undefined, waiting: undefined as string | undefined, autoSubmit: so.autoSubmit, bought: so.bought }
  let c: { status: string }
  try {
    const g = await orApproval('sales_order', so.id, () => api<{ id: string; status: string; docNo: string }>('POST', `/sales-orders/${so.id}/confirm`, p.riskReason ? { riskReason: p.riskReason } : {}))
    if (g.waiting !== undefined) return { so: { ...so, status: 'draft' }, inv: undefined, held: undefined as string | undefined, waiting: g.waiting as string | undefined }
    c = g.done
  }
  catch (e) {
    // over the credit limit: the order is kept on credit hold for Finance or the Owner to release
    if (e instanceof ApiError && e.code === 'credit_limit') return { so: { ...so, status: 'draft' }, inv: undefined, held: e.message, waiting: undefined as string | undefined }
    throw e
  }
  let inv: { id: string; docNo: string } | undefined
  // 9 Dec: the goods go out on the delivery note first, then the invoice bills them (one step on the server)
  let invWaiting: string | undefined
  if (p.invoice && c.status === 'confirmed') {
    const body = { date: p.date, deliver: true, salesmanId: p.salesmanId || null }
    const g = await orSendDraft('invoice', `/sales-orders/${so.id}/invoice`, body, { date: p.date, text: so.docNo }, () => api<{ id: string; docNo: string }>('POST', `/sales-orders/${so.id}/invoice`, body))
    inv = g.done; if (g.waiting !== undefined) invWaiting = `Its invoice is kept as draft ${g.draft.draftNo}. ${g.waiting}`
  }
  return { so: { ...so, status: c.status }, inv, held: undefined as string | undefined, waiting: undefined as string | undefined, invWaiting }
}
export const receiptOnServer = (p: { customerId: string; date: string; bankAccount: string; amount: number; reference?: string; branchId?: string; allocations?: { invoiceId: string; amount: number }[] }) =>
  api<{ id: string; docNo: string }>('POST', '/customer-receipts', { customerId: p.customerId, date: p.date, bankAccount: p.bankAccount, amount: dec(p.amount, 2), reference: p.reference ?? '', ...(p.branchId ? { branchId: p.branchId } : {}), allocations: (p.allocations ?? []).map(a => ({ invoiceId: a.invoiceId, amount: dec(a.amount, 2) })) })

/** Money in the currency of a foreign-currency invoice or bill, at the day's rate; the exchange difference is booked. */
export const settleForeignOnServer = (p: { kind: 'invoice' | 'bill'; docId: string; amount: number; rate: number; bankAccount: string; date: string; reference?: string }) =>
  api<{ id: string; docNo: string; diff: string }>('POST', p.kind === 'invoice' ? '/customer-receipts/foreign' : '/supplier-payments/foreign',
    { [p.kind === 'invoice' ? 'invoiceId' : 'billId']: p.docId, amount: dec(p.amount, 2), rate: String(p.rate), bankAccount: p.bankAccount, date: p.date, reference: p.reference ?? '' })
/* ---------------- multi-currency accounting (MC-001) ---------------- */
export interface SCurrency { code: string; name: string; symbol: string; decimals: number; active: boolean; base: boolean; version: number; rate: number | null; rateDate: string | null; direction: string | null; history: { date: string; rate: number; setBy: string }[] }
/** The currency master: every currency with its symbol, decimals, status, latest rate and history (MC-02). */
export const currenciesOnServer = () => api<{ base: string; currencies: SCurrency[] }>('GET', '/currencies')
export const currencyPutOnServer = (code: string, b: { name?: string; symbol?: string; decimals?: number; active?: boolean }) => api<{ code: string; ok: boolean }>('PUT', `/currencies/${code}`, b)
/** The rate to fill on a document on its date, with its direction ("1 EUR = 4 AED"). */
export const fxRateOnDateOnServer = (currency: string, date: string) => api<{ currency: string; base: string; isBase: boolean; rate: number | null; rateDate: string | null; direction: string | null }>('GET', `/fx-rates/on?currency=${encodeURIComponent(currency)}&date=${date}`)
export interface SFxPlanLine { docId: string; docNo: string; date: string; dueDate: string; docRate: string; settlementRate: string; foreignOpen: string; amount: string; baseOpen: string; baseCleared: string; baseAtRate: string; diff: string; result: 'gain' | 'loss' | 'none'; full: boolean }
export interface SFxPlan { kind: 'customer' | 'supplier'; partyId: string; partyName: string; currency: string; base: string; date: string; rate: string; direction: string; lines: SFxPlanLine[]
  totals: { foreign: string; baseCleared: string; baseAtRate: string; diff: string; result: 'gain' | 'loss' | 'none' }; id?: string; docNo?: string; journal?: string | null }
export interface FxSettleIn { kind: 'customer' | 'supplier'; partyId: string; currency: string; rate: number; date: string; bankAccount: string; reference?: string; allocations: { docId: string; amount: string }[] }
const fxSettleBody = (b: FxSettleIn) => ({ ...b, rate: String(b.rate), reference: b.reference ?? '' })
/** What a foreign receipt or payment over several documents would post: rates, base amounts and the exchange difference, before posting (MC-05). */
export const fxSettlePreviewOnServer = (b: FxSettleIn) => api<SFxPlan>('POST', '/fx-settlements/preview', fxSettleBody(b))
/** Post it: one receipt or payment over the documents, the difference booked as realised gain or loss (MC-06). */
export const fxSettleOnServer = (b: FxSettleIn) => api<SFxPlan>('POST', '/fx-settlements', fxSettleBody(b))
/** Reverse a receipt or payment: the mirror journal with its exchange difference, and what it settled put back (MC-06). */
export const reverseSettlementOnServer = (kind: 'receipt' | 'supplier', id: string, reason: string) =>
  api<{ id: string; docNo: string; reversed: string; journal: string | null; exchangeReversed: string }>('POST', `/settlements/${kind === 'receipt' ? 'customer-receipts' : 'supplier-payments'}/${id}/reverse`, { reason })
export interface SReversal { kind: string; sourceId: string; docNo: string; date: string; reason: string }
export const reversalsOnServer = () => api<SReversal[]>('GET', '/settlements/reversals')
export interface SCurEntry { date: string; docNo: string; journal: string; sourceType: string; memo: string; currency: string; foreignAmount: string | null; rate: string; docRate: string | null; baseAmount: string; debit: string; credit: string
  exchangeDifference: string | null; exchangeAdjustment: boolean; dueDate: string | null; overdueDays: number; balance: string }
export interface SCurStatement { party: { id: string; name: string; currency: string; creditDays: number }; base: string; from: string; to: string; currency: string | null; opening: string; entries: SCurEntry[]; closing: string
  outstandingByCurrency: { currency: string; amount: string; overdue: string; baseEquivalent: string; documents: number }[]; consolidatedBase: string
  reconciliation: { openDocuments: string; ledger: string; onAccount: string }; exchange: { realised: string } }
/** A statement with each entry's currency, what is open in each currency and the consolidated base balance (MC-07). */
export const currencyStatementOnServer = (kind: 'customer' | 'supplier', partyId: string, from: string, to: string, currency?: string) =>
  api<SCurStatement>('GET', `/statements/${partyId}/currency?kind=${kind}&from=${from}&to=${to}${currency ? `&currency=${currency}` : ''}`)
export interface SFxGainRow { date: string; journal: string; sourceType: string; kind: 'realised' | 'unrealised'; account: string; memo: string; gain: string; result: string; party: string; currency: string | null; foreign: string | null; rate: string | null
  documents: { docNo: string; docRate: string; foreign: string; diff: string }[] }
/** Realised and unrealised exchange results with their documents (MC-08). */
export const fxGainLossOnServer = (from: string, to: string, currency?: string) =>
  api<{ from: string; to: string; base: string; rows: SFxGainRow[]; realised: string; unrealised: string; net: string; byCurrency: { currency: string; realised: string }[] }>('GET', `/reports/fx-gain-loss?from=${from}&to=${to}${currency ? `&currency=${currency}` : ''}`)
export interface SRevalRun { runId: string; date: string; journals: string; reversals: string | null; amount: string; result: string; cancelled: { reason: string; at: string; by: string } | null; actions: string[] }
/** Revaluation runs, and cancelling one with a reason (MC-09). */
export const revaluationsOnServer = () => api<SRevalRun[]>('GET', '/fx/revaluations')
export const cancelRevaluationOnServer = (runId: string, reason: string) => api<{ runId: string; cancelled: boolean; journals: string[] }>('POST', `/fx/revaluations/${runId}/cancel`, { reason })
/* ---------------- total discount and round-off (26 Dec) ---------------- */
/** The ledgers the discount on a whole document and the round-off post to; null: the standard one named beside it. */
export interface SAdjustLedgers { salesDiscountAccount: string | null; purchaseDiscountAccount: string | null; roundOffAccount: string | null }
export const adjustLedgersOnServer = () => api<SAdjustLedgers & { salesDiscountStandard: string | null; purchaseDiscountStandard: string | null; roundOffStandard: string | null }>('GET', '/settings/bill-adjustments')
export const setAdjustLedgersOnServer = (b: SAdjustLedgers) => api<SAdjustLedgers>('PUT', '/settings/bill-adjustments', b)
/* ---------------- point of sale ---------------- */
export const posTerminalEditOnServer = (id: string, name: string, wh: string) => api<{ id: string }>('PUT', `/pos/terminals/${id}`, { name, wh })
export const posTerminalOnServer = (name: string, wh: string) => api<{ id: string }>('POST', '/pos/terminals', { name, wh })
export const posOpenShiftOnServer = (terminalId: string, float: number) => api<{ id: string; no: string }>('POST', '/pos/shifts', { terminalId, float: String(float) })
export const posSaleOnServer = (p: { shiftId: string; lines: { sku: string; qty: number; price: number; discPct?: number; batches?: OutBatch[] }[]; cash: number; card: number; cardRef?: string } & Adjust) =>
  api<{ id: string; no: string; invoiceNo: string; total: string; change: string }>('POST', '/pos/sales', { shiftId: p.shiftId, cardRef: p.cardRef, ...adjBody(p), cash: String(p.cash), card: String(p.card), lines: p.lines.map(l => ({ sku: l.sku, qty: String(l.qty), price: String(l.price), discPct: l.discPct ?? 0, ...pickBody(l) })) })
export const posCloseShiftOnServer = (shiftId: string, counted: string, note: string) => api<{ no: string; variance: string }>('POST', `/pos/shifts/${encodeURIComponent(shiftId)}/close`, { counted, note })

/** Industry and features (industries, screens and modules switched off, edition), kept for the company on the server. */
export const companyFeaturesOnServer = (c: CompanyProfile, patch: Partial<CompanyFeatures>) =>
  api<CompanyFeatures>('PUT', '/company/features', { industries: c.industries ?? ['trading'], hiddenPages: c.hiddenPages ?? [], hiddenModules: c.hiddenModules ?? [], edition: c.edition ?? 'business', ...patch })

/** 20 Dec: BRD BR-07 as a company switch: true makes customers and suppliers pick-only on documents. */
export const partyPickOnlyOnServer = (pickOnly: boolean) => api<{ partyPickOnly: boolean }>('PUT', '/company/party-new', { pickOnly })
/** The planning period for suggested purchase quantities, 1 to 365 days (smart item preview, 21 Dec). */
export const planningDaysOnServer = (days: number) => api<{ planningDays: number }>('PUT', '/company/planning-days', { days })

/** Theme and brand colour, kept for the whole company on the server (UAT 14 Dec). */
/** 26 Dec: Sales & Stock Controls. Only what changed is sent; the answer is every control as it now is. */
export const controlsOnServer = (c: Partial<import('./trade').TradeControls>) => api<import('./trade').TradeControls>('PUT', '/company/controls', c)
export const companyThemeOnServer = (theme: string, brandColor?: string) => api<{ theme: string; brandColor?: string }>('PUT', '/company/theme', { theme, ...(brandColor ? { brandColor } : {}) })

export const fxRateOnServer = (currency: string, date: string, rate: number) => api('PUT', '/fx-rates', { currency, date, rate: String(rate) })
export const revalueOnServer = (date: string) => api<{ journal: string | null; reversal: string | null; amount: string; documents: number }>('POST', '/fx/revalue', { date })

/* ---------------- buying ---------------- */
/** BR-38/BR-42: a purchase line as sent: its discount % (if any) and the unit it was entered in (if not the stock unit). */
export interface POLineIn { sku: string; qty: number; cost: number; disc?: number; uom?: string; mix?: boolean; tax?: string; desc?: string; cc?: string }
const poLineBody = (l: POLineIn) => ({ sku: l.sku, qty: dec(l.qty), unitPrice: dec(l.cost), ...(l.disc && l.disc > 0 ? { discountPct: String(l.disc) } : {}), ...unitBody(l), ...(l.tax ? { taxCode: l.tax } : {}), ...lineCc(l) })
const poDiscBody = (docDisc?: number, roundOff?: number) => adjBody({ docDisc, roundOff })
/** 22 Dec (PROfixs save concept): Save keeps the order as a draft, and Submit on the order issues it; where Process Setup switches
 *  the draft off, the server submits it as soon as it is saved (autoSubmit says how that went). */
export async function purchaseOrderOnServer(p: { supplierId: string; wh: string; date: string; expected: string; lines: POLineIn[]; fx?: DFx; docDiscount?: number; roundOff?: number; costCentre?: string }) {
  const forTests = autoSubmitForTests()
  const po = await withFields(x => api<{ id: string; docNo: string; status?: string; autoSubmit?: AutoSubmit }>('POST', '/purchase-orders', { ...(forTests ? {} : { draft: true }), supplierId: p.supplierId, wh: p.wh, date: p.date, expectedDate: p.expected, lines: p.lines.map(poLineBody), ...poDiscBody(p.docDiscount, p.roundOff), ...saleFx(p.fx), ...(p.costCentre ? { costCentre: p.costCentre } : {}), ...x }))
  if (!forTests) return { ...po, waiting: undefined as string | undefined }
  // browser tests written before drafts: Save, then Submit in one step
  return { ...await submitPOOnServer(po.id), id: po.id, docNo: po.docNo, autoSubmit: undefined as AutoSubmit | undefined }
}
/** Submit a draft purchase order: issued to the supplier, or sent for approval where Process Setup asks for it. */
export async function submitPOOnServer(id: string) {
  const g = await orApproval('purchase_order', id, () => confirmPOOnServer(id))
  if (g.waiting !== undefined) return { status: 'draft', waiting: g.waiting as string | undefined }
  return { status: g.done.status, waiting: undefined as string | undefined }
}
/** Change a purchase order (10 Dec): a draft is edited and stays a draft; an issued order with nothing received yet is
 *  changed and issued again. Lines changed, added or removed. */
export async function amendPOOnServer(id: string, p: { costCentre?: string; supplierId: string; wh: string; expected: string; lines: POLineIn[]; fx?: DFx; docDiscount?: number; roundOff?: number }) {
  const cur = await api<{ version: number; status: string; date: string; supplierRef: string; notes: string }>('GET', `/purchase-orders/${id}`)
  const body = { supplierId: p.supplierId, wh: p.wh, date: String(cur.date).slice(0, 10), expectedDate: p.expected, supplierRef: cur.supplierRef ?? '', notes: cur.notes ?? '', lines: p.lines.map(poLineBody), ...poDiscBody(p.docDiscount, p.roundOff), ...changedFx(p.fx), ...ccBody(p.costCentre), version: cur.version }
  return withFields(x => api<{ id: string; docNo: string; status: string; approvalNeeded?: string }>(cur.status === 'draft' ? 'PUT' : 'POST', cur.status === 'draft' ? `/purchase-orders/${id}` : `/purchase-orders/${id}/amend`, { ...body, ...x }))
}
/** A draft purchase order (raised by a supplier-quote award or a back order) is confirmed, which issues it to the
 *  supplier, or cancelled. Usability audit 9 Dec: the draft had no button and could not move on. */
export const confirmPOOnServer = (poId: string) => api<{ id: string; docNo: string; status: string }>('POST', `/purchase-orders/${poId}/confirm`, {})
export const cancelPOOnServer = (poId: string) => api<{ id: string; docNo: string; status: string }>('POST', `/purchase-orders/${poId}/cancel`, {})
/** The batches a line comes in with, as typed on the form: one for the whole quantity, or several with a quantity each. */
export type LotIn = Lot
const lotOf = (b: LotPart) => ({ batchNo: b.batch.trim().toUpperCase(), mfgDate: b.mfg || null, expiryDate: b.expiry || null })
export const lotBody = (l: { qty: number; lot?: LotIn }) => { if (!l.lot?.batch.trim()) return {}; const qtys = lotQtys(l.lot, l.qty); return { batches: partsOf(l.lot).map((b, i) => ({ ...lotOf(b), qty: dec(qtys[i]!) })) } }
/** Goods received on a purchase order: qty by line, in the order's line order. */
export async function receivePOOnServer(poId: string, date: string, qtys: number[], lots?: (LotIn | undefined)[],
  /** 16 Dec 2.2 / 2.3: the supplier's delivery note from the review, and the cost an Admin changed on a line (by line index) */
  more?: { deliveryNote?: string; costs?: (number | undefined)[]; landed?: LandedIn }) {
  // a batch-tracked line carries its batch number with the manufacturing and expiry dates
  const lines = qtys.map((q, i) => { const b = lots?.[i], c = more?.costs?.[i]; return { lineNo: i + 1, qty: dec(q), ...(c !== undefined ? { unitCost: dec(c) } : {}), ...lotBody({ qty: q, lot: b }) } }).filter(l => Number(l.qty) > 0)
  return api<{ docNo: string; receipt?: { id: string; docNo: string }; landed?: LandedMade[] }>('POST', `/purchase-orders/${poId}/receive`,
    { date, lines, ...(more?.deliveryNote ? { deliveryNote: more.deliveryNote } : {}), ...landedBody(more?.landed) })
}
/** The supplier's invoice for everything received and not yet billed on a purchase order. */
export async function billFromPOOnServer(poId: string, p: { supplierRef: string; date: string; charges?: LandedChargeIn[]; allocateBy?: 'value' | 'qty'; docDiscount?: number; /** left out: the order's own, on the bill that completes it */ roundOff?: number; advances?: BillAdvanceIn[]
  /** report step 11: how the bill will be paid (cash-payment VAT limit), recorded with the bill */
  payIntent?: string
  /** 29 Dec: the whole bill's cost centre; left out, the order's */ costCentre?: string
  /** 10 Dec: the order's lines as changed on the bill (part quantities, another price, lines left out), and items not on the order, received into wh. */
  edit?: { lines: { poLineNo: number; qty: number; price: number; tax?: string; desc?: string; cc?: string }[]; extra: { sku: string; qty: number; price: number; tax?: string; desc?: string; cc?: string; lot?: LotIn }[]; wh?: string } }) {
  const po = await api<Required<SPO>>('GET', `/purchase-orders/${poId}`)
  const lines: Record<string, unknown>[] = p.edit
    ? [...p.edit.lines.filter(l => l.qty > 0).map(l => ({ poLineNo: l.poLineNo, qty: dec(l.qty), unitPrice: dec(l.price), ...(l.tax ? { taxCode: l.tax } : {}), ...lineCc(l), ...descBody(l) })), ...p.edit.extra.filter(l => l.sku && l.qty > 0).map(l => ({ sku: l.sku, qty: dec(l.qty), unitPrice: dec(l.price), ...(l.tax ? { taxCode: l.tax } : {}), ...lineCc(l), ...descBody(l), ...lotBody(l) }))]
    : po.lines.filter(l => n(l.toBill) > 0).map(l => ({ poLineNo: l.lineNo, qty: dec(n(l.toBill)) }))
  // other suppliers' charges for these goods (freight, customs, clearing): each becomes that supplier's own bill and is added to the items' cost
  const charges = (p.charges ?? []).filter(c => c.supplierId && Number(c.amount) > 0).map(c => ({ supplierId: c.supplierId, supplierInvoiceNo: c.supplierRef.trim(), chargeType: c.chargeType,
    amount: dec(Number(c.amount), 2), ...(c.taxCode ? { taxCode: c.taxCode } : {}), ...(c.description?.trim() ? { description: c.description.trim() } : {}) }))
  return api<{ id: string; docNo: string; advances?: BillAdvanceOut[]; charges?: { docNo: string; supplierName: string; chargeType: string; total: string }[] }>('POST', '/purchase-bills',
    { supplierId: po.supplierId, supplierInvoiceNo: p.supplierRef.trim() || `${po.docNo}-BILL`, date: p.date, poId, lines, ...advBody(p.advances), ...adjOver({ docDisc: p.docDiscount, roundOff: p.roundOff }), ...(p.edit?.extra.some(l => l.sku && l.qty > 0) && p.edit.wh ? { wh: p.edit.wh } : {}), ...(charges.length ? { charges, allocateBy: p.allocateBy ?? 'value' } : {}), ...(p.payIntent ? { payIntent: p.payIntent } : {}), ...(p.costCentre ? { costCentre: p.costCentre } : {}) })
}
/** One charge from another supplier on a bill: their invoice no., what it is, and the amount before VAT. */
export interface LandedChargeIn { supplierId: string; supplierRef: string; chargeType: string; amount: string; taxCode?: string; description?: string }
/** A supplier's bill for goods bought without a PO: the bill itself receives them into the store chosen. */
export async function itemBillOnServer(p: { advances?: BillAdvanceIn[]; supplierId: string; supplierRef: string; wh: string; date: string; memo: string; lines: { sku: string; qty: number; price: number; tax?: string; desc?: string; cc?: string; lot?: LotIn }[]; fx?: DFx; costCentre?: string; payIntent?: string } & Adjust) {
  return api<{ id: string; docNo: string; advances?: BillAdvanceOut[] }>('POST', '/purchase-bills', { ...adjBody(p), supplierId: p.supplierId, supplierInvoiceNo: p.supplierRef.trim(), date: p.date, notes: p.memo, wh: p.wh, ...advBody(p.advances), ...(p.payIntent ? { payIntent: p.payIntent } : {}),
    lines: p.lines.filter(l => l.sku && l.qty > 0).map(l => ({ sku: l.sku, qty: dec(l.qty), unitPrice: dec(l.price), ...(l.tax ? { taxCode: l.tax } : {}), ...lineCc(l), ...descBody(l), ...lotBody(l) })), ...fxBody(p.fx), ...(p.costCentre ? { costCentre: p.costCentre } : {}) })
}
export async function expenseBillOnServer(p: { advances?: BillAdvanceIn[]; supplierId: string; supplierRef: string; account: string; net: number; date: string; memo: string; branchId?: string; fx?: DFx; costCentre?: string; payIntent?: string } & Adjust) {
  return api<{ id: string; docNo: string; advances?: BillAdvanceOut[] }>('POST', '/purchase-bills', { ...adjBody(p), supplierId: p.supplierId, supplierInvoiceNo: p.supplierRef.trim(), date: p.date, notes: p.memo, ...advBody(p.advances), ...(p.payIntent ? { payIntent: p.payIntent } : {}), ...saleFx(p.fx), ...(p.branchId ? { branchId: p.branchId } : {}), ...(p.costCentre ? { costCentre: p.costCentre } : {}), lines: [{ account: p.account, description: p.memo, qty: '1', unitPrice: dec(p.net) }] })
}
/* ---------------- advances applied, purchase returns ---------------- */
/** What a customer or supplier holds in advance (AED, all branches). */
export const advancesOnServer = (partyId: string) => api<{ customer: string; supplier: string }>('GET', `/advances/${encodeURIComponent(partyId)}`)
/** Apply the party's advance to an open invoice or bill (all that fits, or the amount given). */
export const applyAdvanceOnServer = (kind: 'invoice' | 'bill', id: string, amount?: number) =>
  api<{ docNo: string; amount: string; outstanding: string; advanceLeft: string; journal: string | null }>('POST', `/${kind === 'invoice' ? 'sales-invoices' : 'purchase-bills'}/${id}/apply-advance`, amount ? { amount: dec(amount, 2) } : {})
export interface SPReturn { costCentre?: string | null; roundOff?: string; id: string; docNo: string; debitNoteNo: string; date: string; poId: string | null; supplierId: string; wh: string; reason: string; net: string; vat: string; total: string; applied: string; unbilled: string; billId: string | null; billNo: string | null; postedBy: string | null; returnGroup?: string | null
  lines: { lineNo: number; sku: string; description?: string; qty: string | number; unbilledQty: string | number; unitPrice: string | number; unitCost: string | number; value: string | number; net: string | number; vat: string | number; docDiscount?: string | number; batches?: SavedLot[] }[] }
const mapPReturn = (r: SPReturn): PurchaseReturn => ({ id: r.id, no: r.docNo, date: String(r.date).slice(0, 10), poId: r.poId ?? '', supplierId: r.supplierId, wh: r.wh, reason: r.reason, by: r.postedBy ?? '',
  lines: r.lines.map(l => ({ sku: l.sku, qty: n(l.qty), cost: n(l.unitPrice), ...descIn(l), ...lotsIn(l) })), net: n(r.net), vat: n(r.vat), total: n(r.total), ...roundIn(r), ...(docDiscIn(r.lines.map(l => ({ docDiscount: String(l.docDiscount ?? 0) }))) ? { docDiscount: docDiscIn(r.lines.map(l => ({ docDiscount: String(l.docDiscount ?? 0) }))) } : {}), debitNoteNo: r.debitNoteNo,
  ...(r.billId ? { billId: r.billId } : {}), applied: n(r.applied), mode: n(r.applied) > 0 || r.billId ? 'debit-note' : 'before-bill', ...(r.returnGroup ? { group: r.returnGroup } : {}), ...ccIn(r) })
/* ---------------- start at any stage (9 Dec) ---------------- */
export interface SGrn { id: string; docNo: string; date: string; poId: string | null; poNo: string | null; supplierId: string; wh: string; branchId: string; deliveryNote: string
  lines: { lineNo: number | null; poLineNo: number | null; sku: string; description: string; qty: string; unitCost: string; value: string; taxCode: string | null; billed: string; toBill: string; poId?: string | null; poNo?: string | null; uom?: string | null; uomFactor?: string; uomMix?: boolean; batches?: ReceivedLot[] }[]
  orders?: { id: string; docNo: string }[] }
const mapGrn = (g: SGrn): GoodsReceiptDoc => ({ id: g.id, no: g.docNo, date: String(g.date).slice(0, 10), ...(g.poId ? { poId: g.poId } : {}), supplierId: g.supplierId, wh: g.wh, branchId: g.branchId, deliveryNote: g.deliveryNote,
  lines: g.lines.map(l => ({ lineNo: l.lineNo, poLineNo: l.poLineNo, sku: l.sku, description: l.description, qty: n(l.qty), cost: n(l.unitCost), value: n(l.value), toBill: n(l.toBill), billed: n(l.billed), ...(l.batches?.length ? { batches: l.batches } : {}),
    ...(l.poId ? { poId: l.poId } : {}), ...(l.poNo ? { poNo: l.poNo } : {}), ...(l.uom && n(l.uomFactor ?? 1) !== 1 ? { uom: l.uom, uomFactor: n(l.uomFactor) } : {}), ...(l.uomMix ? { mix: true } : {}) })),
  ...(g.orders && g.orders.length > 1 ? { orders: g.orders } : {}) })
/** BR-40: the open lines of a supplier's orders that can come in on one receipt (with ?poId, those that can go with that order). */
export interface SOpenPOLine { poId: string; docNo: string; date: string; expected: string | null; status: string; wh: string; whName: string; branchId: string; currency: string | null
  lineNo: number; sku: string; name: string; description?: string; qty: string; received: string; toReceive: string; uom: string | null; uomFactor: string; netUnit: string; batchTracked: boolean; hasExpiry: boolean }
export const openPOLinesOnServer = (q: { supplierId?: string; poId?: string }, a?: AmendRef) =>
  readFor<SOpenPOLine[]>(a, `/goods-receipts/open-lines?${q.poId ? `poId=${encodeURIComponent(q.poId)}` : `supplierId=${encodeURIComponent(q.supplierId ?? '')}`}`)
/** BR-40: one goods receipt for several open orders of one supplier (same branch, store and currency): each line names its order. */
export const multiReceiptOnServer = (b: { deliveryNote: string; lines: { poId: string; lineNo: number; qty: number; batch?: LotIn }[]; landed?: LandedIn }) => {
  const lines = b.lines.filter(l => l.qty > 0)
  return api<SGrn & { journal: string | null; landed?: LandedMade[] }>('POST', '/goods-receipts', { poIds: [...new Set(lines.map(l => l.poId))], deliveryNote: b.deliveryNote,
    lines: lines.map(l => ({ poId: l.poId, lineNo: l.lineNo, qty: dec(l.qty), ...lotBody({ qty: l.qty, lot: l.batch }) })), ...landedBody(b.landed) })
}
/** A goods receipt without an order (supplier, store, items at their cost), or on an order with items it did not have. */
export const goodsReceiptOnServer = (b: { poId?: string; supplierId?: string; wh?: string; deliveryNote?: string; orderLines?: { lineNo: number; qty: number; cost?: number; batch?: LotIn }[]; extra: { sku: string; qty: number; cost: number; desc?: string; lot?: LotIn }[]; landed?: LandedIn }) =>
  api<SGrn & { journal: string | null; landed?: LandedMade[] }>('POST', '/goods-receipts', { ...(b.poId ? { poId: b.poId } : { supplierId: b.supplierId, wh: b.wh }), deliveryNote: b.deliveryNote ?? '',
    lines: [...(b.orderLines ?? []).filter(l => l.qty > 0).map(l => ({ lineNo: l.lineNo, qty: dec(l.qty), ...(l.cost !== undefined ? { unitCost: dec(l.cost) } : {}), ...lotBody({ qty: l.qty, lot: l.batch }) })),
      ...b.extra.filter(l => l.sku && l.qty > 0).map(l => ({ sku: l.sku, qty: dec(l.qty), unitCost: dec(l.cost), ...descBody(l), ...lotBody(l) }))], ...landedBody(b.landed) })
/** The supplier's bill for goods receipt lines that are not on an order. */
export const billReceiptOnServer = (b: { advances?: BillAdvanceIn[]; supplierId: string; supplierInvoiceNo: string; lines: { receiptId: string; lineNo: number; qty: number; price: number }[] } & Adjust) =>
  api<{ id: string; docNo: string; total: string; advances?: BillAdvanceOut[] }>('POST', '/purchase-bills', { ...adjBody(b), supplierId: b.supplierId, supplierInvoiceNo: b.supplierInvoiceNo.trim(), ...advBody(b.advances),
    lines: b.lines.filter(l => l.qty > 0).map(l => ({ receiptId: l.receiptId, receiptLineNo: l.lineNo, qty: dec(l.qty), unitPrice: dec(l.price) })) })
/** Goods back to a supplier without an order: each item at the price the supplier credits. */
export const directPurchaseReturnOnServer = (b: { costCentre?: string; supplierId: string; wh: string; reason: string; warranty?: boolean; lines: { sku: string; qty: number; price: number; tax?: string; desc?: string }[] } & Adjust) =>
  api<SPReturn & { refundDue: string; journal: string | null }>('POST', '/purchase-returns', { ...adjBody(b), ...(b.costCentre ? { costCentre: b.costCentre } : {}), supplierId: b.supplierId, wh: b.wh, reason: b.reason.trim(), lines: b.lines.filter(l => l.sku && l.qty > 0).map(l => ({ sku: l.sku, qty: dec(l.qty), unitPrice: dec(l.price), ...(l.tax ? { taxCode: l.tax } : {}), ...descBody(l) })), ...warrantyOf(b.warranty) })
/** A sales return without an invoice: the customer, each item at the price credited, back into the store chosen. */
export const directCreditNoteOnServer = (b: { costCentre?: string; customerId: string; wh: string; reason: string; warranty?: boolean; lines: { sku: string; qty: number; price: number; tax?: string; desc?: string; lot?: LotIn }[] } & Adjust) =>
  api<{ id: string; docNo: string; total: string; refundDue: string }>('POST', '/credit-notes', { ...adjBody(b), ...(b.costCentre ? { costCentre: b.costCentre } : {}), customerId: b.customerId, wh: b.wh, reason: b.reason.trim(), lines: b.lines.filter(l => l.sku && l.qty > 0).map(l => ({ sku: l.sku, qty: dec(l.qty), unitPrice: dec(l.price), ...(l.tax ? { taxCode: l.tax } : {}), ...descBody(l), ...(l.lot?.batch.trim() ? { returnBatches: lotBody(l).batches } : {}) })), ...warrantyOf(b.warranty) })

/** Goods back to the supplier on a purchase order (lines by the order's line number); raises the debit note. */
export const purchaseReturnOnServer = (b: { poId: string; reason: string; warranty?: boolean; roundOff?: number; lines: { lineNo: number; qty: number }[] }) =>
  api<SPReturn & { refundDue: string; journal: string | null }>('POST', '/purchase-returns', { poId: b.poId, reason: b.reason.trim(), ...adjOver({ roundOff: b.roundOff }), lines: b.lines.filter(l => l.qty > 0).map(l => ({ lineNo: l.lineNo, qty: dec(l.qty) })), ...warrantyOf(b.warranty) })

export const supplierPaymentOnServer = (p: { supplierId: string; date: string; bankAccount: string; amount: number; reference?: string; branchId?: string; allocations: { billId: string; amount: number }[]; payMethod?: string }) =>
  api<{ id: string; docNo: string }>('POST', '/supplier-payments', { supplierId: p.supplierId, date: p.date, bankAccount: p.bankAccount, amount: dec(p.amount, 2), reference: p.reference ?? '', ...(p.branchId ? { branchId: p.branchId } : {}), ...(p.payMethod ? { payMethod: p.payMethod } : {}), allocations: p.allocations.map(a => ({ billId: a.billId, amount: dec(a.amount, 2) })) })

/* ---------------- value lists, your own lists, bank accounts, cost centres ---------------- */
/** Add a value to a list from its master screen or a dropdown's "+ New" popup; the code comes back to select it. */
export const listValueOnServer = (list: string, v: { name: string; code?: string; parent?: string | null; symbol?: string; decimals?: number }) =>
  api<ListValue>('POST', `/lists/${encodeURIComponent(list)}`, { name: v.name.trim(), ...(v.code ? { code: v.code.trim().toUpperCase() } : {}), ...(v.parent ? { parent: v.parent } : {}),
    ...(v.symbol?.trim() ? { symbol: v.symbol.trim() } : {}), ...(v.decimals !== undefined ? { decimals: v.decimals } : {}) })
/** Rename, move under another parent, or switch a value off or on. */
export const listValueUpdateOnServer = (list: string, v: ListValue, ch: { name?: string; parent?: string | null; active?: boolean }) =>
  api<ListValue>('PUT', `/lists/${encodeURIComponent(list)}/${encodeURIComponent(v.code)}`, { name: (ch.name ?? v.name).trim(), parent: ch.parent !== undefined ? ch.parent : v.parent, sort: v.sort, active: ch.active ?? v.active, version: v.version })
/** A list of the company's own, such as Warranty, optionally shown as a field on items, customers or suppliers. */
export const listDefOnServer = (label: string, appliesTo: string[]) => api<{ list: string }>('POST', '/list-defs', { label: label.trim(), appliesTo })
export const listDefUpdateOnServer = (d: ListDef, ch: { label?: string; appliesTo?: string[]; active?: boolean }) =>
  api('PUT', `/list-defs/${d.list}`, { label: (ch.label ?? d.label).trim(), appliesTo: ch.appliesTo ?? d.appliesTo, active: ch.active ?? d.active, version: d.version })
export interface BankIn { bankName: string; accountName: string; accountNo: string; iban: string; swift: string; bankBranch: string; currency: string; branchId: string; costCentre: string }
/** A bank account: its ledger account is created with it, and the opening balance posted when given. */
export const bankAccountOnServer = (b: BankIn & { account?: string; openingBalance?: number; openingDate?: string; openingRate?: string }) =>
  api<BankAccountRec & { openingDocNo: string | null }>('POST', '/bank-accounts', { ...b, account: b.account || undefined, ...(b.openingBalance ? { openingBalance: dec(b.openingBalance, 2), openingDate: b.openingDate, ...(b.openingRate ? { openingRate: b.openingRate } : {}) } : {}) })
export const bankAccountUpdateOnServer = (cur: BankAccountRec, b: BankIn & { active: boolean }) => api<BankAccountRec>('PUT', `/bank-accounts/${encodeURIComponent(cur.id)}`, { ...b, version: cur.version })
export interface CostCentreRow { costCentre: string | null; name: string | null; income: string; expense: string; net: string }
export const costCentreReportOnServer = (from?: string, to?: string) => api<CostCentreRow[]>('GET', `/reports/cost-centres?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}`)

/** Inter-company: per sister company what it owes us and what we owe it, the charges in this company's books, and nettings. */
export interface IntercoPeer { companyId: string; name: string; canPost: boolean; dueFromThem: string; dueToThem: string; net: string; canNet: string; position: 'they_owe_us' | 'we_owe_them' | 'even'; summary: string; actions: ('charge' | 'net')[] }
export interface IntercoCharge { id: string; docNo: string; direction: 'out' | 'in'; peerCompany: string; peerName: string; date: string; branchId: string; memo: string; account: string; net: string; vat: string; total: string; settled: string; open: string; journalId: string }
export interface IntercoNetting { id: string; docNo: string; peerCompany: string; peerName: string; date: string; amount: string }
export const intercoOnServer = () => api<{ companies: IntercoPeer[]; charges: IntercoCharge[]; nettings: IntercoNetting[] }>('GET', '/interco')
export const intercoChargeOnServer = (b: { toCompanyId: string; date?: string; memo: string; net: string; vat: boolean; incomeAccount?: string; branchId?: string }) =>
  api<{ docNo: string; total: string; message: string }>('POST', '/interco/charges', b)
export const intercoNetOnServer = (b: { companyId: string; date?: string; amount?: string }) => api<{ docNo: string; amount: string; message: string }>('POST', '/interco/net', b)

/** The VAT 201 return from the server's posted invoices, credit notes and bills, with the ledger check. */
export interface SVatReturn { box1: { emirate: string; name: string; amount: string; vat: string; branches?: { id: string; name: string; amount: string; vat: string }[] }[]; box3: { amount: string; vat: string }; box4: { amount: string }; box5: { amount: string }; box6: { amount: string; vat: string }
  box8: { amount: string; vat: string }; box9: { amount: string; vat: string }; box10: { amount: string; vat: string }; box11: { amount: string; vat: string }; box14: string; ledger: { agrees: boolean }; warnings: string[] }
/** The documents behind one box of the return; they add up to the box. */
export interface VatDoc { doc: 'invoice' | 'credit-note' | 'bill' | 'purchase-return' | 'deposit' | 'deposit-used' | 'interco' | 'journal'; id: string; no: string; date: string; party: string; branch: string; net: number; vat: number }
export const vatBoxOnServer = (from: string, to: string, box: string, emirate?: string) =>
  api<{ documents: { doc: VatDoc['doc']; id: string; docNo: string; date: string; party: string; branch: string; amount: string; vat: string }[] }>('GET', `/reports/vat-return/documents?${new URLSearchParams({ from, to, box, ...(emirate !== undefined ? { emirate } : {}) })}`)
    .then(r => r.documents.map((d): VatDoc => ({ doc: d.doc, id: d.id, no: d.docNo, date: d.date, party: d.party, branch: d.branch, net: Number(d.amount), vat: Number(d.vat) })))
/** Every document in the VAT figures of a period: its side (output, input), its rate and its amounts. */
export interface VatTxn { side: 'output' | 'input'; kind: 'standard' | 'zero' | 'exempt' | 'reverse' | string; doc: VatDoc['doc']; id: string; docNo: string; date: string; party: string; trn: string; branch: string; amount: string; vat: string }
export const vatTransactionsOnServer = (from: string, to: string) => api<{ rows: VatTxn[] }>('GET', `/reports/vat-transactions?from=${from}&to=${to}`)
export const vatReturnOnServer = (from: string, to: string) => api<SVatReturn>('GET', `/reports/vat-return?from=${from}&to=${to}`)

/* ---------------- price lists and payment terms ---------------- */
interface SPriceList { id: string; name: string; note: string; active: boolean; version: number; prices: Record<string, string> }
interface STerms { id: string; name: string; active: boolean; version: number; lines: { label: string; pct: string; days: number }[] }
/** A new price list: every item's standard price (or another list's), moved by a percentage. */
export const priceListOnServer = (name: string, fromList?: string, pct = 0) => api<{ id: string; name: string; items: number }>('POST', '/price-lists', { name: name.trim(), ...(fromList ? { fromList } : {}), pct: String(pct) })
/** One item's price on a list (never below its cost). */
export const listPriceOnServer = (listId: string, sku: string, price: number) => api<{ price: string }>('PUT', `/price-lists/${encodeURIComponent(listId)}/prices`, { sku, price: dec(price, 4) })
/** The list a customer buys on; none = standard selling. */
export const customerPriceListOnServer = (customerId: string, listId?: string) => api('PUT', `/customers/${encodeURIComponent(customerId)}/price-list`, { priceListId: listId || null })
/* ---------- 22 Dec: customer groups for pricing ---------- */
interface SCustomerGroup { id: string; name: string; note: string; discount: string; priceListId: string | null; version: number }
export interface CustomerGroupIn { name: string; note: string; discount: string; priceListId: string | null; customerIds: string[] }
/** A new customer group, or (cur given) a change to one, with every customer in it. */
export const customerGroupSaveOnServer = (b: CustomerGroupIn, cur?: { id: string; version: number }) =>
  api<{ id: string; name: string; customers: number }>(cur ? 'PUT' : 'POST', cur ? `/customer-groups/${encodeURIComponent(cur.id)}` : '/customer-groups', cur ? { ...b, version: cur.version } : b)
/* ---------- BR-103: fixed customer prices ---------- */
export interface SCustomerPrice { id: string; /** '' on a group's price */ customerId: string; customerGroupId: string | null; customerName: string; customerCode: string; sku: string; itemName: string; uom: string; price: string; currency: string
  validFrom: string; validTo: string | null; note: string; setByName: string | null; updatedByName?: string | null; updatedAt?: string; version: number; status?: 'active' | 'upcoming' | 'ended' }
export const customerPriceOf = (r: SCustomerPrice): CustomerPrice => ({ id: r.id, ...(r.customerGroupId ? { customerGroupId: r.customerGroupId } : { customerId: r.customerId }), sku: r.sku, uom: r.uom, price: n(r.price), currency: r.currency, validFrom: r.validFrom, validTo: r.validTo, ...(r.note ? { note: r.note } : {}) })
export type CustomerPriceIn = { customerId?: string; customerGroupId?: string; sku: string; uom?: string; price: string; currency?: string; validFrom: string; validTo?: string | null; note?: string }
export const customerPricesOnServer = (q: { customerId?: string; sku?: string; status?: 'current' | 'active' | 'upcoming' | 'ended' | 'all' } = {}) =>
  api<(SCustomerPrice & { status: 'active' | 'upcoming' | 'ended' })[]>('GET', `/customer-prices?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][])}`)
export const customerPriceNewOnServer = (b: CustomerPriceIn) => api<SCustomerPrice>('POST', '/customer-prices', b)
export const customerPriceEditOnServer = (id: string, b: { price?: string; validFrom?: string; validTo?: string | null; note?: string; version: number }) => api<SCustomerPrice>('PUT', `/customer-prices/${encodeURIComponent(id)}`, b)
export const customerPriceEndOnServer = (id: string, version: number, lastDay?: string) => api<SCustomerPrice>('POST', `/customer-prices/${encodeURIComponent(id)}/end`, { version, ...(lastDay ? { lastDay } : {}) })
export const customerPriceDeleteOnServer = (id: string) => api<{ ok: true }>('DELETE', `/customer-prices/${encodeURIComponent(id)}`)
export interface SCustomerPriceEvent { action: 'set' | 'changed' | 'ended' | 'removed' | 'imported'; oldPrice: string | null; newPrice: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null; at: string; userName: string | null }
export const customerPriceHistoryOnServer = (id: string) => api<SCustomerPriceEvent[]>('GET', `/customer-prices/${encodeURIComponent(id)}/history`)
export type CustomerPriceSheetRow = { customer?: string; customerGroup?: string; sku: string; uom?: string; price: string; currency?: string; validFrom: string; validTo?: string; note?: string }
export const customerPriceImportOnServer = (rows: CustomerPriceSheetRow[], check = false) => api<{ ok: boolean; saved: number; checked: number; errors: { row: number; message: string }[] }>('POST', '/customer-prices/import', { rows, check })
/** Save payment terms (new, or an edit with the version just read). */
export async function termsOnServer(t: { id?: string; name: string; lines: { label: string; pct: number; days: number }[] }) {
  const lines = t.lines.map(l => ({ label: l.label, pct: String(l.pct), days: l.days }))
  if (!t.id) return api<{ id: string }>('POST', '/payment-terms', { name: t.name.trim(), lines })
  const cur = (await api<STerms[]>('GET', '/payment-terms')).find(x => x.id === t.id)
  if (!cur) throw new ApiError(404, 'Payment terms not found.')
  return api('PUT', `/payment-terms/${encodeURIComponent(t.id)}`, { name: t.name.trim(), lines, version: cur.version })
}
/** A customer's or supplier's default terms; none = back to their credit days. */
export const partyTermsOnServer = (kind: 'customer' | 'supplier', partyId: string, termsId?: string) => api('PUT', `/${kind}s/${encodeURIComponent(partyId)}/payment-terms`, { termsId: termsId || null })
/** Terms on one unpaid invoice or bill: the due date becomes the last instalment's. */
/** A purchase bill's own lines (UAT 11 Dec: the bill panel shows them as the invoice panel does). */
export interface SBillLine { lineNo: number; sku: string | null; itemName: string | null; account: string | null; accountName: string | null; chargeType: string | null; description: string; qty: string; unitPrice: string; taxCode: string; net: string; vat: string; /** its share of the discount on the whole bill */ docDiscount?: string | null; receiptNo: string | null; costCentre?: string | null; /** the store the goods came into */ wh?: string | null; uom?: string | null; uomFactor?: string; uomMix?: boolean; /** goods the bill itself brought in */ batches?: SavedLot[] }
export const billLinesOnServer = (id: string) => api<SBillLine[]>('GET', `/purchase-bills/${encodeURIComponent(id)}/lines`)
export const docTermsOnServer = (kind: 'invoice' | 'bill', id: string, termsId: string) => api<{ dueDate: string }>('POST', `/${kind === 'invoice' ? 'sales-invoices' : 'purchase-bills'}/${encodeURIComponent(id)}/terms`, { termsId })

/* ---------------- post-dated cheques, VAT filing, bank reconciliation (item 2) ---------------- */
export const receivePdcOnServer = (b: { customerId: string; chequeNo: string; bankName: string; chequeDate: string; amount: number; invoiceIds: string[]; bankAccount?: string }) =>
  api<{ id: string; docNo: string }>('POST', '/pdcs/receive', { ...b, amount: dec(b.amount, 2) })
export const issuePdcOnServer = (b: { supplierId: string; chequeNo: string; chequeDate: string; amount: number; billIds: string[]; bankAccount?: string }) =>
  api<{ id: string; docNo: string }>('POST', '/pdcs/issue', { ...b, amount: dec(b.amount, 2) })
export const pdcStepOnServer = (id: string, step: 'deposit' | 'clear' | 'bounce' | 'cancel', b: { reason?: string; charge?: number } = {}) =>
  api<{ ok: true; journal?: string | null }>('POST', `/pdcs/${encodeURIComponent(id)}/${step}`, { ...(b.reason !== undefined ? { reason: b.reason } : {}), ...(b.charge !== undefined ? { charge: dec(b.charge, 2) } : {}) })
export const fileVatReturnOnServer = (b: { periodId: string; label: string; from: string; to: string }) => api<{ id: string; docNo: string; payable: string }>('POST', '/vat-returns', b)
export const payVatReturnOnServer = (id: string, bankAccount: string) => api<{ ok: true }>('POST', `/vat-returns/${encodeURIComponent(id)}/pay`, { bankAccount })
export const bankStatementOnServer = (account: string, statementDate: string, statementBalance: number) => api<{ ok: true }>('PUT', `/bank-recs/${encodeURIComponent(account)}`, { statementDate, statementBalance: dec(statementBalance, 2) })
export const bankClearOnServer = (account: string, key: string) => api<{ cleared: boolean }>('POST', `/bank-recs/${encodeURIComponent(account)}/toggle`, { key })

/* ---------------- stock count, serials, pick lists (item 3) ---------------- */
/** What was counted in one store: the server posts only the differences, against the book quantity at that moment. */
/** One unit of a serial-tracked item as the server keeps it. */
export interface SSerial { serial: string; sku: string; name: string; status: 'in_stock' | 'in_transit' | 'out'; wh: string | null; whName: string | null; received: string; source: string
  outDate: string | null; outKind: string | null; outDoc: string | null; partyId: string | null; party: string | null; transitDoc: string | null }
export const serialsOnServer = () => api<{ rows: SSerial[] }>('GET', '/serials').then(r => r.rows)
/** A pick list as the server keeps it: one line per order line, with what was picked and the invoice it went on. */
export interface SPickLine { soId: string; soNo: string; customer: string; soLineNo: number; sku: string; name: string; uom: string; bin: string; batchNo: string | null; qty: string; short: string; picked: string | null; invoiceId: string | null; invoiceNo: string | null }
export interface SPickList { id: string; docNo: string; date: string; wh: string; whName: string; branchId: string; status: 'Open' | 'Picked' | 'Delivered' | 'Cancelled'; picker: string; pickedOn: string | null; deliveredOn: string | null; lines: SPickLine[]; actions: string[] }
export interface SPickReady { id: string; docNo: string; date: string; customer: string; wh: string; lines: { lineNo: number; sku: string; qty: string; value: string }[] }
export const pickListsOnServer = (wh?: string) => api<{ lists: SPickList[]; ready: SPickReady[] }>('GET', `/pick-lists${wh ? `?wh=${encodeURIComponent(wh)}` : ''}`)
export const createPickListOnServer = (wh: string, soIds: string[]) => api<SPickList>('POST', '/pick-lists', { wh, soIds })
export const pickedOnServer = (id: string, picked: Record<string, number>) => api<SPickList>('POST', `/pick-lists/${id}/picked`, { picked })
export const deliverPickListOnServer = (id: string) => api<SPickList & { invoices: { invoiceNo: string | null; deliveryNo: string }[] }>('POST', `/pick-lists/${id}/deliver`, {})
export const cancelPickListOnServer = (id: string) => api<SPickList>('POST', `/pick-lists/${id}/cancel`, {})
/** Quality on the server: receipts waiting for inspection, inspections and non-conformance reports. */
export interface SQcParam { name: string; kind: 'range' | 'check'; min?: number; max?: number; unit?: string }
export interface SQcTemplate { id: string; name: string; category: string; params: SQcParam[] }
export interface SQcWaiting { receiptId: string; receiptNo: string; date: string; poId: string; poNo: string; supplierId: string; supplier: string; wh: string; sku: string; name: string; category: string; qty: string }
export interface SInspection { id: string; docNo: string; date: string; type: string; sku: string; name: string; lotQty: string; sample: number; receiptNo: string | null; supplier: string | null; wh: string; refNo: string; template: string
  readings: { param: string; value: number | boolean | null; ok: boolean }[]; rejectedQty: string; result: 'Accepted' | 'Rejected' | 'Partly accepted'; note: string; by: string | null }
export interface SNcr { id: string; docNo: string; date: string; sku: string; name: string; qty: string; supplierId: string | null; supplier: string | null; wh: string; problem: string; severity: 'Minor' | 'Major' | 'Critical'; due: string
  status: 'Open' | 'Action taken' | 'Closed'; disposition: string | null; rootCause: string | null; action: string | null; outDocNo: string | null; actions: string[] }
export const qualityOnServer = () => api<{ templates: SQcTemplate[]; waiting: SQcWaiting[]; inspections: SInspection[]; ncrs: SNcr[]; canInspect: boolean }>('GET', '/quality')
export const inspectOnServer = (b: { type: string; receiptId?: string; sku: string; wh?: string; lotQty?: number; refNo?: string; readings: Record<string, number | boolean | null>; rejectedQty: number; note: string }) =>
  api<{ id: string; docNo: string; result: string; sample: number; ncrNo: string | null }>('POST', '/quality/inspections', b)
export const decideNcrOnServer = (id: string, b: { disposition: string; rootCause: string; action: string }) => api<{ outDocNo: string | null }>('POST', `/quality/ncrs/${id}/decide`, b)
export const closeNcrOnServer = (id: string, verification: string) => api('POST', `/quality/ncrs/${id}/close`, { verification })
export const stockCountOnServer = (wh: string, counts: { sku: string; qty: number; /** more counted than the system holds: the batches the extra goods are from, and how many extra */ lot?: LotIn; over?: number }[]) =>
  api<{ id: string | null; docNo: string | null; differences: number; counted: number }>('POST', '/stock-counts', { wh, counts: counts.map(c => ({ sku: c.sku, qty: dec(c.qty), ...(!c.lot?.batch.trim() ? {} : c.lot.more?.length ? lotBody({ qty: c.over ?? 0, lot: c.lot }) : { batch: lotOf(c.lot) }) })) })

/* ---------------- statements, ageing, reminders, period close (item 4) ---------------- */
export interface SStatementRow { partyId: string; name: string; open: string; overdue: string; pdcHeld: string }
export interface SStatement { party: { id: string; name: string; contact: string; email: string; phone: string; creditDays: number }; from: string; to: string; opening: string; closing: string; debits: string; credits: string; pdcHeld: string
  lines: { date: string; doc: string; ref: string; sourceType: string; memo: string; debit: string; credit: string; balance: string; /** an advance set against an invoice or bill: the amount, which does not move the balance */ applied?: string }[]; aging: { current: string; d30: string; d60: string; d90: string; over: string } }
/** client notes 17 Dec (2.1): only what is still unpaid on a date, with ageing and what the ledger holds on account */
export interface SOutstanding { party: SStatement['party']; asOf: string; docs: { id: string; docNo: string; date: string; due: string; total: string; balance: string; days: number }[]
  open: string; overdue: string; aging: SStatement['aging']; ledger: string; onAccount: string }
export const outstandingOnServer = (kind: 'customer' | 'supplier', partyId: string, asOf: string) => api<SOutstanding>('GET', `/statements/${encodeURIComponent(partyId)}/outstanding?kind=${kind}&asOf=${asOf}`)
export const statementsOnServer = (kind: 'customer' | 'supplier') => api<SStatementRow[]>('GET', `/statements?kind=${kind}`)
export const statementOnServer = (kind: 'customer' | 'supplier', partyId: string, from: string, to: string) => api<SStatement>('GET', `/statements/${encodeURIComponent(partyId)}?kind=${kind}&from=${from}&to=${to}`)
export interface SMonthlyAgeing { cols: string[]; rows: { partyId: string; name: string; creditDays: number; byMonth: string[]; older: string; total: string; overdue: string; docs: number }[]; totals: { byMonth: string[]; older: string; total: string; overdue: string } }
export const monthlyAgeingOnServer = (kind: 'customer' | 'supplier', asOf: string, months: number) => api<SMonthlyAgeing>('GET', `/monthly-ageing?kind=${kind}&asOf=${asOf}&months=${months}`)
export interface SDunningRow { customerId: string; name: string; contact: string; email: string; phone: string; onStop: boolean; invoices: { id: string; docNo: string; date: string; due: string; days: number; balance: string }[]; amount: string; oldest: number
  last: { docNo: string; date: string; level: number; channel: string } | null; sent: number; next: 1 | 2 | 3 | null; from: string; due: boolean; actions: string[] }
export interface SReminderSent { id: string; docNo: string; date: string; customerId: string; name: string; level: number; channel: string; amount: string; stop: boolean; by: string | null }
export const remindersOnServer = () => api<{ rows: SDunningRow[]; history: SReminderSent[] }>('GET', '/reminders')
export const sendReminderOnServer = (customerId: string, channel: string, stop: boolean) => api<{ docNo: string; level: number; name: string; amount: string }>('POST', '/reminders', { customerId, channel, stop })
export const sendDueRemindersOnServer = (channel: string) => api<{ sent: { docNo: string }[] }>('POST', '/reminders/send-due', { channel })
export const liftStopOnServer = (customerId: string) => api('POST', `/customers/${encodeURIComponent(customerId)}/lift-stop`, {})
export interface SCloseCheck { id: string; label: string; ok: boolean; soft: boolean; detail: string; go: [string, string] }
export interface SPeriodClose { closedThrough: string | null; through: string; checks: SCloseCheck[]; history: { action: string; after: Record<string, string>; at: string; by: string | null }[]; actions: string[] }
export const periodCloseOnServer = (through: string) => api<SPeriodClose>('GET', `/period-close?through=${through}`)
export const closeBooksOnServer = (through: string) => api<{ closedThrough: string }>('POST', '/period-close', { through })
export const reopenBooksOnServer = (reason: string) => api<{ closedThrough: string }>('POST', '/period-close/reopen', { reason })

/* ---- functionality list item 5: material requests, RFQs, scorecards, letters of credit ---- */
export interface SMrLine { lineNo: number; sku: string; name: string; description?: string; qty: string; viaTransfer: string; viaPurchase: string; open: string }
export interface SMaterialRequest {
  id: string; docNo: string; date: string; neededBy: string; wh: string; whName: string; branchId: string; purpose: string; status: string; requestedBy: string | null; requestedByName: string | null; version?: number
  decidedByName: string | null; decideNote: string; lines: SMrLine[]; transfers: { id: string; docNo: string; status: string }[]; rfqs: { id: string; docNo: string; status: string }[]
  plan: { sku: string; need: string; fromWh: string; fromName: string; transfer: string; buy: string; onOrder?: string; onOrderPOs?: string[] }[]; actions: string[]; /** where a rule of Workflow Studio holds it */ approval?: ApprovalView
}
export interface SRfq {
  id: string; docNo: string; date: string; dueDate: string; wh: string; whName: string; branchId: string; mrId: string | null; mrNo: string | null; soId?: string | null; soNo?: string | null; status: string; supplierIds: string[]; version?: number
  awardSupplier: string | null; awardReason: string | null; awardedOn: string | null; poId: string | null; poNo: string | null
  lines: { sku: string; name: string; description?: string; qty: string; lastCost: string }[]; offers: { supplierId: string; sku: string; price: string; leadDays: number }[]
  suppliers: { supplierId: string; name: string; complete: boolean; priced: number; total: string; lead: number }[]; lowest: Record<string, string>; best: string | null; saving: string; actions: string[]
}
export interface SScorecard { supplierId: string; name: string; pos: number; receipts: number; onTime: number; quality: number | null; fill: number; priceVar: number; returns: number; ncrs: number; openNcrs: number; score: number; grade: 'A' | 'B' | 'C' | 'D'; spend: number }
export interface SLc {
  id: string; docNo: string; date: string; branchId: string; bankAccount: string; supplierId: string; supplierName: string; poId: string | null; bankRef: string; currency: string; amountFx: string; rate: string; amount: string
  marginPct: string; margin: string; charges: string; terms: 'sight' | 'usance'; usanceDays: number | null; lastShipment: string; expiry: string; incoterm: string; port: string; status: 'Open' | 'Documents received' | 'Settled' | 'Cancelled'
  docsOn: string | null; settledOn: string | null; billId: string | null; billNo: string | null; marginUsed: string | null; paidCash: string | null; trId: string | null; cancelReason: string | null; settleRate: string | null; fxDiff: string | null; rev: string; actions: string[]
}
export interface STrustReceipt { id: string; docNo: string; date: string; lcId: string | null; lcNo: string | null; supplierName: string; billNo: string; amount: string; ratePct: string; days: number; dueDate: string; repaidOn: string | null; interest: string | null; accrued: string; actions: string[] }
export interface SLcBill { id: string; docNo: string; supplierId: string; supplierRef: string; poId: string | null; poIds?: string[]; open: string; currency: string | null; fxRate: string | null; /** open in the bill's own currency */ fxOpen: string | null }
type QtyLine = { sku: string; qty: number; desc?: string }
const qtyLines = (ls: QtyLine[]) => ls.map(l => ({ sku: l.sku, qty: l.qty, ...descBody(l) }))
/** Before issuing a purchase order: open orders that already bring each item, and stock other warehouses hold. */
export interface SBuyCheck { sku: string
  openPOs: { poId: string; docNo: string; date: string; expected: string | null; status: string; supplierId: string; supplierName: string; wh: string; whName: string; branchId: string; branchName: string; raisedBy: string | null; qty: string; toCome: string; canOpen: boolean }[]
  elsewhere: { wh: string; whName: string; branchName: string; available: string; spare: string }[] }
export const buyCheckOnServer = (wh: string, skus: string[]) => api<SBuyCheck[]>('GET', `/purchase-orders/buy-check?wh=${encodeURIComponent(wh)}&skus=${encodeURIComponent(skus.join(','))}`)
export const materialRequestsOnServer = () => api<{ rows: SMaterialRequest[]; canCreate: boolean }>('GET', '/material-requests')
export const materialRequestOnServer = (id: string) => api<SMaterialRequest>('GET', `/approvals/purchase-requests/${encodeURIComponent(id)}`)
export const createMrOnServer = (b: { wh: string; neededBy: string; purpose: string; lines: QtyLine[]; draft?: boolean }) => api<SMaterialRequest & { autoSubmit?: AutoSubmit }>('POST', '/material-requests', { ...b, lines: qtyLines(b.lines) })
/** 20 Dec (client): a saved request is a draft; it is changed while a draft, and Submit sends it for approval. */
export const updateMrOnServer = (id: string, b: { wh: string; neededBy: string; purpose: string; lines: QtyLine[]; version: number }) => api<SMaterialRequest>('PUT', `/material-requests/${id}`, { ...b, lines: qtyLines(b.lines) })
export const submitMrOnServer = (id: string) => api<SMaterialRequest>('POST', `/material-requests/${id}/submit`, {})
export const decideMrOnServer = (id: string, decision: 'approve' | 'reject', note: string) => api<SMaterialRequest>('POST', `/material-requests/${id}/${decision}`, { note })
export const mrTransferOnServer = (id: string) => api<SMaterialRequest & { made: string[] }>('POST', `/material-requests/${id}/transfer`, {})
export const mrRfqOnServer = (id: string, supplierIds: string[]) => api<{ mr: SMaterialRequest; rfq: SRfq }>('POST', `/material-requests/${id}/rfq`, { supplierIds })
export const rfqsOnServer = (soId?: string) => api<{ rows: SRfq[]; canCreate: boolean }>('GET', soId ? `/rfqs?soId=${encodeURIComponent(soId)}` : '/rfqs')
export const rfqOnServer = (id: string) => api<SRfq>('GET', `/rfqs/${encodeURIComponent(id)}`)
export const createRfqOnServer = (b: { wh: string; dueDate: string; supplierIds: string[]; lines: QtyLine[]; soId?: string; draft?: boolean }) => api<SRfq & { autoSubmit?: AutoSubmit }>('POST', '/rfqs', { ...b, lines: qtyLines(b.lines) })
/** 20 Dec (client): a saved request for quotation is a draft; it is changed while a draft, and Submit sends it to the suppliers. */
export const updateRfqOnServer = (id: string, b: { wh: string; dueDate: string; supplierIds: string[]; lines: QtyLine[]; version: number }) => api<SRfq>('PUT', `/rfqs/${id}`, { ...b, lines: qtyLines(b.lines) })
export const submitRfqOnServer = (id: string) => api<SRfq>('POST', `/rfqs/${id}/submit`, {})
/** More suppliers on a request already submitted (26 Dec). */
export const addRfqSuppliersOnServer = (id: string, supplierIds: string[]) => api<SRfq>('POST', `/rfqs/${id}/suppliers`, { supplierIds })
export const rfqOfferOnServer = (id: string, b: { supplierId: string; sku: string; price: string; leadDays: number }) => api<SRfq>('POST', `/rfqs/${id}/offers`, b)
export const awardRfqOnServer = (id: string, supplierId: string, reason: string) => api<{ rfq: SRfq; po: { id: string; docNo: string } }>('POST', `/rfqs/${id}/award`, { supplierId, reason })
export const cancelRfqOnServer = (id: string) => api<SRfq>('POST', `/rfqs/${id}/cancel`, {})
export const scorecardsOnServer = (days: number, own?: { from: string; to: string }) => api<{ from: string; to: string; weights: Record<string, number>; rows: SScorecard[] }>('GET', own ? `/scorecards?from=${own.from}&to=${own.to}` : `/scorecards?days=${days}`)
export const lcsOnServer = () => api<{ lcs: SLc[]; trs: STrustReceipt[]; bills: SLcBill[]; canOpen: boolean }>('GET', '/lcs')
export const openLcOnServer = (b: object) => api<SLc>('POST', '/lcs', b)
export const lcEditOnServer = (id: string, b: { rev: string; bankRef: string; terms: 'sight' | 'usance'; usanceDays?: number; lastShipment: string; expiry: string; incoterm: string; port: string }) => api<SLc>('PUT', `/lcs/${id}`, b)
export const lcDocsOnServer = (id: string) => api<SLc>('POST', `/lcs/${id}/docs`, {})
export const settleLcOnServer = (id: string, b: { billId: string; mode: 'cash' | 'tr'; trDays?: number; trRatePct?: string; rate?: string }) => api<SLc & { trNo: string | null; pay: string }>('POST', `/lcs/${id}/settle`, b)
export const cancelLcOnServer = (id: string, reason: string) => api<SLc>('POST', `/lcs/${id}/cancel`, { reason })
export const repayTrOnServer = (id: string) => api<{ docNo: string; interest: string; days: number }>('POST', `/trust-receipts/${id}/repay`, {})

/* ---- functionality list item 6: item variants, sales commissions, packages and shipments ---- */
export interface SVariantAttr { name: string; values: { value: string; code: string; priceDelta?: string }[] }
export interface SVariant { sku: string; name: string; barcode: string | null; cost: string; price: string; values: Record<string, string>; active: boolean; stock: string; brand: string; description: string; spec?: Record<string, string> }
export interface STemplate {
  sku: string; name: string; brand: string; description: string; price: string; cost: string; attributes: SVariantAttr[]; variants: SVariant[]; rowName: string; colName: string; cols: string[]
  rows: { value: string; cells: ({ qty: number; skus: string[] } | null)[] }[]; total: number; missing: number; canEdit: boolean; made?: string[]; uom: string; catId: string | null; spec: Record<string, string>; waiting?: { message: string }
}
export const templatesOnServer = () => api<{ rows: { sku: string; name: string; price: string; variants: number }[]; canCreate: boolean }>('GET', '/item-templates')
export const templateOnServer = (sku: string, wh = '') => api<STemplate>('GET', `/item-templates/${encodeURIComponent(sku)}${wh ? `?wh=${encodeURIComponent(wh)}` : ''}`)
export const createTemplateOnServer = (b: { sku: string; name: string; brand?: string; description?: string; category?: string; cost: string; price: string; reorderLevel?: string; attributes: { name: string; values: { value: string; code?: string; priceDelta?: string }[] }[] }) => api<STemplate>('POST', '/item-templates', b)
export const makeVariantsOnServer = (sku: string) => api<STemplate>('POST', `/item-templates/${encodeURIComponent(sku)}/variants`, {})
/* ---------------- item catalogue: category tree, attributes, product families (BR-16 to BR-20) ---------------- */
export const catNewOnServer = (name: string, parentId: string | null) => api<CatNode>('POST', '/item-categories', { name: name.trim(), parentId })
export const catUpdateOnServer = (n: CatNode, ch: { name?: string; parentId?: string | null; active?: boolean }) =>
  api<CatNode>('PUT', `/item-categories/${encodeURIComponent(n.id)}`, { name: (ch.name ?? n.name).trim(), parentId: ch.parentId !== undefined ? ch.parentId : n.parentId, active: ch.active ?? n.active, sort: n.sort, version: n.version })
export const catDeleteOnServer = (id: string) => api<{ deleted: string }>('DELETE', `/item-categories/${encodeURIComponent(id)}`)
export type CatAttrIn = { name: string; unit: string; kind: CatAttr['kind']; options: string[]; required: boolean; filterable: boolean }
export const catAttrNewOnServer = (catId: string, a: CatAttrIn) => api<CatAttr>('POST', `/item-categories/${encodeURIComponent(catId)}/attributes`, a)
export const catAttrUpdateOnServer = (a: CatAttr, ch: Partial<CatAttrIn> & { active?: boolean }) =>
  api<CatAttr>('PUT', `/item-category-attributes/${encodeURIComponent(a.id)}`, { name: a.name, unit: a.unit, kind: a.kind, options: a.options, required: a.required, filterable: a.filterable, sort: a.sort, active: a.active, ...ch, version: a.version })
export interface FamilyIn { sku: string; name: string; brand: string; description: string; catId: string | null; spec: Record<string, string>; uom: string; cost: string; price: string; category?: string; taxCode?: string
  attributes: { name: string; values: { value: string }[] }[]
  variants: { values: Record<string, string>; sku: string; name: string; barcode?: string; uom?: string; cost?: string; price?: string; description?: string }[] }
export const createFamilyOnServer = (b: FamilyIn) => api<STemplate & { made: string[] }>('POST', '/item-templates', b)
/** More on a family already there: values and attributes, what its variants so far take for a new attribute, and the new variants. */
export const extendFamilyOnServer = (sku: string, b: { attributes: { name: string; values: string[] }[]; existing: { sku: string; values: Record<string, string> }[]; spec: Record<string, string>; variants: FamilyIn['variants'] }) =>
  api<STemplate & { made: string[] }>('POST', `/item-templates/${encodeURIComponent(sku)}/extend`, b)
export const repriceTemplateOnServer = (sku: string, price: string) => api<STemplate>('POST', `/item-templates/${encodeURIComponent(sku)}/reprice`, { price })

export type CommissionBasis = 'collections' | 'revenue' | 'profit'
export interface SCommissionPlan { userId: string; name: string; rate: string; target: string; bonusRate: string; basis: CommissionBasis; newCustomer: string }
export interface SCommissionLine { userId: string; name: string; collected: string; commission: string; basis: CommissionBasis; newCustomers: number; incentive: string;
  /** CRM stage 3d: taken back on returns, with what the month before left, and what is left for the next */ returned?: string; carriedIn?: string; carried?: string; returns?: { id: string; no: string; date: string; invoiceId: string; invoiceNo: string; customer: string; net: string }[]; invoices: { receiptNo: string; date: string; invoiceId: string; invoiceNo: string; customer: string; net: string }[] }
export interface SCommissions { month: string; /** commission is taken back on returns from this month */ returnsFrom?: string | null; run: { id: string; docNo: string; date: string; total: string; by: string | null } | null; lines: SCommissionLine[]; plans: SCommissionPlan[]; users: { id: string; name: string }[]; total: string; actions: string[]
  /** CRM stage 2b: the sales manager agrees the month first, and what was agreed (it stands while the figures stay the same). */ agreeFirst: boolean; agreed: { by: string; at: string; note: string; stands: boolean } | null }
export const agreeCommissionsOnServer = (month: string, total: string, note: string) => api<{ month: string; total: string }>('POST', '/commissions/agree', { month, total, note })
export const commissionTakeBackOnServer = (takeBack: boolean) => api<{ ok: true }>('PUT', '/commission-plans', { takeBack })
export const commissionAgreeFirstOnServer = (agreeFirst: boolean) => api<{ ok: true }>('PUT', '/commission-plans', { agreeFirst })
export const commissionsOnServer = (month: string) => api<SCommissions>('GET', `/commissions?month=${month}`)
export const setCommissionPlanOnServer = (userId: string, b: { rate: string; target: string; bonusRate: string; basis?: CommissionBasis; newCustomer?: string }) => api<{ ok: true }>('PUT', `/commission-plans/${encodeURIComponent(userId)}`, b)
export const approveCommissionsOnServer = (month: string) => api<{ id: string; docNo: string; month: string; total: string; journal: string | null }>('POST', '/commissions/approve', { month })

export interface SPackage {
  id: string; docNo: string; date: string; deliveryId: string; deliveryNo: string; invoiceId: string | null; invoiceNo: string | null; soId?: string | null; soNo?: string | null; customerId: string; customerName: string; wh: string; whName: string; branchId: string
  boxes: number; weightKg: string; dims: string; notes: string; status: 'Packed' | 'Shipped' | 'Delivered'; shipNo: string | null; shipDate: string | null; carrier: string | null; tracking: string | null; charge: string | null
  expected: string | null; driver: string | null; deliveredOn: string | null; receivedBy: string | null; deliveredNote: string | null; lines: { sku: string; qty: string }[]; late: boolean; actions: string[]
}
export interface SPackQueue { deliveryId: string; deliveryNo: string; date: string; invoiceId: string | null; invoiceNo: string | null; soId?: string | null; soNo?: string | null; customerName: string; wh: string; whName: string; lines: { sku: string; qty: string }[] }
export const packagesOnServer = () => api<{ queue: SPackQueue[]; packages: SPackage[]; carriers: string[]; canPack: boolean }>('GET', '/packages')
export const packOnServer = (b: { deliveryId: string; boxes: number; weightKg: number; dims: string; notes: string }) => api<SPackage>('POST', '/packages', b)
export const shipOnServer = (id: string, b: { carrier: string; tracking: string; charge: number; expected?: string; driver: string }) => api<SPackage>('POST', `/packages/${id}/ship`, b)
export const deliverPackageOnServer = (id: string, b: { receivedBy: string; note: string }) => api<SPackage>('POST', `/packages/${id}/deliver`, b)
export const unpackOnServer = (id: string) => api<{ ok: true }>('POST', `/packages/${id}/unpack`, {})

/* ---- functionality list item 7: HR and payroll ---- */
export interface SDocAlert { doc: 'Visa' | 'Emirates ID' | 'Passport'; date: string; days: number }
export interface SEmployee {
  id: string; empNo: string; name: string; nationality: string; department: string; designation: string; branchId: string; branchName: string; joinDate: string; status: 'Active' | 'Left'; leftOn: string | null; leaveReason: string | null
  email: string; phone: string; basic: string; housing: string; transport: string; other: string; visaType: string; visaExpiry: string | null; eidNo: string; eidExpiry: string | null; passportNo: string; passportExpiry: string | null
  laborCardNo: string; payMethod: 'bank' | 'card' | 'cash'; bankName: string; iban: string; routingCode: string; leaveBalance: string; advance: string; userId: string | null; userName: string | null; version: number
  /** 29 Dec, one Employee master */ managerId: string | null; managerName: string | null; lastDay: string | null; costCentre: string | null; signsIn: boolean; sells: boolean
  monthlyPay: string; docs: SDocAlert[]
  /** documents that should have an expiry date and do not */ missingDocs: SDocAlert['doc'][]
}
/** The person's sign-in and sales setup, kept on the employee record. */
export interface SEmpLogin { on: boolean; email: string; username: string; roleId: string; roleName?: string; branches: 'all' | string[]; password?: string }
export interface SEmpSales { on: boolean; code: string; area: string; branchId: string | null; target: string }
export interface SAgent { id: string; name: string; code: string; area: string; branchId: string | null; branchName: string | null; phone: string; target: string; active: boolean }
export interface SEmployees { rows: SEmployeeRow[]; leaveWaiting: number; canCreate: boolean; users: { id: string; name: string }[]; roles: { id: string; name: string }[]; agents: SAgent[]; toMatch: number }
export interface SUnmatchedPeople { people: { id: string; name: string; email: string; phone: string; agent: boolean; active: boolean; code: string; salesman: boolean; kind: string | null; invoices: number; roleName: string; branchId: string | null; suggestions: { empId: string; why: string[] }[] }[]; employees: { id: string; empNo: string; name: string; status: string; signsInAs: string | null }[] }
export interface SEmployeeRow extends SEmployee { onLeave: boolean; gratuity: string }
export interface SLeave { id: string; docNo: string; empId: string; empNo: string; name: string; branchId: string; balance: string; type: 'Annual' | 'Sick' | 'Unpaid'; from: string; to: string; days: string; status: 'Requested' | 'Approved' | 'Rejected' | 'Cancelled'; note: string; requestedByName: string | null; requested: string; decidedByName: string | null; decideNote: string | null; actions: string[] }
export interface SEmployeeDetail extends SEmployee {
  login: SEmpLogin | null; sales: SEmpSales | null
  service: string; gratuity: { years: string; days: string; amount: string; accrued: string }; leaves: Pick<SLeave, 'id' | 'docNo' | 'type' | 'from' | 'to' | 'days' | 'status' | 'note'>[]
  payslips: { runId: string; docNo: string; month: string; status: string; gross: string; net: string }[]; advances: { docNo: string; date: string; amount: string; note: string }[]
  settlement: { docNo: string; date: string; lastDay: string; reason: string; years: string; gratuityDays: string; gratuity: string; leaveDays: string; leavePay: string; advance: string; net: string } | null; actions: string[]
}
export type SEmployeeIn = Omit<SEmployee, 'id' | 'empNo' | 'branchName' | 'status' | 'leftOn' | 'leaveReason' | 'advance' | 'userName' | 'version' | 'monthlyPay' | 'docs' | 'missingDocs' | 'leaveBalance' | 'managerId' | 'managerName' | 'lastDay' | 'costCentre' | 'signsIn' | 'sells'> & { managerId?: string | null; lastDay?: string | null; /** empty: their department's */ costCentre?: string | null; /** left out, they stay as they are */ login?: SEmpLogin; sales?: SEmpSales; leaveBalance: number; version?: number; /** an expiry date may stay blank: the document is not issued yet */ docsLater?: boolean }
export interface SSettlementQuote { years: string; gratuityDays: string; gratuity: string; service: string; leaveDays: string; leavePay: string; advance: string; net: string; accrued: string; /** the sign-in that settling switches off, when they have one */ signsInAs?: string | null }
export interface SPayLine { empId: string; empNo: string; name: string; designation: string; branchName: string; payMethod: string; basic: string; housing: string; transport: string; other: string; overtime: string; commission: string; unpaidDays: string; absenceDeduction: string; advanceDeduction: string; gross: string; net: string; gratuityAccrual: string }
export interface SPayrollRun {
  id: string; docNo: string; month: string; status: 'Draft' | 'Approved' | 'Paid'; createdByName: string | null; approvedByName: string | null; approvedOn: string | null; paidOn: string | null; bankAccount: string | null
  lines: SPayLine[]; totals: { gross: string; net: string; overtime: string; commission: string; deductions: string; gratuity: string; employees: number }; journals: { docNo: string; type: string }[]; actions: string[]; /** where a rule of Workflow Studio holds it, and what this user may do about that */ approval?: ApprovalView; approvalActions?: string[]
}
export interface SPayrollRow { id: string; docNo: string; month: string; status: 'Draft' | 'Approved' | 'Paid'; createdByName: string | null; approvedByName: string | null; approvedOn: string | null; paidOn: string | null; gross: string; net: string; employees: number; actions: string[]; /** where a rule of Workflow Studio holds it, and what this user may do about that */ approval?: ApprovalView; approvalActions?: string[] }
export interface SAttendanceRow { empId: string; empNo: string; name: string; branchName: string; absent: number; late: number; otHours: number; leave: number; present: number }
export interface SGratuityRow { empId: string; empNo: string; name: string; branchName: string; joinDate: string; basic: string; service: string; years: string; days: string; amount: string; accrued: string; actions: string[] }
export const employeesOnServer = (status: 'Active' | 'Left' | 'all' = 'Active', within = 60) => api<SEmployees>('GET', `/employees?status=${status}&within=${within}`)
export const unmatchedOnServer = () => api<SUnmatchedPeople>('GET', '/employees/unmatched')
export const matchPersonOnServer = (userId: string, b: { as: 'employee' | 'staff' | 'agent' | 'other'; empId?: string }) => api<{ name: string; joined: boolean; policies: string[] }>('POST', `/employees/unmatched/${encodeURIComponent(userId)}`, b)
export const stopAccessOnServer = (id: string) => api<{ ok: true }>('POST', `/employees/${id}/stop-access`, {})
export const employeeOnServer = (id: string) => api<SEmployeeDetail>('GET', `/employees/${id}`)
export const createEmployeeOnServer = (b: SEmployeeIn & { empNo?: string }) => api<{ id: string; empNo: string }>('POST', '/employees', b)
export const updateEmployeeOnServer = (id: string, b: SEmployeeIn) => api<{ ok: true }>('PUT', `/employees/${id}`, b)
export const advanceOnServer = (id: string, b: { amount: string; bankAccount: string; note: string }) => api<{ docNo: string; advance: string }>('POST', `/employees/${id}/advance`, b)
export const settlementQuoteOnServer = (id: string, lastDay: string) => api<SSettlementQuote>('GET', `/employees/${id}/settlement?lastDay=${lastDay}`)
export const settleOnServer = (id: string, b: { lastDay: string; reason: string; bankAccount: string }) => api<{ docNo: string; accessClosed?: boolean; gratuity: string; leavePay: string; advance: string; net: string }>('POST', `/employees/${id}/settle`, b)
export const attendanceOnServer = (month: string) => api<{ month: string; workDays: number; locked: string | null; canEdit: boolean; rows: SAttendanceRow[] }>('GET', `/attendance?month=${month}`)
export const setAttendanceOnServer = (empId: string, month: string, b: { absent: number; late: number; otHours: number }) => api<{ ok: true; name: string }>('PUT', `/attendance/${empId}/${month}`, b)
export const leavesOnServer = () => api<{ rows: SLeave[]; canCreate: boolean }>('GET', '/leaves')
export const createLeaveOnServer = (b: { empId: string; type: string; from: string; to: string; note: string }) => api<SLeave>('POST', '/leaves', b)
export const decideLeaveOnServer = (id: string, decision: 'approve' | 'reject' | 'cancel', note = '') => api<SLeave>('POST', `/leaves/${id}/${decision}`, { note })
export const payrollsOnServer = () => api<{ rows: SPayrollRow[]; next: string | null; canCreate: boolean; wholeCompanyOnly?: boolean }>('GET', '/payroll')
export const payrollOnServer = (id: string) => api<SPayrollRun>('GET', `/payroll/${id}`)
export const createPayrollOnServer = (month: string) => api<SPayrollRun>('POST', '/payroll', { month })
export const payrollStepOnServer = (id: string, step: 'recalc' | 'approve') => api<SPayrollRun>('POST', `/payroll/${id}/${step}`, {})
export const discardPayrollOnServer = (id: string) => api<{ ok: true }>('POST', `/payroll/${id}/discard`, {})
export const payPayrollOnServer = (id: string, bankAccount: string) => api<SPayrollRun>('POST', `/payroll/${id}/pay`, { bankAccount })
export const gratuityOnServer = (asOf: string) => api<{ asOf: string; rows: SGratuityRow[]; total: string; accrued: string; ledger: string | null; settled: { docNo: string; date: string; name: string; empNo: string; lastDay: string; reason: string; gratuity: string; leavePay: string; advance: string; net: string }[] }>('GET', `/gratuity?asOf=${asOf}`)
/** The WPS salary file, saved to the computer. */
export async function downloadSif(id: string) {
  const r = await fetch(`/api/payroll/${id}/sif`, { credentials: 'same-origin' })
  if (!r.ok) { let m = `The server answered ${r.status}.`; try { m = (await r.json()).message ?? m } catch { /* not JSON */ } throw new ApiError(r.status, m) }
  const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'salaries.sif'
  const url = URL.createObjectURL(await r.blob())
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  return name
}

/* ---- cash sales collection: how long each cash sale took to be paid ---- */
export type CashStatus = 'collected' | 'collected_late' | 'open' | 'overdue'
export interface SCashRow { invoiceId: string; docNo: string; date: string; customerId: string; customerName: string; salesmanId: string | null; salesmanName: string | null; branchId: string; total: string; outstanding: string; settledOn: string | null; daysToCollect: number | null; daysOpen: number | null; allowedDays: number; status: CashStatus }
export interface SCashSalesman { salesmanId: string; salesmanName: string; cashSales: number; amount: string; collectedOnTime: number; collectedLate: number; overdue: number; overdueAmount: string; avgDaysToCollect: string | null }
export interface SCashCollection { allowedDays: number; salesmen: SCashSalesman[]; rows: SCashRow[] }
export const cashCollectionOnServer = (q: { from?: string; to?: string; salesmanId?: string; asOf?: string }) =>
  api<SCashCollection>('GET', `/sales/cash-collection?${new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][]).toString()}`)
/** Customers frozen for not paying (26 Dec): the company's days, and freezing, unlocking or asking for it. */
export const freezeAfterOnServer = () => api<{ freezeAfterDays: number }>('GET', '/settings/customer-freeze')
export const setFreezeAfterOnServer = (freezeAfterDays: number) => api<{ freezeAfterDays: number }>('PUT', '/settings/customer-freeze', { freezeAfterDays })
export const customerFreezeOnServer = (id: string, act: 'freeze' | 'unlock' | 'ask' | 'decline', b: { reason: string; until?: string }) => api<{ id: string }>('POST', `/customer-freeze/${encodeURIComponent(id)}/${act}`, b)
/** The rating the server gives a customer, over every branch: the one it checks when a sale is saved. */
export const customerRatingOnServer = (id: string) => api<{ customerId: string; grade: 'A' | 'B' | 'C' | 'D' | 'NEW'; score: number | null; advice: string; reasons: string[]; parts: { part: string; points: number; outOf: number; note: string }[]
  stats: { invoices: number; onTimeRate: number | null; avgDaysLate: number | null; overdue: string; maxDaysOverdue: number; marginPct: number | null; returnRate: number } }>('GET', `/customers/${encodeURIComponent(id)}/rating`)
export const cashCollectDaysOnServer = () => api<{ cashCollectDays: number }>('GET', '/settings/cash-collection')
export const setCashCollectDaysOnServer = (cashCollectDays: number) => api<{ cashCollectDays: number }>('PUT', '/settings/cash-collection', { cashCollectDays })

/** Back orders (Inventory › Back Orders): open order lines waiting for stock, with one-step sourcing. */
export interface SBackOrder {
  soId: string; soNo: string; date: string; customerId: string; customerName: string; wh: string; whName: string; branchId: string; lineNo: number
  sku: string; name: string; uom: string; ordered: string; reserved: string; backOrdered: string
  sourceType: 'po' | 'transfer' | null; sourceId: string | null; sourceNo: string | null; expected: string | null
  elsewhere: { wh: string; name: string; free: string }[]; lastSupplier: { id: string; name: string; unitPrice: string } | null; actions: string[]
}
/** What the server says an order line holds and still waits for (open orders only), and how it is being sourced. */
function soLineBackOrder(l: NonNullable<SSO['lines']>[number]) {
  if (l.backOrdered === undefined || (l.kind && l.kind !== 'stock')) return {}
  return { allocated: n(l.reserved), backOrdered: n(l.backOrdered),
    ...(l.boSourceNo || l.boExpected ? { boSource: { ...(l.boSourceType ? { type: l.boSourceType } : {}), ...(l.boSourceId ? { id: l.boSourceId } : {}), ...(l.boSourceNo ? { no: l.boSourceNo } : {}), ...(l.boExpected ? { expected: l.boExpected } : {}) } } : {}) }
}
export const backOrdersOnServer = (wh?: string) => api<SBackOrder[]>('GET', `/back-orders${wh ? `?wh=${encodeURIComponent(wh)}` : ''}`)
export const backOrderCountOnServer = () => api<{ lines: number; orders: number }>('GET', '/back-orders/count')
export const backOrderPoOnServer = (b: { soId: string; lineNo: number; supplierId: string; unitPrice?: number; expectedDate?: string }) => api<SBackOrder & { po: { id: string; docNo: string } }>('POST', '/back-orders/po', b)
export const backOrderTransferOnServer = (b: { soId: string; lineNo: number; fromWh: string; expectedDate?: string }) => api<SBackOrder & { transfer: { id: string; docNo: string } }>('POST', '/back-orders/transfer', b)
/** 26 Dec: what one order is short of and not yet buying, the purchase orders and transfers raised for it, and buying the shortage in one step. */
export interface SOrderBuying {
  lines: { lineNo: number; sku: string; name: string; uom: string; qty: string; short: string; coming: string; asked: string | null; toBuy: string }[]
  sources: { type: 'po' | 'transfer'; id: string; docNo: string; date: string; expected: string | null; status: string; supplierId: string | null; supplierName: string | null; total: string | null; lines: { sku: string; qty: string; received: string }[]; open: boolean }[]
  actions: string[]
}
export interface SForOrder { id: string; docNo: string; date: string; status: string; customerName: string | null; open: boolean }
export interface BuyShortBody { expectedDate?: string; lines: { sku: string; supplierId: string; qty: number; unitPrice: number }[] }
export interface BoughtPO { id: string; docNo: string; supplierId: string; supplierName: string; items: number }
export const orderBuyingOnServer = (soId: string) => api<SOrderBuying>('GET', `/back-orders/order/${encodeURIComponent(soId)}`)
export const ordersForOnServer = (type: 'po' | 'transfer', id: string) => api<{ orders: SForOrder[] }>('GET', `/back-orders/for/${type}/${encodeURIComponent(id)}`)
export const buyShortOnServer = (soId: string, b: BuyShortBody) => withFields(x => api<{ pos: BoughtPO[] }>('POST', '/back-orders/buy', { soId, ...b, ...x }))
export const backOrderExpectedOnServer = (b: { soId: string; lineNo: number; date: string }) => api<SBackOrder>('POST', '/back-orders/expected', b)

/* ---------------- bank rules and bank statement lines ---------------- */
interface SFeedLine { id: string; account: string; date: string; narrative: string; amount: number; matchedKind: Suggestion['kind'] | null; matchedKey: string | null; matchedDoc: string | null }
export const mapFeedLine = (f: SFeedLine): FeedLine => ({ id: f.id, account: f.account, date: f.date, narrative: f.narrative, amount: f.amount, ...(f.matchedKind ? { matched: { kind: f.matchedKind, key: f.matchedKey ?? '', docNo: f.matchedDoc ?? '' } } : {}) })
type RuleBody = { id?: string; name: string; contains: string; direction: RuleDirection; account: string; vat: boolean; memo?: string; version?: number }
export const bankRuleOnServer = (b: RuleBody) => b.id ? api<BankRule>('PUT', `/bank-rules/${b.id}`, { ...b, id: undefined, memo: b.memo ?? '', version: b.version ?? 1 }) : api<BankRule>('POST', '/bank-rules', { ...b, memo: b.memo ?? '' })
export const toggleBankRuleOnServer = (id: string) => api<{ active: boolean }>('POST', `/bank-rules/${id}/toggle`, {})
export const moveBankRuleOnServer = (id: string, dir: -1 | 1) => api<{ moved: boolean }>('POST', `/bank-rules/${id}/move`, { dir })
export const importFeedOnServer = (account: string, lines: StatementLine[], format: string, skipped: number) =>
  api<{ added: number; skipped: number }>('POST', '/bank-feed/import', { account, format, skipped, lines: lines.map(l => ({ date: l.date, narrative: l.narrative, amount: l.amount })) })
export const matchFeedOnServer = (items: { lineId: string; s: Suggestion }[]) =>
  api<{ matched: { lineId: string; kind: string; docNo: string }[] }>('POST', '/bank-feed/match', { items: items.map(({ lineId, s }) => ({ lineId, kind: s.kind, key: s.key, invoiceId: s.invoiceId, ruleId: s.ruleId })) })

/* ---------------- opening balances on the go-live date (full test 9 Dec) ---------------- */
export interface SOpeningBatch { id: string; no: string; date: string; branchId: string; journalNo: string | null; accounts: number; invoices: number; bills: number; toEquity: string; postedByName: string | null; postedOn: string }
export const openingBatchesOnServer = () => api<SOpeningBatch[]>('GET', '/opening-balances')
export const openingBalancesOnServer = (b: { date: string; branchId: string; accounts: { account: string; debit: number; credit: number }[]
  invoices: { customerId: string; ref: string; date: string; dueDate: string; amount: number }[]; bills: { supplierId: string; ref: string; date: string; dueDate: string; amount: number }[] }) =>
  api<SOpeningBatch>('POST', '/opening-balances', { date: b.date, branchId: b.branchId,
    accounts: b.accounts.filter(l => l.debit || l.credit).map(l => ({ account: l.account, debit: dec(l.debit || 0, 2), credit: dec(l.credit || 0, 2) })),
    invoices: b.invoices.map(i => ({ partyId: i.customerId, ref: i.ref, date: i.date, dueDate: i.dueDate, amount: dec(i.amount || 0, 2) })),
    bills: b.bills.map(i => ({ partyId: i.supplierId, ref: i.ref, date: i.date, dueDate: i.dueDate, amount: dec(i.amount || 0, 2) })) })

/* ---------------- fixed assets and depreciation (full test 9 Dec) ---------------- */
export interface SAsset { id: string; no: string; name: string; category: string; account: string; branchId: string; purchaseDate: string; cost: string; salvage: string; lifeMonths: number
  depreciated: { month: string; amount: string; journalNo: string | null }[]; disposed: { date: string; proceeds: string; gainLoss: string; journalNo: string | null } | null; rev?: string; canEdit?: boolean; locked?: boolean }
export const mapAsset = (a: SAsset): Asset => ({ rev: a.rev, canEdit: a.canEdit, locked: a.locked, id: a.id, no: a.no, name: a.name, category: a.category, account: a.account, branchId: a.branchId, purchaseDate: a.purchaseDate, cost: n(a.cost), salvage: n(a.salvage), lifeMonths: a.lifeMonths,
  depreciated: a.depreciated.map(x => ({ month: x.month, amount: n(x.amount), journalId: x.journalNo ?? '' })),
  ...(a.disposed ? { disposed: { date: a.disposed.date, proceeds: n(a.disposed.proceeds), gainLoss: n(a.disposed.gainLoss), journalId: a.disposed.journalNo ?? '' } } : {}) })
export const assetOnServer = (b: { name: string; category: string; account: string; branchId: string; purchaseDate: string; cost: number; salvage: number; lifeMonths: number }) =>
  api<SAsset>('POST', '/assets', { ...b, name: b.name.trim(), cost: dec(b.cost, 2), salvage: dec(b.salvage || 0, 2) })
export const assetEditOnServer = (id: string, rev: string, b: Parameters<typeof assetOnServer>[0]) => api<SAsset>('PUT', `/assets/${id}`, { ...b, name: b.name.trim(), cost: dec(b.cost, 2), salvage: dec(b.salvage || 0, 2), rev })
export const depreciateOnServer = (month: string) => api<{ month: string; date: string; posted: { no: string; amount: string }[] }>('POST', '/assets/depreciate', { month })
export const disposeAssetOnServer = (id: string, b: { date: string; proceeds: number; bankAccount?: string }) => api<SAsset>('POST', `/assets/${id}/dispose`, { date: b.date, proceeds: dec(b.proceeds || 0, 2), bankAccount: b.bankAccount || null })

/* ---------------- customer portal access (full test 9 Dec) ---------------- */
export interface SPortalAccess { id: string; customerId: string; customerName: string; email: string; invitedOn: string; invitedByName: string | null }
export const portalAccessOnServer = () => api<SPortalAccess[]>('GET', '/portal-access')
export const invitePortalOnServer = (customerId: string, email: string) => api<SPortalAccess>('POST', '/portal-access', { customerId, email })
export const revokePortalOnServer = (id: string) => api<{ ok: boolean }>('POST', `/portal-access/${id}/revoke`, {})

/* ---------------- appraisals (full test 9 Dec) ---------------- */
export interface SApprCycle { id: string; no: string; name: string; from: string; to: string; status: 'Open' | 'Closed' }
export interface SAppraisal { id: string; cycleId: string; empId: string; empName: string; designation: string; reviewer: string; goals: { title: string; weight: number; self?: number; manager?: number }[]
  status: 'Goals set' | 'Manager review' | 'Completed'; selfNote: string | null; managerNote: string | null; score: string | null; rating: string | null; increment: string | null; appliedOn: string | null; basic: string; /** they sign in to PROfixs, so they can score themselves in My Tasks */ hasLogin?: boolean }
export const appraisalsOnServer = () => api<{ cycles: SApprCycle[]; appraisals: SAppraisal[]; canEdit: boolean }>('GET', '/appraisals')
export interface SMyReview { id: string; cycle: string; to: string | null; open: boolean; reviewer: string; goals: SAppraisal['goals']; status: SAppraisal['status']; selfNote: string | null; managerNote?: string | null; score?: string | null; rating?: string | null }
/** The signed-in person's own reviews: their role needs no access to HR. */
export const myReviewsOnServer = () => api<SMyReview[]>('GET', '/my-appraisals')
export const mySelfReviewOnServer = (id: string, scores: number[], note: string) => api<SMyReview>('POST', `/my-appraisals/${id}/self`, { scores, note })
export interface SMission { id: string; empNo: string; name: string; branchId: string; renewed: boolean; start: string | null; until: string | null; projectNo: string | null; projectName: string | null }
export const missionVisasOnServer = () => api<{ rows: SMission[]; projects: { id: string; no: string; name: string }[]; canEdit: boolean }>('GET', '/mission-visas')
export const startMissionOnServer = (empId: string, b: { projectId: string; start: string }) => api<{ name: string; until: string }>('POST', `/employees/${empId}/mission`, b)
export const renewMissionOnServer = (empId: string) => api<{ name: string; until: string }>('POST', `/employees/${empId}/mission/renew`, {})
export const appraisalCycleOnServer = (b: { name: string; from: string; to: string }) => api<SApprCycle>('POST', '/appraisal-cycles', b)
export const closeAppraisalCycleOnServer = (id: string) => api<SApprCycle>('POST', `/appraisal-cycles/${id}/close`, {})
export const appraisalGoalsOnServer = (b: { cycleId: string; empId: string; reviewer: string; goals: { title: string; weight: number }[] }) => api<SAppraisal>('POST', '/appraisals', b)
export const appraisalSelfOnServer = (id: string, scores: number[], note: string) => api<SAppraisal>('POST', `/appraisals/${id}/self`, { scores, note })
export const appraisalManagerOnServer = (id: string, scores: number[], note: string) => api<SAppraisal>('POST', `/appraisals/${id}/manager`, { scores, note })
export const appraisalRiseOnServer = (id: string, pct: number) => api<SAppraisal>('POST', `/appraisals/${id}/increment`, { pct })

/* ---------------- projects, tasks and timesheets (full test 9 Dec) ---------------- */
export interface SProjInvoice { projectId: string; invoiceId: string; invoiceNo: string; date: string; net: string; total: string; hours: string | null; percent: string | null }
export interface SProject {
  id: string; no: string; name: string; customerId: string; customerName: string; branchId: string; branchName: string; managerId: string | null; managerName: string | null
  start: string; end: string; billing: 'time' | 'fixed'; rate: string; contractValue: string; budgetCost: string | null; status: 'Open' | 'On hold' | 'Completed'
  /** changes with every save */ rev: string; /** what its estimate, invoices or stock entries already use */ locks: ('customer' | 'branch' | 'billing')[]
  hours: string; billableHours: string; unbilledHours: string; tasks: number; done: number; progress: number; estHours: string; billed: string; toBill: string
  labour: string | null; /** goods issued to it, less what came back; null when the role may not see stock cost */ materials: string | null; margin: string | null; budgetUsed: number | null; invoices: SProjInvoice[]; actions: string[]
}
export interface SProjTask { id: string; no: string; projectId: string; title: string; empId: string | null; empName: string | null; due: string; estHours: string; status: 'To do' | 'In progress' | 'Done'; hours: string; rev: string }
export interface STimeEntry { id: string; projectId: string; taskId: string | null; taskTitle: string | null; empId: string; empName: string; date: string; hours: string; billable: boolean; note: string; invoiceId: string | null; invoiceNo: string | null; hourly: string | null
  rev: string; source: 'checkin' | 'muster' | null; canEdit: boolean }
export interface SProjMaterial { projectId: string; id: string; no: string; date: string; note: string; purpose: 'issue' | 'receipt'; value: string | null; lines: { sku: string; name: string; qty: number; value: number | null }[] }
export interface SProjects { rows: SProject[]; tasks: SProjTask[]; entries: STimeEntry[]; materials: SProjMaterial[]; employees: { id: string; name: string; department: string; designation: string }[]; canCreate: boolean; canPost: boolean; seesCost: boolean; customers?: { id: string; name: string }[] }
export const openProjectsOnServer = () => api<{ id: string; no: string; name: string; customerName: string; branchId: string }[]>('GET', '/projects/open')
export const projectsOnServer = () => api<SProjects>('GET', '/projects')
export const projectOnServer = (b: { name: string; customerId: string; branchId: string; managerId?: string; start: string; end: string; billing: 'time' | 'fixed'; rate: string; contractValue: string; budgetCost: string }) => api<{ id: string; no: string }>('POST', '/projects', b)
export const projectEditOnServer = (id: string, b: { rev: string; name: string; customerId: string; branchId: string; managerId?: string; start: string; end: string; billing: 'time' | 'fixed'; rate: string; contractValue: string; budgetCost?: string }) => api<{ id: string; no: string }>('PUT', `/projects/${id}`, b)
export const projectStatusOnServer = (id: string, status: SProject['status']) => api<{ id: string }>('POST', `/projects/${id}/status`, { status })
export const projectTaskOnServer = (id: string, b: { title: string; empId?: string; due: string; estHours: string }) => api<{ id: string; no: string }>('POST', `/projects/${id}/tasks`, b)
export const taskEditOnServer = (id: string, b: { rev: string; title: string; empId?: string; due: string; estHours: string }) => api<{ id: string; no: string }>('PUT', `/project-tasks/${id}`, b)
export const taskStatusOnServer = (id: string, status: SProjTask['status']) => api<{ id: string }>('POST', `/project-tasks/${id}/status`, { status })
export const logTimeOnServer = (b: { projectId: string; taskId?: string; empId: string; date: string; hours: string; billable: boolean; note: string }) => api<{ id: string; hours: string }>('POST', '/timesheets', b)
export const timeEditOnServer = (id: string, b: { rev: string; projectId: string; taskId?: string; empId: string; date: string; hours: string; billable: boolean; note: string }) => api<{ id: string; hours: string }>('PUT', `/timesheets/${id}`, b)
export const billProjectOnServer = (id: string, b: { percent?: string }) => api<{ invoiceId: string; invoiceNo: string; total: string; hours: string | null; percent: string | null }>('POST', `/projects/${id}/bill`, b)

/* ---------------- departments and job titles (full test 9 Dec) ---------------- */
export interface SDeptRow { name: string; people: number; pay: string; departments: string[] }
export interface SDepartment extends SDeptRow { head: string | null; costCentre: string | null; costCentreName: string | null; active: boolean; version: number; actions: ('edit' | 'delete')[] }
export const departmentNewOnServer = (b: { name: string; costCentre?: string }) => api<{ name: string }>('POST', '/departments', b)
export const departmentSaveOnServer = (b: { was: string; name: string; costCentre: string | null; active: boolean; version: number }) => api<{ moved: number }>('PUT', '/departments', b)
export const departmentDeleteOnServer = (name: string) => api<{ ok: true }>('POST', '/departments/delete', { name })
export const departmentsOnServer = () => api<{ departments: SDepartment[]; titles: SDeptRow[]; canEdit: boolean }>('GET', '/departments')
export const renameDeptOnServer = (kind: 'department' | 'designation', from: string, to: string) => api<{ moved: number }>('POST', '/departments/rename', { kind, from, to })

/* ---------------- lead assignment rules (full test 9 Dec) ---------------- */
export interface LeadRoutingS { mode: 'manual' | 'round-robin' | 'by-city'; owners: string[]; cityOwners: Record<string, string>; next: number; rules: import('./crmplus').LeadRule[]; ruleNext: Record<string, number>; canEdit: boolean }
export const leadRoutingOnServer = (b: { mode: LeadRoutingS['mode']; owners: string[]; cityOwners: Record<string, string>; rules: LeadRoutingS['rules'] }) => api<LeadRoutingS>('PUT', '/lead-routing', b)

/* ---------------- budgets (full test 9 Dec) ---------------- */
export const budgetsOnServer = (year: string, cc: string, lines: { account: string; amount: string }[]) => api<{ rows: unknown[] }>('PUT', '/budgets', { year, cc, lines })

/* ---------------- paper and board (full test 9 Dec) ---------------- */
export const itemPaperOnServer = (sku: string, paper: import('./paper').PaperSpec | null) => api<{ sku: string }>('POST', `/items/${encodeURIComponent(sku)}/paper`, { paper })
export const paperSampleOnServer = () => api<{ added: string[] }>('POST', '/paper/sample', {})

/* ---------------- corporate tax (full test 9 Dec) ---------------- */
export interface SCtSettings { entertainment: string; fines: string; exemptIncome: string; lossBroughtForward: string; sbr: boolean }
export interface SCorpTax { year: string; from: string; to: string; end: string; due: string; settings: SCtSettings; sbr: boolean; sbrEligible: boolean; canEdit: boolean
  revenue: string; profit: string; entertainment: string; fines: string; exempt: string; adjusted: string; lossUsed: string; taxable: string; zeroBand: string; ninePct: string; tax: string; taxBooked: string; toBook: string }
export const corporateTaxOnServer = (to: string) => api<SCorpTax>('GET', `/corporate-tax?to=${to}`)
export const ctSettingsOnServer = (b: SCtSettings & { year: string }) => api<SCorpTax>('PUT', '/corporate-tax/settings', b)
export const bookCtOnServer = (to: string) => api<SCorpTax & { journal: string | null; booked: string }>('POST', '/corporate-tax/book', { to })

/* ---------------- service calls (full test 9 Dec) ---------------- */
export interface SServiceCall { id: string; no: string; customerId: string; customerName: string; opened: string; issue: string; sku: string | null; serial: string | null; priority: 'Urgent' | 'High' | 'Medium' | 'Low'; status: 'Open' | 'Scheduled' | 'Resolved' | 'Closed'
  warranty: boolean | null; warrantyNote: string | null; empId: string | null; empName: string | null; visitDate: string | null; resolution: string | null; resolvedOn: string | null; charge: string | null; invoiceId: string | null; invoiceNo: string | null; due: string; rev: string; actions: string[]; canCharge: boolean }
export interface SServiceCalls { rows: SServiceCall[]; employees: { id: string; name: string; branchId: string }[]; canCreate: boolean; canCharge: boolean }
export const serviceCallsOnServer = () => api<SServiceCalls>('GET', '/service-calls')
export const warrantyOnServer = (serial: string) => api<{ covered: boolean; note: string; sku?: string; party?: string | null }>('GET', `/warranty/${encodeURIComponent(serial)}`)
export const serviceCallOnServer = (b: { customerId: string; issue: string; serial?: string; sku?: string; priority: SServiceCall['priority'] }) => api<SServiceCall>('POST', '/service-calls', b)
export const serviceEditOnServer = (id: string, b: { rev: string; customerId: string; issue: string; serial?: string; sku?: string; priority: SServiceCall['priority'] }) => api<SServiceCall>('PUT', `/service-calls/${id}`, b)
export const serviceStepOnServer = (id: string, step: 'schedule' | 'resolve' | 'close', body: object = {}) => api<SServiceCall>('POST', `/service-calls/${id}/${step}`, body)

/* ---------------- HR time: check-in, site muster, punching machines (full test 9 Dec) ---------------- */
export interface SCheckins {
  today: string; month: string; months: string[]; shift: { name: string; start: string; end: string }; grace: number; canEdit: boolean; canSync: boolean; locked: string | null
  staff: { id: string; no: string; name: string; department: string; branchName: string; status: 'Not in' | 'In' | 'Late' | 'Out' | 'On leave'; checkinId: string | null; in: string; out: string; hours: number | null; actions: string[] }[]
  sums: { empId: string; name: string; workDays: number; present: number; absent: number; leave: number; late: number; otHours: number; att: { absent: number; late: number; otHours: number } | null }[]
  site: { id: string; date: string; empId: string; name: string; projectNo: string; in: string; out: string; hours: number; actions: string[] }[]
  projects: { id: string; no: string; name: string }[]
}
export const checkinsOnServer = (month?: string) => api<SCheckins>('GET', `/checkins${month ? `?month=${month}` : ''}`)
export const checkInOnServer = (b: { empId: string; time: string; source: 'Device' | 'Mobile' | 'Manual'; projectId?: string; note?: string }) => api<{ id: string; name: string; late: boolean }>('POST', '/checkins', b)
export const checkOutOnServer = (id: string, time: string) => api<{ name: string; hours: number; ot: number; late: boolean }>('POST', `/checkins/${id}/out`, { time })
export const checkinTimesheetOnServer = (id: string) => api<{ hours: number; projectNo: string }>('POST', `/checkins/${id}/timesheet`, {})
export const syncAttendanceOnServer = (month: string) => api<{ people: number }>('POST', '/attendance/sync', { month })

export interface SMusterLine { empId: string; name: string; trade: string; mark: 'P' | 'H' | 'A'; ot: number; note: string; fromDevice: boolean; hours: number; cost: number | null; punch: string; other: string | null }
export interface SMusterSheet { id: string; no: string; projectId: string; projectNo: string; projectName: string; date: string; status: 'Draft' | 'Submitted' | 'Approved'; submittedBy: string | null; approvedBy: string | null; approvedOn: string | null
  totals: { crew: number; present: number; half: number; absent: number; manDays: number; ot: number; hours: number; cost: number | null }; device: string | null; punches: number; /** of those, checked in by phone or by hand */ otherCheckins: number; actions: string[]; lines: SMusterLine[]; addable: { id: string; name: string; designation: string }[] }
export interface SMusters { today: string; date: string; month: string; locked: string | null; canEdit: boolean; canApprove: boolean; canSync: boolean; seesCost: boolean; maxOt: number
  free: { id: string; no: string; name: string }[]; waiting: string[]; sheets: SMusterSheet[]
  sites: { projectId: string; project: string; sheets: number; manDays: number; ot: number; cost: number | null; pending: number; last: string }[]
  recent: { id: string; no: string; date: string; projectNo: string; status: string; present: number; half: number; absent: number; ot: number; cost: number | null }[] }
export const mustersOnServer = (date: string) => api<SMusters>('GET', `/musters${date ? `?date=${date}` : ''}`)
export const startMusterOnServer = (projectId: string, date: string) => api<{ id: string; no: string; workers: number }>('POST', '/musters', { projectId, date })
export const musterAddOnServer = (id: string, empId: string) => api<{ mark: string }>('POST', `/musters/${id}/workers`, { empId })
export const musterRemoveOnServer = (id: string, empId: string) => api<{ ok: true }>('POST', `/musters/${id}/workers/${empId}/remove`, {})
export const musterMarkOnServer = (id: string, b: { empId: string; mark?: 'P' | 'H' | 'A'; ot?: number }) => api<{ mark: string; ot: number }>('POST', `/musters/${id}/mark`, b)
export const musterStepOnServer = (id: string, step: 'fill' | 'submit' | 'approve' | 'reopen') => api<{ status?: string; logged?: number; removed?: number; workers?: number; other?: number }>('POST', `/musters/${id}/${step}`, {})

export interface SPunchRow { key: string; userId: string; empId?: string; name: string; date: string; in: string; out?: string; punches: number; action: 'New' | 'Out time added' | 'Already imported' | 'Skipped' | 'Unknown ID'; reason?: string }
export interface SPunchDevices { canEdit: boolean; models: string[]; fromDevice: number; where: { v: string; l: string }[]
  devices: { id: string; name: string; model: string; serial: string; ip: string | null; branchId: string | null; projectId: string | null; where: string; whereText: string; last: string; days: number }[]
  imports: { id: string; deviceId: string; at: string; file: string; punches: number; created: number; updated: number; duplicates: number; skipped: number; unknownIds: string[]; by: string | null }[]
  staff: { id: string; no: string; name: string; department: string; branchName: string; punchId: string; custom: boolean; last: string }[]
  clashes: { id: string; names: string[] }[]; unknown: string[] }
export const punchDevicesOnServer = () => api<SPunchDevices>('GET', '/punch-devices')
export const addPunchDeviceOnServer = (b: { name: string; model: string; serial: string; ip: string; branchId?: string; projectId?: string }) => api<{ id: string }>('POST', '/punch-devices', b)
export const editPunchDeviceOnServer = (id: string, b: Parameters<typeof addPunchDeviceOnServer>[0]) => api<{ id: string }>('PUT', `/punch-devices/${id}`, b)
export const movePunchDeviceOnServer = (id: string, b: { branchId?: string; projectId?: string }) => api<{ ok: true }>('POST', `/punch-devices/${id}/move`, b)
export const punchIdOnServer = (empId: string, value: string) => api<{ punchId: string }>('PUT', `/employees/${empId}/punch-id`, { value })
export const planPunchesOnServer = (deviceId: string, text: string) => api<{ format: string; errors: string[]; punches: number; rows: SPunchRow[] }>('POST', '/punch-imports/plan', { deviceId, text })
export const importPunchesOnServer = (deviceId: string, text: string, file: string) => api<{ created: number; updated: number; duplicates: number; skipped: number; unknownIds: string[]; errors: string[] }>('POST', '/punch-imports', { deviceId, text, file })

/* ---------------- e-invoicing, ready to send (full test 9 Dec): set up and checked; nothing is sent until an ASP is connected ---------------- */
export interface SEIssue { field: string; message: string; fix: string }
export interface SEInvSettings { asp: 'wafeq' | 'flick' | 'complyance' | 'cleartax' | 'tally'; appointed: boolean; licenceNo: string; licenceType: 'TL' | 'EID' | 'PAS' | 'CD'; legalName: string; address: string; city: string; emirate: string; goLive: string | null
  tallyCompany: string; tallySalesLedger: string; tallyVatLedger: string }
export interface SEInvoicing { settings: SEInvSettings | null; asps: { id: SEInvSettings['asp']; name: string; price: string }[]; emirates: { code: string; name: string }[]; canEdit: boolean; connected: boolean; from: string
  tallyKey: { hint: string; createdAt: string; createdBy: string; lastUsedAt: string | null } | null; tallyFeedPath: string
  docs: { kind: 'invoice' | 'credit-note'; id: string; no: string; date: string; customerId: string; customer: string; total: number; endpoint: string; pdfCopy: boolean; ready: boolean; issues: SEIssue[]; send?: SEInvSend }[]
  /** report step 3B (21 Dec): the connection to the ASP; off by default */
  connection?: SEInvConnection
  customers: { id: string; code: string; name: string; trn: string; trnOk: boolean; emirate: string; emirateOk: boolean; endpoint: string; peppol: 'Export' | 'Not yet' | 'Registered' | 'Not checked'; ready: boolean }[] }
export const eInvoicingOnServer = () => api<SEInvoicing>('GET', '/einvoicing')
export const eInvSettingsOnServer = (b: SEInvSettings) => api<SEInvSettings>('PUT', '/einvoicing/settings', b)
export const customerPeppolOnServer = (id: string, value: 'yes' | 'no' | null) => api<{ ok: true }>('PUT', `/customers/${id}/peppol`, { value })
export const eInvDocOnServer = (kind: 'invoice' | 'credit-note', id: string) => api<{ send?: SEInvSend; connection?: { sending: boolean; test: boolean; provider: 'test' | 'http'; providerName: string; blocked: string }; configured: boolean; goLive: string | null; beforeGoLive: boolean; connected: boolean; asp: string | null; tally?: boolean; ready: boolean; issues: SEIssue[]; endpoint: string; pdfCopy: boolean; transactionType: string }>('GET', `/einvoicing/${kind}/${id}`)
/* report step 3B (21 Dec): the connection layer, each document's e-invoice status, Send, Send again and Check status. The test
   connection never leaves PROfixs, and every status it gives is marked as a test; 25 Dec: a provider's own web API beside it. */
/** 25 Dec: how to reach a provider's own web API; never a key or a password */
export interface SEInvConfig { baseUrl: string; auth: 'bearer' | 'header' | 'basic' | 'oauth'; headerName: string; tokenUrl: string; checkPath: string; submitPath: string; submitAs: 'json-base64' | 'json' | 'xml'; xmlField: string
  statusPath: string; refField: string; statusField: string; reasonField: string; acceptedWords: string; rejectedWords: string; newIdAfterRejection: boolean
  inboxPath: string; inboxField: string; inboxIdField: string; inboxDocPath: string; inboxXmlField: string; inboxTakenPath: string }
export interface SEInvConnection { provider: 'test' | 'http'; providerName: string; name: string; environment: 'sandbox' | 'live'; config: SEInvConfig; receiving: boolean; receivedAt: string | null; receiveNote: string | null; test: boolean; sending: boolean; mode: 'manual'; keyHint: string | null; keySetAt: string | null; keySetBy: string | null
  testedAt: string | null; testOk: boolean | null; testNote: string | null; updatedAt: string | null; updatedBy: string | null; tally: boolean; blocked: string }
export interface SEInvSend { status: 'queued' | 'sent' | 'accepted' | 'rejected' | null; label: string; test: boolean; aspRef: string | null; reason: string | null; attempts: number; sentAt: string | null; decidedAt: string | null
  changedSinceRejection: boolean; fails: number; lastError: string | null; nextTryAt: string | null; canSend: boolean; canSendAgain: boolean; canRetry: boolean; canCheck: boolean }
export const eInvConnectionOnServer = (sending: boolean) => api<SEInvConnection>('PUT', '/einvoicing/connection', { sending })
export const eInvKeyOnServer = (key: string) => api<SEInvConnection>('PUT', '/einvoicing/connection/key', { key })
export const eInvRemoveKeyOnServer = () => api<SEInvConnection>('POST', '/einvoicing/connection/key/remove', {})
export const eInvTestOnServer = () => api<{ ok: boolean; message: string; connection: SEInvConnection }>('POST', '/einvoicing/connection/test', {})
export const eInvSendOnServer = (kind: 'invoice' | 'credit-note', id: string) => api<{ result: string; error?: string; state: SEInvSend }>('POST', `/einvoicing/${kind}/${encodeURIComponent(id)}/send`, {})
export const eInvStatusOnServer = (kind: 'invoice' | 'credit-note', id: string) => api<{ result: string; error?: string; state: SEInvSend }>('POST', `/einvoicing/${kind}/${encodeURIComponent(id)}/status`, {})
export const eInvRetryOnServer = (kind: 'invoice' | 'credit-note', id: string) => api<{ result: string; error?: string; state: SEInvSend }>('POST', `/einvoicing/${kind}/${encodeURIComponent(id)}/retry`, {})
export const eInvProviderOnServer = (b: { provider: 'test' | 'http'; name: string; environment: 'sandbox' | 'live'; config?: SEInvConfig }) => api<SEInvConnection>('PUT', '/einvoicing/connection/provider', b)
export const eInvReceivingOnServer = (on: boolean) => api<SEInvConnection>('PUT', '/einvoicing/connection/receiving', { on })
/** An e-invoice a supplier sent, and where it stands in the books. */
export interface SEInvReceived { id: string; kind: 'invoice' | 'credit-note' | 'unreadable'; test: boolean; no: string; date: string | null; dueDate: string | null; supplier: string; trn: string; orderRef: string; billingRef: string; currency: string
  net: string | null; vat: string | null; total: string | null; problem: string; receivedAt: string; handledNote: string; handledBy: string | null; handledAt: string | null
  status: 'new' | 'draft' | 'billed' | 'done' | 'aside' | 'unreadable'; bill: { id: string; no: string } | null; draft: { id: string; no: string } | null; credited: { id: string; no: string } | null
  canBill: boolean; canDone: boolean; canAside: boolean; canBack: boolean }
export const eInvReceiveOnServer = () => api<{ count: number; error: string }>('POST', '/einvoicing/receive', {})
export const eInvReceivedOnServer = () => api<SEInvReceived[]>('GET', '/einvoicing/received')
export const eInvReceivedDocOnServer = (id: string) => api<SEInvReceived & { lines: { code: string; description: string; qty: string; unit: string; price: string; amount: string; vatPercent: string }[]; buyer: { name: string; trn: string } | null; hasPdf: boolean }>('GET', `/einvoicing/received/${encodeURIComponent(id)}`)
export const eInvHandledOnServer = (id: string, as: 'done' | 'aside' | null, note = '') => api<SEInvReceived>('POST', `/einvoicing/received/${encodeURIComponent(id)}/handled`, { as, note })
export const eInvAttemptsOnServer = (kind: 'invoice' | 'credit-note', id: string) => api<{ at: string; by: string; action: 'send' | 'status'; result: string; aspRef: string | null; message: string | null }[]>('GET', `/einvoicing/${kind}/${encodeURIComponent(id)}/attempts`)
export const eInvStatusesOnServer = () => api<{ used: boolean; docs: { kind: 'invoice' | 'credit-note'; id: string; status: string; label: string }[] }>('GET', '/einvoicing/statuses')
export async function eInvXmlOnServer(kind: 'invoice' | 'credit-note', id: string) {
  const r = await fetch(`/api/einvoicing/${kind}/${encodeURIComponent(id)}/xml`, { credentials: 'same-origin' })
  if (!r.ok) throw new Error('The XML could not be built.')
  return r.text()
}
/** The Tally voucher feed: the key Tally calls it with (shown once), and the same vouchers as a file for a Finance user. */
export const tallyKeyOnServer = () => api<{ key: string; hint: string; replaced: boolean }>('POST', '/einvoicing/tally-key', {})
export const revokeTallyKeyOnServer = () => api<{ ok: true }>('POST', '/einvoicing/tally-key/revoke', {})
export async function tallyVouchersOnServer(from: string, to: string) {
  const q = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })
  const r = await fetch(`/api/einvoicing/tally.xml?${q}`, { credentials: 'same-origin' })
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { message?: string } | null)?.message ?? 'The Tally file could not be built.')
  const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'tally-vouchers.xml'
  return { xml: await r.text(), name, count: Number(r.headers.get('x-vouchers') ?? 0), notReady: Number(r.headers.get('x-not-ready') ?? 0) }
}
export const renewDocOnServer = (id: string, b: { doc: 'Visa' | 'Emirates ID' | 'Passport'; expiry: string; number?: string }) => api<{ name: string; doc: string; expiry: string }>('POST', `/employees/${id}/renew`, b)

/* ---------------- procurement and payables reports (BRD v1.2: BR-43 to BR-46) ---------------- */
export type ApBucketId = 'not_due' | 'due_today' | 'd1_30' | 'd31_60' | 'd61_90' | 'over90'
export interface SPayDoc { id: string; docNo: string; supplierInvoiceNo: string; date: string; dueDate: string; supplierId: string; supplierName: string; supplierCode: string; branchId: string; branchName: string
  currency: string | null; fxRate: string | null; total: string; poNo: string | null; original: string; settled: string; outstanding: string; days: number; bucket: ApBucketId; status: 'not_due' | 'due_today' | 'overdue'
  originalFx?: string; outstandingFx?: string; settlements: { date: string; kind: string; docNo: string; amount: string }[] }
export interface SPayables { asOf: string; buckets: { id: ApBucketId; label: string }[]; docs: SPayDoc[]
  suppliers: ({ supplierId: string; name: string; code: string; currencies: string[]; total: string; docs: number; oldestDays: number } & Record<ApBucketId, string>)[]
  totals: { total: string } & Record<ApBucketId, string>; byCurrency: { currency: string; amount: string; base: string }[]; advances: { supplierId: string; name: string; amount: string }[]; advanceTotal: string
  control: { documents: string; ledger: string; difference: string } | null; notes: string[] }
export const payablesReportOnServer = (q: { asOf: string; supplierId?: string; branchId?: string; currency?: string; bucket?: string }) =>
  api<SPayables>('GET', `/reports/payables?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString()}`)
export interface SRegRow { kind: 'bill' | 'return'; id: string; docNo: string; date: string; dueDate: string; supplierRef: string; supplierId: string; supplierName: string; supplierTrn: string | null; branchId: string; branchName: string
  currency: string | null; poNo: string | null; receiptNos: string[]; gross: string; lineDiscount: string; docDiscount: string; net: string; vat: string; roundOff: string; total: string; outstanding: string; status: string; posting: string; reason?: string }
export interface SRegLine { billId: string; docNo: string; date: string; supplierName: string; lineNo: number; sku: string | null; itemName: string | null; category: string | null; account: string | null; accountName: string | null; chargeType: string | null
  description: string; qty: string; uom: string | null; uomFactor: string; stockUom: string | null; unitPrice: string; gross: string; discountPct: string | null; lineDiscount: string; docDiscount: string; net: string; vat: string; taxCode: string; receiptNo: string | null; poNo: string | null }
export interface SPurchaseRegister { from: string; to: string; rows: SRegRow[]; lines: SRegLine[]; totals: Record<'gross' | 'lineDiscount' | 'docDiscount' | 'net' | 'vat' | 'roundOff' | 'total' | 'outstanding', string>; control: { bills: string; postedAp: string; difference: string } }
export const purchaseRegisterOnServer = (q: Record<string, string | undefined>) =>
  api<SPurchaseRegister>('GET', `/reports/purchase-register?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString()}`)
/** 1 Jan: one line of a supplier bill, or of a purchase return (negative), for Purchase Reports. */
export interface SPurchaseLine { kind: 'bill' | 'return'; docId: string; docNo: string; date: string; supplierId: string; supplierName: string; supplierCategory: string | null; country: string | null; branchId: string; branchName: string
  buyerId: string | null; buyerName: string | null; lineNo: number; sku: string | null; itemName: string; category: string | null; brand: string | null; uom: string | null; qty: string; discount: string; net: string; vat: string }
export const purchaseLinesOnServer = (q: Record<string, string | undefined>) =>
  api<{ rows: SPurchaseLine[] }>('GET', `/reports/purchase-lines?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString()}`)
export interface SGrnRegRow { id: string; docNo: string; date: string; supplierId: string; supplierName: string; deliveryNote: string; wh: string; whName: string; branchId: string; branchName: string; postedBy: string | null
  orders: { id: string; docNo: string }[]; lines: number; qty: string; value: string; billedQty: string; unbilledQty: string; unbilledValue: string; billing: 'unbilled' | 'partly_billed' | 'billed'; multiOrder: boolean; returnedOnOrders: string; posting: string }
export interface SGrnRegLine { receiptId: string; docNo: string; date: string; poId: string | null; poNo: string | null; poLineNo: number | null; lineNo: number | null; sku: string; name: string; stockUom: string; uom: string; uomFactor: string; uomQty: string
  qty: string; unitCost: string; value: string; billed: string; unbilled: string; unbilledValue: string; batches: { batchNo: string; qty: string; expiry: string | null; mfg: string | null }[] }
export interface SGrnRegister { from: string; to: string; rows: SGrnRegRow[]; lines: SGrnRegLine[]; totals: { qty: string; value: string; unbilledValue: string }; control: { registerQty: string; stockLedgerQty: string; difference: string } }
export const grnRegisterOnServer = (q: Record<string, string | undefined>) =>
  api<SGrnRegister>('GET', `/reports/grn-register?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString()}`)

/* Category and brand reports (BRD v1.2, BR-30 and BR-31): the filters on offer, one report grouped by one dimension, and the
   documents and stock behind one item. Read from the server's posted documents; figures a role may not see are left out. */
export type CatReportId = 'sales' | 'profit' | 'stock' | 'valuation' | 'families' | 'movers' | 'customers'
export type CatDimension = 'category' | 'subcategory' | 'brand' | 'family' | 'attribute' | 'item'
export interface SCatOptions { categories: { id: string; path: string; depth: number; active: boolean }[]; maxDepth: number; brands: string[]; families: { sku: string; name: string; variants: number }[]
  attributes: { name: string; values: string[] }[]; branches: { id: string; name: string }[]; warehouses: { id: string; name: string; branchId: string }[]; may: { sales: boolean; stock: boolean; cost: boolean } }
export interface SCatUnits { uom: string; qty: string }
export interface SCatGroup { key: string; label: string; customerId?: string; customer?: string; items: number; qty?: string | null; uom?: string | null; units?: SCatUnits[]; net?: string; share?: number | null; invoices?: number; customers?: number; lastDate?: string
  cost?: string; profit?: string; pending?: string; marginPct?: number | null; onHand?: string | null; stockUom?: string | null; stockUnits?: SCatUnits[]; belowReorder?: number; inStock?: number; value?: string; fast?: number; slow?: number; notMoving?: number }
export interface SCatItem { sku: string; name: string; uom: string; kind: string; active: boolean; catId: string | null; category: string; brand: string; family: string; familyName: string; values: Record<string, string>; pictureId: string | null; familyPictureId: string | null
  group: string; groupLabel: string; customerId?: string; customer?: string; qty?: string; net?: string; invoices?: number; customers?: number; lastDate?: string; cost?: string; profit?: string; pending?: string; marginPct?: number | null
  onHand?: string; committed?: string; available?: string; reorderLevel?: string; belowReorder?: boolean; avgCost?: string; value?: string; movement?: 'fast' | 'slow' | 'not_moving'; perMonth?: string; coverMonths?: number | null; lastSold?: string; daysSinceSale?: number }
export interface SCatReport { report: CatReportId; by: CatDimension; level: number; attr: string | null; from: string; to: string; months: number; may: { sales: boolean; stock: boolean; cost: boolean }
  groups: SCatGroup[]; items: SCatItem[]; totals: SCatGroup; notes: string[] }
export interface SCatItemDocs { item: { sku: string; name: string; uom: string }; from: string; to: string; may: { sales: boolean; stock: boolean; cost: boolean }
  docs: { kind: 'invoice' | 'credit_note'; id: string; docNo: string; date: string; customerId: string; customer: string; branch: string; qty: string; net: string; cost?: string }[]
  stock: { wh: string; whName: string; branch: string; onHand: string; committed: string; available: string; value?: string }[] }
const catQs = (q: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString()
export const catalogueOptionsOnServer = () => api<SCatOptions>('GET', '/reports/catalogue/options')
export const catalogueReportOnServer = (q: Record<string, string | number | undefined>) => api<SCatReport>('GET', `/reports/catalogue?${catQs(q)}`)
export const catalogueItemOnServer = (q: Record<string, string | number | undefined>) => api<SCatItemDocs>('GET', `/reports/catalogue/item?${catQs(q)}`)
/** The order as the server holds it, for printing: supplier reference, notes and each line's description, tax and discounts. */
export interface SPOPrint { id: string; docNo: string; date: string; expectedDate: string | null; supplierId: string; supplierName: string; wh: string; whName: string; branchId: string; status: string; subtotal: string; vat: string; total: string
  supplierRef: string; notes: string; currency: string | null; fxRate: string | null; docDiscount?: string; roundOff?: string
  lines: { lineNo: number; sku: string; name: string; description: string; qty: string; unitPrice: string; taxCode: string; vatRate: string; net: string; vat: string; discountPct: string | null; lineDiscount: string; docDiscount: string; uom: string | null; uomFactor: string; uomMix?: boolean }[] }
export const poForPrintOnServer = (id: string) => api<SPOPrint>('GET', `/purchase-orders/${encodeURIComponent(id)}`)

/* ---------------- return requests (16 Dec 8.2 to 8.5, first part) ---------------- */
/**
 * When Process Setup asks for a return request (the request step set to mandatory, or an approval rule on returns),
 * the return screens get this answer instead of the posted return: the request, and what happens to it next.
 * The return calls above are typed as the posted return; check with isReturnRequest first.
 */
export interface ReturnRequestAnswer { returnRequest: { id: string; docNo: string; status: 'pending' | 'draft'; message: string } }
export const isReturnRequest = (r: unknown): r is ReturnRequestAnswer => !!r && typeof r === 'object' && 'returnRequest' in r
/** A return marked as a warranty case: approval rules can hold such returns for approval. */
const warrantyOf = (w?: boolean) => w ? { warranty: true } : {}
export interface SReturnRequest {
  id: string; docNo: string; kind: 'sales' | 'purchase'; mode: string; date: string; partyId: string; partyName: string; branchId: string; branchName: string | null; reason: string; warranty: boolean
  amount: string; categories: string[]; status: 'draft' | 'posted' | 'cancelled'; summary: { lines?: { sku: string; qty: string; back: string; ref?: string }[]; refs?: string[] }
  postedDocs: { type: string; id: string; docNo: string }[]; createdAt: string; postedAt: string | null; cancelReason: string; createdBy: string | null; createdByName: string | null; postedByName: string | null
  actions: string[]; approval?: import('./process').ApprovalView
}
export const returnRequestsOnServer = (kind: 'sales' | 'purchase') => api<SReturnRequest[]>('GET', `/return-requests?kind=${kind}`)
export const returnRequestOnServer = (id: string) => api<SReturnRequest>('GET', `/return-requests/${encodeURIComponent(id)}`)
export const postReturnRequestOnServer = (id: string) => api<{ request: SReturnRequest; result: unknown }>('POST', `/return-requests/${encodeURIComponent(id)}/post`, {})
export const cancelReturnRequestOnServer = (id: string, reason: string) => api<SReturnRequest>('POST', `/return-requests/${encodeURIComponent(id)}/cancel`, { reason })

/* 20 Dec: saved Report Builder reports and their folders, kept for the company on the server. */
export interface SCustomReports { reports: { id: string; name: string; source: string; spec: unknown; visibility: 'global' | 'private'; folderId: string | null; createdBy: string; createdByName: string | null; createdAt: string; version: number }[]; folders: { id: string; name: string; visibility: 'global' | 'private'; createdBy: string }[]; canShare: boolean }
/** The layout only: the name, who sees it and the folder travel beside it. */
const layoutOf = (r: BuilderSpec) => { const { id: _i, name: _n, visibility: _v, folderId: _f, createdBy: _c, createdByName: _cn, createdAt: _a, version: _ver, ...rest } = r; return JSON.stringify(rest) }
export const saveCustomReportOnServer = (r: BuilderSpec, asNew: boolean) => asNew || !r.id || !r.version
  ? api<{ id: string; version: number }>('POST', '/custom-reports', { name: r.name, source: r.source, spec: layoutOf(r), visibility: r.visibility ?? 'global', folderId: r.folderId ?? null })
  : api<{ id: string; version: number }>('PUT', `/custom-reports/${encodeURIComponent(r.id)}`, { name: r.name, source: r.source, spec: layoutOf(r), visibility: r.visibility ?? 'global', folderId: r.folderId ?? null, version: r.version })
export const moveCustomReportOnServer = (id: string, folderId: string | null) => api('PUT', `/custom-reports/${encodeURIComponent(id)}`, { folderId })
export const deleteCustomReportOnServer = (id: string) => api('DELETE', `/custom-reports/${encodeURIComponent(id)}`)
export const addReportFolderOnServer = (name: string, visibility: 'global' | 'private') => api<{ id: string }>('POST', '/report-folders', { name, visibility })
export const renameReportFolderOnServer = (id: string, name: string) => api('PUT', `/report-folders/${encodeURIComponent(id)}`, { name })
export const deleteReportFolderOnServer = (id: string) => api('DELETE', `/report-folders/${encodeURIComponent(id)}`)

/* ---------------- BR-111: sales and purchase registers (every document type of the module on one page) ---------------- */
export interface SRegLink { type: string; id: string; docNo: string }
export interface SDocRegRow { type: string; id: string; docNo: string; date: string; partyId: string | null; partyName: string; branchId: string | null; branchName: string; wh: string | null; whName: string
  personId: string | null; personName: string; costCentre?: string; ref: string; status: string; currency: string | null; net: string | null; vat: string | null; total: string | null; settled: string | null; balance: string | null
  source: SRegLink[]; next: SRegLink[] }
export interface SDocRegLine { type: string; id: string; docNo: string; date: string; partyName: string; branchName: string; status: string; lineNo: number | null; costCentre?: string; sku: string; item: string; qty: string | null; uom: string; rate: string | null; discount: string | null; net: string | null }
export interface SDocRegType { id: string; label: string; drawer: string; count: number; net: string | null; vat: string | null; total: string | null; settled: string | null; balance: string | null }
export interface SDocRegister { side: 'sales' | 'purchase'; from: string; to: string; prices: boolean; types: SDocRegType[]; rows: SDocRegRow[]; lines: SDocRegLine[]; people: { id: string; name: string }[]; centres?: { id: string; name: string }[]; statuses: string[]; truncated: boolean }
export const docRegisterOnServer = (side: 'sales' | 'purchase', q: Record<string, string | undefined>) =>
  api<SDocRegister>('GET', `/registers/${side}?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString()}`)

/** Landed cost charge types (21 Dec): each with the account it is owed on (none: billed to the charge's supplier) and its VAT default. */
export interface LandedChargeType { code: string; name: string; active: boolean; version: number; payableAccount: string | null; payableAccountName: string | null; vatDefault: boolean }
export const landedChargeTypesOnServer = () => api<{ canEdit: boolean; rows: LandedChargeType[] }>('GET', '/landed-charge-types')
export const landedChargeTypeNewOnServer = (b: { name: string; payableAccount: string | null; vatDefault: boolean }) =>
  api<LandedChargeType>('POST', '/landed-charge-types', { name: b.name.trim(), payableAccount: b.payableAccount || null, vatDefault: b.vatDefault })
export const landedChargeTypeUpdateOnServer = (t: LandedChargeType, b: { name: string; payableAccount: string | null; vatDefault: boolean; active: boolean }) =>
  api<LandedChargeType>('PUT', `/landed-charge-types/${encodeURIComponent(t.code)}`, { name: b.name.trim(), payableAccount: b.payableAccount || null, vatDefault: b.vatDefault, active: b.active, version: t.version })


/* ---------------- BR-104 stage 3: posting drafts (Save, then Submit) ---------------- */
/** The document types a posting screen keeps as a draft (the server's POSTING_TYPES). */
export type PostingDocType = 'invoice' | 'delivery' | 'credit_note' | 'receipt' | 'grn' | 'bill' | 'purchase_return' | 'supplier_payment' | 'journal' | 'pdc' | 'stock_entry' | 'landed_cost' | 'stock_count' | 'expense_claim' | 'leave'
export interface SPostingDraft {
  id: string; docType: PostingDocType; typeLabel: string; view: string | null; draftNo: string; branchId: string | null
  /** points of a bill read from its file still to check: Submit waits for them */ toCheck?: number
  party: string; amount: string | null; date: string | null; summary: string; status: 'draft' | 'submitting' | 'submitted'; version: number; lastError: string | null
  createdBy: string | null; createdByName: string; createdAt: string; updatedAt: string; updatedByName: string
  submittedDocId: string | null; submittedDocNo: string | null; submittedAt: string | null; ageDays: number; actions: string[]
  /** the orders, invoices and receipts it is made from; delivers: an invoice that also sends its goods */
  sourceIds?: string[]; delivers?: boolean
  path?: string; payload?: Record<string, unknown>; form?: Record<string, unknown>
  /** where it stands with its approval, when Process Setup holds it before posting (Workflow Studio 1B) */
  approval?: ApprovalView
}
/** What a draft is shown as in lists: the customer or supplier, the amount, the date and a line of what it holds. */
export interface DraftSummary { party?: string; amount?: number | string | null; date?: string | null; text?: string }
/** A draft opened again for Edit: its id and the version read (two edits cannot cross). */
export interface DraftEdit { id: string; version: number; form: Record<string, unknown>
  /** BR-105: the form reopened to amend a posted document (Owner and Finance): Save reverses it and posts the change on the same number */
  amend?: { type: string; id: string; no?: string; reason: string }
  /** what the draft will post (amend: what was posted), as the server keeps it */
  payload?: Record<string, unknown> }
interface DraftCapture { docType: PostingDocType; form: Record<string, unknown>; summary: DraftSummary; edit?: DraftEdit | null
  /** the files picked on the form, uploaded to the draft once it is kept (they move to the document on Submit) */
  files?: (draftId: string) => Promise<unknown>
  /** the form was opened from another form of the same document: that one closes too once the draft is kept */
  closeForm?: boolean
  /** saved from a button on an order, invoice or receipt: the draft opens over that document, and Back returns to it */
  over?: boolean }
let draftCapture: DraftCapture | null = null
/** Answer of a Save that kept a draft (nothing was posted). */
export interface DraftSaved { postingDraft: SPostingDraft; closeForm?: boolean; over?: boolean; /** it needs approval and was sent for it at once */ waiting?: string }
export const isDraftSaved = (r: unknown): r is DraftSaved => !!r && typeof r === 'object' && 'postingDraft' in r
const autoSubmitForTests = () => { try { return localStorage.getItem('profix.e2e.submitDrafts') === '1' } catch { return false } }
async function keepAsDraft(c: DraftCapture, path: string, body: unknown): Promise<unknown> {
  const b = { docType: c.docType, path, payload: body ?? {}, form: c.form, summary: { party: c.summary.party ?? '', amount: c.summary.amount ?? null, date: c.summary.date ?? null, text: c.summary.text ?? '' } }
  // BR-105: amending a posted document: the old posting is reversed and this one posted on its number, in one step
  if (c.edit?.amend) { const am = c.edit.amend; return (await api<{ result: unknown }>('POST', `/posted-amend/${encodeURIComponent(am.type)}/${encodeURIComponent(am.id)}`, { ...b, reason: am.reason })).result }
  if (c.edit) { const d = await api<SPostingDraft>('PUT', `/posting-drafts/${encodeURIComponent(c.edit.id)}`, { ...b, version: c.edit.version }); await c.files?.(d.id); return { postingDraft: d } }
  const r = await api<{ draft?: SPostingDraft; posted?: boolean; result?: unknown; waiting?: string }>('POST', '/posting-drafts', b)
  // Process Setup switched the draft off for this step: the server posted it at once; the screen goes on as before
  if (r.posted) return r.result
  // browser tests written before drafts: Save then Submit in one step, through the same two calls a person makes (the
  // screen then attaches its files to the posted document itself, as it does when the draft is switched off)
  if (!r.waiting && autoSubmitForTests()) { const s = await submitPostingDraftOnServer(r.draft!.id); if (s.waiting === undefined) return s.result; r.waiting = s.waiting; r.draft = s.draft ?? r.draft }
  await c.files?.(r.draft!.id)
  return { postingDraft: r.draft!, ...(r.waiting ? { waiting: r.waiting } : {}), ...(c.closeForm ? { closeForm: true } : {}), ...(c.over ? { over: true } : {}) }
}
/**
 * PROfixs save concept on a posting screen: the screen's own posting call runs inside, and its request is kept as a draft
 * instead of being sent (the first change it sends is the one kept). Answers the draft (isDraftSaved), or, where Process
 * Setup switched the draft off, the posted document as before.
 */
export async function asDraft<T>(o: DraftCapture, fn: () => Promise<T>): Promise<T> {
  // typed as the posting's own answer: serverAct takes a kept draft (isDraftSaved) before the screen's steps after posting
  if (!SERVER) return fn()
  draftCapture = o
  try { return await fn() } finally { if (draftCapture === o) draftCapture = null }
}
export const postingDraftsOnServer = (q: { type?: PostingDocType; mine?: boolean } = {}) =>
  api<{ drafts: SPostingDraft[] }>('GET', `/posting-drafts?${new URLSearchParams({ ...(q.type ? { type: q.type } : {}), ...(q.mine ? { mine: '1' } : {}) })}`)
export const postingDraftOnServer = (id: string) => api<SPostingDraft>('GET', `/posting-drafts/${encodeURIComponent(id)}`)
export const deletePostingDraftOnServer = (id: string) => api<{ ok: true; draftNo: string }>('DELETE', `/posting-drafts/${encodeURIComponent(id)}`)
/** A posting that a rule of Process Setup may hold, for a step that posts more than one thing: held, it is kept as a draft and sent for approval. */
export async function orSendDraft<T>(docType: PostingDocType, path: string, payload: Record<string, unknown>, summary: DraftSummary, post: () => Promise<T>): Promise<{ done: T; waiting?: undefined } | { done?: undefined; waiting: string; draft: SPostingDraft }> {
  try { return { done: await post() } } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'approval_required') throw e
    const r = await api<{ draft: SPostingDraft; waiting?: string }>('POST', '/posting-drafts', { docType, path, payload, form: {}, summary: { party: summary.party ?? '', amount: summary.amount ?? null, date: summary.date ?? null, text: summary.text ?? '' } })
    return { waiting: r.waiting ?? (await submitPostingDraftOnServer(r.draft.id)).waiting ?? e.message, draft: r.draft }
  }
}
export interface PostingSubmitted { submitted: boolean; /** sent for approval instead of posted (Workflow Studio 1B) */ waiting?: string; draft?: SPostingDraft; docType: PostingDocType; view: string | null; docId: string | null; docNo: string | null; draftNo: string; result: Record<string, unknown> | null }
/** own: what stops only the change; what stops the delete too is in problems alone (Delete says it) */
export interface AmendCheck { available: boolean; draftId: string | null; problems: { text: string }[]; own: { text: string }[]; docNo: string; date: string }
export const amendCheckOnServer = (type: string, id: string) => api<AmendCheck>('GET', `/posted-amend/${encodeURIComponent(type)}/${encodeURIComponent(id)}`)
/** The draft that holds the form of a posted document: one that kept none gets it written from the document itself (27 Dec). */
export const amendFormOnServer = (type: string, id: string) => api<{ draftId: string }>('POST', `/posted-amend/${encodeURIComponent(type)}/${encodeURIComponent(id)}/form`, {})
/** The posted document whose form is open for a change: what the form reads must be as the books stand without it. */
export interface AmendRef { type: string; id: string }
/** One of the form's own reads, answered as if the posting being changed were already reversed. */
const readFor = <T>(a: AmendRef | undefined, path: string) => a ? api<T>('GET', `/posted-amend/${encodeURIComponent(a.type)}/${encodeURIComponent(a.id)}/read?path=${encodeURIComponent(path)}`) : api<T>('GET', path)
type SStockBatch = Omit<StockBatch, 'onHand' | 'daysToExpiry'> & { onHand: string; daysToExpiry: number | null }
const stockBatchIn = <T extends SStockBatch>(b: T) => ({ ...b, expiryDate: b.expiryDate ? String(b.expiryDate).slice(0, 10) : null, onHand: n(b.onHand), daysToExpiry: b.daysToExpiry === null ? null : n(b.daysToExpiry) })
/** The batches of an item in a store, soonest to expire first (27 Dec). */
export const stockBatchesOnServer = async (sku: string, wh: string, a?: AmendRef): Promise<StockBatch[]> =>
  (await readFor<SStockBatch[]>(a, `/stock/batches?sku=${encodeURIComponent(sku)}&wh=${encodeURIComponent(wh)}`)).map(stockBatchIn)
/** Every batch, finished ones too, with what came in, what was sold, what went out another way and what is left (27 Dec). */
export type BatchLedgerRow = StockBatch & { name: string; branchId: string; cameIn: number; sold: number; otherOut: number; firstIn: string | null; firstDoc: string | null }
export const batchLedgerOnServer = async (sku?: string): Promise<BatchLedgerRow[]> =>
  (await api<(SStockBatch & { name: string; branchId: string; cameIn: string; sold: string; otherOut: string; firstIn: string | null; firstDoc: string | null })[]>('GET', `/stock/batches?all=1${sku ? `&sku=${encodeURIComponent(sku)}` : ''}`))
    .map(b => ({ ...stockBatchIn(b), cameIn: n(b.cameIn), sold: n(b.sold), otherOut: n(b.otherOut) }))
/** The orders and receipts a posted document was made from, as they stand once it is reversed (27 Dec). */
export async function booksWithoutOnServer(a: AmendRef) {
  const r = await api<{ salesOrders: SSO[]; purchaseOrders: SPO[]; goodsReceipts: SGrn[] }>('GET', `/posted-amend/${encodeURIComponent(a.type)}/${encodeURIComponent(a.id)}/read`)
  return { salesOrders: r.salesOrders.map(o => mapSO(o, o.wh ?? '')), pos: r.purchaseOrders.map(o => mapPO(o, o.wh ?? '')), grns: r.goodsReceipts.map(mapGrn) }
}
export type BooksWithout = Awaited<ReturnType<typeof booksWithoutOnServer>>
export const submitPostingDraftOnServer = (id: string) => api<PostingSubmitted>('POST', `/posting-drafts/${encodeURIComponent(id)}/submit`, {})
