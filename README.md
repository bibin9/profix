# PROfixs — business ERP demo prototype

A working, offline product prototype of an ERP for UAE businesses of every kind: trading and
distribution, retail, services, manufacturing and contracting, from a small shop (Starter edition)
to a multi-branch group (Business and Enterprise). It is built as a product, not a one-off: the company
picks its industries and edition, modules can be switched on and off, and access follows users and roles.
The shipped sample company is fictional (Marwa Coast Trading LLC, a lighting and electrical distributor). All data lives in the
browser, so no external services are needed.

Stack: React 19, TypeScript, Vite, Recharts. Transactions, saved views and preferences
persist in `localStorage`, separately for each company (see Multi-company below).

## Live demo

- **https://bibin9.github.io/TradeERP/** is built from the source in this repository.
- **https://bibin9.github.io/TradeERP/codex/** is the original Codex Reports redesign (`demo/index.html`, a
  prebuilt single file), kept for reference while its features are rebuilt here. Both save demo data in the
  same browser storage, so use one at a time.

Every push to `main` republishes both.

## Launch

```bash
npm install
npm run dev            # opens http://localhost:5173
```

No install? Open `PROfixs-prototype.html` (the single-file build) directly in Chrome, Edge
or Safari. Rebuild it with `npm run build:single` (writes `dist-single/index.html`).

Other commands:

| Command | What it does |
| --- | --- |
| `npm run build` | Type-check and build to `dist/` |
| `npm run lint` | oxlint |
| `npm run test:unit` | Posting engine tests (stock, transit, duplicates, partial receipts, data import and Tally migration) |
| `npm run test:e2e` | Playwright browser tests at 1440×900 and 1280×800 (`npx playwright install chromium` first, or set `PW_CHROME=/path/to/chrome`) |
| `npm run check` | lint + build + unit tests |

## Three-minute demo script

Start from **Settings › Sample Data › Reset demo data** so the numbers match. A discreet
**Demo checklist** in the sidebar ticks off each step.
Paths such as **HR & Payroll › Payroll** below name a module menu. With the default four menus, open the
same screen from **Transactions** (or **Masters** for lists), or switch on **Every module** in **Settings › Navigation**.

0. **Pick the industry, then sign in.** The demo opens on **What kind of business is this?** with **Trading and
   distribution** ticked (most prospects are trading firms). Tick another card to add it (for example Trading +
   Retail), then **Continue to edition and sign in**. The sign-in screen shows the chosen industries (with
   **Change**), the edition, the country and one card per demo user. Click **Layla Haddad
   (Owner)**. The first sign-in starts a short guided tour (8 steps); click through it or press
   Escape. It can be replayed from the avatar menu › **Take the tour**.

