import type { FontId } from './fonts'
export type ModuleId =
  | 'reports' | 'inventory' | 'procurement' | 'sales'
  | 'finance' | 'crm' | 'hr' | 'projects' | 'manufacturing' | 'transactions' | 'masters' | 'branches' | 'settings'

export interface Branch { id: string; code: string; name: string; city: string }
export interface Warehouse { id: string; code: string; name: string; branchId: string
  /** Our stock held at a subcontractor's premises: the supplier's id. */
  subcontractor?: string }

/** A unit code from the Units master, such as PCS, BOX, CTN, MTR or KG. */
export type Uom = string
/** A bigger unit the item is also bought, sold or counted in: factor = how many stock units it holds. */
export interface ItemUnit { uom: string; factor: number; barcode?: string; price?: number }
export interface Item {
  /** Server: the item's own picture (BR-59), and its product family's, shown for a variant with none of its own. */
  pictureId?: string; familyPictureId?: string
  /** Server only: a service (labour, installation) or a non-stock item (bought and sold, never counted). Blank: a stock item. */
  kind?: 'service' | 'nonstock'
  /** Server only (26 Dec): the item's own ledger accounts, by kind of entry; one left out posts to the usual account. */
  ledgers?: import('./itemLedgers').ItemLedgers
  sku: string; name: string; barcode: string; uom: Uom
  /** Server: the cost centre its postings default to, and the company's own list fields ({ u_warranty: '1 year' }). */
  costCentre?: string; fields?: Record<string, string>
  /** Server: the role may not see stock cost (BRD BR-33), so cost is 0 here and reports leave it blank. */
  costHidden?: boolean
  category: string; group: string; cost: number; price: number; reorderLevel: number
  /** Lot tracking with shelf life (days, 0 = no expiry), unit serial numbers, and buying/selling units other than the stock unit. */
  batchTracked?: boolean; shelfLifeDays?: number; serialTracked?: boolean; serialPrefix?: string
  uoms?: ItemUnit[]
  /** Further barcodes of the stock unit or of a pack, besides its first one (lib/barcodes.ts). */
  moreBarcodes?: import('./barcodes').UnitBarcode[]
  /** Units used by default on purchase and sales documents (the stock unit when blank). */
  buyUom?: string; sellUom?: string
  /** Item variants: a template (not stocked or sold itself) lists its attributes; each variant names its template and values. */
  hasVariants?: boolean; attributes?: { name: string; values: { value: string; code: string; priceDelta?: number }[] }[]
  variantOf?: string; attrs?: Record<string, string>
  /** Server: the code of the product family it is a variant of. */
  familySku?: string
  /** Shelf location for picking, such as A-02-1 (aisle, rack, level). Worked out from the category when blank. */
  bin?: string
  /** Customs tariff (HS) code and country of origin, printed on invoices and used for import and export paperwork. */
  hsCode?: string; origin?: string
  /** Server: the item's default tax code (SR, ZR, EX…), which a document line starts with (stream E). */
  taxCode?: string
  /** Bottom price: the lowest unit price (AED, per stock unit) it may be sold at. 0 or blank = no floor. */
  minPrice?: number
  /** Paper or board kept in sheets: GSM and sheet size, so kilos and tonnes convert by formula and reams and pallets are packs. */
  paper?: import('./paper').PaperSpec
  /** Reporting attributes (as in Vertics: brand, division, department, item type, colour, finish, size). Width, height and substance come from the paper details when set. */
  brand?: string; division?: string; department?: string; itemType?: string; color?: string; finish?: string; size?: string
  /** Switched off (server mode): out of lists and new documents. */
  inactive?: boolean
  /** New and not approved yet (server mode): it can be chosen, and the document waits for it. */
  unapproved?: boolean
  /** Maker's or supplier's part number, and a longer description than the name (printed on documents when set). */
  partNumber?: string; description?: string
  /** The code it had in the old system (Tally), still found by search. */
  oldCode?: string
  /** Batches carry manufacturing and expiry dates (server mode; batch tracking must be on). */
  hasExpiry?: boolean
  /** Item catalogue (server mode, BR-17 to BR-19): its node in the category tree and its attribute values. */
  catId?: string; spec?: Record<string, string>
}
/** A node of the item category tree and an attribute a category asks for (server mode). */
export interface CatNode { id: string; name: string; parentId: string | null; listCode: string | null; active: boolean; sort: number; version: number; path: string; depth: number; items: number; liveItems: number }
export interface CatAttr { id: string; catId: string; name: string; unit: string; kind: 'text' | 'number' | 'list'; options: string[]; required: boolean; filterable: boolean; sort: number; active: boolean; version: number }
export type AccountType = 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense'
export interface Account { code: string; name: string; type: AccountType; bank?: boolean; system?: boolean
  /** the company added it: not one of the accounts every new company starts with (31 Dec) */
  own?: boolean
  /** The account group it sits under (Tally style). Blank: a default group from its code and type. */
  groupId?: string
  /** server books: what the system keeps the account for (ar, ap, inventory, vat_in …); client notes 17 Dec, the journal
   *  asks for the customer on a receivable line and the supplier on a payable line */
  purpose?: string
  /** server books: the kinds of entry items have posted to it as their own ledger account (26 Dec) */
  itemUse?: string[] }

