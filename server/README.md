# PROfixs server (production)

The production backend for PROfixs: a TypeScript API (Fastify) over PostgreSQL. The browser prototype in
the repository root is untouched and keeps working on its own; its screens will move onto this API
module by module.

## Run it

```bash
cd server
cp .env.example .env           # DATABASE_URL (app role) and DATABASE_OWNER_URL (owner)
npm install
npm run migrate                # creates the tables
npm run seed                   # optional: fictional Marwa Coast Trading LLC with one user per role
npm run dev                    # API on http://localhost:4000
```

Sample sign-ins (password `Profix-demo-2026`, or `SEED_PASSWORD`): layla@ (Owner), arjun@ (Finance),
yousuf@ (Warehouse, Sharjah only), aisha@ (Sales, Dubai and Abu Dhabi), mariam@ (HR), all `@marwacoast.example`.

`npm run check` type-checks and runs the tests. Tests create and drop their own database, so they need a
PostgreSQL user that may create databases (`TEST_ADMIN_URL`, default `postgres://profix:profix@localhost:5432/postgres`).

## A company that is both customer and supplier

Customers and suppliers stay separate records on separate screens, like Tally's Sundry Debtors and Sundry
Creditors. When a company is both, `POST /api/customers/:id/link` (or `/api/suppliers/:id/link`) creates the other
side from this one: same name, contact, phone, email, address and TRN, its own code, credit terms and VAT treatment
(an export customer becomes an overseas supplier). With `{ counterpartId }` it links a record that already exists
instead, for a company entered twice before. Each record shows `counterpartId` and `counterpartCode`. From then on,
editing the name, contacts or address on either side updates the other; terms stay per side. `/unlink` undoes it
while nothing has been set off between them.

`GET /api/parties/:id/balance` (finance) shows, from either side, what they owe us on open invoices, what we owe them
on open bills, the net and who owes whom, with `contra` as the next action when both sides are open.
`POST /api/contras` sets the two off: by default the smaller balance, taken from the oldest invoices and bills
first, or as allocated by hand (the allocations must add up to the amount). It posts Dr Payables, Cr Receivables for
the two parties; settled invoices count as paid for the customer's rating and cash collection.

## Financial statements and the VAT return

All from posted documents and the ledger; finance only. A user limited to some branches picks one of them.

- `GET /api/reports/profit-loss?from&to&branch`: revenue (sales accounts 4000-4099), cost of sales (5000s: cost of
  goods, price differences, stock adjustments, discount allowed), gross profit and margin, other income, expenses
  (6000 and up), net profit or loss. The period defaults to the year to date.
- `GET /api/reports/balance-sheet?asOf&branch`: assets, liabilities, equity. Profit not yet closed to retained
  earnings shows inside equity (this year, and earlier years), so the sheet balances; `balanced` and `difference`
  say so.