1. **Spot the issue.** On Reports (Company Insights, the Owner's landing page), choose **Sharjah** in the top-bar
   branch selector and click the **Items low on stock** KPI. Click **LED-12** to see its stock by
   location (Dubai Main 84, Sharjah 6, reorder level 10) and movement history.
2. **Start a transfer.** Click **Transfer 20** on the LED-12 row (or "Transfer to Sharjah
   Branch" in the item panel). Item, source (Dubai Main) and destination (Sharjah Branch) are
   preselected with 20 units. Click **Save draft**.
3. **Dispatch.** Click **Dispatch now**. The panel shows Dubai Main 64, Sharjah 6, 20 in transit.
4. **Receive.** Click **Receive quantities**. Sharjah 26, in transit 0, and LED-12 drops off
   Sharjah's low-stock list. Click **View in movement ledger** to show the matching
   transfer dispatch (DSP) and transfer receipt (RCV) for the same transfer.
5. **Save and share.** Choose Sharjah again, click **Save view**, name it
   **Sharjah Operations**, then **Export CSV**. In **Settings › Navigation**, pin **Reports**
   and one other module (for example Inventory), then reload: the pins, the saved view and the
   active branch are still there.

Use **Present** in the top bar for larger text and a collapsed menu.

Optional extras after the three minutes, if time allows:

- Click **ع** in the top bar to switch the whole screen to Arabic, right to left. Click it again
  for English.
- Switch user to **Mariam Saeed (HR & Payroll Officer)** for the HR dashboard, then
  **HR & Payroll › Payroll › Run payroll**. Switch to **Arjun Menon (Finance Manager)** to
  approve, pay and see the journal land in **Finance › Trial Balance**.
- **Finance › Bank & Cash:** tick the last few uncleared items to bring the difference to zero.

## Industry first, and order → invoice → delivery note

- **Industry screen first.** Before the edition and sign-in, the demo asks what the company does: Trading,
  Retail, Services, Manufacturing or Contracting. Trading is ticked to start with and marked *Most common*; pick
  one or several. Only the menus and forms those industries use are switched on. The choice is remembered for the
  browser tab: signing out goes back to the sign-in screen, and **Change** on the sign-in screen goes back to it.
  **Start Demo** on the sign-in screen keeps the industries picked here.
- **New sales order, laid out like the paper.** *Bill to* with the customer's contact, TRN, credit days, limit and
  what they owe; number, date, warehouse and salesman on the right; scan or pick items; a totals box with the
  grand total. A strip at the top shows Sales order → Tax invoice → Delivery note.
- **Invoice from the order, delivery note from the invoice.** On a confirmed order, **Create invoice** raises the
  tax invoice (sale and VAT booked on the invoice date); stock stays reserved. On the invoice, **Create delivery
  note** issues the stock (cost of sales booked then) and **Print delivery note** prints it. Part quantities can be
  invoiced with **Invoice these quantities**. **Confirm and create invoice** does the first two steps at once.
  The older one-step **Deliver and invoice together** is still there, and an order never bills the same quantity
  twice.

## Quick Actions panel (top right)

The lightning button in the top bar (or **Alt+Q**) slides in a panel from the right, in the style of
ManageEngine's Quick Actions. It lists every screen the signed-in user can open, grouped Sales, Purchase,
Inventory, Finance, HR & Payroll, Production & Projects, CRM, Masters, Reports & Dashboards and Setup:

- Click a name to open the screen, or the **+ New** button beside it to start a record straight away
  (a quotation, invoice, receipt, purchase order, item…). Screens whose entry form sits on the screen itself
  show their own action, such as **Run payroll** or **Open an LC**.
- Type to find any screen (for example "VAT", "LC" or "e-invoicing"); Enter opens the first match.
- The area chips at the top narrow the list to one area.
- Star a screen to keep it under **Favourites** at the top. Stars are saved per company in the browser.
- Esc or a click outside closes it. In Arabic the panel opens from the left.

The list follows the same permissions, industry and edition switches and hidden screens as the menu, so it
picks up new screens (multi-company, e-invoicing, LCs and trust receipts, paper units, web shop) on its own.

## The menu: four entries by default

The menu shows only **Masters, Transactions, Reports and Settings**. Together they open every screen:

- **Masters:** every list you set up once (items, customers, suppliers, units, branches and warehouses, and more).
- **Transactions:** every entry screen (orders, invoices, receipts, payroll, leads, deals and so on), grouped
  Sales, Purchase, Inventory, Finance, HR & Payroll, Production & Projects and CRM, with a search box.
  Every card has a **New** button that creates the record straight away.
- **Reports:** dashboards and reports. **Reports › All Reports** also opens each module's dashboard
  and reports such as Trial Balance, Monthly Ageing and Salesman Reports.
- **Settings:** company, users, controls, navigation and the rest of setup.

To bring back the Inventory, Sales, Finance, HR and other module menus, open **Settings › Navigation**
and choose **Every module**, or click **Edit menu** and then **All menus**. A unit test
(`tests/menu.test.ts`) fails if a screen can't be reached from the four menus.

## Chart of accounts in groups (Tally style)

**Masters › Chart of Accounts** shows the accounts as a tree of groups, with each group's total rolled up
from the accounts and sub-groups beneath it.

- **Primary groups** as in Tally (fixed): Fixed Assets, Investments, Current Assets (Bank Accounts,
  Cash-in-Hand, Sundry Debtors, Stock-in-Hand, Loans & Advances, Deposits), Loans (Liability), Current
  Liabilities (Duties & Taxes, Sundry Creditors, Provisions), Capital Account, Reserves & Surplus, Sales
  Accounts, Direct / Indirect Incomes, Purchase Accounts, Direct / Indirect Expenses.
- **Your own groups and sub-groups** under any group, nested as deep as needed (folder + next to a group,
  or **New group**). A group takes its nature (asset, liability …) from the group above it. Rename, move
  or delete your own groups; a group must be empty to delete.
- **Accounts under any group:** **New account** asks which group it goes under, and its type follows.
  Click an account to move it to another group of the same nature. The demo seeds Administrative
  Expenses (with a Premises sub-group), Staff Costs and Selling & Distribution under Indirect Expenses.
- **Group-wise statements:** Trial Balance, Profit & Loss and Balance Sheet have a **Ledgers / Groups**
  switch. Cost of sales in the P&L is every account under Purchase Accounts or Direct Expenses.

## Trading controls demo (client feedback round)

These screens answer the client's comment list. Reset demo data first (the data version changed).

1. **Transactions** (top menu, after Masters): every "new document" screen in one place, grouped
   Sales, Purchase, Inventory, Finance and HR & Payroll, with a search box. The screens still live
   in their own modules too.
2. **Sales › Salesmen:** the salesman master (SM-001 to SM-004, including one agent). Each customer
   has a default salesman (customer form › Salesman), which is tagged on new orders and invoices
   and can be changed on an invoice. **Sales › Salesman Reports** shows sales, margin and
   collections by salesman, customer, item and month.
3. **Sales › Orders › New:** pick a customer and add a line. The Checks column shows stock, the
   customer's last rate for that item and the bottom price. Enter a line Disc % and a total
   discount (AED or %). A price below the bottom price, a line discount above the limit, stock
   going negative, or a customer over credit limit or overdue beyond their credit days is
   blocked, held for approval or warned, as set in **Settings › Sales & Stock Controls**.
4. **Sales › Customer Last Rates** and **Procurement › Supplier Last Rates:** last rate per party
   per item. A new purchase order fills the supplier's last rate.
5. **Items:** HS code, country of origin and bottom price on the item form. HS code and origin
   print on the invoice.
6. **Inventory › Opening Stock:** enter opening quantities and values by location and batch;
   it posts to stock and the opening balance, with a summary by location.
7. **Inventory › Damage & Write-off:** a damage entry takes stock out and charges
   5150 Stock Damage & Write-off in the P&L. Transfers between branches move stock at cost
   through transit and do not touch the P&L.
8. **Finance › Monthly Ageing** (outstanding by month, customers or suppliers),
   **Finance › Amortization** (prepaid expenses released monthly by journal) and
   **Finance › Cheque Printing** (bank layouts, amount in words, alignment nudge).

Already in the prototype before this round: budgets, outstanding and collections, post-dated
cheques, bill of materials, customer price lists, physical stock count adjustments and user
access by role.

## Create from every screen, CRM, opening balances and compound units (client feedback round)

Reset demo data first (the data version changed to 33).

1. **Every Transactions card creates.** Each card on **Transactions** has a **New** button.
   - **Sales Invoice** opens **New sales invoice**: customer, invoice date, lines and totals. Posting delivers and
     invoices in one step. A customer on credit hold is saved as a held order instead.
   - **Purchase Bill**, **Goods Receipt**, **Sales Return** and **Purchase Return** open the form, or a short
     picker of the open orders or invoices they start from.
   - **Receipt** opens **Receive payment**: customer, bank, amount and the invoices it pays. With no ticks it pays
     the oldest invoices first.
   - **Project Task** has a form on the task board.
2. **Opening stock with quantity and value.** On **Inventory › Opening Stock**, type the quantity and either the
   rate or the total value. The other one fills in by itself.
3. **Opening balances by party.** **Finance › Opening Balances** has a customer section (receivable) and a
   supplier section (payable).
   - **Add every customer** and **Add every supplier** list all parties.
   - Enter the amount, with an optional invoice number and due date. Rows left at zero are skipped.
   - A new customer or supplier can also be given its opening balance on its own form.
4. **CRM, in the spirit of Zoho CRM.**
   - **CRM › Leads:** source, rating, status steps (New, Contacted, Qualified), Not qualified with a reason, and
     **Convert**, which creates the customer, contact and an optional deal.
   - **CRM › Sales Pipeline:** deals by stage. A deal has a source, contact, next step and estimated amount.
     From a deal you can **Create quotation** or **Mark lost** with a reason.
   - **CRM › Activities:** tasks, calls and meetings, grouped as overdue, today, upcoming and done. Completing one
     records the outcome and can book the next follow-up.
   - The lead, deal and customer screens each show the activity timeline.
   - **CRM › CRM Reports:** leads by source, lead funnel, pipeline by stage, lost reasons, results by
     salesperson, and deals with no follow-up.
   - **CRM home** has cards for open leads, pipeline, overdue follow-ups and deals closing this month.
5. **Units without a code, plus compound units.** **Masters › Units of Measure** asks only for the unit and a
   description.
   - **New compound unit** picks the first unit and the second unit from the existing units, with a factor,
     for example DZN of 12 PCS.
   - When an item is given a pack, the factor fills in from the compound unit (chains work too).
   - One pair can have several sizes, because real stock does: BOX of 10 PCS, BOX of 20 PCS and BOX of 24 PCS
     can all exist. Only the same first unit, second unit and conversion twice is refused. On an item, BOX
     fills in the first size and the other sizes show under it to pick with one click.
6. **Menu order:** Masters, Transactions, Reports, Settings.

## More from Zoho Books, Inventory and CRM (client feedback round)

Reset demo data first (the data version changed to 34). Ideas were taken from Zoho's user guides; the screens and
code are our own. Each screen follows the company's industries and edition, so a shop or a Starter company does not
see what it does not use.

1. **Recurring transactions** (Finance › Recurring Transactions, also on Transactions). Invoices, supplier bills and
   journals that repeat weekly, monthly, quarterly, half-yearly or yearly: rent, AMC contracts, monthly accruals.
   - The next five dates are previewed before saving. Due profiles are created with one click, once per date.
   - Skip a date, pause, resume, stop, or create the next one early. Each profile lists what it has created.
2. **Customer advances** (Finance › Customer Advances). Money received before the invoice sits in
   **2170 Advances from Customers** until it is applied to the customer's invoices, or refunded.
3. **Bank rules** (Masters › Bank Rules, and a button on Bank & Cash). Words on a statement line, money in or out,
   the account and VAT. Matching lines show **Book by rule** in the bank matching and post with the VAT split out.
4. **Packages & Shipments** (Sales, for trading, manufacturing and contracting). Pack a posted delivery (boxes,
   weight, size), print a package slip without prices, ship by own van, courier with tracking, or customer
   collection, and mark delivered with who signed. Late shipments are flagged.
5. **Forecast & Targets** (CRM, also in Reports). Monthly targets per salesperson, copied ahead in one click.
   Shows won, committed (Negotiation), best case and weighted pipeline against target.
6. **Lead scoring and assignment** (CRM › Lead Scoring & Assignment, also under Masters).
   - Every lead gets a 0 to 100 score and grade A to D, shown on the Leads list and broken down on each lead.
   - A new lead with no owner is assigned by city rule or in turn (round robin), and the lead says why.

## Share every report, and business types (sales round 2)

- **PDF, Excel and WhatsApp on every report.** Above every report (all of Reports, and every screen All Reports points to in Finance, Sales, Stock, CRM, HR, Projects and Manufacturing) there are three buttons next to Help:
  - **PDF** prints the report with the company heading; choose *Save as PDF* as the printer.
  - **Excel** downloads every table on the screen in one workbook, with the company, title, period and print date on top, money and quantities as real numbers and totals in bold.
  - **WhatsApp** opens a message with the report title, period, the first rows and the total, to a number you type or pick from your customers and suppliers (or leave blank to choose in WhatsApp). The Excel file goes with it: straight into the chat on a phone or tablet, downloaded to attach on a computer.
- **Business type on every customer.** The customer card has a *Business type* list (Contractor, Interior fit-out, Facility management, Hospitality, Education, Healthcare, Industrial, Retail & malls, Distributor, Government, Real estate developer, Walk-in; type your own if none fits). The Customers list shows it, and Import takes it as *Business type*.
- **Which business types buy the most.** Reports › Sales Performance › **Business types**: who buys the most, which type has the most customers, the biggest spend per customer and the fastest growth, a ranking chart, the revenue mix, and a heat table of what each business type buys by item category, brand or top items. Customers with no business type are counted and linked so they can be fixed. Sales Reports adds Business Type Wise, Business Type + Category, + Item, + Customer and + Salesman Wise and Business Type Month Wise, and Company Insights says which business type bought the most.

## Sales targets and salesman performance (sales round)

Sales is what a trading company lives on, so the demo now answers the questions an owner asks every week: are we on target, who sold the most, which region and area the money came from and who led there, and what each kind of customer buys.

- **Sales Performance** (Reports › Sales Performance, `#/reports/sales-performance`), five tabs, each with a chart, a table, CSV, Print / PDF and *Open in report builder*:
  - **Targets:** pick a month. Team target, achieved, month-end forecast at the current pace, still to sell and the amount needed per day, with a status per salesman (Achieved, On track, Behind, At risk). A month-by-month hit table (green met, amber 70%+, red under 70%) and a **Monthly targets** grid: type a figure for any salesman and month, or copy a month to the next three with a raise (for example +10%). Changes go to the audit log.
  - **Salesman leaderboard:** ranked by net sales with medals for the top three, share, growth on the previous period, gross profit and margin, invoices, customers, **new customers won**, average invoice, collected % and target achieved. Award cards: Top seller, Best vs target, Best margin, New-customer hunter, Fastest growing.
  - **Regions & areas:** sales by region (Dubai, Abu Dhabi with Al Ain, Northern Emirates, GCC & export) or by area (Al Quoz, Mussafah, Business Bay…), the **top salesman in each** with their share, and a heat table of every salesman's sales in every region or area.
  - **Customer types:** group customers by type (Key account, Project, Trade, Export, Cash), business segment (Contractor, Interior fit-out, Facility management, Hospitality, Education, Industrial, Retail & malls, Distributor), ABC slab or region: sales, customers, sales per customer, margin, the category and item each buys most, the top salesman, and a heat table of **what each type buys** by item category or brand.
  - **Customer base:** every customer as New (first sale in the period), Returning, Slipping (bought last period, nothing this one) or Dormant, with first and last sale, this and the previous period and lifetime sales, and an **ABC class** (A make the first 80% of revenue). Tiles: active, new (and their revenue), kept from last period, slipping (revenue at risk) and the share of the top 20%.
- **Sales Reports** has a new group, *Targets, areas and customers*: Salesman Target vs Achievement, Region Wise, Region + Salesman Wise, Area Wise, Area + Salesman Wise, Customer Type Wise, Customer Type + Category Wise, Business Segment Wise, Segment + Salesman Wise and Customer Slab Wise (ABC), plus Region and Customer Type Month Wise. Detailed or Summary, Excel export.
- **Report builder:** sales lines and sales invoices now carry Region, Customer area, Customer type, Customer slab and Salesman area, and a new **Salesman targets** source (salesman × month: target, net sales, achieved %, short of or above target, target met), so any target, area or customer-type report can be dragged together and saved.
- **Customer card** has an Area field next to category (segment), type and slab.
- **Demo data:** ten more customers across Ajman, Ras Al Khaimah, Fujairah, Al Ain, Abu Dhabi, Dubai and Bahrain, won over the last two months (some new this month, some already slipping away), key accounts that sit with a salesman from another area, and monthly targets for the last six months and the next, so some months are hit and some missed.

## Paper trading, Qatar, LCs and a web shop (Silver Star round)

Built for a printing and packaging paper trader with a Qatar branch, an import book paid through bank LCs, and a WooCommerce web shop.

- **Paper & Board** (Masters › Paper & Board, `#/inventory/paper`). Tick *Paper or board* on an item and give its GSM, sheet size, sheets a ream and reams a pallet. Stock stays in sheets; REAM and PLT become packs; kilos and tonnes convert by formula (one sheet weighs GSM × width × length ÷ 1000 kg). Type `250 KG` or `1.5 MT` on any order or receipt line and it becomes whole sheets. The screen has a converter (sheets, reams, pallets, kg, tonnes) and a price converter (per sheet, ream, kg, tonne). *Add sample paper items* loads four papers and boards with opening stock.
- **Qatar country pack** (Settings › Country & Compliance): QAR, no VAT, 10-digit GTA TIN, 10% corporate income tax on foreign-owned profit, WPS and three weeks a year gratuity. In Finance › Group Companies a company can now be in another country: it keeps its own tax number, gets a new branch (Doha), its card shows its figures in QAR, and charges to or from it carry no UAE VAT (reverse charge on the UAE side).
- **LCs & Trust Receipts** (Procurement, `#/procurement/lcs`). Open an LC (margin held, bank charges booked), record the shipping documents, then settle the mill's bill: margin first, the rest from the bank account or as a trust receipt loan, repaid later with interest. Accounts 1285 LC Margin Deposits, 2180 Trust Receipt Loans and 6620 Interest on Trust Receipts. The sample has one open LC and one trust receipt.
- **Web Shop (WooCommerce)** (Settings, Enterprise, `#/settings/web-shop`). Connect with a consumer key and secret, publish items with price and free stock, push changes, and bring web orders in as sales orders (the shopper becomes a customer). Demo mode: nothing is sent; orders are simulated. Live, it would use the WooCommerce REST API (wc/v3) and the order webhook into `/api/v1/sales-orders`.

## Opening stock on the item, bulk import and migration from Tally

For a company moving from Tally, another system or spreadsheets.

- **Opening stock on the item.** The New item form (and Edit, while the item has no stock movement yet) has an
  *Opening stock* section: the go-live date, then one line per location with quantity and rate (blank rate: the
  standard cost), plus batch and expiry for batch-tracked items. Saving the item posts it as an opening stock entry,
  Inventory against Opening Balance Equity, exactly as Inventory › Opening Stock does.
- **Data Import** (Settings › Data Import, `#/settings/import`; also the *Import* button on Items, Customers,
  Suppliers, Employees and Opening Stock, and on Masters). Seven imports: Items (optionally with an opening quantity
  and location), Opening stock (by location, batch and expiry), Customers and Suppliers (with what each owed at
  go-live; several rows for one party bring in several open invoices or bills), Employees (pay, visa, Emirates ID,
  bank and WPS details), Chart of accounts (under any group; codes are given out by type when blank) and Opening
  ledger balances (a trial balance; the difference goes to Opening Balance Equity).
  - Download an .xlsx or CSV template per import, or *Download current …* to correct existing records in Excel and
    import them back. Your own sheet works too: title lines are skipped and columns are matched by heading and common
    aliases (Item Code, Qty, Warehouse, Outstanding, DOJ…). Rows can also be pasted straight from Excel.
  - Every row is checked before anything is saved and shows **New**, **Update**, **Skip** or **Error** with the
    reason: duplicate SKUs or barcodes, unknown units (added for you when they are a valid code) or warehouses,
    batch missing on a batch-tracked item, a 15-digit TRN, UAE IBAN and Emirates ID formats, a party that already has
    an opening balance, dates in closed books and so on. *Records already here* can be updated from the file or left
    alone. Good rows import in one step; rows with errors are left out and *Download rows with errors* gives them
    back as a CSV to fix. Each import is written to the Audit Log.
- **From Tally** (the second tab on Data Import): three steps, one on screen at a time (`src/components/TallyImport.tsx`).
  1. *Export from Tally*: TallyPrime Alt+E › Masters › C: *All Masters*, *Export closing balance as opening balance* Yes,
     *Closing balance as on* the day before the start date, XML. Tally.ERP 9: Display › List of Accounts › Alt+E.
  2. *Check*: **Masters and balances** or **Masters only** (lists now, amounts at go-live), the start date, the branch, a
     warehouse for each godown (*+ New* opens on top), a small trial balance, and the rows of each part.
  3. *Done*: what was added, with links to the Trial Balance, Customer Balances and stock.

  The file may be UTF-16 or UTF-8. What comes across:
  - ledgers under **Sundry Debtors** and **Sundry Creditors** (through any sub-groups) become customers and suppliers
    with contact, TRN, credit period and limit, and each **bill-wise** opening bill as an open invoice or bill. What the
    bills do not cover comes in as *On account*, or as an advance;
  - every other ledger goes into the chart of accounts under the matching Tally group, with the company's own sub-groups
    (server), and its balance into the opening trial balance; *Profit & Loss A/c* goes to Retained Earnings and *Cash* to
    Petty Cash. A foreign currency balance is taken in the base currency;
  - stock items become items (unit, stock group and category, standard cost and price, HSN, batch-wise), with their
    alternate or compound units as packs (server) and their opening stock by godown and batch with expiry.
  A difference in Tally's own figures stays in Opening Balance Equity and is explained under the table. *Try the sample
  Tally file* loads a small export (Desert Rose Electricals LLC); *Download the sample* saves it.
  Not brought across: vouchers (start posting here from the start date; past sales can come in as history), stock below
  zero, cost centres and Tally user-defined fields.

## Multi-company (multi-tenant SaaS)

PROfixs runs many companies (tenants) on one platform, like organizations in Zoho Books. **Each company has
completely separate books**: its own chart of accounts, ledgers and journals, stock and warehouses, customers and
suppliers, document numbering, currency, fiscal year and lock date, users and roles, saved views, menu and
branding. Nothing is shared, and no report ever mixes two companies.

- **Start screen:** a *Multi-company* panel promotes it. The **Company** box at the top right picks which company
  to sign in to; **New company** signs one up; **Admin** opens the platform console.
- **Sign-up** (four steps): company name and workspace address (`?org=blue-dune`), industries and country, plan
  (Starter AED 149, Business AED 449, Enterprise AED 1,290 a month, illustrative) with an optional 14-day free
  trial, owner name and email, brand colour, and **sample data** or **empty books** (standard chart of accounts,
  one branch and warehouse, the owner as the only user). The new company opens signed in as its Owner.
- **Company switcher:** the company button next to your name in the top bar lists your companies with plan and
  status, and links to *Create a new company*, *Organization & plan* and the *Admin console*.
- **Each company has its own address:** `https://bibin9.github.io/TradeERP/?org=gulf-build` opens Gulf Build
  Contracting's sign-in. The address bar always shows the open company.
- **Settings › Organization & Plan:** the workspace address, plan and price, trial days left, users used of the
  plan's limit, owner, and a *Separate books* panel listing what belongs to this company only (accounts,
  currency and fiscal year, items and warehouses, parties, documents and numbering, users and roles).
- **Plan limits:** Starter allows 5 active users and Business 50; *Add user* stops with a clear message at the limit.
- **Admin console** (`#/admin`): every company with plan, status, owner, users, items, documents and storage used;
  KPIs for companies, paying, on trial, suspended, total users and monthly revenue. Click a company to change its
  plan, extend a trial or convert it to paid, **suspend** or reactivate it, **export its books** as JSON, reset its
  books, or delete it (type its address to confirm). A suspended company, or one whose trial has ended, shows a
  notice instead of the sign-in screen; its books are kept.
- **Sample companies:** Marwa Coast Trading (Business, active, the demo company), Al Noor Home Retail (Starter,
  on trial), Gulf Build Contracting (Enterprise) and Desert Bloom Services (Starter, Saudi Arabia, suspended).
  A sample company's books are made the first time it is opened.

**Two-minute multi-company demo:** on the start screen click **New company**, type *Blue Dune Trading*, pick
Starter, type an owner, choose **Empty books** and **Create company**. Show Settings › Organization & Plan: 0 items,
0 customers, 55 accounts. Use the company button to switch to Marwa Coast Trading: its LED-12 story and all its
numbers are untouched. Open **Admin console**, suspend Al Noor Home Retail, open `?org=al-noor-retail` to show the
suspended notice, then reactivate it.

How it is built: `src/lib/tenants.ts` holds the tenant registry, plan prices and limits, sign-up and the storage
scoping. Every key a company writes is prefixed `t.<tenantId>.` (Marwa Coast keeps its original keys, so data
saved before this change is kept), and each company's app state is mounted fresh, so nothing in memory carries
over on a switch. Books are stored compressed so several companies fit in one browser. Screens are in
`src/components/Tenancy.tsx`. Tests: `tests/tenants.test.ts` and `e2e/tenants.spec.ts`.

## UAE e-invoicing (Peppol PINT AE) with a demo ASP

**Finance › E-Invoicing** (also under **Reports › All Reports › Accounts**). In the UAE every tax invoice and credit
note goes to an Accredited Service Provider (ASP). The ASP checks it against PINT AE, delivers it to the buyer over
Peppol and reports the tax data to the FTA (the five-corner model). Each company connects its own ASP, so the
multi-company setup works without changes. The screen appears only for companies on the UAE country pack.

Demo (sample data, Marwa Coast Trading is connected to the **PROfixs Demo ASP sandbox**, live for 3 weeks):

1. **Sent:** about two dozen invoices already reported to the FTA, each with its acknowledgement. Some went to a customer who
   is not on Peppol yet (Palm Grove), so the screen says to send a PDF copy as well.
2. Click **Send all waiting (2)**. The status moves from **With the ASP** to **Delivered** to **Reported to FTA** in
   a few seconds, as the ASP's status updates arrive.
3. **Rejected (1):** open the Al Majaz invoice. The ASP refused it because the customer's TRN had a typo (BT-48). The
   TRN has since been corrected, so click **Send again**.
4. Open any document and click **View PINT AE XML** (or **Download XML**).
5. **Received:** supplier e-invoices that came in over Peppol. Click **Check for new e-invoices**, choose the expense
   account and click **Book as purchase bill**. The supplier is matched by TRN. One sample supplier is not in the
   supplier list yet, so it shows how that is handled.
6. **Customer readiness:** each customer's TRN, emirate and Peppol id (0235 followed by the first 10 digits of the
   TRN), and whether they are on Peppol yet.