export type LeadStage = 'Lead' | 'Qualified' | 'Customer' | 'Inactive'
/** A special rate for one customer and one item (21 Dec, stationery checklist 2.2). */
/** One line of a past sale imported from Tally: nothing is posted from it. */
export interface SalesHistoryRow { id: string; date: string; voucherNo: string; customerId: string; sku: string; qty: number; rate: number; discount: number; amount: number }
export interface Party {
  id: string; code: string; name: string; contact: string; phone: string
  /** Server: cost centre and the company's own list fields. */
  costCentre?: string; fields?: Record<string, string>
  email: string; city: string; trn: string; creditDays: number; stage?: LeadStage
  /** Postal address (server mode keeps these with the party). */
  address?: string; address2?: string; state?: string; poBox?: string; postalCode?: string
  /** Bank details: where we pay a supplier, or a customer's bank for refunds (UAT 8 Dec). */
  bankName?: string; bankAccountName?: string; bankAccountNo?: string; iban?: string; swift?: string
  /** Customers only: AED credit limit (0 or blank = no limit) and the selling price list they buy on. */
  creditLimit?: number; priceListId?: string
  /** Customers only (21 Dec): default discount % filled on each new sales line, still changeable on the line. */
  defaultDiscount?: number
  /** Customers only (22 Dec): the group whose price list and discount they get where they have none of their own. */
  customerGroupId?: string
  /** Default payment terms (instalments) for their invoices or bills. */
  paymentTermsId?: string
  /** VAT treatment: standard 5% in the UAE, zero-rated (export customer) or overseas supplier (reverse charge). */
  vatTreatment?: 'standard' | 'zero' | 'overseas'; country?: string
  /** Customers (server mode): the customer this one was merged into, and when. Its own documents stay with it. */
  mergedInto?: string; mergedOn?: string
  /** Switched off (server mode): out of lists and new documents; payments of open balances still go through. */
  inactive?: boolean
  /** New and not approved yet (server mode): it can be chosen, and the document waits for it. */
  unapproved?: boolean
  /** A company of the same group (inter-company customer / supplier). */
  internal?: string
  /** Billing currency for this party (blank = AED). */
  currency?: string
  /** The currencies a customer may be sold in, or a supplier bought from in (3 at most), the billing currency among them; blank = any. */
  allowedCurrencies?: string[]
  /** Customers only: put on stop by a final payment reminder; new orders wait for Finance until it is lifted. */
  onStop?: boolean
  /** Customers only (26 Dec): days past due after which they are frozen; blank = the company's setting, 0 = never. */
  freezeDays?: number | null
  /** Customers only: what makes them frozen for not paying, as the server worked it out. */
  freeze?: import('./freeze').Freeze
  /** Customers only, the demo's own records of the same: frozen by hand, unlocked until a day, and a salesman's request. */
  frozen?: { reason: string; by: string; on: string }; unlocked?: { reason: string; by: string; until: string }; unlockAsk?: { reason: string; by: string; on: string }
  /** The same company on the other side: a customer's supplier record, or a supplier's customer record (Tally keeps two ledgers; linked here for one balance and set-off). */
  counterpartId?: string
  /** Customers only: the salesperson (employee) who looks after them and earns commission on what they pay. */
  salesRep?: string
  /** Customers only: the salesman (Salesmen master) tagged on their orders and invoices by default. */
  salesmanId?: string
  /** Customers only: on the Peppol e-invoicing network (yes), not yet (no: e-invoices go to the FTA only, plus a PDF copy), or not checked. */
  peppol?: 'yes' | 'no'
  /** Customers only, for reports: category (Printer, Packaging, Signage…), type (Trade, Retail, Export…) and slab (A to D by yearly buying). */
  category?: string; customerType?: string; slab?: string
  /** Customers only (1 Jan): their department, such as Projects or Maintenance; sales reports group and filter by it. */
  department?: string
  /** Customers only: the area or locality they are in (Al Quoz, Mussafah…). The region (Dubai, Abu Dhabi, Northern Emirates, GCC export) follows from the city. */
  area?: string
  /** BRD BR-02: a company (company and legal name) or an individual (first and last name; `name` is kept as the two together). */
  partyType?: 'company' | 'individual'; firstName?: string; lastName?: string; legalName?: string
  /** BRD BR-03: the phone's calling code (+971), kept apart from the number. */
  phoneCode?: string
  /** BRD BR-10: E-Invoice / Tax Fields (all text, so leading zeros stay). TRN is `trn`. */
  tin?: string; peppolId?: string; partyZone?: '' | 'designated_zone' | 'not_applicable'; freeZoneNo?: string; dlnIssuer?: string; dln?: string
  dinIssuer?: string; din?: string; agencyId?: string; legalAgencyId?: string; tradeLicenceNo?: string; agencyName?: string
  /** Round 3 (13 Dec): the title of an individual and of the contact person (Titles list: Mr, Mrs, Ms…). */
  title?: string; contactTitle?: string
  /** Round 3: VAT status, which decides the required tax and address fields and the VAT treatment. Blank: not set yet (worked out on the form). */
  vatStatus?: '' | VatStatus
  /** Round 3: an individual's Emirates ID or passport number, and a party's tax number in its own country (outside the UAE). */
  idNo?: string; foreignTaxNo?: string
  /** BRD v1.3 BR-80: Corporate Tax (CT) registration number, beside the TRN. BR-81: trade licence expiry (YYYY-MM-DD). */
  ctNo?: string; tradeLicenceExpiry?: string
}
export type VatStatus = 'registered' | 'unregistered' | 'designated_zone' | 'outside'
export const PARTY_PROFILE_KEYS = ['partyType', 'firstName', 'lastName', 'legalName', 'phoneCode', 'tin', 'peppolId', 'partyZone', 'freeZoneNo', 'dlnIssuer', 'dln', 'dinIssuer', 'din', 'agencyId', 'legalAgencyId', 'tradeLicenceNo', 'agencyName',
  'title', 'contactTitle', 'vatStatus', 'idNo', 'foreignTaxNo', 'ctNo', 'tradeLicenceExpiry'] as const

export type MovementKind = 'OPENING' | 'RECEIPT' | 'ISSUE' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'RETURN_OUT' | 'RETURN_IN' | 'ADJUST_IN' | 'ADJUST_OUT'
export type DocType = 'OPEN' | 'PO' | 'TRF' | 'SO' | 'PRN' | 'SRN' | 'STE' | 'WO' | 'SCO'
export interface Movement {
  id: string; seq: number; date: string; sku: string; wh: string; qty: number
  kind: MovementKind; docType: DocType; docId: string; docNo: string; refNo: string
  unitCost?: number; party?: string
  /** The stock move's number on the server, in posting order (server mode only): places a cost change between moves. */
  srvId?: number
  /** The server's own document type (GRN, DN, BILL, CN, PRN, TRF, OPN, ADJ ...); docType groups these under the order types. Server mode only. */
  src?: string
  /** Lot number and expiry given on entry (opening stock); otherwise worked out from the document. */
  batch?: string; expiry?: string
}

/** A change of an item's stock value with no goods moving: a supplier bill at a different price from the goods
 *  receipt, a landed charge or a landed cost voucher. The amount is spread over the stock held at the time. */
export interface CostAdjustment { date: string; sku: string; amount: number; afterMoveId: number; source: 'bill_price' | 'bill_landed' | 'landed_voucher' | 'transfer_write_off'; docNo: string
  /** goods that left the company with the value (written off on a transfer), below zero */
  qty?: number }

export interface DocLine { sku: string; qty: number }
/** The unit a line was entered in, for showing it back (3 BOX); mix: entered as mixed units. qty stays in stock units. */
export interface LineUnit { uom?: string; mix?: boolean
  /** 25 Dec (client): the item description typed on this document's line. None: the item master's. */
  desc?: string }
/** BRD v1.3, stream E (server mode): the tax code on a saved line, such as SR, ZR or EX. */
export interface LineTax { tax?: string; /** 29 Dec: the line's own cost centre, when it is not the document's */ cc?: string }
export interface PostingEvent { id: string; no: string; date: string; lines: DocLine[]; wh?: string
  /** Server mode: goods already billed on the server. */
  billed?: boolean }

export type TransferStatus = 'Draft' | 'In Transit' | 'Partially Received' | 'Received'
  /** BR-109: a request from another branch, before it is dispatched */
  | 'Requested' | 'Approved' | 'Part approved' | 'Rejected'
export interface Transfer {
  id: string; no: string; date: string; fromWh: string; toWh: string; status: TransferStatus
  /** Server mode, Process Setup: the approval state and the approval steps this user may take. */
  proc?: import('./process').ProcState
  lines: ({ sku: string; qty: number; received: number } & LineUnit & TransferLineExtra)[]
  dispatch?: PostingEvent; receipts: PostingEvent[]; note: string
  /** BR-109: a stock request from the receiving branch, and how it was decided and sent. */
  kind?: 'transfer' | 'request'; neededBy?: string | null; reason?: string; rejectReason?: string | null; decidedBy?: string | null; vehicle?: string | null; driver?: string | null
  /** Server mode: the next steps this user may take (from the server, which knows the branch rules). */
  actions?: string[]
  /** Server mode: warehouse names, for a branch this user does not have. */
  fromName?: string; toName?: string; /** and their branches' names, for a user who works in one of the two only */ fromBranchName?: string; toBranchName?: string
  /** Server mode: the value its dispatch posted (sent) and its receipts posted so far (received), to the fils. */
  value?: { sent: number; received: number }
}

/** BR-109: what was asked for and why less was approved; what arrived short or damaged and how it was settled. */
export interface TransferLineExtra { lineNo?: number; requested?: number | null; approveReason?: string | null; short?: number; shortReason?: string | null; returned?: number; writtenOff?: number
  /** Server mode: what this line still has in transit as the ledger carries it: sent less received, returned and written off. */
  transitValue?: number
  /** Server mode: the batches sent (28 Dec) */ batches?: import('./lots').SavedLot[] }

export type POStatus = 'Awaiting approval' | 'Open' | 'Partially Received' | 'Received'
/** BR-42 (server mode): a purchase line's discount: the percentage typed, the line's own discount, its share of the order
 *  discount, and the cost one stock unit comes in at after both. Absent when the line has no discount. */