- `GET /api/reports/vat-return?from&to`: UAE form VAT 201. Box 1 standard-rated sales by emirate (from the selling
  branch's city), less credit notes; box 3 and box 10 reverse-charge purchases (overseas suppliers); box 4 zero-rated
  and box 5 exempt sales; box 9 standard-rated purchases and expenses; boxes 8, 11, 12 to 14 the totals and the net
  payable or refundable. Imported opening balances are left out. The return is checked against the movement on the
  VAT Output and VAT Input accounts, and any difference is listed as a warning. It needs access to every branch.

## The screens on the server (server mode)

`npm run build:server` in the repository root builds the PROfixs screens with `VITE_SERVER=1` into `dist-server`.
Started with `WEB_DIR=../dist-server`, the server serves them on the same origin as `/api`, so the session cookie
works. In that build:
- Sign-in is by email and password against `/api/auth/login`. The demo's user switch and company switcher are hidden.
- The books are read from the API: branches and warehouses, items, customers, suppliers, accounts, users and roles,
  stock movements, sales invoices and orders, purchase orders and bills.
- These flows save through the API and then reload: items (with opening stock split across stores), customers and
  suppliers; direct sales invoice (invoice then delivery), sales order (confirm, and invoice), customer receipt;
  purchase order (confirm), goods receipt, purchase bill (from a PO or an expense) and supplier payment.
- Any other step that would change the books refuses with "This step is not connected to the server yet", so
  nothing is ever kept in one browser only. More flows move over one by one.

The GitHub Pages demo is the normal build (`npm run build`), keeps its books in the browser and is not affected.

End-to-end tests in server mode run the real API on a fresh PostgreSQL database:
`npx playwright test -c playwright.server.config.ts` (needs the local `profix` PostgreSQL superuser).

## Deploy on Railway

The production server is meant to run on Railway with PostgreSQL. `.railway/railway.ts` in the repository root
describes it as Railway infrastructure as code: one `postgres` database and one `profix-api` service built from
the repository root on the `production/foundation` branch (the server build of the screens, then the API, which
serves both). Railway no longer accepts `railway.json` for new
services, so there is none. The GitHub Pages demo is separate and is not changed by any of this; its workflow only
runs when started by hand.

Nothing is deployed until the owner approves. Then, once:

```bash
cd .railway && npm install          # the Railway SDK, kept out of the demo app's package.json
railway login && railway link       # pick or create the Railway project
railway config plan                 # shows what would be created; changes nothing
railway config apply                # creates the database and the service
```

In the Railway dashboard, set `APP_DB_PASSWORD` on the service as a sealed variable before the first deploy. The
service gets the database's owner URL as `DATABASE_OWNER_URL`; the server builds the `profix_app` connection from it
and that password, so row-level security applies to the API. Each deploy runs `npm run migrate` first (a failure
stops the deploy) and is healthy when `/api/health` answers. `npm run seed` can load the sample company for UAT.

## Where the code comes from

Built new for PROfixs, reusing proven pieces (read only) from two earlier projects:
- **SuperFixERP**: exact money handling with decimal.js (`src/money.ts`), row-level security with a
  non-owner application role (`migrations/003_row_security.sql`, `db/grants.sql`), and, next, its stock
  ledger and posting engine patterns.
- **WB_ERP**: multi-company set-up, approvals and finance screens, as those modules are built.

## What is in the foundation

- **Companies (multi-tenant):** every table carries `company_id`, taken from the session on the server, never from the request.
  The database enforces it too: the API connects as `profix_app`, which does not own the tables, so row-level
  security shows and accepts only the signed-in company's rows. Migrations and new companies use the owner connection.
- **Sign-in:** email and password (scrypt), server-side sessions in an httpOnly cookie (12 hours), five wrong
  passwords lock the account for 15 minutes, starting passwords must be changed, deactivating a user signs them out.
- **Roles and branches:** the prototype's five roles (Owner, Finance Manager, Warehouse Supervisor, Sales,
  HR & Payroll) with view / create / post / export per module, custom roles, and per-user branch access.
  Checked on the server for every call. The Owner role is locked and the last active Owner cannot be removed.