7. **Connection:** choose the ASP, API key, trade licence, emirate, go-live date and automatic sending. Only the
   demo sandbox connects from the browser. Wafeq, Flick, Complyance and ClearTax are listed for production, where
   the API key stays on the server.
8. **API log:** every request and response between PROfixs and the ASP.

Every invoice and credit note also shows its e-invoice status, steps and XML in its own panel.

How it is built: `src/lib/einvoice.ts` builds the invoice data (seller and buyer Peppol ids, emirate, transaction
type flags, export and not-on-Peppol endpoints 0235:9900000099 and 0235:9900000098, UN/ECE unit codes, VAT
category S or Z) and the PINT AE UBL XML. It checks the mandatory fields (TRNs, trade licence, emirates, lines,
totals), and runs the ASP adapter: send, status updates (delivered, then reported with an FTA acknowledgement),
inbox, booking and rejection. The demo adapter answers in the browser with a Wafeq-style JSON API. A production
adapter makes the same calls from the server and takes status changes from the ASP's signed webhooks. Screen:
`src/pages/EInvoicing.tsx`. Tests: `tests/einvoice.test.ts` and `e2e/einvoice.spec.ts`.

## WhatsApp for customers (manual or Meta Cloud API)

**Settings › WhatsApp.** Invoices, sent quotations, statements of account and payment reminders go to customers on
WhatsApp from a popup on their own screen. Two ways to connect:

- **Manual (your own WhatsApp):** no Meta account. Enter the business number and choose the WhatsApp app or WhatsApp
  Web. The **WhatsApp** button fills in the message (the wording can be changed) and opens WhatsApp on a click-to-chat
  link (`wa.me` or `web.whatsapp.com/send`); press Send there. PROfixs logs it as *Opened in WhatsApp*.
- **Meta WhatsApp Cloud API:** phone number ID, WhatsApp Business Account ID and a permanent system-user token from
  Meta. Messages go straight from PROfixs as Meta-approved templates (`POST /v25.0/{phone-number-id}/messages`), with the
  PDF attached as the template header, and Meta's status webhooks turn them *Sent*, *Delivered* and *Read* (or
  *Failed* with Meta's error code). The demo sandbox (token starting `EAAdemo`, or **Fill in the demo sandbox details**)
  answers in the browser; a live token is refused in the browser because in production it stays on the PROfixs server.

Demo (sample data: Marwa Coast is connected to the Cloud API sandbox):

1. **Settings › WhatsApp › Messages:** recent invoices sent and read, and one that **failed** because the number is not on
   WhatsApp (error 131026).