export interface POLineDiscount { discPct?: number; lineDiscount?: number; docShare?: number; netUnit?: number; net?: number }
export interface PurchaseOrder {
  /** Server mode (29 Dec): the cost centre chosen for the whole document; a line can have its own (cc) */
  costCentre?: string
  id: string; no: string; date: string; expected: string; supplierId: string; wh: string
  /** Server mode: saved and not submitted yet (22 Dec); one sent for approval is Awaiting approval, not a draft. */
  draft?: true
  status: POStatus; lines: ({ sku: string; qty: number; cost: number; received: number; /** Server mode: quantity billed on supplier bills (15 Dec, Billed column). */ billed?: number; /** Server mode: received, not yet billed and not returned. */ toBill?: number
    /** Server mode, client answer 15 Dec (3.1): an import line billed before it arrived: units and value in Goods in Transit */
    transitQty?: number; transitValue?: number } & LineUnit & POLineDiscount & LineTax)[]
  /** Server mode, BR-42: a discount on the whole order (spread over the lines by net), and the order's own net, VAT and total */
  docDiscount?: number; amounts?: { net: number; vat: number; total: number }
  /** Server mode (26 Dec): the round-off typed on the order, part of its total, and what of it no bill has taken yet */
  roundOff?: number; roundOffLeft?: number
  /** Server mode: the supplier's quotation reference and the order's notes, for the printed order */
  supplierRef?: string; notes?: string
  proc?: import('./process').ProcState
  receipts: PostingEvent[]; note: string; approvalId?: string; createdBy?: string
  /** Server mode: the order was cancelled. Nothing more is coming on it, so it is never counted as on order. */
  cancelled?: true
  /** Server mode: closed before everything came in ("stop waiting for the rest"); it can no longer be changed (BR-98). */
  closedShort?: true
  /** Server mode: each goods receipt as posted (number, date, store, quantities), for display. receipts stays the billing view. */
  grns?: (PostingEvent & { deliveryNote?: string })[]
  /** Workflow Studio 2A (server): the orders of documents this order may follow, the standard first; absent: the usual one */
  buyOrder?: import('./docOrder').BuyOrderId[]
  /** Ordered in a foreign currency: currency and the AED rate agreed on the order (costs stay in AED). Its bills carry it. */
  fx?: DocFx
  /** AED was chosen although the party bills in another currency: its invoices or bills stay in AED. */
  inAed?: boolean
}

export type SOStatus = 'Confirmed' | 'Partly delivered' | 'Delivered' | 'On credit hold' | 'Cancelled' | 'Draft' | 'Awaiting approval'
/** One delivery of a sales order and the tax invoice raised for it. */
export interface SODelivery { event: PostingEvent; invoiceId: string }
/** A sales line's discount: list = unit price before discount, disc = line discount %. price is always the net unit price
 *  after the line discount and its share of the document discount, so every total, margin and ledger figure uses it. */
export interface LineDisc { list?: number; disc?: number; /** Server mode: the line's share of the discount on the whole document (26 Dec), inside price */ docShare?: number }
/** A purchase order or transfer raised for a back-ordered sales order line, and when the goods are expected. */
export interface BackOrderSource { type?: 'po' | 'transfer'; id?: string; no?: string; expected?: string }
export interface SalesOrder {
  /** Server mode (29 Dec): the cost centre chosen for the whole document; a line can have its own (cc) */
  costCentre?: string
  /** Server mode: closed with something still undelivered, which was given up. */
  closedShort?: true
  id: string; no: string; date: string; customerId: string; wh: string; status: SOStatus
  proc?: import('./process').ProcState
  lines: ({ sku: string; qty: number; price: number; /** Server mode: the order line number. */ lineNo?: number
    /** Server mode: what the line sells for after its own and the order's discount, before VAT (line margin, 15 Dec). */
    lineNet?: number
    /** Server mode: the line's VAT at its own tax code. */
    lineVat?: number
    /** Server mode: stock held for the line (allocated) and still waiting for stock (back-ordered), with how it is being sourced. */
    allocated?: number; backOrdered?: number; boSource?: BackOrderSource
    /** 27 Dec: the batches the seller chose for the line */ batches?: import('./batchPick').OutBatch[] } & LineUnit & LineDisc & LineTax)[]
  /** Demo: how each back-ordered item on the order is being sourced (by SKU). */
  boSources?: Record<string, BackOrderSource>
  /** Discount on the whole order (AED, before VAT), spread over the lines. */
  discount?: number
  /** Server mode (26 Dec): the round-off typed on the order, part of its total, and what of it no invoice has taken yet */
  roundOff?: number; roundOffLeft?: number
  /** Server mode: the order's own net, VAT and total */
  amounts?: { net: number; vat: number; total: number }
  /** Salesman tagged on the order; copied to every invoice raised from it. */
  salesmanId?: string
  /** First delivery and its invoice (kept for older saved data); every delivery, including the first, is in deliveries. */
  delivery?: PostingEvent; invoiceId?: string; quoteId?: string
  deliveries?: SODelivery[]; approvalId?: string; createdBy?: string
  /** Server mode: the delivery notes sent against this order's invoices, shown on the order; what is still reserved for the
   *  order is its quantity less these (round 6). Reports keep their own sources. */
  serverDeliveries?: SODelivery[]
  /** Server mode (9 Dec flow: order → delivery note → invoice): the next steps the server offers this user, and per line what has
   *  gone out, what is still to go out and what went out but is not invoiced yet. */
  serverFlow?: { actions: string[]; lines: { lineNo: number; sku: string; kind: string; delivered: number; toDeliver: number; toInvoice: number; /** billed so far (client list 23 Dec, SO-04) */ invoiced?: number
    /** Workflow Studio 2A: of toInvoice, goods still in the store, where the invoice comes before the delivery note */ ahead?: number; /** invoiced ahead and still to go out from the invoice */ onInvoice?: number
    /** 27 Dec: of the batches chosen for it, what is still to go out */ batches?: import('./batchPick').OutBatch[] }[] }
  /** Workflow Studio 2A (server): the orders of documents this order may follow, the standard first; absent: the usual one */
  saleOrder?: import('./docOrder').SaleOrderId[]
  /** Sold in a foreign currency: currency and the AED rate agreed on the order (prices stay in AED). Its invoices carry it. */
  fx?: DocFx
  /** AED was chosen although the party bills in another currency: its invoices or bills stay in AED. */
  inAed?: boolean
  /** Client feedback 16 Dec (5b): the customer's own purchase order (LPO) number, optional; copied to the order's invoices. */
  customerRef?: string
}