- **Branches and warehouses:** list (only the user's branches), create, rename, deactivate.
- **Audit trail:** every change and sign-in, with before and after values. The table is append-only in the database.
- **Document numbers:** gapless per company, type and year (`INV-2026-00001`), safe under concurrent posting.

## Masters

- **Items:** SKU, name, barcode, stock unit, category, group, kind (stock, service, non-stock), standard cost,
  sale and minimum price, reorder level, VAT code, HS code and origin. Extra units (BOX = 4, CTN = 24) with their
  own barcodes; a scan returns the item, the unit and its factor. A barcode belongs to one item only.
- **Customers and suppliers:** codes continue the series (C-012, S-005), UAE TRN checked as 15 digits, credit
  days and limit, VAT treatment (standard, zero rated export customer, overseas supplier under reverse charge), currency, lead stage.
- **Chart of accounts:** a trading chart with the accounts automatic postings need (receivables, payables,
  inventory, goods received not invoiced, VAT in and out, sales, cost of sales, goods in transit) marked as system accounts.
- **Units and VAT codes:** PCS, BOX, CTN, MTR (2 decimals), KG (3 decimals) and more; SR 5%, ZR, EX, RC, OS.
- Money and quantities are exact decimals (sent and returned as text). Edits carry a version number, so a
  second person saving an outdated copy gets a 409 instead of overwriting.

## Inventory and the ledger

- **Costing:** moving weighted average per item for the whole company, recalculated on every receipt (opening
  stock, stock found, purchases). Stock in transit stays in the item's quantity, so transfers never change it.
- **No negative stock:** only available stock (on hand less reserved) can leave a warehouse. Rows are locked in
  SKU order, so two people posting at once cannot both take the last units.
- **Transfers:** draft, dispatch (stock leaves at average cost, Dr Goods in Transit / Cr Inventory), receive in full or
  in part (Dr Inventory / Cr Goods in Transit at the dispatch cost, so transit clears to zero). Dispatching twice,
  receiving more than is in transit, and receiving a finished transfer are refused. Each transfer returns the
  actions this user can take next (edit, cancel, dispatch, receive), so screens show only valid buttons.
- **Adjustments:** opening stock (with cost, against Opening Balance Equity), count differences, damage, write-off
  and stock found, against Stock Adjustments.
- **Reports:** stock by warehouse (values only for finance or inventory export), low stock with stock elsewhere and a
  suggested transfer quantity, movement ledger with opening and closing quantity, goods in transit, journals and trial balance.
- Stock movements, adjustments and journals are append-only in the database, and every journal must balance at commit.
- Sample data: the demo story is ready, LED-12 with 84 at Dubai Main and 6 at Sharjah (reorder level 10), nothing in transit.

## Purchasing

- **Purchase order:** draft, confirm, receive in full or in part, close (stop waiting for the rest) or cancel (only
  before anything arrives). VAT is worked out per line and rounded per line (method from SuperFixERP). An overseas
  supplier is always reverse charge: the VAT is booked both ways and is not in the amount owed.
- **Goods receipt:** stock comes in at the order price and is averaged into cost. Dr Inventory / Cr Goods Received Not Invoiced.
- **Supplier bill:** matched to the order, and only for what has been received and not yet billed. A price difference
  goes to Purchase Price Differences. The same supplier invoice number cannot be entered twice. Bills without an
  order go to an expense or asset account. Due date follows the supplier's credit days.
- **Supplier payment:** from a bank or cash account, settling one or more bills; any remainder is an advance to the supplier.
- **Payables:** aged by days past due (current, 1–30, 31–60, 61–90, over 90).
- Each order returns the actions this user can take next (edit, confirm, receive, close, cancel, bill).
- Foreign currency suppliers are held back until multi-currency is added.

## Sales

- **Quotation:** draft for a branch, valid for a number of days, convert to a sales order once (not after it expires), or mark lost with a reason.
- **Sales order:** draft, confirm, invoice in full or in part, close (stop waiting for the rest) or cancel (only before
  any invoice). Confirming checks the customer's credit limit (open invoices plus confirmed orders) and reserves what
  the warehouse has available; anything short is reported, not refused.
- **Tax invoice:** from an order or directly. Prices are checked against the item's minimum price after discount. An
  export customer is zero rated; reverse charge is refused on sales. Dr Accounts Receivable / Cr Sales and VAT Output.
  A lead or qualified prospect becomes a customer with their first invoice. Due date follows the customer's credit days.
- **Delivery note:** by the warehouse of the invoice's branch, in full or in part. It uses the order's reservation
  first, then free stock, and never takes stock below zero. Service lines need no delivery. Dr Cost of Goods Sold / Cr Inventory at average cost.
- **Credit note:** by finance, by line and quantity. Goods taken back return to stock at the cost they left at
  (Dr Inventory / Cr Cost of Goods Sold). A credit without a return first cancels what is still undelivered and
  releases its reservation; beyond that it is a price allowance. The part of a credit beyond what is still owed is
  held for the customer as an advance (refund due).
- **Customer receipt:** into a bank or cash account, settling one or more invoices; any remainder is an advance.
- **Receivables:** aged by days past due, limited to the branches the user can see.
- Each document returns the actions this user can take next (edit, confirm, convert, lost, invoice, close, cancel,
  deliver, receive payment, credit note), so a button shows only when it is the valid next step.
- Posted invoices, deliveries, receipts and credit notes cannot be changed or deleted, even directly in the database.

## Dropdown lists, item codes and last price

- **Every dropdown has a master and "+ New".** Full masters (customers, suppliers, items, units, VAT codes, accounts,
  branches, warehouses) already have create screens. Smaller lists behind dropdowns (item categories, item groups
  under a category, countries, cities under a country, currencies) are kept in `list_value`, with their own master
  screen (`/api/lists/:list`) and the same API for the "+ New" popup. Each list says whether this user may add to it
  (`canCreate`), so "+ New" shows only when it will work. Renaming keeps the code; deactivating removes a value from
  dropdowns while records that use it keep it. Items, customers and suppliers only accept values on their lists.
- **Item code** is generated (ITM-00001) when left blank; a code typed by hand is still accepted. The client's own
  **old item code** is stored as well, unique per company, found by item search, and `/api/items/lookup/:code` finds an
  item by item code, any barcode or old code from one box or scanner.
- **Last price to this customer:** `/api/sales/last-prices?customerId=&sku=` gives what this customer was last
  invoiced for the item (and the few before), for the popup on a sales line. Only branches the user can see.

## Landed cost

A purchase bill can carry charges from other suppliers (freight forwarder, transporter, customs broker, insurer).
Each charge becomes a bill of its own, owed to that supplier, paid and aged like any bill, and linked to the main
bill. The main supplier is still owed only their goods price. Charges are spread over the bill's item lines by value
(default) or by quantity, net of VAT. For stock still held the share raises the average cost; for goods already sold
it goes to cost of goods sold. Charge types (Freight, Customs duty, Clearing and forwarding, Transport, Insurance,
Handling) are a dropdown list with its own master. `/api/purchase-bills/:id/landed-cost` shows the split.

## Customer and supplier addresses

Each customer and supplier has a full main address (address lines, area, city, emirate or state, country, P.O. Box,
postal code), and any number of extra addresses such as delivery sites, one of them the default for delivery.
Invoices return the customer's address for printing.

## Cash sales and credit sales

Every invoice is a cash sale or a credit sale and carries the salesman (the order's creator or the user, or one
chosen). A credit sale is due after the customer's credit days. A cash sale is due the day it is made, and money
taken at the counter can be recorded with the invoice into a cash or bank account. A cash sale left unpaid still
counts against the credit limit, so booking credit as "cash" does not get round it. The company sets how many days a
cash sale may stay uncollected. `/api/sales/cash-collection` shows each cash sale's days to collect and status
(collected, collected late, open, overdue) with a summary per salesman; management sees all, a salesperson their own.
`/api/alerts` flags cash sales not collected in time to management and to the salesperson. Sale type and salesman
cannot be changed after posting.

## Batches and expiry

Switched on for the company in settings (`/api/settings/batches`), then per item (`batchTracked`, `hasExpiry`).
An item can change only while it has no stock. A batch number belongs to one item with its manufacturing and expiry
dates; stock is held per batch and warehouse. Every stock-in of a batch item names its batches (adding up to the
line): goods receipts, opening stock, stock found, returns. Stock leaves by the batches chosen, or else earliest
expiry first (FEFO); expired batches are never sold or moved, only written off. Transfers carry their batches to the
receiving warehouse; returns go back into the batch delivered. `/api/stock/batches` lists stock by batch in picking
order with days to expiry; `/api/alerts` warns inventory users of batches expired or expiring within the company's
alert days (default 30), in their branches. Each stock movement records its batch.

## Opening stock on the item

Opening stock is one total on the item (when creating it, `openingStock`, or later `/api/items/:sku/opening-stock`),
split across stores in a popup when it sits in more than one. The split must add up to the total. A user with one
store needs no split. Each store gets an opening stock document (Dr Inventory, Cr Opening Balance Equity), with
batches for batch items.

## Moving from Tally

Most customers come from Tally. An administrator exports *Masters* from Tally (Gateway of Tally, Export, Masters, XML)
and uploads the file. `POST /api/import/tally/preview` reads it and changes nothing: it shows the customers, suppliers,
ledgers, units and stock items that would be created or reused (matched by name), how Tally godowns map to our
warehouses, the opening bills, and the totals of the opening trial balance with any difference. Problems such as an
unmapped godown or a unit we do not know are listed as errors, and errors block the import.

`POST /api/import/tally` then posts everything in one transaction, so a failure keeps nothing:

- Units, ledgers (Tally groups decide the account type; Cash and Profit & Loss go to our own accounts), customers and
  suppliers with credit days, credit limit, TRN and address, and stock items with generated item codes and the Tally
  name kept as the old code. Items with batches and expiry switch batch tracking on.
- Opening stock per warehouse, with batches and expiry dates.
- Each open Tally bill becomes an opening invoice (OB-INV) or opening bill (OB-BILL) with its own reference and due date,
  so it ages and can be settled with a normal receipt or payment. Advances go to customer and supplier advance.
- Ledger opening balances as one opening journal. When Tally's trial balance agrees, Opening Balance Equity is unchanged.

The same file cannot be imported twice, and the balances of one Tally company come in once: a corrected export with balances is
refused. `bring: 'masters'` adds the lists without posting anything, before go-live or for what is new later. Opening bills
already here are skipped, closed books are respected, and everything the import does differently from Tally is a warning in the
preview. Tally vouchers in the file are counted and ignored; only opening positions move.

## Customer and supplier ratings

The system rates every customer and supplier from the company's own history of the last 12 months, and every
rating explains itself: a score out of 100 made of a few parts, each with a sentence in plain words, and a grade:
A (80+, excellent), B (65+, good), C (50+, watch), D (poor). With fewer than two invoices or deliveries the grade is
NEW, never poor.

Customers (`GET /api/customers/:id/rating`, list worst first at `/api/insights/customers`):

| Part | Points | How |
| --- | --- | --- |
| Pays on time | 40 | share of credit invoices paid by the due date, and average days late (60 days late scores nothing). Cash sales paid at the counter do not count. |
| Nothing overdue now | 25 | the oldest overdue invoice; 90 days overdue scores nothing |
| Profitable | 20 | gross margin on delivered goods against the company's own average margin |
| Few returns | 10 | credit notes as a share of sales; 20% scores nothing |
| Buys regularly | 5 | full at one invoice a month |

Suppliers (`GET /api/suppliers/:id/rating`, list best first at `/api/insights/suppliers`): delivered by the expected
date on the order (45), delivered the full quantity (25), price against the average paid to all suppliers for the
same items (25; 10% dearer scores half), and days from order to arrival (5). `GET /api/items/:sku/supplier-options`
lists everyone who supplied an item with their last price and rating, and recommends one, weighing price and
reliability equally, with the reason.

Before credit goes to a customer rated D, the sale stops with error `customer_risk` (409) and the reasons. The
company chooses what happens next (`/api/settings/ratings`, `customerRiskPolicy`):

- `warn` (default): the salesman can go ahead by giving a reason (`riskReason` on the invoice or on confirming the
  order). The override is in the audit log and shows in management's alerts for 14 days.
- `block`: credit is refused; only a finance manager or the owner can override, with a reason.
- `off`: the rating is only shown.

A cash sale paid in full is never stopped. A customer rated C goes through with `riskWarning` in the response.

## Smart alerts and AI Ask

Rule-based smart alerts (no AI, no cost) by role and branch, and the paid AI Ask add-on (off by default, monthly token
limit per company, encrypted API key). Set `PROFIX_SECRET_KEY` in production so the key's encryption does not depend
on the database URL. See *Smart alerts and AI Ask* in the main README for the rules and the endpoints.

## Connecting an e-invoicing provider (ASP)

**Finance › E-Invoicing › Setup › Connection** works with any accredited provider that takes documents over a web API. Until one
is connected, the built-in test connection is used, and it never leaves PROfixs.

1. Ask the provider for its API documentation, a sandbox address and a sandbox key.
2. **Connect your provider:** its name, **Sandbox**, the API address and how it signs in (bearer token, a key header, or OAuth
   client credentials). **API details** holds the paths, the field names and the words it uses for accepted and rejected. The usual ones are
   filled in; change what its documentation writes differently.
3. Save the key, **Test the connection**, then switch on sending, receiving or both. They are separate switches.
4. Send an invoice and a credit note and check their answers. Every status says "(test)" while the provider is on Sandbox.
5. To go live, choose **Live** with the live address, then enter the live key. Documents sent as a test count as not sent.

How it behaves:

- **Sending** happens only when someone presses Send. When the provider does not answer, the server tries again by itself after
  1, 5 and 30 minutes, then 2 and 12 hours, with the same document ID, so nothing is sent twice. **Try again now** does it at once.
- **Status** is asked for by itself, less often as time passes, for up to 30 checks. **Check status** asks now.
- **Receiving** brings suppliers' e-invoices into the **Received** tab every few minutes. **Make the bill** fills in a supplier bill, which is
  saved as a draft and submitted like any other. Nothing posts by itself.
- The key is sealed with the server's secret and is never shown again. Only public https addresses are allowed.
- A provider that does not fit the settings (for example, one that needs its own signature on each request) needs a connector of
  its own in `src/einvAsp.ts`; the screens and everything around it stay the same.

To try it without a provider: `npm run mock-asp` (address `http://127.0.0.1:4199`, key `mock-key-1234`) with
`PROFIX_LINKS_LOCAL=1` on the server, which allows addresses on this machine. Never set that on a hosted server.
Tests: `tests/einvoice-provider.test.ts` and `../e2e-server/*-einvoice-provider.spec.ts`.

## API

| Method | Path | Who |
| --- | --- | --- |
| POST | /api/auth/login, /api/auth/logout, /api/auth/change-password | anyone / signed in |
| GET | /api/auth/me | signed in |
| GET | /api/branches | signed in (own branches) |
| POST, PATCH | /api/branches, /api/branches/:id, /api/warehouses | branches: create |
| GET, POST, PATCH | /api/users, /api/users/:id | settings: view / create |
| GET, PUT | /api/roles, /api/roles/:id | settings: view / create |
| GET | /api/audit | settings: view |
| GET, POST, PUT | /api/items, /api/items/:sku | inventory: view / create |
| GET | /api/barcodes/:code | inventory, sales or procurement: view |
| GET, POST, PUT | /api/customers, /api/customers/:id | crm or sales: view / create |
| GET, POST, PUT | /api/suppliers, /api/suppliers/:id | crm or procurement: view / create |
| GET, POST, PUT | /api/accounts, /api/accounts/:code | finance: view / create |
| GET, POST | /api/uoms, /api/tax-codes | signed in / inventory: create |
| GET | /api/stock, /api/low-stock, /api/stock-moves, /api/in-transit | inventory: view |
| POST | /api/adjustments | inventory: post, in the warehouse's branch |
| GET, POST, PUT | /api/transfers, /api/transfers/:id | inventory: view / create |
| POST | /api/transfers/:id/dispatch, /receive, /cancel | inventory: post (source branch / destination branch) / create |
| GET | /api/journals, /api/trial-balance | finance: view |
| GET, POST, PUT | /api/purchase-orders, /api/purchase-orders/:id | procurement: view / create |
| POST | /api/purchase-orders/:id/confirm, /cancel, /close | procurement: create |
| POST | /api/purchase-orders/:id/receive | procurement: post, in the order's branch |
| GET, POST | /api/purchase-bills | finance: view / create |
| POST | /api/supplier-payments | finance: post |
| GET | /api/payables | finance: view |
| GET, POST | /api/quotations, /api/quotations/:id | sales: view / create, in the quotation's branch |
| POST | /api/quotations/:id/convert, /lost | sales: create |
| GET, POST, PUT | /api/sales-orders, /api/sales-orders/:id | sales: view / create |
| POST | /api/sales-orders/:id/confirm, /cancel, /close | sales: create |
| POST | /api/sales-orders/:id/invoice, /api/sales-invoices | sales or finance: create |
| GET | /api/sales-invoices, /api/sales-invoices/:id | sales or finance: view |
| POST | /api/sales-invoices/:id/deliver | sales: post, in the invoice's branch |
| POST | /api/sales-invoices/:id/credit-note | finance: create |
| POST | /api/customer-receipts | finance: post |
| GET | /api/receivables | sales or finance: view |
| GET | /api/lists, /api/lists/:list | signed in |
| POST, PUT | /api/lists/:list, /api/lists/:list/:code | create in the list's module (inventory, crm/sales/procurement, finance) |
| GET | /api/items/lookup/:code | inventory, sales or procurement: view |
| POST | /api/items/:sku/opening-stock | inventory: post, in each store's branch |
| GET | /api/sales/last-prices | sales or finance: view |
| GET | /api/purchase-bills/:id/landed-cost | finance: view |
| GET | /api/sales/cash-collection | sales or finance: view (sales sees own) |
| GET | /api/alerts | signed in |
| GET | /api/stock/batches | inventory or sales: view |
| GET, PUT | /api/settings/batches | signed in / settings: create |
| GET, PUT | /api/settings/cash-collection | signed in / settings: create |
| GET, POST, PUT | /api/customers/:id/addresses, /api/suppliers/:id/addresses(/:addressId) | crm, sales or procurement: view / create |
| POST | /api/import/tally/preview, /api/import/tally | settings: create (administrator) |
| GET | /api/customers/:id/rating, /api/insights/customers | sales, finance or crm: view |
| GET | /api/suppliers/:id/rating, /api/insights/suppliers, /api/items/:sku/supplier-options | procurement or finance: view |
| GET, PUT | /api/settings/ratings | signed in / settings: create |
| POST | /api/customers/:id/link, /api/suppliers/:id/link, .../unlink | create customers and suppliers (crm, sales or procurement) |
| GET | /api/parties/:id/balance, /api/contras, /api/contras/:id | finance: view |
| POST | /api/contras | finance: post |
| GET | /api/reports/profit-loss, /api/reports/balance-sheet, /api/reports/vat-return | finance: view (VAT return: all branches) |

## Next

Connect the PROfixs screens to this server, then run every business flow end to end for each role with screenshots.

## Backups (Settings › Backups)

- **Company download**: an Owner of every branch downloads their own company's masters and transactions as a zip of CSV files
  (`src/companyExport.ts`). Passwords, keys and connection settings are left out. Each download is in the audit log.
- **System backups**: the whole database, for platform admins only (`src/systemBackup.ts`). One a day after 2 AM Dubai time, and
  **Back up now**. They cannot be downloaded from the screen. Two things switch them on, both on the host:

| Setting | What it does |
| --- | --- |
| A volume on the service (Railway gives its path in `RAILWAY_VOLUME_MOUNT_PATH`), or `BACKUP_DIR` | Where backups are kept. Without it there are none, and the screen says so. |
| `PLATFORM_ADMINS` | Who may see them: `company id:user id`, separated by commas, for example `marwa:u-admin`. Anyone who can reset that user's password can become that user, so keep platform admins in a company only you own. |

A restore rebuilds the tables as they were at the backup, loads the rows and runs the later migrations, in one transaction, after
keeping a backup of what is there now. It needs `DATABASE_OWNER_URL` to be a superuser (Railway's `postgres` user is). Everybody
signs in again afterwards. Kept: 14 daily, 10 by hand, 5 from before a restore. The files are not encrypted and sit beside the
server, so a copy outside the host is still worth having.