2. Open an invoice to **Gulf Spark Contracting** and click **WhatsApp**. The popup has the customer's WhatsApp mobile,
   the *Tax invoice* template (English or Arabic) and the PDF. Click **Send on WhatsApp**: it turns Delivered, then Read.
   The invoice history shows *Sent on WhatsApp*.
3. Open an invoice to **Mussafah Industrial**: the customer has not agreed to WhatsApp messages yet, so Send stays off
   until the opt-in box is ticked (Meta's rule). A landline (04…, 02…) is refused because it has no WhatsApp.
4. A quotation shows **WhatsApp** once it is *Sent* to the customer (not while in draft or awaiting approval, and not
   after it is accepted). **Finance › Statements of Account** has **WhatsApp** beside Email for customers.
5. **Finance › Payment Reminders:** Prepare, choose WhatsApp, then **Send on WhatsApp and record** sends the reminder
   template for that step (friendly, firm or final) and records the reminder in one go. The old **Open in WhatsApp**
   link and **Record as sent** still work.
6. **Templates:** eight built in (invoice in English and Arabic, quotation, statement, the three reminder steps, test).
   **New template** with `{{1}}`, `{{2}}` places; with the Cloud API it goes to Meta for review and turns Approved.
7. **Customer numbers:** each customer's WhatsApp mobile and whether they agreed to messages, with the date and who
   recorded it. **Connection** has **Send test** and **Disconnect** (the log is kept). **API log** shows every Graph API
   call and webhook.

Who can send: anyone who can open the document (Sales for invoices and quotations, Finance for statements and
reminders). Only an Owner (Settings) can connect WhatsApp, change templates or customers' numbers.

How it is built: `src/lib/whatsapp.ts` (numbers, templates, connection, sending, sandbox status updates, seed),
`src/components/WhatsApp.tsx` (the WhatsApp button and send popup), `src/pages/WhatsApp.tsx` (Settings › WhatsApp).
Tests: `tests/whatsapp.test.ts` and `e2e/whatsapp.spec.ts`. Production needs the token and the send call on the server,
Meta's webhook (signed with the app secret) for statuses, the PDF uploaded to a link Meta can fetch, and Meta's
per-message charges passed on in the plan.

## Smart alerts and AI Ask (server mode)

**Reports › PROfixs Assist** and **Settings › Smart Alerts & AI Ask.** Two phases, both on the server only.

**Phase 1: Smart alerts (free, no AI, no tokens).** Rule-based checks of the books, run each time PROfixs Assist opens and
every five minutes for the Alerts bell. Each user sees only the alerts for their role and their branches:

| Alert | Who sees it | What it checks (default limits) |
|---|---|---|
| Overdue invoices | Finance or Sales | Customer invoices past their due date, oldest first |
| Late payers | Finance or Sales | Customers with an open invoice over 30 days late, or 3 or more overdue invoices |
| Bills due soon | Finance | Supplier bills due in the next 7 days or overdue |
| Short stock | Inventory | Items below their reorder level, per warehouse |
| Slow stock | Inventory | Stock with no sale or issue in 90 days (value shown only to Finance or users who may export stock) |
| Unusual expenses | Finance | An expense account spent this month more than 50% above its monthly average of the last three months (and at least AED 1,000 this month) |
| Low margin | Finance | Invoices in the last 30 days with a gross margin below 10% |
| Cash outlook | Finance | Bank balance plus receivables due minus payables due over the next 30 days |

Each card shows the count, the amount and the first eight lines. A line opens the invoice, bill, item, customer or account
in a side panel; **Open the report** goes to the full report and shows only when the user can open that report. The
Alerts bell adds one line for late payers, slow stock, unusual expenses, low margin and the cash outlook (overdue
invoices, overdue bills and low stock were already listed there) and clicking it scrolls to that card. An administrator
switches each alert on or off and changes its limits under **Settings › Smart Alerts & AI Ask**; the change is audited.

**Phase 2: AI Ask (paid add-on, off by default).** On PROfixs Assist, a plain question such as *Sales last month by
customer* gets a short answer, a chart and the table it came from, with a link to the report. Claude (model
`claude-opus-5-5` by default; Sonnet 5.5 or Haiku 5.5 can be chosen) only calls read-only tools that run the existing
reports with the asking user's own session, so a role or branch that cannot open a report gets "not allowed" from AI Ask
too. The figures in the table and chart come from the reports, not from the model's text. Nothing is ever posted or
changed.

- The administrator pastes the company's Anthropic API key; it is stored encrypted (AES-256-GCM with
  `PROFIX_SECRET_KEY`), never sent back to the browser, and the audit log shows only its last four characters.
- Each company has a monthly token limit (300,000 by default). Every question is logged with its tokens (append-only);
  when the limit is used up, questions stop until next month or until the limit is raised. **AI usage this month** shows
  the meter, usage by user and the latest questions. Users see their own usage only.
- Without a key or with AI Ask switched off, PROfixs Assist keeps its existing built-in answers, and an administrator
  sees a link to switch AI Ask on.

API: `GET /api/smart-alerts`, `GET|PUT /api/settings/alerts`, `GET /api/ai/status`, `GET|PUT /api/settings/ai`,
`GET /api/ai/usage`, `POST /api/ai/ask`. Code: `server/src/alerts.ts`, `server/src/ask.ts`, `server/src/routes/assist.ts`,
migration `129_smart_alerts_ai_ask.sql`; screens `src/components/SmartAlerts.tsx`, `src/components/AskAnswer.tsx`,
`src/pages/AssistSettings.tsx`. Tests: `server/tests/smart-alerts-ask.test.ts` (a mock of the Anthropic API, no real
tokens) and `e2e-server/zzzzzzzzzzzzzzzzzzzzzzzzzzzzz-smart-alerts-ask.spec.ts`.

## AI demo script (5 minutes)

Look for the purple **AI** badge: it marks every screen, section and button that uses PROfixs' AI.

1. **Home (Reports › Company Insights):** the *AI highlights* strip lists the AI features for this company's
   industries. Each card jumps to the feature.
2. **Read a document:** *Freight invoice (photo)* → the supplier is matched by TRN, the amounts are checked, and the
   account is guessed → *Book the bill*. Try *Emirates ID* → the ID check digit is verified → *Add the employee*.
3. **Tell it what to do:** "Create a quote for Corniche with last month's prices" → *Create the draft quotation*.
   "Reorder low stock from Brightway" → draft purchase orders.
4. **Bank matching (Finance › Bank & Cash):** *Accept sure matches*, then *Record and match* the customer transfer
   and the bank charge; the reconciliation difference reaches zero.
5. **Cash flow, next 13 weeks:** click the lowest week to see what drives it.
6. **Drawing take-off (contracting):** Estimates → new estimate → *Use the sample villa drawing* → *Add 7 lines to
   the BOQ*.

The demo checklist (top right) has this as its first script, *AI highlights*, and the product tour has an AI step.

## Sample barcodes

| Barcode | SKU |
| --- | --- |
| **100002** | LED-12 LED Panel 12W (demo item) |
| 100003 | LED-18 LED Panel 18W |
| 200010 | CBL-25 Copper Cable 2.5mm² (100m roll) |
| 300011 | SKT-13A Switched Socket 13A |

Type a barcode into global search or any "Scan" box and press Enter. A keyboard-style scanner
(fast digits + Enter) also works anywhere on the page outside a text field and opens the item.

## What is in the prototype

- **Sign-in, tour and brand:** a PROfixs logo, a branded sign-in screen with one card per
  demo user (no password, demo only) and a guided tour on first sign-in. Sign out from the
  avatar menu.
- **Arabic and right to left:** the language button (ع) switches menus, page titles, KPIs,
  table headings, buttons and the sign-in screen to Arabic, with the layout mirrored. Document
  data (names, item descriptions) stays as entered. Charts keep left-to-right axes.
- **Motion:** page transitions, KPI figures that count up and charts that draw in. All of it is
  switched off when the operating system asks for reduced motion.
- **Illustrations:** custom drawings for the sign-in screen, empty lists, no-access pages,
  search with no results and an empty alert list.
- **Density and smarter tables:** a Comfortable / Compact switch on tables (also in the avatar
  menu) applies everywhere. List rows show quick actions on hover (Open, and for items
  Transfer and Purchase order) and the first column stays put when a wide table scrolls.
  Items › List price and Reorder level can be edited in place (double-click or the pencil;
  Enter saves, Escape cancels).
- **Phone and tablet:** below 760 px wide the menu becomes a slide-out sheet and a bottom bar
  gives Home, Stock, Scan, Transfers and Menu. This layout is lighter than the desktop one.
- **HR & Payroll (UAE-style, demo scope):** employee master (department, designation, branch,
  joining date, basic and allowances, bank IBAN); visa, Emirates ID and passport expiry alerts
  (also in the bell and Insights); monthly attendance with unpaid absence and overtime editable
  in place; leave requests and approvals with a 30-day annual balance; a monthly payroll run
  (prepared by HR, approved and paid by Finance) with proration for new joiners, unpaid absence,
  overtime at 1.25×, salary advance recovery and gratuity accrual; a WPS-style SIF file (EDR and
  SCR lines); payslips; and an end-of-service gratuity estimate per employee. Approving a run
  posts the payroll journal to Finance; paying it records the WPS bank transfer.
- **Detailed accounts (demo scope):** a 28-account chart of accounts; a double-entry ledger built
  from every document (goods receipts, deliveries, invoices, bills, receipts, supplier payments,
  payroll, manual journals); journal entries with a balanced manual journal form; general
  ledger per account; trial balance; profit and loss and balance sheet for a chosen period;
  purchase bills (from a received PO or as an expense) with supplier payments allocated to the
  oldest bills first; customer receipts to bank or cash; bank and cash accounts with a simple
  statement reconciliation; and a 5% VAT summary laid out like the VAT 201 return, by emirate.
  Finance dashboards and Insights now read payables and cash from these books.

- **Company Insights (Owner):** one page with the overall picture for the last 30 days, 90 days
  or year to date, each compared with the period before: sales, gross margin, receivables,
  payables, inventory value and low stock, a monthly sales and gross-profit chart, pipeline and
  inventory health, and branch performance. Plain-language **highlights** and **risks** are
  generated from the figures (for example sales trend, top category and branch, overdue
  receivables, low stock, late deals, overdue POs, slow stock, payables due). Every number and
  every sentence opens the report behind it.
- **Role dashboards:** Reports › Dashboard shows a different default set for each role and
  changes as soon as you switch user. Owner and Warehouse Supervisor get operations (stock,
  transfers, low stock, POs to receive, orders to deliver); Finance Manager gets sales, margin,
  overdue receivables, payables due and receivables aging; Sales gets pipeline, weighted
  forecast, won deals, sales and follow-ups. Widgets a role cannot see are left out.
- **CRM sales pipeline:** board with Lead, Qualified, Proposal, Negotiation, Won and Lost, AED
  totals per stage, drag-and-drop (or arrow buttons), owner filter and search. A won deal
  converts into a confirmed sales order once; it then follows the normal delivery and invoice
  flow.