/* ---------- Enquiry → quotation → order ---------- */
export const ENQUIRY_SOURCES = ['Phone', 'Email', 'WhatsApp', 'Walk-in', 'Website', 'Tender', 'Portal'] as const
export type EnquirySource = typeof ENQUIRY_SOURCES[number]
export type EnquiryStatus = 'Draft' | 'Open' | 'Quoted' | 'Lost'
export interface Enquiry {
  id: string; no: string; date: string; customerId: string; source: EnquirySource; subject: string; owner: string; wh: string
  lines: ({ sku: string; qty: number; price: number } & LineUnit)[]; status: EnquiryStatus; quoteId?: string; lostReason?: string
  /** The marketing campaign that brought it in. */
  campaignId?: string
  /** Server: the user it belongs to and its branch (CRM stage 0). */
  ownerId?: string; branchId?: string
}
export type QuoteStatus = 'Draft' | 'Awaiting approval' | 'Ready to send' | 'Sent' | 'Accepted' | 'Declined' | 'Expired' | 'Revised'
/** 21 Dec (client): a quoted line the customer declined on accepting, in full or in part. */
export interface QuoteDecline { lineNo: number; sku: string; desc?: string; qty: number; value: number; reason: string; on?: string }
export interface Quotation {
  id: string; no: string; date: string; validUntil: string; customerId: string; wh: string; owner: string
  /** A quotation that was revised, or is a new version of one: every version, first to last. */
  versions?: { id: string; no: string; date: string; total: number; status: QuoteStatus }[]
  /** Who at the customer accepted it and when, if it was noted. */ accepted?: { by?: string; on?: string }
  /** Server mode: the user who made it (My Work lists a salesperson's own). */ madeBy?: string
  proc?: import('./process').ProcState
  enquiryId?: string; lines: ({ sku: string; qty: number; price: number; lineNo?: number; lineNet?: number; lineVat?: number } & LineUnit & LineTax)[]; status: QuoteStatus; decidedOn?: string; soId?: string; approvalId?: string; createdBy?: string
  /** Server mode (BRD 20 Dec, BR-107): when and how it last went to the customer, and the version to change it against. */
  sent?: { on: string; via: string; to?: string }; version?: number
  /** Server mode: its VAT, each line at its own tax code. */
  vat?: number
  /** Server mode (26 Dec): the discount on the whole quotation (spread over the lines) and the round-off, part of its total */
  discount?: number; roundOff?: number
  /** Server mode: the next steps this user may take. */
  actions?: string[]
  /** 21 Dec (client): lines the customer declined on accepting, in full or in part, with the reason. */
  declines?: QuoteDecline[]
  /** Quoted in a foreign currency: currency and the AED rate (prices stay in AED). The sales order carries it. */
  fx?: DocFx
  /** AED was chosen although the party bills in another currency: its invoices or bills stay in AED. */
  inAed?: boolean
}
export interface Invoice {
  /** Server mode (26 Dec): the discount on the whole document and the round-off, part of its total */
  docDiscount?: number; roundOff?: number
  id: string; no: string; date: string; dueDate: string; customerId: string; branchId: string
  soId?: string; posShiftId?: string; net: number; vat: number; total: number; paid: number
  /** Lines invoiced (from the delivery). Older invoices take them from the sales order. */
  lines?: ({ sku: string; qty: number; price: number; /** D14: the order this line bills, on an invoice of several orders */ soId?: string; /** Server mode: the line before and its VAT */ lineNet?: number; lineVat?: number } & LineDisc & LineUnit)[]; deliveryNo?: string
  /** D14: the other sales orders this invoice bills (several orders of one customer on one invoice) */
  soIds?: string[]
  /** Raised from the sales order before the goods leave (order → invoice → delivery note). deliveryNo is set once the delivery note goes out. */
  deliverLater?: boolean
  /** Workflow Studio 2A (server): its goods go out only once it is fully paid */
  payFirst?: boolean
  /** Server books: the delivery notes (id and number) that took this invoice's goods out. Their stock issue carries
   *  the cost of these lines in the profit figures. Read-only; nothing else uses it. */
  issueDocs?: string[]
  /** Salesman credited with the sale. */
  salesmanId?: string
  /** Server: a cash sale (due the day it is made) or a credit sale. */
  saleType?: 'cash' | 'credit'
  /** Credit notes set off against this invoice. */
  credits?: number
  /** Payment terms splitting it into instalments. */
  termsId?: string
  /** Zero-rated supply (export), and an invoice brought in by the opening balances tool. */
  zeroRated?: boolean; opening?: boolean
  /** Created by a recurring profile; customer advance set off against it. */
  recurringId?: string; advanceApplied?: number
  /** Foreign-currency invoice: currency and the AED rate on the invoice date (amounts stay in AED). */
  fx?: DocFx
  /** Invoice raised from a project (hours or a contract stage) or a chargeable service call, not from a delivery. */
  projectId?: string; serviceId?: string; interco?: string; serviceLines?: { description: string; qty: number; price: number }[]
}
/** Goods a customer sends back against an invoice, with the credit note that reverses the sale. */
export interface SalesReturn {
  /** Server mode (29 Dec): chosen on a return without an invoice or order */ costCentre?: string
  /** Server mode (26 Dec): the discount on the whole document and the round-off, part of its total */
  docDiscount?: number; roundOff?: number
  id: string; no: string; creditNoteNo: string; date: string; invoiceId: string; soId?: string; customerId: string; wh: string; reason: string; by: string
  lines: { sku: string; qty: number; price: number; cost: number; desc?: string; /** the batches that came back (28 Dec) */ batches?: import('./lots').SavedLot[] }[]; net: number; vat: number; total: number
  /** Phase 3: credit notes posted together in one return over several invoices share this */
  group?: string
}
export interface PriceList { id: string; name: string; note?: string; prices: Record<string, number> }
/** 22 Dec: customers priced together: a discount % and a price list for everyone in the group without their own. */
export interface CustomerGroup { id: string; name: string; note?: string; discount: number; priceListId?: string; version: number }
/** BR-103: one customer's own price for an item, in one unit and currency, from a date and (optionally) to a date. */
export interface CustomerPrice { id: string; /** whose price: a customer's, or everyone's in a customer group */ customerId?: string; customerGroupId?: string; sku: string; uom: string; price: number; currency: string; validFrom: string; validTo: string | null; note?: string }

/* ---------- Buying: material request → RFQ → supplier quotes → PO → returns ---------- */
export type MRStatus = 'Awaiting approval' | 'Approved' | 'Rejected' | 'Partly fulfilled' | 'Fulfilled'
export interface MaterialRequest {
  id: string; no: string; date: string; neededBy: string; wh: string; purpose: string; requestedBy: string
  lines: { sku: string; qty: number; viaTransfer: number; viaPurchase: number; desc?: string }[]
  status: MRStatus; approvalId?: string; transferIds: string[]; rfqIds: string[]
}
export type RFQStatus = 'Open' | 'Awarded' | 'Cancelled'
export interface SupplierOffer { supplierId: string; sku: string; price: number; leadDays: number }
export interface RFQ {
  id: string; no: string; date: string; dueDate: string; wh: string; mrId?: string; /** raised from a sales order short of stock */ soId?: string; createdBy: string
  lines: { sku: string; qty: number; desc?: string }[]; supplierIds: string[]; offers: SupplierOffer[]; status: RFQStatus
  award?: { supplierId: string; reason?: string; by: string; on: string }; poId?: string
}
/** A goods receipt as posted. Lines with poLineNo come from the order; the others (lineNo) are its own and billed from here. */
/** One batch a goods receipt line came in with, and how many. */
export interface ReceivedLot { batchNo: string; qty: string; mfgDate?: string | null; expiryDate?: string | null }
export interface GoodsReceiptDoc {
  id: string; no: string; date: string; poId?: string; supplierId: string; wh: string; branchId: string; deliveryNote: string
  lines: { lineNo: number | null; poLineNo: number | null; sku: string; description: string; qty: number; cost: number; value: number; toBill: number; billed: number
    /** BR-40: the order this line came in on (a receipt can take several orders of one supplier); BR-38: the unit counted in */
    poId?: string; poNo?: string; uom?: string; uomFactor?: number; mix?: boolean; batches?: ReceivedLot[] }[]
  /** BR-40: every order received on this receipt (more than one when several orders came in one delivery) */
  orders?: { id: string; docNo: string }[]
}

export interface PurchaseReturn {
  /** Server mode (29 Dec): chosen on a return without an invoice or order */ costCentre?: string
  /** Server mode (26 Dec): the discount on the whole document and the round-off, part of its total */
  docDiscount?: number; roundOff?: number
  id: string; no: string; date: string; poId: string; supplierId: string; wh: string; reason: string; by: string
  lines: { sku: string; qty: number; cost: number; desc?: string; /** the batches sent back (28 Dec) */ batches?: import('./lots').SavedLot[] }[]; net: number; vat: number; total: number
  /** Phase 3: returns posted together over several orders share this */
  group?: string
  /** Debit note sent to the supplier. Set off against billId when the goods were already billed. */
  debitNoteNo: string; billId?: string; applied: number
  /** before-bill: taken off the next bill. debit-note: set off against a bill already booked. */
  mode: 'before-bill' | 'debit-note'
}

export interface OpeningDoc { id: string; no: string; date: string }
/** Stock entry: goods taken out for use (material issue), brought in without a purchase (material receipt), or a physical count. */
export type StockPurpose = 'Material Issue' | 'Material Receipt' | 'Stock Count' | 'Damage'
export interface StockEntry {
  id: string; no: string; date: string; purpose: StockPurpose; wh: string; account: string; reason: string; by: string; projectId?: string; projectName?: string
  lines: { sku: string; qty: number; cost?: number; book?: number; counted?: number; desc?: string }[]
  /** Damage entries: what happened (breakage, expiry, water, theft …). */
  damageType?: string
}
/** Landed cost: freight, duty and clearing added to the cost of the goods on one receipt. */
export interface LandedCost {
  id: string; no: string; date: string; poId: string; receiptNo: string; supplierId: string; billId: string; supplierRef: string
  charges: { label: string; amount: number; vat: boolean }[]; method: 'value' | 'qty'
  alloc: { movementId: string; /** on the server: the receipt line it went onto */ poId?: string | null; poLineNo?: number | null; lineNo?: number | null; sku: string; qty: number; perUnit: number; unitCost?: number
    /** the part of the charges this line took; the lines add up to the charges exactly */ amount?: number }[]; by: string
  /** on the server: the goods receipt's id, every order on it (none when it came without one) and who the goods came from */
  receiptId?: string; poNo?: string; goodsSupplierId?: string
  /** 21 Dec: owed on this account (its charge type's), with no supplier bill */
  payableAccount?: string
}

