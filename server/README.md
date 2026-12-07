# PROfix server (production)

The production backend for PROfix: a TypeScript API (Fastify) over PostgreSQL. The browser prototype in
the repository root is untouched and keeps working on its own; its screens will move onto this API
module by module.

## Run it

```bash
cd server
cp .env.example .env           # set DATABASE_URL
npm install
npm run migrate                # creates the tables
npm run seed                   # optional: fictional Marwa Coast Trading LLC with one user per role
npm run dev                    # API on http://localhost:4000
```

Sample sign-ins (password `Profix-demo-2026`, or `SEED_PASSWORD`): layla@ (Owner), arjun@ (Finance),
yousuf@ (Warehouse, Sharjah only), aisha@ (Sales, Dubai and Abu Dhabi), mariam@ (HR), all `@marwacoast.example`.

`npm run check` type-checks and runs the tests. Tests create and drop their own database, so they need a
PostgreSQL user that may create databases (`TEST_ADMIN_URL`, default `postgres://profix:profix@localhost:5432/postgres`).

## What is in the foundation

- **Companies (multi-tenant):** every table carries `company_id`, taken from the session on the server, never from the request.
- **Sign-in:** email and password (scrypt), server-side sessions in an httpOnly cookie (12 hours), five wrong
  passwords lock the account for 15 minutes, starting passwords must be changed, deactivating a user signs them out.
- **Roles and branches:** the prototype's five roles (Owner, Finance Manager, Warehouse Supervisor, Sales,
  HR & Payroll) with view / create / post / export per module, custom roles, and per-user branch access.
  Checked on the server for every call. The Owner role is locked and the last active Owner cannot be removed.
- **Branches and warehouses:** list (only the user's branches), create, rename, deactivate.
- **Audit trail:** every change and sign-in, with before and after values. The table is append-only in the database.
- **Document numbers:** gapless per company, type and year (`INV-2026-00001`), safe under concurrent posting.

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

## Next

Masters (items, units, customers, suppliers, chart of accounts, VAT codes), then inventory, purchase and
sales postings with double-entry accounting, moving the prototype's posting rules (`src/lib/engine.ts`) to the server.