- **Two menu layouts:** a top menu with dropdown groups (the default) or a left sidebar. Switch any time from
  the top-bar layout button or the user menu. In Settings › Navigation you can reorder, hide
  and show modules, rename groups, add groups and choose which modules sit in each dropdown.
  Restore defaults resets both layouts.
- **Theme and brand colour:** Settings › Company Profile offers five themes (Navy & Teal,
  Midnight & Gold, Graphite & Blue, Forest & Sand, Plum & Rose) or the company's own brand
  colour. Menus, buttons, highlights and charts change at once for every user. A brand colour
  that is too light for white text is darkened slightly to keep it readable.
- **Document pages:** transfers, purchase orders, sales orders and invoices open as a full
  document page with a status stepper (for example Draft, Dispatched, Received), a side panel
  with the party, dates, branch and totals, and Previous / Next buttons to move through the
  list you came from without closing the panel.
- **Item page:** a header card with average cost, list price, margin, reorder level and flags;
  stock by location with bars for available and reserved against the reorder level; and tabs
  for recent movements, sales and purchases.
- **Enquiries and quotations:** Sales › Enquiries records customer requests (phone, email, WhatsApp,
  walk-in, website, tender). **Prepare quotation** turns an open enquiry into a quotation with the same
  lines; **Accept and create sales order** converts a quotation into a sales order (duplicates and expired
  quotations are blocked), or mark it declined. Enquiries can be closed as lost with a reason.
- **Sales funnel:** a funnel-shaped chart on Company Insights and the Sales dashboard follows the
  enquiries received in the period to quotation, order, invoice and payment, with AED values and the
  conversion at each step. Every stage opens its list. Counter sales without an enquiry are not included.
- **Buying:** a branch raises a **material request**; once a manager approves it, **Transfer what's spare**
  raises draft transfers from warehouses holding stock above their reorder level, and **Request quotes for
  the rest** sends an RFQ. **Supplier Quotes** compares prices and lead times side by side, marks the lowest,
  and awarding a supplier that is not the lowest needs a reason. The award raises the PO at the quoted prices
  (with the usual PO approval limit). Export to Excel (CSV), email or print.
- **Purchase returns:** **Return goods** on a PO sends stock back at purchase cost with a debit note. Before
  billing it comes off the next bill; after billing it is set off against the bill (Dr AP, Cr Inventory and VAT input).
- **Three-way match:** enter the supplier's own invoice total on a bill. If it differs from PO price ×
  received quantity, the bill is held and cannot be paid until Owner or Finance releases it with a note.
- **Industries:** Settings › Company Profile. Tick one or more of Trading, Retail, Services, Manufacturing and
  Contracting; screens none of them use are hidden for everyone (Services alone hides the stock screens).
  Single screens can be switched back on under *Fine-tune*.
- **Selling depth:** **price lists** (Sales › Price Lists: Standard, Wholesale, Contractor, or your own made by
  adjusting another list by a percentage; edit any price in the grid, margin shown beside it) assigned per customer,
  so quotations and orders start at the customer's price and discount approvals are measured against it.
  **Credit limits** on customers: an order that takes a customer over their limit (owed plus on order, VAT included)
  waits on credit hold for the Owner or Finance Manager. **Partial delivery:** deliver part of an order now and the
  rest later; each delivery has its own delivery note and tax invoice. **Sales returns:** Return goods on an invoice
  puts stock back at the cost it left at and issues a credit note that reverses revenue and output VAT (also in the
  VAT 201 boxes by emirate and in gross margin). A paid invoice that goes into credit can be refunded.
  **Printable documents:** tax invoice (bilingual title, both TRNs, VAT per line), proforma invoice, credit note and
  delivery note, through the browser's print dialog, which also saves as PDF.
- **UAE finance:** **post-dated cheques** (Finance › Post-Dated Cheques): receive a customer's cheque dated in
  the future and it settles their invoices at once (held in *Post-Dated Cheques Received* and still counted against
  their credit limit); deposit it on its date, then mark it cleared or returned unpaid (the invoices reopen and a bank
  charge can be booked). Cheques issued to suppliers work the same way and can be cancelled. **VAT 201:** every box of
  the FTA return, standard-rated sales by emirate, **zero-rated exports** (an Oman customer in the sample data),
  **reverse charge** on imports from the overseas supplier in Shenzhen (boxes 6 and 10), credit and debit notes.
  *Mark as filed* moves the VAT to *VAT Due to FTA* and **locks the period** so nothing can be dated inside it;
  pay it from the bank. **FTA audit file** downloads the FAF layout (company, purchase, supply and ledger listings).
  **Corporate tax:** 0% up to AED 375,000 of taxable income and 9% above, with entertainment add-back, fines, exempt
  income, losses brought forward, small business relief and a provision posted to the ledger. **Statements of
  account** for customers and suppliers with running balance, ageing and post-dated cheques, printed in English and
  Arabic or opened as an email. **Opening balances:** for a company moving from another system, enter account
  balances and every open customer invoice and supplier bill (or paste them from a spreadsheet) on the go-live date;
  any difference goes to Opening Balance Equity. **Prints:** tax invoices and credit notes carry Arabic labels and a
  QR code with seller, TRN, date, total and VAT.
- **Stock depth:** **stock entries** (Inventory › Stock Entries): material issue for goods used on a job or put on
  display (cost goes to the account you choose) and material receipt for goods that arrive without an order.
  **Stock count:** pick a warehouse, enter or scan what is on the shelves (blind count optional), and every difference
  posts in one go to Stock Adjustments. **Batches & expiry:** batch-tracked items (cables, and a sealant with a
  12-month shelf life) get a lot on every receipt; deliveries and transfers take the lot that expires first and skip
  expired lots, and the screen warns about lots expiring within 60 days. **Serial numbers:** every distribution board
  has its own serial; look one up to see where it is, which customer it went to and whether it is under warranty.
  **Landed costs** (Procurement › Landed Costs): freight, customs duty and clearing on an import receipt are spread by
  value or quantity into the cost of the goods, and booked as a bill from the forwarder. **Units:** order LED panels
  by the BOX of 10 or sockets by the BOX of 20; lines convert to pieces. **Valuation:** moving average or FIFO, set in
  Company Profile; the books follow.
- **Set up on the sign-in screen:** before signing in, tick what the company does (Trading, Retail, Services,
  Manufacturing, Contracting) and pick an edition. **Starter** (1 to 5 users) has no approval steps and leaves out
  supplier quote comparison, the pipeline, payroll, attendance, gratuity and the audit log; **Business** has everything;
  **Enterprise** is where multi-company, workflows and the API will go. Change it later in Settings › Company Profile.
- **Financial control (Finance and HR):** ideas from ERPNext's accounting dimensions, budgets, asset and expense claim
  modules, written from scratch.
  - *Cost centres:* every branch is a cost centre and the rest falls to Head Office. Sales, purchases, stock, payroll
    (split by where each employee works) and journals are tagged automatically; a manual journal can name one.
    Finance › P&L by Cost Centre shows income, costs and profit side by side, with CSV export.
  - *Budget vs Actual:* a yearly figure per account and cost centre, spread evenly over the year. Spend more than 5%
    above its share to date is flagged; budgets are edited in the table. Sales has a target too.
  - *Fixed assets:* register with cost, salvage and useful life; Post depreciation books one month straight-line for
    every asset that owes it (Dr 6950, Cr 1590, by cost centre); disposal books proceeds and the gain (4200) or
    loss (6960) against book value.
  - *Expense claims (HR):* staff claim taxis, parking and small purchases; approval books the cost to the employee's
    branch and recovers 5% VAT on tax invoices, crediting 2310 Expense Claims Payable; Reimburse pays it from bank
    or petty cash.
  - *Period close:* a checklist (bank reconciled, VAT returns filed, receipts billed, depreciation posted, claims
    decided, no draft transfers) and Close the books through a date. Nothing can then be dated on or before it,
    including bills, receipts, payments and journals, until Finance reopens with a reason kept in the audit log.
  - *Multi-currency:* Finance › Currencies & Rates keeps AED rates by date for USD, EUR, GBP, CNY, INR, SAR and OMR
    (dollar-pegged ones flagged). A customer or supplier can have a billing currency; its invoices and bills keep the
    rate of their own date and show the amount in that currency (also on the printed tax invoice). Pay in CNY or
    Receive in OMR on the document clears it at its own rate and books the realised difference to 4300. Exchange
    Revaluation restates open foreign balances at a date to 4310 and reverses it the next day. Seeded: the Shenzhen
    supplier bills in yuan, the Muscat customer is billed in rials.
  - *Cash flow:* direct method from every bank and cash movement, grouped into operating, investing and financing by
    the account on the other side; transfers between own accounts are left out.
- **UAE workforce pack (HR, UAE country pack):** reuses the White & Bright ERP settlement and WPS rules.
  *Final settlement* (HR › End of Service): gratuity on basic pay by calendar-anniversary service with unpaid
  leave taken off (the same for resignation and termination under the 2021 law; forfeited on dismissal under
  Article 44), salary for days worked, leave encashment on basic, notice of 30 to 90 days with pay in lieu when the
  employer cuts it short or a recovery when the employee does, air ticket, advance and other deductions. Posting
  books gratuity against the end-of-service provision and the rest through salaries, marks the employee as left,
  and Finance pays it from the bank. *Payroll cards* (HR › Payroll): staff without a bank account are paid to a
  prepaid card through a WPS agent; the card account and the agent's routing code go into the same SIF file.
  *Mission visas* (HR › Visas & Documents): 90-day project permits tied to the project, renewable once, with
  days-left warnings.
- **PROfixs Assist, AI that does the work (Reports › PROfixs Assist):** runs offline on the demo data; in production the
  same steps send scans and questions to Claude.
  *Read a document:* a supplier tax invoice, a supplier delivery note (stock industries) or an Emirates ID becomes a
  draft: supplier by TRN then name, invoice number, date, net, VAT and total with sum and 5% checks, duplicate-bill
  warning, expense account from the wording or the PO; delivery lines matched to the open PO with over-delivery
  warnings; Emirates ID number checked by its check digit and birth year, expiry and duplicate-employee warnings.
  Amber fields need a look; nothing posts until you book the bill, receive the goods or add the employee. Scans and
  photos can be uploaded; the offline demo reads text (samples, pasted or a text file).
  *Commands that act:* "create a quote for Corniche with last month's prices" builds a draft quotation from what that
  customer bought last month at the prices paid; "reorder low stock (from Brightway)" raises purchase orders per
  supplier from the demand forecast at the last prices paid. Both create drafts for review.
  *Bank matching (Finance › Bank & Cash, with the reconciliation):* import the bank statement as CSV (date,
  description, amount or debit/credit; duplicates skipped). Each statement line is paired with a book entry by amount,
  date and narrative words, with a confidence; lines missing from the books get a proposed entry (record the customer
  transfer against the invoice it quotes, or book the bank charge to 6600). Accept one at a time or all sure matches
  (90% and up) in one click; each acceptance ticks the entry as cleared, so the difference falls to zero as the
  statement is matched. PROfixs Assist links to it.
  *Cash flow, 13 weeks:* opening bank and cash, customer invoices moved by how late each customer pays, cheques in hand
  and issued on their dates, supplier bills when due, salaries on the 28th and the VAT return; lowest point flagged,
  each week opens to its items.
  *Drawing take-off (contracting, in Estimates):* load an MEP plan as DXF; symbol blocks are counted by name (lights,
  sockets, switches, DBs, smoke detectors) and cable, conduit and pipe runs measured by layer, then added as BOQ lines
  with the stock item, material and labour. A sample villa electrical layout is included.