/** Server value lists: built-in ones (stock categories and groups, cost centres, countries …) and the company's own. */
export interface ListDef { list: string; label: string; parent: string | null; enterCode: boolean; canCreate: boolean; custom: boolean; appliesTo: string[]; active: boolean; version?: number }
export interface ListValue { list: string; code: string; name: string; parent: string | null; active: boolean; sort: number; version: number
  /** a cost centre made with a branch (before 29 Dec), a department or a project */ madeFor?: 'branch' | 'department' | 'project' | null }
/** Server: a bank account's details behind its bank ledger account. */
export interface BankAccountRec { id: string; account: string; ledgerName: string; bankName: string; accountName: string; accountNo: string; iban: string | null; swift: string | null; bankBranch: string; currency: string; branchId: string | null; costCentre: string | null; active: boolean; version: number; balance: string
  /** A bank kept in a foreign currency: its balance in that currency (null for a base-currency bank). */
  balanceFx?: string | null }
/** The lists that hold only the newest 500 documents. */
export type NewestList = 'quotations' | 'salesOrders' | 'salesReturns' | 'purchaseOrders' | 'goodsReceipts' | 'transfers' | 'stockEntries'
export interface Data {
  version: number; seededOn: string; company: CompanyProfile
  /** Server: how many documents each list has in all; the lists themselves hold the newest 500 (24 Dec). */
  listTotals?: Partial<Record<NewestList, number>>
  /** Server: how many records the lists that are not part of the books have, for this role and its branches (lib/screenCounts). */
  screenCounts?: Partial<Record<import('./screenCounts').CountedScreen, number>>
  /** Server only: the signed-in role may not see stock cost, so every cost on these books was withheld (sent as null).
   *  Cost-derived figures (gross profit, margin, stock value) then show as Restricted, never as zero (lib/costAccess). */
  costRestricted?: boolean
  /** Server only. */
  lists?: { defs: ListDef[]; values: ListValue[] }; bankAccounts?: BankAccountRec[]
  /** Item category tree and its attributes (server mode). */
  catalogue?: { nodes: CatNode[]; attributes: CatAttr[]; canEdit: boolean }
  /** Server only: the general ledger as posted on the server; the finance screens are built from it. */
  serverJournal?: import('./accounting').JournalEntry[]
  branches: Branch[]; warehouses: Warehouse[]; items: Item[]; accounts: Account[]
  /** Your own account groups and sub-groups; the primary groups are fixed in coa.ts. */
  accountGroups?: import('./coa').AccountGroup[]
  customers: Party[]; suppliers: Party[]
  pos: PurchaseOrder[]; transfers: Transfer[]; salesOrders: SalesOrder[]; invoices: Invoice[]
  enquiries: Enquiry[]; quotations: Quotation[]; approvals: Approval[]; audit: AuditEntry[]
  materialRequests: MaterialRequest[]; rfqs: RFQ[]; purchaseReturns: PurchaseReturn[]
  openings: OpeningDoc[]; deals: Deal[]; roles: Role[]; users: AppUser[]
  movements: Movement[]; counters: Record<string, number>; seq: number
  employees: Employee[]; leaves: LeaveRequest[]; attendance: Attendance[]; payrolls: PayrollRun[]
  bills: Bill[]; payments: Payment[]; journals: ManualJournal[]; bankRecs: Record<string, BankRec>
  /** Reports saved from the report builder, shared by everyone in the company. */
  customReports?: BuilderSpec[]
  /** 20 Dec: folders for saved reports (everyone's, and this person's own), and whether this person may share reports. */
  reportFolders?: ReportFolder[]; reportCanShare?: boolean
  salesReturns?: SalesReturn[]; priceLists?: PriceList[]
  /** BR-103: customer prices that are current or still to start (server). */
  customerPrices?: CustomerPrice[]
  /** 22 Dec: customer groups for pricing (server) */
  customerGroups?: CustomerGroup[]
  /** Server: past sales imported from Tally (stationery checklist 10.5, 10.6), read-only; they feed last rates and price history. */
  salesHistory?: SalesHistoryRow[]
  /** Server mode: goods receipts as posted, with or without an order (start at any stage). */
  grns?: GoodsReceiptDoc[]
  /** Set-offs between a customer and its own supplier record. */
  contras?: import('./counterparts').Contra[]
  /** Server mode: the group's companies this person may open (one sign-in), the one in use marked. */
  myCompanies?: { id: string; name: string; logoUrl: string; roleId: string; roleName: string; current: boolean }[]
  /** Server mode: items, customers and suppliers switched off. Kept out of lists and new documents; still named on history and reports. */
  inactiveItems?: Item[]; inactiveCustomers?: Party[]; inactiveSuppliers?: Party[]
  pdcs?: PDC[]; vatReturns?: VatReturn[]; ct?: CtSettings; openingBatches?: OpeningBatch[]
  stockEntries?: StockEntry[]; landedCosts?: LandedCost[]
  /** Changes of stock value that moved no goods (bill price differences, landed charges), from the server (retest 11 Dec). */
  costAdjustments?: CostAdjustment[]
  /** on the server: goods receipts that can still take a landed cost */
  landedReceipts?: { id: string; no: string; date: string; poId: string; poNo?: string; supplierId?: string }[]
  budgets?: Budget[]; assets?: Asset[]; claims?: ExpenseClaim[]
  projects?: Project[]; tasks?: ProjectTask[]; timesheets?: TimeEntry[]; shiftTypes?: ShiftType[]; shifts?: ShiftAssignment[]; serviceCalls?: ServiceCall[]
  boms?: BOM[]; workOrders?: WorkOrder[]
  customFields?: import('./customize').CustomField[]; customValues?: Record<string, Record<string, string | number | boolean>>
  workflows?: import('./customize').Workflow[]; wfStates?: Record<string, import('./customize').WFState>
  portalUsers?: import('./portal').PortalUser[]
  estimates?: import('./estimate').Estimate[]
  settlements?: import('./eos').Settlement[]
  bankFeed?: import('./cashai').FeedLine[]
  reminders?: import('./reminders').Reminder[]
  units?: import('./units').UnitDef[]; contacts?: import('./crm').Contact[]; campaigns?: import('./crm').Campaign[]
  leads?: import('./crm').Lead[]; activities?: import('./crm').Activity[]
  /** Server: customers' complaints (CRM stage 3c). */ tickets?: import('./tickets').Ticket[]
  subcontractOrders?: import('./subcontract').SubcontractOrder[]
  pickLists?: import('./picking').PickList[]
  checkins?: import('./checkin').Checkin[]
  musters?: import('./muster').MusterSheet[]; punchDevices?: import('./punch').PunchDevice[]; punchImports?: import('./punch').PunchImport[]
  recurring?: import('./books').RecurringProfile[]; customerAdvances?: import('./books').CustomerAdvance[]; bankRules?: import('./books').BankRule[]
  packages?: import('./shipping').Package[]; salesTargets?: import('./crmplus').SalesTarget[]; /** Targets by person, team, branch and company (CRM stage 2b). */ salesGoals?: import('./goals').Goal[]; salesGoalTeams?: import('./goals').GoalTeam[]; leadRouting?: import('./crmplus').LeadRouting; crmSetup?: import('./stages').CrmSetup; /** Server: the CRM forecast reads the salesmen's own targets (CRM stage 0). */ targetsBySalesman?: boolean
  supplierAdvances?: import('./terms').SupplierAdvance[]; paymentTerms?: import('./terms').PaymentTerms[]
  jobOpenings?: import('./talent').JobOpening[]; applicants?: import('./talent').Applicant[]
  appraisalCycles?: import('./talent').AppraisalCycle[]; appraisals?: import('./talent').Appraisal[]
  commissionPlans?: import('./commissions').CommissionPlan[]; commissionRuns?: import('./commissions').CommissionRun[]
  posTerminals?: import('./pos').PosTerminal[]; posShifts?: import('./pos').PosShift[]; posSales?: import('./pos').PosSale[]
  qcTemplates?: import('./quality').QcTemplate[]; inspections?: import('./quality').Inspection[]; ncrs?: import('./quality').NCR[]
  apiKeys?: import('./api').ApiKey[]; webhooks?: import('./api').Webhook[]
  lcs?: import('./lc').LetterOfCredit[]; trustReceipts?: import('./lc').TrustReceipt[]; webShop?: import('./woo').WebShop
  entities?: import('./group').Entity[]; interCos?: import('./group').InterCo[]
  salesmen?: import('./trade').Salesman[]; salesmanTargets?: import('./salesperf').SalesmanTarget[]; amortizations?: import('./trade').Amortization[]
  /** UAE e-invoicing: ASP connection, documents sent, supplier e-invoices received and the API log. */
  einvoice?: import('./einvoice').EInvoiceSettings; eDocs?: import('./einvoice').EDoc[]; eInbox?: import('./einvoice').EInbound[]; eLog?: import('./einvoice').ELog[]
  /** WhatsApp: the connection (manual or Meta Cloud API), templates, customers' WhatsApp numbers and opt-in, messages sent and the API log. */
  whatsapp?: import('./whatsapp').WaSettings; waTemplates?: import('./whatsapp').WaTemplate[]; waMessages?: import('./whatsapp').WaMessage[]
  waContacts?: Record<string, import('./whatsapp').WaContact>; waLog?: import('./whatsapp').WaLog[]
  fxRates?: FxRate[]; fxRevaluations?: { id: string; date: string; journalId: string; reversalId: string; amount: number; by: string }[]
}
export type Op = '=' | '!=' | 'contains' | '>' | '<' | '>=' | '<='
export interface Cond { field: string; op: Op; value: string }
export interface BuilderSpec {
  id: string; name: string; source: string; columns: string[]; conds: Cond[]
  from?: string; to?: string; groupBy: string; chart: 'none' | 'bar' | 'line' | 'pie'; sort?: { key: string; dir: 'asc' | 'desc' } | null
  /** More grouping levels under groupBy, each with subtotals, and whether the records show under their group (detailed) or only the totals (summary). */
  thenBy?: string[]; detail?: boolean
  /** 29 Dec: only the first groups (or records) in the report's order, such as the top 20 customers. */
  top?: number
  /** 29 Dec: each group against the same dates a year before, or the period just before. */
  compare?: 'last-year' | 'previous' | null
  /** Which numeric column the chart plots ('count' for the number of records). Blank: the first numeric column, as before. */
  chartOf?: string
  /** Which numeric columns get a footer and subtotal sum (blank: all). */
  sumCols?: string[]
  /** Second sort key. */
  sort2?: { key: string; dir: 'asc' | 'desc' } | null
  /** Month-wise view: one row per value of `by` (blank: one row for all), one column per month, with the change against the month before. */
  pivot?: { by: string; measure: string; fromYear?: number; toYear?: number; months?: number[]; trend?: boolean } | null
  /** How each total is worked out: sum (default), average, smallest, largest or count of records. */
  aggs?: Record<string, Agg>
  /** 20 Dec: a matrix of one field down the side by another across the top, with a value (sum, average… or count) in
   *  each cell and totals both ways. */
  matrix?: { rows: string; cols: string; measure: string; agg?: Agg } | null
  /** 20 Dec: the folder it is filed in, the server's copy number (so a stale copy cannot overwrite) and who made it. */
  folderId?: string; version?: number; createdByName?: string
  /** Saved for everyone in the company (default) or only for the person who saved it. */
  visibility?: 'global' | 'private'
  createdBy?: string; createdAt?: string
}
export type Agg = 'sum' | 'avg' | 'min' | 'max' | 'count'

