# PROfix server (production)

The production backend for PROfix: a TypeScript API (Fastify) over PostgreSQL. The browser prototype in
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

## Where the code comes from

Built new for PROfix, reusing proven pieces (read only) from two earlier projects:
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

## Next

Inventory (stock ledger, weighted average cost, transfers with goods in transit, adjustments), then purchase and
sales postings with double-entry accounting, moving the prototype's posting rules (`src/lib/engine.ts`) to the server.