- **Point of sale (retail companies):** ideas from ERPNext's POS Profile and POS Opening/Closing; Sales › Point of
  Sale. A till belongs to a store warehouse. Open a shift with the float counted in the drawer, then scan a barcode or
  tap a tile, change quantities and give line discounts (up to 15% at the till; more needs a manager on a sales
  order). Take cash, card (with the approval code) or both; change is worked out. Each sale is a sales order, delivery
  and tax invoice to the walk-in customer, so stock, VAT and the ledger move at once; cash goes to 1130 Shop Till Cash,
  card to the bank. Closing counts the drawer against float plus cash sales, banks the takings and books any difference
  to 6610 Cash Over / Short (over AED 50 needs a note). Closed shifts list as Z reports; a printable receipt is offered
  after each sale.
- **Item variants (trading and retail):** Inventory › Item Variants. A template item (not stocked or sold) has up to two
  attributes, such as wattage and colour temperature or size and colour, each value with an optional price surcharge.
  Every combination becomes its own item with SKU, barcode, cost (keeping the template margin), price and stock;
  orders and the till refuse the template. Stock shows as a grid; repricing the base keeps each surcharge. Seeded: the
  LED Slim Panel in 3 wattages × 3 colour temperatures, stocked at the Al Quoz showroom.
- **Quality and supplier performance (trading, manufacturing, contracting; Business and Enterprise):** ideas from
  ERPNext's Quality Inspection, Non Conformance and Supplier Scorecard. *Quality Inspections* (Inventory): templates
  by item category with measured ranges and pass/fail checks; recent goods receipts wait for inspection; the sample
  size follows the lot size; a failed check needs rejected units, and rejects open a non-conformance report (NCR)
  with severity and a due date. The decision is return to supplier (raises the purchase return and debit note),
  scrap (writes the stock off to 5100), rework or use as is, with root cause and corrective action; closing needs a
  note on how the fix was checked. *Supplier Scorecards* (Procurement): each supplier out of 100 from on-time
  receipts (40), inspection pass rate (30), quantity filled (20) and price against standard cost (10), graded A to D;
  the grade also shows on supplier quote comparisons.
- **Payment reminders (Finance › Payment Reminders, every edition):** ideas from ERPNext and Business Central dunning.
  Overdue invoices are chased in three steps: a friendly reminder (from 1 day late), a firm reminder (from 30 days, or
  after a friendly one went unanswered) and a final notice (from 60 days, or after a firm one). Each step waits 7 days
  after the last. The letter lists every overdue invoice; send it by email, WhatsApp or a printed letter, then record
  it. The AI late-payment risk sorts who to chase first. A final notice can put the account **on stop**: new sales
  orders go on credit hold for Finance (Starter, which has no approvals, refuses them) until the stop is lifted.
  Once the reminded invoices are paid, the steps start again. Seeded: one customer due a final notice, one waiting a
  week after a friendly reminder.
- **Sales commissions (Sales › Sales Commissions, Business and Enterprise):** ideas from ERPNext's Sales Person and
  commission rate. Each salesperson has a plan: a rate on money collected (VAT taken out) up to a monthly target and a
  higher rate above it. Who earns it: the owner of the quotation the order came from, otherwise the customer's
  salesperson (set on the customer). Till sales and group companies earn none, and unpaid invoices earn nothing until
  paid. Approving a month (COM-0001) sends it to the first payroll month not yet approved; the payroll run shows a
  Commission column, the payslip a Sales commission line, the WPS file includes it in variable pay, and the journal
  books it to 6420 Sales Commissions by branch.
- **Pick lists (Inventory › Pick Lists; trading, retail, manufacturing; Business and Enterprise):** ideas from ERPNext's
  Pick List. Tick the orders going out from a warehouse and create one pick list: the same item from different orders
  is merged, lines are in shelf order (aisle-rack-level, worked out from the item's category unless the item has its
  own) and the batch that expires first is suggested. Stock is shared out oldest order first; what is not in stock
  shows as short. Print the pick sheet, type what was really picked (a short pick comes off the latest order first),
  then **Deliver and invoice** posts a delivery note and tax invoice for each order. Orders on credit hold or waiting
  in an approval workflow are left off until approved, and an order cannot be on two open pick lists.
- **Subcontracting (Manufacturing › Subcontracting; manufacturing companies, Business and Enterprise):** ideas from
  ERPNext's Subcontracting Order and Receipt. Order an item from an outside workshop using its bill of materials and
  their charge per unit; **Send materials** moves the components to a warehouse named after the subcontractor (still
  our stock and value, never shown as low stock); **Receive finished goods** (part receipts allowed) uses up the
  components there and brings the finished goods in at material cost plus their charge (Dr Inventory, Cr Inventory
  for materials, Cr goods received not invoiced for the service); **Book their bill** bills only the work and clears
  it. Seeded: Al Noor Panel Wiring Workshop with an order for 4 wired distribution boards waiting to be sent.
- **CRM contacts and campaigns (CRM › Contacts, every edition; CRM › Campaigns, Business and Enterprise):** ideas from
  ERPNext's Contact and Campaign. *Contacts*: several people per customer or supplier with job title, email, mobile, a
  main contact (which updates the company record), marketing consent, "Log a call" with the last contact date, and
  tiles for customers with no contact and contacts not spoken to in 60 days. *Campaigns*: exhibition, email, WhatsApp,
  social or event, with dates, budget, spend and an audience by customer stage and city (opted-in contacts only).
  Email and WhatsApp campaigns are sent once while running (nothing leaves the browser in the demo). Enquiries carry
  **From campaign**; each campaign shows reached, enquiries, quotations, orders, value won, return on spend and cost
  per enquiry. Seeded: an expo stand (completed), a year-end email offer (running) and a WhatsApp broadcast (planned).
- **Recruitment and appraisals (HR › Recruitment, HR › Appraisals; Business and Enterprise):** ideas from ERPNext's
  Job Opening, Job Applicant, Job Offer and Appraisal. *Recruitment*: job openings with positions, a monthly pay range,
  years of experience and skills; applicants on a board from Applied to Screening, Interview, Offer, Hired or Rejected,
  each with an **AI match** score (skills, experience, expected pay) and its reasons. Steps go in order: shortlist,
  book and score the interview, offer within the range, then **Offer accepted: hire** adds them to Employees with the
  offered pay, paid from their joining date. When every position is filled the opening shows Filled and the others are
  closed off. *Appraisals* (under More): a yearly cycle, weighted goals per person (weights must total 100%), a self
  review, a manager review with comments, a rating band and a suggested pay rise (8%, 5%, 3% or none) applied once to
  basic salary. Seeded: a Sales Executive and a Storekeeper opening with six applicants, and this year's review cycle
  with three reviews complete, two waiting for the manager and three waiting for a self review.
- **Supplier advances and payment instalments (Procurement › Supplier Advances, Finance › Payment Terms; Business and
  Enterprise):** ideas from ERPNext's Advance Payment and Payment Terms Template, common in contracting. *Supplier
  advances*: pay a supplier or subcontractor up front against a PO or project (Dr Advances to Suppliers 1280, Cr bank),
  capped at the PO value. Each advance carries a recovery %, and the screen suggests how much to take back from each
  new bill (Dr Payables, Cr 1280) until nothing is left. *Payment terms* (under More): templates that split a bill or
  invoice into instalments by % and days (they must add up to 100%), set as a customer or supplier default so new
  documents pick them up, or applied to one open document. The schedule shows each instalment as Due, Overdue, Part
  paid or Paid, with payments counted against the earliest first. Seeded: Net 30, a contract 40/50/10 retention
  template on one customer invoice, a 50/50 subcontractor template, a subcontractor advance part recovered on one progress bill with the next one waiting,
  and a 30% advance on an open PO.