/* ---------- HR and payroll (demo scope) ---------- */
export type EmpStatus = 'Active' | 'On leave' | 'Left'
export interface Employee {
  id: string; no: string; name: string; nationality: string; department: string; designation: string; branchId: string
  joinDate: string; status: EmpStatus; email: string; phone: string
  basic: number; housing: number; transport: number; other: number
  visaExpiry: string; eidExpiry: string; passportExpiry: string; laborCardNo: string
  bank: string; iban: string; routingCode: string; leaveBalance: number; advance: number
  /** Visa kind; mission (project) permits run 90 days, renewable once. */
  eidNo?: string
  visaType?: 'Employment' | 'Mission' | 'Own visa' | 'National'; missionProjectId?: string; missionStart?: string; missionRenewed?: boolean
  /** Salary paid to a bank account or a prepaid payroll card through a WPS agent. */
  payMethod?: 'bank' | 'card'; cardProvider?: import('./eos').CardProvider; cardNo?: string
  /** User ID the person is enrolled under on the punching machines; defaults to the number part of their employee number. */
  punchId?: string
}
export type LeaveType = 'Annual' | 'Sick' | 'Unpaid'
export type LeaveStatus = 'Requested' | 'Approved' | 'Rejected'
export interface LeaveRequest { id: string; no: string; empId: string; type: LeaveType; from: string; to: string; days: number; status: LeaveStatus; note: string; requested: string }
/** Monthly attendance summary per employee (YYYY-MM). */
export interface Attendance { id: string; empId: string; month: string; workDays: number; present: number; absent: number; leave: number; late: number; otHours: number }
export type PayrollStatus = 'Draft' | 'Approved' | 'Paid'
export interface PayrollLine {
  empId: string; basic: number; housing: number; transport: number; other: number; overtime: number
  /** Approved sales commission paid in this run. */
  commission?: number
  unpaidDays: number; absenceDeduction: number; advanceDeduction: number; gross: number; net: number; gratuityAccrual: number
}
export interface PayrollRun { id: string; no: string; month: string; created: string; status: PayrollStatus; lines: PayrollLine[]; approvedOn?: string; paidOn?: string; bankAccount?: string }

/* ---------- accounts (demo scope) ---------- */
export interface Bill {
  /** Server mode (29 Dec): the cost centre chosen for the whole document; a line can have its own (cc) */
  costCentre?: string
  /** Server mode (26 Dec): the discount on the whole document and the round-off, part of its total */
  docDiscount?: number; roundOff?: number
  id: string; no: string; supplierRef: string; date: string; dueDate: string; supplierId: string; branchId: string
  poId?: string
  /** 14 Dec: every order the bill pays for, when it bills several orders of the supplier together (poId is the first) */
  poIds?: string[]
  interco?: string; receiptIds: string[]; expenseAccount?: string; memo: string; net: number; vat: number; total: number; paid: number
  /** Debit notes set off against this bill. */
  credits?: number
  /** Payment terms splitting it into instalments, and supplier advance set off against it. */
  termsId?: string; advanceRecovered?: number
  /** Three-way match: the supplier's own invoice total, and why the bill is held for Finance. */
  supplierTotal?: number; hold?: string; releasedBy?: string
  /** Reverse charge: an overseas supplier charged no VAT, so we account for it ourselves (goods imported or services received). */
  rcm?: 'goods' | 'services'; opening?: boolean
  /** Created by a recurring profile. */
  recurringId?: string
  /** Server: another supplier's charge (freight, customs, clearing) for the goods on this bill id, added to their cost. */
  landedFor?: string
  fx?: DocFx
  /** Server: what the bill pays for, from its lines. 'goods' are items bought straight on the bill (they come into stock),
   *  'expense' is account lines only, 'mixed' is both; 'receipt' bills a goods receipt (receiptNo), 'order' a purchase order. */
  source?: 'order' | 'receipt' | 'goods' | 'expense' | 'mixed'; receiptNo?: string
  /** Server: the items on its lines, each once, so a report can find a bill by item or brand (29 Dec). */ skus?: string[]
}
/** Post-dated cheque: received from a customer or issued to a supplier, held until its date. */
export type PDCStatus = 'In hand' | 'Deposited' | 'Cleared' | 'Bounced' | 'Issued' | 'Cancelled'
export interface PDC {
  id: string; no: string; direction: 'in' | 'out'; partyId: string; chequeNo: string; bankName: string
  chequeDate: string; receivedOn: string; amount: number; bankAccount: string; status: PDCStatus
  allocations: { docId: string; amount: number }[]
  /** Server: the branch the cheque belongs to. */
  branchId?: string
  depositedOn?: string; clearedOn?: string; bouncedOn?: string; cancelledOn?: string; reason?: string
  history: { date: string; status: PDCStatus; by: string; note?: string }[]
}
/** A filed VAT 201 return. Filing moves the period's VAT to the amount due to the FTA and locks the period. */
export interface VatReturn { id: string; no: string; period: string; label: string; from: string; to: string; filedOn: string; by: string; outVat: number; inVat: number; payable: number; journalId: string; paidOn?: string; paymentJournalId?: string }
/** Corporate tax workings the accountant keeps for the year. */
export interface CtSettings { entertainment: number; fines: number; exemptIncome: number; lossBroughtForward: number; sbr: boolean }
/** Opening balances posted by the opening balances tool. */
export interface OpeningBatch { id: string; no: string; date: string; by: string; postedOn: string; journalId: string; invoiceIds: string[]; billIds: string[] }
export type PaymentKind = 'receipt' | 'supplier' | 'payroll' | 'refund'
export interface Payment { id: string; no: string; date: string; kind: PaymentKind; partyId: string; bankAccount: string; amount: number; ref: string; allocations: { docId: string; amount: number }[]
  /** Server: the branch the money was taken at (Daily Sales & Collection, 21 Dec). */
  branchId?: string
  /** The part of a customer receipt kept as a customer advance when it was posted (AED), because it was more than the invoices matched. */
  advance?: number
  /** Server: taken back with a reversal (its status reads Reversed). */
  reversed?: true
  /** How the customer paid, when the receipt says (a cash sale paid on its invoice, 31 Dec). */
  method?: 'bank_transfer' | 'cheque' | 'card' | 'cash' | 'other'
  /** Paid or received in a foreign currency: amount in that currency, the rate on the day, and the realised exchange difference (AED, + = gain). */
  fx?: { currency: string; rate: number; amount: number; diff: number; journalId?: string } }
export interface ManualJournal { id: string; no: string; date: string; memo: string; lines: { account: string; debit: number; credit: number; cc?: string; /** Server mode: the cost centre the line went to */ costCentre?: string }[]; auto?: boolean; costCentre?: string
  /** Entered in a foreign currency: currency, rate, and each line's amount in that currency (lines hold the AED). */
  fx?: DocFx & { lines: { debit: number; credit: number }[] } }
/** A document's currency when it is not AED: the currency and how many AED one unit was worth. */
export interface DocFx { currency: string; rate: number
  /** The document's total in its own currency as the server keeps it (exact; not total ÷ rate). */
  total?: number }
/** Budget for one expense or income account for a fiscal year, for the whole company or one branch (cost centre). */
/* ---------- projects, timesheets, shifts and service (ERPNext Projects, HR Shift and Support ideas) ---------- */
export type ProjectStatus = 'Open' | 'On hold' | 'Completed' | 'Cancelled'
export interface Project {
  id: string; no: string; name: string; customerId: string; branchId: string; manager: string; start: string; end: string; status: ProjectStatus
  /** Time and materials bills logged hours at the rate; fixed price bills stages of the contract value. */
  billing: 'time' | 'fixed'; rate: number; contractValue: number; budgetCost: number
}
export type TaskStatus = 'To do' | 'In progress' | 'Done'
export interface ProjectTask { id: string; no: string; projectId: string; title: string; empId?: string; due: string; estHours: number; status: TaskStatus }
export interface TimeEntry { id: string; empId: string; projectId: string; taskId?: string; date: string; hours: number; billable: boolean; note: string; invoiceId?: string }
export interface ShiftType { id: string; name: string; start: string; end: string; color: string }
/** Who works which shift on which day (a weekly roster). */
export interface ShiftAssignment { id: string; empId: string; date: string; shiftId: string }
export type ServicePriority = 'Low' | 'Medium' | 'High' | 'Urgent'
export type ServiceStatus = 'Open' | 'Scheduled' | 'Resolved' | 'Closed'
export interface ServiceCall {
  id: string; no: string; customerId: string; opened: string; issue: string; sku?: string; serial?: string; priority: ServicePriority; status: ServiceStatus
  empId?: string; visitDate?: string; resolution?: string; resolvedOn?: string; charge?: number; invoiceId?: string; warranty?: boolean
}
/* ---------- manufacturing (ERPNext BOM and Work Order ideas) ---------- */
export interface BOM {
  id: string; no: string; sku: string; qty: number; lines: { sku: string; qty: number; /** Server books: what one costs now */ cost?: number }[]
  /** Server books: this role does not see what stock costs */ noCost?: true
  operations: { name: string; minutes: number; ratePerHour: number }[]; isDefault: boolean; active: boolean; createdOn: string
}
/** A work order is saved as a draft and submitted (PROfixs save concept); nothing is made on a draft. */
export type WOStatus = 'Draft' | 'Not started' | 'In process' | 'Completed' | 'Cancelled'
export interface WorkOrder {
  id: string; no: string; bomId: string; sku: string; qty: number; wh: string; fgWh: string; planned: string; status: WOStatus; projectId?: string; mrIds?: string[]
  /** Each production run: quantity made, unit cost put on the finished goods, and the operations cost absorbed. */
  entries: { id: string; no: string; date: string; qty: number; unitCost: number; opsCost: number; noCost?: true; inspection?: { passed: boolean; note: string; by: string } }[]
  /** Server books: the steps this user may take now, and the materials as the server counts them. */
  srv?: { actions: string[]; version: number; canMake: number; /** the production plan has something to ask for it */ planAsk: boolean; mrs: { id: string; no: string; status: string }[]; needs: { sku: string; need: number; net: number; short: number }[] }
}
export interface FxRate { id: string; date: string; currency: string; rate: number }
export interface Budget { id: string; year: string; account: string; cc: string; amount: number }
/** Fixed asset with straight-line depreciation. */
export interface Asset {
  id: string; no: string; name: string; category: string; account: string; branchId: string; purchaseDate: string; cost: number; salvage: number; lifeMonths: number
  depreciated: { month: string; amount: number; journalId: string }[]; disposed?: { date: string; proceeds: number; journalId: string; gainLoss: number }
  /** Server books: the version Edit saves over, whether this user may edit it, and whether its value is fixed by posted depreciation. */
  rev?: string; canEdit?: boolean; locked?: boolean
}
/** Employee expense claim: petty spends paid personally, approved and reimbursed. */
export interface ExpenseClaim {
  id: string; no: string; empId: string; date: string; lines: { account: string; description: string; amount: number; vat: number }[]
  /** Server books: the employee's name and branch come with the claim (the employee list is HR's). */
  empName?: string; branchId?: string
  status: 'Submitted' | 'Approved' | 'Rejected' | 'Paid'; decidedBy?: string; decidedOn?: string; note?: string; paidOn?: string; bankAccount?: string; journalId?: string
}
export interface BankRec { statementDate: string; statementBalance: number; cleared: string[] }

export interface NavSection { id: string; label: string; modules: ModuleId[] }
export type QuickActionId = 'transfer' | 'mr' | 'po' | 'so' | 'item' | 'customer' | 'supplier' | 'warehouse' | 'deal' | 'enquiry' | 'invoice' | 'bill'
export interface Prefs {
  sections: NavSection[]; sbClosed?: string[]; hiddenPages?: string[]; menuEdit?: boolean; sbOpen?: Record<string, boolean>; hidden: ModuleId[]; pinned: string[]; quickCreate: QuickActionId[]
  defaultBranch: string; landing: ModuleId; sidebarCollapsed: boolean; presentation: boolean
  branch: string; warehouse: string; demoGuide: boolean; navLayout: 'sidebar' | 'top'; currentUser: string; v?: number; dark?: boolean
  /** The user's own look (redesign 9 Dec): a full-look theme over the company's theme; unset keeps the company's. */
  /** The look this user picked; none picked means Daylight (the user's 10 Dec ask). 'company' is the company's own theme. */
  look?: 'daylight' | 'midnight' | 'classic' | 'company'
  lang?: 'en' | 'ar'; density?: 'comfortable' | 'compact'; tourDone?: boolean
  /** The user's text size (20 Dec): normal unless chosen; larger sizes scale the body text and tables. */
  textSize?: 'smaller' | 'small' | 'normal' | 'large' | 'larger'
  /** The user's own font (22 Dec); unset is the standard one. */
  font?: FontId
  /** Offline demo: the branch each user last worked in, so signing in as someone else starts in their own branch, not the previous person's. (The server keeps it with the user's account.) */
  branchByUser?: Record<string, string>
  /** simple (default): only Masters, Transactions, Reports and Settings in the menu, which together reach every screen. full: every module's own menu too. */
  menu?: 'simple' | 'full'
  /** Screens starred in the Quick Actions panel (keys like tx:quotation, master:items, page:finance:vat). Unset: a starter set. */
  quickFav?: string[]
  /** The figures this user chose for CRM Home (CRM stage 2d). Unset: the usual ones for their kind of work. */
  crmKpis?: string[]
  /** CRM Home shows its other figures, charts and links as well (24 Dec: the page was too crowded). */
  crmMore?: boolean
}