- **Attendance check-in (HR › Check-in; Business and Enterprise):** ideas from ERPNext's Employee Checkin. Staff check
- **Site muster (HR › Site Muster; Business and Enterprise, contracting and services):** the daily roll call of the crew on each project site, as construction ERPs keep it. Start a muster for a site and date: the crew from the site's last sheet (or the mission workers brought in for it) is filled in, all present. Mark each worker **P**, **H** (half day) or **A**, with overtime on a full day (0 to 8 hours), or click **Fill from punching machine** to mark everyone who punched at the site, with overtime from their hours beyond the shift. A worker moved between two sites can be on both as a half day; two full days are refused. The foreman submits, the site engineer approves: each worker's hours go on the project's timesheet (billable on time-and-materials projects, cost only on fixed price), so labour cost reaches the project. Reopen takes the entries back, unless already invoiced. **Manpower by site** shows man-days, overtime and labour cost per site for the month, and **Update attendance for payroll** writes absences (H counts half) and overtime (a mustered rest day is all overtime) into the attendance payroll reads, merged with check-ins. Sheets for a month whose payroll is approved are locked.
- **Punching machines (HR › Punching Machines, also under Masters › HR):** fingerprint and face attendance devices (ZKTeco, eSSL, Hikvision) at a branch or on a project site, with serial number and IP address. Each person is enrolled under a **device user ID** (by default the number in their employee number; shared IDs are flagged). **Import a punch log**: choose the file downloaded from the device or paste it. The ZKTeco `attlog.dat` layout and CSV or tab-separated exports (a user ID column and a date-time column, or separate date and time; day-first dates, AM/PM) are read. The preview shows each person-day as New, Out time added, Already imported, Skipped (leave, before joining, future date, payroll locked, or already checked in by hand or on the mobile app) or Unknown ID. First punch is in, last punch out; presses within 2 minutes count once; an early-morning punch closes a night shift that started the afternoon before. Importing the same log twice changes nothing. Days from a site device are tagged to that project and can fill its muster; hours already on the timesheet from an approved muster are not added again from the check-in. **Load sample log** makes a demo log for any device. A live link (device push or the vendor SDK) would feed the same import; the prototype reads files.
  in and out from a device, a phone on site or by hand. Each day shows the shift from the roster, late arrival (over 10
  minutes' grace), hours worked (less a one-hour break on long days) and overtime. **Update attendance** writes the
  month's present, absent, leave and late days into Attendance, which payroll uses, and a site day can be added to the
  project timesheet in one click. Seeded: four warehouse and logistics staff this month, one on mobile at a project
  site, with today's check-ins still open.
- **Masters (Masters menu; every edition):** all master data in one menu: items, item variants, units of measure, item categories, price lists,
  customers, suppliers, contacts, employees, departments, chart of accounts, payment terms, currencies, bills of materials, and
  branches and warehouses. Each list still follows its industry, edition and role switches, keeps its usual address and
  is no longer repeated in its module's menu. *All Masters* shows every list with its record count and a New button.
  In documents, the customer, supplier, item, warehouse and account lists end with **+ New …**: a short form opens on
  top of the document, and once saved the new record is selected, with nothing typed on the document lost. **Open**
  next to a chosen customer, supplier or item shows its full record, and Back returns to the document.
- **Units, packs and mixed quantities (Masters › Units of Measure; every edition):** a Units master (PCS, BOX, CTN,
  PKT, DZN, SET, PLT, ROLL, LEN, MTR, KG, LTR, and add your own). Each item keeps stock, cost and FIFO layers in its
  smallest unit, and can have any number of packs, each holding a whole number of stock units, with its own barcode and
  selling price (for example BOX = 24 PCS, CTN = 10 BOX). Items have a default buying unit and selling unit. Document
  lines start in that unit (sales at the pack's price unless the customer has a price list), can switch to any pack,
  or take **Mixed units** such as `2 CTN 3 BOX 5`. Scanning a pack's barcode adds one pack, on documents and at the
  till. Stock by Location (*Show in cartons and boxes*), the item drawer, stock count entry, the valuation report
  (*In packs*) and order lines show quantities as packs. Each line keeps the unit it was entered in, so a finished
  order, quotation, deal, enquiry, transfer or invoice (on screen and printed) shows `3 BOX` or `2 CTN 3 BOX 5 PCS`
  with the stock-unit total underneath. Goods receipts against a purchase order, transfer receipts and stock counts
  also take mixed units, and show what they come to before posting. Unit prices and costs keep four decimals, so a box at 200
  totals exactly 200. Masters also gained *Item Categories* (rename a group across all items) and *Departments* (with
  job titles, headcount and pay). Seeded: LED bulbs bought by the carton and sold by the box, sockets in boxes and
  cartons, and sealant in boxes of 24.
- **PROfixs Assist (Reports › PROfixs Assist):** AI helpers worked out from the company's own records, shown only for the
  industries that use them. *Ask* answers plain questions (who owes us the most, what will run out, sales last month,
  which project is over budget, visas expiring) and links to the screen with the detail. *Demand forecast* (trading,
  retail, distribution, manufacturing): 12 weeks of sales weighted for the trend against stock and reorder level, with
  a suggested order. *Late-payment risk*: a score from how late each customer has paid, how much is overdue and for how
  long. *Project forecast* (contracting, services): earned value, cost to finish and an over-budget flag. *Checks*:
  possible duplicate bills, unusual amounts, weekend and round-sum manual journals (a duplicate freight bill is seeded).
  In Estimates, typing a BOQ description suggests material rates and labour hours from past estimates. It all runs in
  the browser; production can send the same questions to Claude with these figures as context.
- **Estimates & BOQ (Projects › Estimates & BOQ, contracting companies):** follows the White & Bright ERP
  estimation requirements, with ideas from ERPNext's Opportunity, Quotation and Project costing. A bill of quantities
  by section (MEP: electrical, plumbing, HVAC, fire; fit-out; steel fabrication) in m, m², No, Ton, Lot or Point.
  Each line builds its cost from material (stock item or a rate, with wastage), labour hours at the trade's hourly
  rate, plant hours, or a subcontractor's bid; bids are compared with doing it ourselves. Then overheads,
  contingency and markup give the selling rate per line, the price and the margin. Turnkey or free-issue materials.
  Under the company's minimum margin only the owner can approve. Print the commercial proposal, revise with full
  history (the old revision is kept as superseded), mark lost with a reason, or record the award: a fixed-price
  project with the estimate as its budget, one task per section with the estimated hours, and a material request
  for what the material take-off shows is short in stock.
- **Lean menus by industry and edition:** each company sees only the screens its industries use (for example
  manufacturing only for manufacturers, projects for services and contracting, estimation for contracting, shifts
  for retail, manufacturing and services); group companies, the workflow builder and the API are Enterprise. The
  demo company is set up as trading and contracting on the Business edition; tick more on the opening screen.
- **Country packs (Settings › Country & Compliance, and step 3 on the opening screen):** the same product for any
  country. A pack sets the currency, sales tax name and rate, tax number format, corporate tax rule, e-invoicing
  note, wage file, social security and end-of-service rule, and switches off screens that belong to another
  country. UAE is the full pack (VAT 201, Corporate Tax, WPS SIF, gratuity, visas, payroll cards); Saudi Arabia,
  Oman, India and the UK are core packs (VAT / GST rate, currency, end-of-service rule where the law has one), and
  *Other country* starts blank. New documents follow the new rules; issued documents keep their VAT. Service length
  for end of service is counted by calendar anniversary, so a full year is always a full year.
- **API & webhooks (Settings › API & Webhooks):** ideas from ERPNext's REST API (token key:secret) and Webhooks.
  Create a key for an app with per-data read / write permissions; the secret is shown once and only a fingerprint
  is stored; keys can be revoked. *Try the API* answers in the browser with the same rules a server would apply
  (401 wrong or revoked key, 403 missing permission, 404 unknown record): list items with stock, stock by
  warehouse, customers with balance, orders, invoices, suppliers, purchase orders, and *POST* a sales order as a
  web shop would. Webhooks (invoice issued, sales order created, payment received, purchase order raised) to an
  https address, with a delivery log of every matching document since. Nothing leaves the browser in the demo.
  Seeded: a web shop key, a Power BI key, a revoked key and two webhooks. Hidden in the Starter edition.
- **Customer portal (Sales › Customer Portal):** ideas from ERPNext's website portal for customers. Invite a
  customer's buyer by email, then preview exactly what they see on the portal site: what they owe and what is
  overdue, orders with delivery progress, invoices with *Pay* by card (demo: no card is charged; the receipt is
  posted to the bank and matched to the invoice), quotations to accept or decline (accepting creates the sales
  order), a quote request (lands as an enquiry with source *Portal*), support tickets (land as service calls) and
  a statement download. Every portal action is in the audit log as the customer's portal login. Seeded: Palm
  Grove Property Maintenance and Al Majaz Electrical Works have access.
- **Group companies (Finance › Group Companies):** ideas from ERPNext's multi-company setup, Inter Company Invoice
  and consolidated statements. Each legal company has its own TRN and owns branches (Head Office sits with the
  parent); a branch can be moved between companies. *Raise charge* books a sales invoice in one company (income
  4060) and the matching purchase bill in the other (charges 6970), with VAT, through each company's group
  customer / supplier record. The consolidated P&L shows each company, the eliminations and the group total, and
  what each company owes the others. Seeded: the parent (Dubai, Sharjah) and Marwa Coast Electrical Abu Dhabi LLC
  (Abu Dhabi), with monthly shared-services fees and a storage recharge. Hidden in the Starter edition.
- **Custom fields (Settings › Custom Fields):** ideas from ERPNext's Custom Field and Customize Form. Add a field
  (text, number, date, choice list or yes/no) to customers, suppliers, items, employees, sales and purchase orders,
  invoices or projects. Fields can be required and can show as a list column; they appear under *More details* on
  the record and are checked when saved. Seeded: account manager and trade licence expiry on customers, country of
  origin and ESMA certified on items, customer PO number and site contact on sales orders.
- **Workflow builder (Settings › Workflows):** ideas from ERPNext's Workflow (states, transitions, allowed roles).
  Pick the record (sales order, purchase order or expense claim), a minimum amount and a start date, then the
  stages in order with the role that approves each. Only one workflow per record type is active. Until every
  stage is approved, delivery, receiving or claim approval is blocked; a stage can only be approved by its role,
  and a rejection needs a reason and blocks the document. Every decision goes to the history and audit log.
  Seeded: *Large sales orders* (from AED 25,000: Credit check by Finance, then Owner approval), with one order from
  today waiting, and an inactive purchase order workflow. Starter edition hides the workflow builder.
- **Manufacturing module (Operations › Manufacturing):** ideas from ERPNext's BOM, Work Order and Production Plan.
  Shown for trading, manufacturing and contracting companies (assembly and kitting).
  - *Bills of materials:* components and operations (minutes at an hourly rate), with the cost of one unit at
    today's average costs and the margin against the selling price. Seeded: a wired 12-way distribution board and a
    site lighting kit.
  - *Work orders:* materials needed against free stock, with shortages flagged; Request missing materials raises a
    material request (shown on the order). Book production with a quality inspection (a failed check blocks it):
    components leave stock, the finished goods arrive at material plus operations cost; operations are absorbed to
    5200 and any difference goes to 5210. Close short or cancel.
  - *Production plan:* needs of all open orders added up against free stock, and Request all shortages.
- **Projects module (People › Projects):** ideas from ERPNext's Projects, HR shifts and Support, written from scratch.
  - *Projects:* customer, manager, branch (cost centre), dates, cost budget and billing: time and materials at an
    hourly rate, or fixed price billed in stages. Each project shows tasks done, hours, labour (each person's hourly
    cost: monthly package over 208 hours), materials issued from stock to it, billed, still to bill, margin, and a
    warning when cost runs ahead of progress. Invoice unbilled hours or a contract stage from the project; the
    invoice posts to 4050 Project & Service Income with VAT and counts in the VAT 201.
  - *Tasks:* a board with To do, In progress and Done; late tasks are marked. *Timesheets:* log hours per person,
    task and day (no future days, no more than 16 hours a day), billable or internal.
  - *Service calls:* type a serial number and the warranty is checked (24 months from its delivery); response time
    by priority (urgent 4 hours to low 7 days) with late calls flagged; book a technician's visit; resolve, and a
    visit outside warranty is invoiced. *Shift roster (HR):* morning, evening and office shifts per person per day,
    leave respected, headcount per shift, and Copy this week to next week.
- **Module home pages:** Sales, Procurement, Inventory, Finance, CRM and HR open on a home page modelled on ERPNext
  workspaces: shortcuts with live counts, four number cards that open the screen behind them, a six-month trend, and
  links to every screen, create action and report of the module.
- **Report builder:** Reports › Report Builder, or **Report view** on any list. Pick a source (23 of them: sales and
  purchase invoices, order lines, quotations, stock balance and ledger, GL entries, payments, customers, employees,
  salary register, fixed assets, expense claims, timesheets and more), tick and order columns, add filters, set dates, group by any field with a bar, line or
  pie chart, click a group to drill in, then save it for the company, export to Excel (.xlsx) or CSV, print to PDF or email.
  Add more group levels (Salesman then Item, Customer then Item) for subtotals inside each group, switch between Summary and
  Detailed (every line under its group), order by two fields, pick which columns the footer sums, or tick **Month wise** for
  one column per month with a year range, month picks and a trend (monthly average, change on last month).
- **Menus grouped by area:** Masters and Reports are split the same way as Transactions (Sales, Purchase, Inventory,
  Finance, HR & Payroll, Production & Projects, CRM). The Reports menu shows six main reports, then More with each area's
  reports and the report tools; each area page shows its six main reports first and the rest under More reports. Quick
  Actions lists masters and reports under the same area headings.
- **Drag-and-drop report builder:** drag fields into Columns, Rows (group by, several levels), Values (Sum, Average,
  Lowest, Highest or Count), Filters and Sort, or pick them from the + lists. Save for everyone in the company or only
  for your own login.
- **Sales Reports:** Reports › Sales Reports lists every sales report a trader's old ERP (Vertics) has on one screen: Sales
  Report All Type; Cash, Credit Card and Credit Sales (POS and Direct); Customer, Transaction Mode, Invoice Date, Salesman,
  Category, Salesman + Item, Department, Item, Brand, Group, Customer + Item and Item with Date wise; Customer Sales Trend;
  Profit, Summarized Sales, Sales with Cost, Sales Profit Analysis and Pending Enquiry List; and the month-wise reports
  (Sales Man, Customer, Sales, Item Qty, Item Price, Customer Category, Division), plus Region and Customer Type Month Wise and the
  *Targets, areas and customers* group (target vs achievement, region, area, customer type, segment and slab wise). Each runs Detailed or Summary between two
  dates, filtered by transaction code (POS or SI), doc no, customer, salesman, item, department, category and brand, and
  exports to Excel. Sales lines carry the old ERP's columns: transaction code and mode, customer code, city, category, type
  and slab, salesman, branch code, brand, division, department, item type, colour, finish, size, width, height, substance,
  unit, pack factor, discount, cost and total with VAT. Items and customers have the matching fields.
- **All reports:** Reports › All Reports lists ERPNext's standard reports by area (Accounts, Selling, Buying, Stock,
  HR, Projects, Manufacturing) with a search. All 86 are ready: some open an existing screen, the rest open a builder preset (Sales Register,
  Item-wise Sales Register, Purchase Register, Accounts Payable, Stock Balance, Salary Register and so on). Saved reports appear
  at the top.
- **Demo checklist with scripts:** eleven short scripts (Stock, Sell, Buy, Money, UAE tax, Financial control, Make and assemble, Fit it to your business, Projects and service, People, Reports & setup), 72 steps
  in all. Each step has an arrow that opens the right screen and ticks itself when done. The guided tour now also
  covers module homes, selling, buying, money and people, approvals, reports, switching role and the scripts.
- **Edit menu:** the button in the menu lets each user hide modules or screens they don't use, from the menu
  itself; hidden items show struck through while editing so they can be brought back.
- **Period choices on charts:** chart cards have their own period dropdown (30, 90 or 365
  days; 8, 12 or 26 weeks; 3, 6 or 12 months) without changing the rest of the page.
- **Breadcrumbs, Ctrl K, alerts and dark mode:** a breadcrumb trail under the top bar; Ctrl K
  (or Cmd K, or /) opens search from anywhere; a bell lists alerts for the current role (low
  stock, transfers in transit for two days or more, late POs, invoices over 60 days overdue,
  won deals without an order, deals past their close date) with Mark all as read; and a
  moon button switches to dark mode for the current user.
- **Company profile and modules:** Settings › Company Profile holds name, legal name, TRN,
  address, VAT rate and document footer (used on print views). Optional modules can be
  switched off for a customer that does not need them.
- **Users, roles and access:** Settings › Users & Roles has five seeded users (Owner, Finance
  Manager, Warehouse Supervisor, Sales, and Mariam Saeed as HR & Payroll Officer), a permission matrix per module and action (view,
  create, post/approve, export) and branch scope per user. Switch user from the avatar menu:
  menus, buttons, Quick Create, branch choices and dashboards follow the role. Buttons the
  role cannot use stay visible but disabled, with a note saying why.
- **Workspace:** collapsible, grouped left menu (Reports, Inventory, Procurement, Sales,
  Finance, CRM, Branches, Settings); top bar with branch and warehouse selectors, global search
  (SKUs, barcodes, customers, suppliers, POs, transfers, sales orders, invoices), up to four
  pinned shortcuts, Quick Actions, Quick Create, Presentation Mode.
- **Navigation Settings:** reorder sections and modules, hide optional modules, pin shortcuts,
  choose Quick Create actions, default branch and landing page, Restore defaults.
- **Reports:** Company Insights, role dashboards (KPIs, weekly movement trend, branch comparison, attention
  list) plus Stock on Hand & Valuation, Stock Movement Ledger, Stock in Transit, Low Stock,
  Procurement Status, Receivables Aging, Stock Aging, Sales & Gross Margin. One toolbar for all:
  as-of date or date range, branch, warehouse, category, group, SKU, customer, filter chips,
  sorting, grouping with subtotals, column selection, totals, saved views, CSV export of the
  visible columns and filtered rows, and a print view with report name, filters and date.
  KPIs open their report; chart bars filter the table; rows open the source document in a side
  panel so the filter context stays put.
- **Modules:** items with barcodes, stock by location, transfers (draft → dispatch → partial or
  full receipt), purchase orders with partial receipts and an illustrative finance posting,
  sales orders with delivery and invoice, chart of accounts, illustrative journal, customer
  balances, customers (with lead stage) and suppliers, branches and warehouses (create new).

## Methods used in the calculations

- **Costing:** moving weighted average cost per SKU, company-wide, recalculated on each
  purchase receipt. Transfers move stock at the current average; deliveries are costed at the
  average at the moment of delivery (used for COGS and margin).
- **Available stock:** on hand − quantity reserved by confirmed, undelivered sales orders.
- **Low stock:** a warehouse that has stocked the SKU and whose available quantity is below the
  item's reorder level. Suggested quantity brings it to 2× reorder level, rounded up to 10.
- **Receivables aging:** days past due date (invoice date + customer credit days) on the as-of
  date, in Current / 1–30 / 31–60 / 61–90 / Over 90 buckets.
- **Stock aging:** FIFO layers per warehouse. On-hand quantity is matched to the most recent
  inbound movements and each layer is aged from its inbound date.

- **Period comparison (Insights):** the selected period against the same number of days just
  before it. Margin change is shown in percentage points. Inventory change compares today's
  value with the value at the start of the period.
- **Payables:** open balances of posted purchase bills (bill total less supplier payments
  allocated to it). Due dates follow supplier credit days. Goods received but not yet billed
  sit in a separate "received not invoiced" account.
- **Ledger:** goods receipt Dr Inventory / Cr Received not invoiced; bill Dr Received not
  invoiced (or expense) and VAT input / Cr Accounts payable; delivery Dr COGS / Cr Inventory;
  invoice Dr Receivables / Cr Sales and VAT output; receipts and payments through the chosen
  bank or cash account. Payroll: Dr Salaries / Cr Salaries payable and staff advances, plus
  Dr Gratuity expense / Cr Gratuity provision; payment Dr Salaries payable / Cr Bank.
- **VAT:** output VAT on invoices and input VAT on bills at 5% for the selected quarter;
  payable = output − input.
- **Payroll:** gross = basic + allowances, prorated by calendar days for a joiner's first
  month; unpaid absence and unpaid leave deduct (basic + allowances) / 30 per day; overtime is
  basic / 30 / 8 × 1.25 per hour; up to AED 1,000 of an outstanding advance is recovered each
  month.
- **Gratuity (estimate):** 21 days' basic pay per year for the first five years and 30 days per
  year after, nothing under one year of service, capped at two years' basic pay.
- **Pipeline:** open value is the sum of open deals; the weighted forecast multiplies each deal
  by its stage probability (Lead 10%, Qualified 25%, Proposal 50%, Negotiation 75%).

Every dashboard figure, chart, report and export is computed from the same posted movements
and documents, so they update immediately after a receipt, dispatch or delivery.

## Prototype limitations

- Single browser. Data lives in `localStorage`; clearing site data or using another browser
  starts from the seed. All companies share one browser's storage (about 5 MB), so roughly a dozen companies
  with sample data fit; export a company's books from the Admin console to keep a copy.
- Multi-company is a demo of the product, not a security boundary: anyone using the browser can open the
  Admin console and any company. Plan prices and billing are illustrative; nothing is charged.
- **Users, roles and permissions are illustrative only.** They run in the browser to show how
  access would work; the sign-in screen has no password and anyone can switch user. They are
  not a security control.
- **Accounting and tax are demo scope.** The ledger, statements, VAT summary and chart of
  accounts show how the books would work. They are not a statutory ledger or an FTA-compliant
  VAT return: no credit notes, reverse charge, period close, depreciation or multi-currency.
- **HR and payroll rules are simplified** UAE-style examples. Gratuity, leave, overtime and
  the SIF layout are illustrations, not legal or WPS-certified calculations. Check MOHRE rules
  and your bank's SIF specification before relying on them.
- Arabic covers the main labels; some longer help text, notes and generated sentences stay in
  English.
- Quantities are whole numbers of the stock unit (no metres or kilos with decimals); no batches, serials or bin locations.
- Transfers have no in-transit cost differences, cancellation or reversal; posted documents
  cannot be edited or voided.
- Seed transactions are dated relative to the day you reset, so dates move with the calendar.
- This version adds HR, payroll and full books to the sample data, so data saved by an earlier
  version is replaced with the new seed on first load. Saved menus keep their layout and gain an
  HR & Payroll group.
- Saved views store filters and layout, not a snapshot of the data.

## What production would need

The code is already split so it can move to a backend: `src/lib/types.ts` (data model),
`src/lib/engine.ts` (posting rules and validations, pure functions), `src/lib/metrics.ts`
(KPI figures), `src/lib/access.ts` (roles), with the UI calling them through one store.

- **Backend and database:** an API (for example Node or .NET) over PostgreSQL, with the posting
  engine running server-side inside database transactions, document numbering, and optimistic
  locking so two users cannot post the same stock twice.
- **Real authentication and authorization:** sign-in (SSO, MFA), sessions, and role and branch
  permissions enforced on the server for every read, write and export, not only in the UI.
- **Multi-tenant SaaS on a server:** the demo already has sign-up, separate books per company, plans, trials,
  suspension and an admin console in the browser. Production needs a database schema (or database) per company,
  the company checked on the server for every request, real sign-in with invitations to a company, billing and
  invoicing for plans, backups and restore per company, and platform-staff-only access to the admin console.
- **Audit and controls:** full audit trail, approvals with limits, cancellation and reversal of
  posted documents, period close and locking.
- **UAE compliance:** FTA-compliant VAT (tax invoices, credit notes, VAT return, reverse charge),
  a contract with a live ASP and its server-side adapter and webhooks for e-invoicing, proper double-entry accounting with purchase invoices, payments and
  bank statement import and matching, and a full Arabic translation.
- **Operations:** fractional units (metres, kilos), batches and serials, bins, landed cost, barcode printing,
  mobile scanning, notifications, scheduled reports, integrations (banks, e-commerce, shipping)
  and monitoring.