export interface Filters {
  asOf: string; from: string; to: string; branch: string; warehouse: string
  category: string; group: string; sku: string; customer: string
  /** Item brand on the stock reports (12 Dec). Optional so views saved before it still load; unset means all brands. */
  brand?: string
  /** Client notes 17 Dec (4.1): the ageing reports' day limits, such as "15,30,45,60,90". Unset: the user's last choice, else 30, 60, 90. */
  ageing?: string
  /** CRM reports (stage 2c): one salesperson by name; unset means everyone. */
  person?: string
  /** CRM reports (stage 2d): one city of the customer or lead; unset means every territory. */
  city?: string
  segment: { key: string; value: string; label: string } | null
}
export interface SavedView {
  id: string; name: string; report: string; filters: Filters
  columns: string[]; sort: { key: string; dir: 'asc' | 'desc' } | null; groupBy: string
  createdAt: string
}

/** The key of one of the company's own stages (src/lib/stages.ts), 'Won' or 'Lost'. */
export type DealStage = string
export interface Deal {
  id: string; no: string; title: string; customerId: string; owner: string; stage: DealStage
  created: string; expectedClose: string; wh: string
  lines: ({ sku: string; qty: number; price: number } & LineUnit)[]
  soId?: string; history: { date: string; stage: DealStage }[]
  /** CRM: an estimated amount when no item lines are known yet, where the deal came from, the lead it was converted from,
   *  the main contact, the quotation made from it and why it was lost. */
  amount?: number; source?: string; leadId?: string; contactId?: string; quoteId?: string; lostReason?: string; nextStep?: string
  /** Server: the user it belongs to (owner is their name) and its branch; no branch is every branch (CRM stage 0). */
  ownerId?: string; branchId?: string
  /** CRM stage 1: the currency the customer is quoted in (amounts stay in the company's own) and who else is bidding. Server:
   *  the users working on it beside the owner, its version, and the last day something happened with it. */
  fx?: DocFx; competitor?: string; members?: string[]; version?: number; lastTouch?: string
  /** Server: no store was chosen (wh is then the user's first store, for a document made from the deal). */
  noStore?: boolean
}

export interface CompanyProfile {
  /** Server: item pictures shown in item lists and item reports (BR-61), switched by an administrator; off by default. */
  itemPicturesInReports?: boolean
  /** BRD BR-07 as a company switch (20 Dec): on, customers and suppliers are only picked on documents (made in Masters);
   *  off or unset, documents offer "+ New customer" and "+ New supplier" to roles that may create them. */
  partyPickOnly?: boolean
  /** Server: days of demand a suggested purchase quantity covers (smart item preview, 21 Dec); 14 unless set. */
  planningDays?: number
  name: string; legalName: string; trn: string; address: string; phone: string; email: string
  currency: string; vatRate: number;
  /** Server mode: the base currency (currency) is locked because something has been posted. */
  baseCurrencyLocked?: boolean
  /** Server mode: batch and expiry tracking switched on for the company. */
  batchTracking?: boolean
  /** Workflow Studio 2A: the branches that chose their own order of documents */
  docOrders?: import('./docOrder').BranchOrders
  /** Client list 23 Dec (DN-04): the branches where this user may deliver goods the store does not hold yet */
  noStockAt?: string[]
  /** Days a cash sale may stay unpaid before it shows as late on Cash Sales Collection (default 1). */
  cashCollectDays?: number
  /** Country pack: tax, payroll and compliance rules (default UAE). */
  country?: import('./country').CountryId; fiscalYearStart: string; docFooter: string
  /** On printed documents (UAT 8 Dec): the bank details customers pay into, standing notes or terms, and the authorised signature image. */
  printBank?: string; printNotes?: string; signature?: string
  /** How customer documents and statements look for the whole company: chosen on the document itself (25 Dec). */
  paper?: Partial<import('./customerPaper').PaperSettings>
  /** The company's print templates, and the one each document type uses (Settings, Print Templates; 31 Dec). */
  paperTemplates?: import('./paperTemplate').PaperTemplate[]; paperUse?: Record<string, string>
  /** What a saved, printed or sent document's file is called (Settings, Print Templates; 2 Jan) */
  fileNaming?: import('./fileName').FileNaming
  theme?: string; brandColor?: string
  /** The company's logo as a data URI (or an https link): the menu and the printed letterhead. */
  logo?: string
  approvals?: ApprovalRules
  /** Industries ticked (ERPNext-style domains) and the modules / screens (`module:page`) switched off for the whole company. */
  industries?: ('trading' | 'retail' | 'services' | 'manufacturing' | 'contracting')[]; hiddenModules?: ModuleId[]; hiddenPages?: string[]; edition?: 'starter' | 'business' | 'enterprise'
  /** Stock valuation: moving average (default) or first in, first out. */
  valuation?: 'average' | 'fifo'
  /** Books are closed through this date: nothing can be posted on or before it. */
  lockDate?: string
  /** Selling and stock controls: bottom price, negative stock, credit limit and credit days. */
  controls?: import('./trade').TradeControls
}
/** Limits above which a document needs a manager's approval. */
export interface ApprovalRules { discountPct: Record<string, number>; minMarginPct: number; poAbove: number; approverRoles: string[] }
export type ApprovalKind = 'quote' | 'po' | 'mr' | 'credit'
export interface Approval {
  id: string; no: string; kind: ApprovalKind; docId: string; docNo: string; amount: number
  reasons: string[]; requestedBy: string; requestedOn: string; note?: string
  status: 'Pending' | 'Approved' | 'Rejected'; decidedBy?: string; decidedOn?: string; decisionNote?: string
}
/** Who did what, when: one line per action on a document. */
export interface AuditEntry { id: string; at: string; userId: string; roleId: string; docId: string; docNo: string; action: string; detail?: string }

export const ACTIONS = ['view', 'create', 'post', 'export'] as const
export type PermAction = typeof ACTIONS[number]
/** A role's rights (16 Dec, like WB ERP): a module key ("sales") covers every screen of the module; a screen key
 *  ("sales:invoices") gives rights on that one screen. Roles made before 16 Dec have module keys only. */
export type Perms = Partial<Record<ModuleId, PermAction[]>> & { [screen: `${string}:${string}`]: PermAction[] | undefined }
export interface Role { id: string; name: string; description: string; locked?: boolean; perms: Perms
  /** Sees only the sales invoices and purchase bills posted by users with this same role (16 Dec). */
  roleDocsOnly?: boolean
  /** May send goods out on a delivery note before the store holds them, where Workflow Studio allows it (client list 23 Dec, DN-04). */
  deliverNoStock?: boolean
  /** false: what items were bought for is left out of the item dropdown for this role (client, 26 Dec). Shown unless switched off. */
  showItemCost?: boolean
  /** The CRM records the role sees: of its branches (unset or all), of the teams the user manages, or their own (CRM stage 0). */
  crmScope?: 'all' | 'team' | 'own' }
export interface AppUser { id: string; name: string; email: string; username?: string; roleId: string; branches: 'all' | string[]; active: boolean }

/** A folder for saved reports (20 Dec): for everyone, or for the person who made it. */
export interface ReportFolder { id: string; name: string; visibility: 'global' | 'private'; createdBy: string }
