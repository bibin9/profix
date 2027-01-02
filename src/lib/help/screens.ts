import type { Click } from './workflows'
import { REPORT_HELP, REPORT_TERMS } from './reports'
import { CRM_REPORT_HELP } from './crmReports'
import { GLOSSARY } from './basics'
import { DEC22_SCREENS, DEC22_TERMS, SERVER_MASTER_HELP } from './dec22'
/** 29 Dec: the same field on every sales and purchase form. */
const CC_STEPS = (own: string) => ({ title: 'Choose the cost centre', clicks: [
  { do: 'In the header, choose Cost centre once for the whole document. A cost centre not on the list is added with + New.', see: `Every line goes to it. Left blank, it shows what applies: ${own}` },
  { do: 'Only if one line belongs elsewhere: click By line and choose that line\'s own cost centre in the side panel. Close the panel to go on.', see: 'The button counts the lines that differ, such as By line (1). The line grid stays as it was.' },
  { do: 'Use the same for all lines, in the panel, takes the differences off again.' },
] })

/** The user manual, part 3: help for every screen. Keys are `module:page`. */
export interface ScreenHelp { purpose: string; steps: { title: string; clicks: Click[] }[]; mistakes?: string[]; flows?: string[]; terms?: string[]; tips?: string[]
  /** Keys that work on this screen, listed before the voucher keys (round 12: the report pages). */ keys?: { key: string; label: string }[] }

const reportSteps = (extra: Click[] = []): ScreenHelp['steps'] => [
  { title: 'Read the report', clicks: [
    { do: 'Set the date range or "as of" date in the row above the report, if the report has one. On a phone, tap Filters first.' },
    { do: 'Click Filters, beside the dates, for everything else you can narrow the report by. Click it again to close them.', see: 'The button shows how many are in use, such as Filters (2). They stay set while closed. Clear, beside Filters, takes them all off and puts the first dates back.' },
    { do: 'Under Filters, choose Branch and Warehouse for one location. Period has quick ranges; choose Custom dates for any From and To.' },
    { do: 'Click a column heading to sort by it. Click a code (such as LED-12 or INV-0005) to open that record.' },
    ...extra,
  ] },
  { title: 'Save, export or print', clicks: [
    { do: 'Click Columns to choose which columns show.' },
    { do: 'Click Save view to keep these filters under a name; it appears in the Reports menu under Saved views.' },
    { do: 'Click Preview, above the page, to see the report on paper. Columns there leaves out the columns you do not need.', see: 'Each record is on one row. Empty columns are left out already, and a wide report turns the page sideways.' },
    { do: 'Click Print to print it, or Export and choose Excel, PDF, CSV or HTML.' },
    { do: 'The rows start right under the filters. Click Show cards and charts, under the rows, for the totals in one strip and the charts. Hide cards and charts puts them away.', see: 'Move the mouse over the small i beside the name of the report to read what it shows. On a phone, tap it.' },
    { do: 'Click Full screen, above the report, to give it the whole display.', see: 'Until then the menus, and the bar with Preview, Print and Export, stay in view while you scroll. Press Esc to leave full screen.' },
  ] },
  { title: 'Send it by email', clicks: [
    { do: 'Click Email, above the page.' },
    { do: 'Type the address, tick the Excel file, the PDF file or both, and click Send.', see: 'The email goes from the company\'s mail account. If that is not set up, click Open in email: your own email program opens and the files are downloaded for you to attach.' },
  ] },
]
const report = (purpose: string, o: Partial<ScreenHelp> & { extra?: Click[] } = {}): ScreenHelp => ({ purpose, steps: reportSteps(o.extra), mistakes: o.mistakes, flows: o.flows, terms: o.terms, tips: o.tips })
const home = (area: string, flows: string[]): ScreenHelp => ({
  purpose: `The starting point for ${area}: the numbers that need attention, shortcuts to every screen, buttons to create new documents and the standard reports for this area.`,
  steps: [{ title: 'Use the home page', clicks: [
    { do: 'Read the tiles at the top: each shows a count, such as "3 late" or "2 open". Click a tile to open that list.' },
    { do: 'Use the Create buttons to start a new document without going to its list first.' },
    { do: 'Click any report name in the Reports list to open it. Report Library, in the Reports menu, shows them all.' },
  ] }], flows,
})
const list = (what: string, newBtn: string, extra: Click[] = []): ScreenHelp['steps'][number] => ({ title: `Work with the list`, clicks: [
  { do: `Use the tabs above the list (for example Open, All) to filter ${what} by status.` },
  { do: 'Type in "Filter this list" to find one quickly. Click any row to open it in the side panel.' },
  { do: `Click ${newBtn} to create a new one.` },
  { do: 'Click Report view to turn the list into a report with your own columns, filters and totals.' },
  ...extra,
] })

export const SCREEN_HELP: Record<string, ScreenHelp> = {
  'finance:recurring': { purpose: 'Invoices, bills and journals that repeat on a schedule: warehouse rent, a maintenance contract (AMC) you bill every month, a software subscription, or the monthly share of a yearly insurance premium. Set each one up once as a profile; it is created on each date with the month in its description, and never twice for the same date.', steps: [
    { title: 'Set up a recurring profile', clicks: [
      { do: 'Click New recurring profile and choose what it creates: Sales invoice, Supplier bill or Journal.' },
      { do: 'Give it a name, choose how often it repeats (weekly, monthly, quarterly, half-yearly or yearly), the first date and, if it stops, an end date.' },
      { do: 'For an invoice, choose the customer and type the lines. For a bill, choose the supplier, the expense account, the amount before VAT and the supplier\'s reference. For a journal, type the debit and credit lines.', see: 'The next five dates are shown before you save.' },
      { do: 'Click Save.', see: 'The profile is listed with its next date.' },
    ] },
    { title: 'Create what is due', clicks: [
      { do: 'When a date arrives, the profile shows Due and the button at the top says Create N due now. Click it.', see: 'One document is created for every date that was due, each with its own number. The next date moves on.' },
      { do: 'Click a profile to see everything it has created; click a document number to open it.' },
    ] },
    { title: 'Change, skip, pause or stop', clicks: [
      { do: 'Skip moves past the next date without creating anything (for example, rent waived for a month).' },
      { do: 'Pause stops creating until you click Resume. Stop for good ends the profile; what it already created stays.' },
      { do: 'Create next one now creates the next document today, early.' },
    ] },
  ], mistakes: ['Setting up the same rent both as a recurring bill and by hand each month: you will pay it twice. Use one or the other.', 'A bill profile needs the supplier\'s reference so each month\'s bill has a unique reference (the month is added for you).'], terms: ['Recurring profile', 'Accrual'], tips: ['Use a journal profile with an end date for amounts paid in advance and spread over months, or use Amortization for a schedule that runs itself.'] },
  'finance:customer-advances': { purpose: 'Money a customer pays before you invoice them: a deposit on a big order, a mobilisation payment on a contract, or a retainer for services. Until you invoice, it is money you owe the customer (Advances from Customers, a liability), not sales. When you invoice, apply the advance to the invoice; if the order is cancelled, refund it.', steps: [
    { title: 'Receive an advance', clicks: [
      { do: 'Click Receive an advance. Choose the customer and, if there is one, the sales order it is for.' },
      { do: 'Enter the amount, the bank it went into and the reference (cheque or transfer number). Save.', see: 'The bank goes up and Advances from Customers goes up. The customer\'s balance shows money held for them.' },
    ] },
    { title: 'Apply it to an invoice', clicks: [
      { do: 'Open the advance. The customer\'s unpaid invoices are listed with the amount you can apply.' },
      { do: 'Change the amount if needed and click Allocate.', see: 'The invoice is paid by that much, and the advance shows what is left.' },
    ] },
    { title: 'Refund what is left', clicks: [
      { do: 'If the order is cancelled, open the advance, enter the amount to refund and the bank, and click Refund.', see: 'The bank goes down and the advance is closed.' },
    ] },
  ], mistakes: ['Looking for money taken on account under Customer Receipts only: the part no invoice has used is listed here too, and stays a liability until you set it against an invoice.'], terms: ['Customer advance', 'Liability'], flows: [] },
  'finance:bank-rules': { purpose: 'Rules that book repeating bank lines for you. A rule says: when a bank statement line contains these words (for example DEWA or ENOC), and money goes out (or comes in), book it to this account with or without VAT. In Bank & Cash, lines that match a rule show "Book by rule" and are booked with one click, or with all the sure matches at once.', steps: [
    { title: 'Add a rule', clicks: [
      { do: 'Click New rule. Name it, and type the words to look for in the bank narrative, separated by commas (for example DEWA, DUBAI ELECTRICITY).' },
      { do: 'Choose whether it is for money out or money in, the account to book to and whether the amount includes 5% VAT. Save.' },
    ] },
    { title: 'Test it', clicks: [
      { do: 'Paste a line from your bank statement into Test a line.', see: 'It tells you which rule matches and the journal it would post.' },
    ] },
    { title: 'Use it in Bank & Cash', clicks: [
      { do: 'Open Bank & Cash, then Reconcile. Imported lines that match a rule show "Book by rule".' },
      { do: 'Click Accept, or Accept all sure matches.', see: 'A journal is posted: bank on one side, the rule\'s account (and input VAT) on the other, and the line is reconciled.' },
    ] },
    { title: 'Order and switch off', clicks: [
      { do: 'Rules are checked from the top. Use the arrows to move a more specific rule above a general one.' },
      { do: 'Switch a rule off to stop it matching without deleting it. The Used column shows how often each rule has booked a line.' },
    ] },
  ], mistakes: ['Words that are too general, such as "PAYMENT", match lines you did not mean. Use the supplier\'s name as it appears on the statement.'], terms: ['Bank rule', 'Bank reconciliation'] },
  'sales:delivery-notes': { purpose: 'Every delivery to a customer on one list: from a sales order (each part delivery has its own note), from an invoice, or without an order. Open a note to see each line against its order: ordered, delivered so far and left to deliver, with the order and invoice it belongs to.', steps: [
    { title: 'Find a delivery', clicks: [
      { do: 'Use the tabs: To invoice, Partly invoiced or Invoiced. Search by note, customer, order or invoice number.' },
      { do: 'Click a note.', see: 'Its panel opens beside the list: each line with ordered, delivered so far and left to deliver, and the order and invoice it belongs to.' },
      { do: 'Click the order or invoice number to open it, or Print for the delivery note to sign.' },
    ] },
    { title: 'Deliver', clicks: [
      { do: 'To deliver an order, open it and click Deliver. To deliver goods with no order, click Deliver without an order here.', see: 'The new note shows on this list.' },
    ] },
  ] },
  'sales:packages': { purpose: 'What happens to goods after the delivery is posted: pack them into boxes, print a package slip, hand them to your own van or a courier with the tracking number, and record who signed for them. Late shipments are flagged. Stock and accounts do not change here, because the delivery already moved the stock.', steps: [
    { title: 'Pack a delivery', clicks: [
      { do: 'Open the To pack tab. Every posted delivery without a package is listed.' },
      { do: 'Click Pack on a delivery. Enter the number of boxes or pallets, the total weight, the size and a note for the driver. Click Save package.', see: 'The package gets a PKG number and status Packed.' },
      { do: 'Click Package slip to print it and stick it on the first box. It lists the items and quantities, without prices.' },
    ] },
    { title: 'Ship it', clicks: [
      { do: 'Open the package. Choose the carrier: Own van (enter the driver or van), a courier such as Aramex or DHL (enter the tracking number), or Customer collects.' },
      { do: 'Enter the shipping charge if a courier bills you, and the expected delivery date. Click Mark as shipped.', see: 'The package moves to Shipped with a shipment number. For Aramex, DHL and FedEx the tracking number links to the carrier\'s site.' },
    ] },
    { title: 'Mark it delivered', clicks: [
      { do: 'When the customer signs, open the package, type who received it (as on the signed note) and click Delivered.' },
      { do: 'Anything past its expected date shows Late in red at the top of the screen.' },
    ] },
  ], mistakes: ['Packing before the delivery is posted: post the delivery from the sales order first, then it appears in the To pack queue.'], terms: ['Package', 'Shipment', 'Delivery note (DN)'] },
  'crm:forecast': { purpose: 'A monthly sales target for each salesperson, and how the month is going: what is already won, what is committed (deals in a stage marked as committed, at first Negotiation, that close this month), the best case (every open deal that closes this month) and the weighted pipeline (each deal\'s value times the chance of its stage). Use it in the weekly sales meeting.', steps: [
    { title: 'Set the targets', clicks: [
      { do: 'Choose the month and click Set targets. Type each salesperson\'s target before VAT and click Save targets.' },
      { do: 'Click Copy to next 3 months to use the same targets ahead. Months that already have a target keep theirs.' },
    ] },
    { title: 'Read the forecast', clicks: [
      { do: 'Each row shows target, won, % of target, committed, best case, weighted and what is still to win.', see: 'The bar is solid for won and light for won plus committed.' },
      { do: 'Click a salesperson to see the deals behind their numbers; click a deal to open it.' },
      { do: 'Click Team or Branch above the table to see the same month for each sales team or branch.' },
    ] },
    { title: 'Set a target for a team, a branch or a longer time', clicks: [
      { do: 'Click New target. Choose who it is for, what it is measured on (sales, gross profit, money collected, quantity of products or new customers) and the month, quarter or year, then enter the target.' },
      { do: 'Read what is achieved, and whether it is on track for the days gone by. Click a target to see every invoice or receipt behind the figure.' },
    ] },
  ], terms: ['Sales target', 'Forecast', 'Weighted pipeline'], tips: ['If the gap to target is bigger than the weighted pipeline, the month will likely be missed: add deals or move closing dates forward with the customer.'] },
  'crm:settings': { purpose: 'How your CRM works: the stages a deal goes through with the chance of winning at each, and the sales teams. A sales manager changes them; everyone else sees the stages.', steps: [
    { title: 'Set the pipeline stages', clicks: [
      { do: 'Under Pipeline stages, change a name or a chance of winning, move a stage with the arrows, or click Add a stage.' },
      { do: 'Tick Committed in the forecast for the stages where the deal is nearly yours.', see: 'Forecast & Targets counts their deals as committed.' },
      { do: 'Click Save stages.', see: 'The pipeline board shows the new columns at once.' },
    ] },
    { title: 'Set what follows a call or a visit', clicks: [
      { do: 'Under Activity outcomes, name what may come of an activity, such as No answer, and choose the next follow-up, after how many days and its subject. Choose None for an outcome that ends it.' },
      { do: 'Click Save outcomes.', see: 'Whoever marks an activity done picks one of these, and the follow-up is filled in.' },
    ] },
    { title: 'Set up a sales team', clicks: [
      { do: 'Under Sales teams, click New team. Name it, choose the manager, tick the members and save.' },
      { do: 'In Users & Roles, set "CRM records this role sees" to "Records of the teams they manage" for the role of your team leaders.' },
    ] },
  ], terms: ['Weighted pipeline'], tips: ['A stage with deals in it cannot be switched off. Move its deals first.', 'Renaming a stage keeps its deals and their history.'] },
  'crm:lead-rules': { purpose: 'Two things that keep leads moving. Lead scoring gives every lead a score from 0 to 100 and a grade A to D, from its rating, value, source, how complete it is and how recently you talked, so the team calls the best leads first. Assignment rules give a new lead with no owner to a salesperson: by city, or in turn (round robin), so no lead waits.', steps: [
    { title: 'Choose how leads are assigned', clicks: [
      { do: 'Pick Manual, In turn (round robin) or By city, then in turn.' },
      { do: 'Tick the salespeople who receive leads. The number beside each name is how many open leads they already have.' },
      { do: 'For By city, add a rule per city or emirate (for example Abu Dhabi goes to Fatima). Click Save rules.' },
    ] },
    { title: 'Add a lead and let it be assigned', clicks: [
      { do: 'In Leads, click New lead and leave Owner empty.', see: 'The lead is given to the right salesperson, and its page says why (for example "Abu Dhabi leads go to Fatima").' },
    ] },
    { title: 'Work the best leads first', clicks: [
      { do: 'The Open leads list on this screen, and the Score column in Leads, are sorted best first.' },
      { do: 'Open a lead to see exactly where its points came from, such as +30 for Hot, −10 for an overdue follow-up.' },
    ] },
  ], terms: ['Lead score', 'Assignment rule', 'Lead'] },
  // ---------- Reports ----------
  'reports:home': { purpose: 'Where you start after signing in: one search box, the numbers that matter for your role, and big buttons to the screens you use most.', steps: [
    { title: 'Use Home', clicks: [
      { do: 'Type in the search box to find an item, customer, supplier or document, and pick it to open it.' },
      { do: 'Choose a branch at the top to see just that branch.', see: 'Every number on the board changes to that branch. You only see the branches you are allowed.' },
      { do: 'Choose the Period beside the branch, or Custom dates and your own From and To.', see: 'Your choice is kept for the next time you sign in.' },
      { do: 'Click a number on the board to open the report or list behind it.' },
      { do: 'Leave it open to watch the day.', see: 'New sales, receipts and stock movements posted by anyone show by themselves within a minute.' },
      { do: 'Click a big button to go straight to that screen. The buttons show only screens your role can open.' },
      { do: 'Company Insights, your dashboard, All Reports, All Transactions and All Masters are at the bottom. The PROfixs logo and the Home tab on a phone always bring you back here.' },
    ] },
  ], flows: ['low-stock'] },
  'reports:insights': { purpose: 'The owner\'s view of the business: sales, margin, money owed both ways, stock and what needs attention, compared with the period before.', steps: [
    { title: 'Read the page', clicks: [
      { do: 'Pick Last 30 days, Last 90 days, Year to date or Custom dates at the top right.', see: 'Every figure and the green or red change against the previous period update.' },
      { do: 'Read "Needs attention" on the right first: overdue customers, low stock, late purchase orders and more. Click a line to go straight to it.' },
      { do: 'Click any figure, bar or branch to open the report behind it.' },
    ] },
    { title: 'AI highlights', clicks: [{ do: 'The purple strip shows the AI features chosen for your industry. Click one to try it.' }] },
  ], tips: ['Choose a branch at the top to see the same page for one branch only.'], terms: ['Receivables', 'Payables', 'Gross margin'] },
  'reports:assist': { purpose: 'PROfixs Assist, the built-in AI. Ask questions in plain words, tell it to do something (such as prepare a quote), let it read documents, match the bank and forecast cash.', steps: [
    { title: 'Ask or tell it what to do', clicks: [
      { do: 'Type in the box, for example "Who owes us the most?" or "Create a quote for Corniche with last month\'s prices", and click Ask. Or click one of the sample questions.', see: 'You get the answer with a link to the screen with the detail. For an action, it shows what it will create and asks you to confirm.' },
    ] },
    { title: 'Read a document', clicks: [
      { do: 'In Read a document, choose a sample (supplier bill, delivery note, Emirates ID) or paste the text, then click Read.', see: 'The fields are filled in for you.' },
      { do: 'Check every field, then click the button to post it (Book the bill, Receive the goods or Add the employee).' },
    ] },
    { title: 'Forecasts and checks', clicks: [
      { do: 'Scroll down for the cash forecast for the next 13 weeks, the reorder forecast, late-payment risk and checks on the books. Click any line to see the detail.' },
    ] },
    { title: 'Smart alerts (free, no AI)', clicks: [
      { do: 'At the top, Smart alerts lists what needs attention today for your role and branches: overdue invoices, late payers, bills due soon, short stock, slow stock, unusual expenses, low margins, the cash outlook, and every expiry date coming up: trade licences, staff documents, stock batches, quotations and letters of credit.', see: 'The worst come first, red then amber. Each card shows the count, the amount and the first lines.' },
      { do: 'Click a chip (All, Money, Sales, Stock) to see one area, click a line to open the invoice, bill, item or customer in a side panel, or click Open the report for the full list.' },
      { do: 'Click Check again after you post something. The Alerts bell at the top also shows the new alert kinds; clicking one brings you to its card.' },
    ] },
    { title: 'Ask about your books (AI add-on)', clicks: [
      { do: 'When your administrator has switched on AI Ask, type a question such as "Sales last month by customer" or "Which bills are due this week?" and click Ask.', see: 'You get a short answer, a chart and the table it was built from, read only from the reports your role may open, with a link to the report.' },
      { do: 'The meter under the box shows how much of this month\'s allowance is used. When it is used up, questions stop until next month or until the administrator raises the limit.' },
    ] },
  ], mistakes: ['Posting an AI draft without reading it. The AI prepares; a person checks.', 'Expecting AI Ask to change anything. It only reads reports; it never posts or edits.'], flows: ['ai-bill', 'smart-alerts', 'ai-ask'] },
  'reports:overview': { purpose: 'A live operations dashboard for staff: stock moving in and out, branches compared and what needs attention today.', steps: [
    { title: 'Use the dashboard', clicks: [
      { do: 'Choose a branch at the top to see just that branch.' },
      { do: 'Click a figure to see the list behind it. In "Needs attention", buttons such as Transfer 20 start the fix straight away.' },
    ] },
  ], flows: ['low-stock'] },
  'reports:approvals': { purpose: 'Every approval in one list: quotations, orders, returns and transfers your company\'s rules hold, and material requests, stock requests, expense claims, leave, payroll, site musters and estimates. Business and Enterprise only.', steps: [
    { title: 'Approve or reject', clicks: [
      { do: 'Choose To approve to see what needs your decision. The number beside it says how many.', see: 'Overdue marks what was not decided in time.' },
      { do: 'To find one, type a number, name or reason, or pick a document or branch.' },
      { do: 'Click the document number to read it and see why it needs approval. Payroll and stock requests have a Review button: look at them first, then decide.' },
      { do: 'Click Approve on the row, or Send back or Reject and type the reason.', see: 'The document moves on, or goes back to the person who asked.' },
    ] },
    { title: 'Follow your own requests', clicks: [{ do: 'Choose Sent by me to see what you are waiting for.' }, { do: 'Choose Returned to me for documents sent back or rejected. Click Open and change, correct it and send it again.' }, { do: 'Choose Done to see what you decided before.' }] },
  ], mistakes: ['Expecting to approve your own request: someone else must approve it.'], terms: ['Approval'] },
  'reports:help': { purpose: 'This user manual: getting started, the full workflows, help for every screen and a glossary of the words used, for this company\'s industries and edition.', steps: [
    { title: 'Find what you need', clicks: [
      { do: 'Type a word in the search box, for example "cheque" or "return".', see: 'Only the matching parts of the manual stay on the page.' },
      { do: 'Use Contents on the left to jump to a section. Click a heading to open it.' },
      { do: 'Click Open next to a screen, or a screen name in a workflow, to go straight there.' },
      { do: 'Click Print or save as PDF to keep a copy or hand it to a new colleague.' },
    ] },
  ], tips: ['On any screen, the Help button next to the page name opens the help for that screen only.'] },
  'reports:library': { purpose: 'All the standard reports in one place, grouped by area: accounts, selling, buying, stock, HR, manufacturing and projects.', steps: [
    { title: 'Find a report', clicks: [
      { do: 'Click an area, such as Selling, then click a report name to open it.' },
      { do: 'Click Report builder if what you need is not in the list.' },
    ] },
  ] },
  'reports:builder': { purpose: 'Build your own report from any list without technical help: drag fields into Columns, Rows (group by), Values (sum, average, lowest, highest or count), Filters and Sort, add a chart, and save it for yourself or for everyone.', steps: [
    { title: 'Build it', clicks: [
      { do: 'Choose what to report on under Report on, for example Sales invoice items, and set the dates.' },
      { do: 'Drag a field from the Fields list into Columns, or tick it. Drag the chips to change their order, and click × to take one out.' },
      { do: 'Drag a field such as Customer into Rows to group by it with subtotals. Drop another under it, such as Item, for subtotals inside each customer. Choose Summary for totals only, or Detailed to see every line.' },
      { do: 'Drag an amount or quantity into Values. Pick Sum, Average, Lowest, Highest or Count on its chip.' },
      { do: 'Drop a field on Filters to keep only matching records, and on Sort to order by it. Click the arrow on a sort chip to flip the order.' },
      { do: 'No mouse? Every box also has a + list to pick a field from.' },
      { do: 'Tick Month wise for one column per month, with years, months and a trend.' },
    ] },
    { title: 'Read a report from the library', clicks: [
      { do: 'Open the report from Report Library.', see: 'It opens on its figures, not on the steps.' },
      { do: 'Set From and To. For Customer, Supplier, Item, Brand or Salesman, click Filters and type in its box.', see: 'The figures follow. Any part of the name finds it.' },
      { do: 'To change its columns or grouping, click Steps at the side.' },
    ] },
    { title: 'Show the top ones or compare with last year', clicks: [
      { do: 'Group the report by one field, such as Customer or Month.' },
      { do: 'Under Show, pick Top 20 (or 5, 10, 50, 100) to keep only the largest.', see: 'The totals are of those lines.' },
      { do: 'Under Compare with, pick Same period last year or The period before.', see: 'The earlier figure, the change and the change in percent, beside this year\'s. Without dates it covers this year so far.' },
    ] },
    { title: 'See what is behind a figure', clicks: [
      { do: 'Run the report and click a line.', see: 'The records of that line. In a report with subtotals, month wise or a matrix, the documents behind it open full screen; Back to report returns to it.' },
      { do: 'Click a document.', see: 'It opens over the report.' },
    ] },
    { title: 'Save and share', clicks: [
      { do: 'Click Save, give it a name, and choose Everyone in the company or Only me.', see: 'Report Library opens on Saved reports, with your report in the folder you chose. It is there for everyone, or only in your login.' },
      { do: 'Above the page, click Preview to see it on paper, Print to print it, or Export and choose Excel, PDF, CSV or HTML.' },
      { do: 'Click Email or WhatsApp above the page to send it.' },
    ] },
  ] },
  'reports:sales-reports': { purpose: 'Every sales report on one screen, as in the old ERP: all types, cash, card and credit sales (POS and direct), customer, salesman, category, department, item, brand and group wise, month wise reports, customer sales trend, profit and pending enquiries.', steps: [
    { title: 'Run a report', clicks: [
      { do: 'Click Reports, at the start of the bar, and pick one, for example Salesman + Item Wise.', see: 'The list closes and the report takes the page.' },
      { do: 'Set From and To dates in the row above the report. For a month wise report pick the years and tick the months instead.', see: 'On a phone, tap Filters to open them.' },
      { do: 'Under Show, choose Summary for totals per group, Documents for the invoices of each group, or Every line to see each invoice line under its group.' },
      { do: 'Click Filters to narrow it with Transaction code (POS or SI), Doc no, Customer name, Salesman, Item name, Department, Category or Brand.' },
    ] },
    { title: 'Group it and put the amounts side by side', clicks: [
      { do: 'Pick any sales report, such as Sales Report All Type or Customer Wise. The month wise reports have their months side by side already.' },
      { do: 'In the row above the report, choose Group by: customer, customer type, customer department, business type, region, country, salesman, branch, item category, item, brand, invoice, transaction mode, date, week, month, quarter or year. Then by adds a second level.', see: 'Each group has its total.' },
      { do: 'Choose Columns: month, quarter, year, branch or salesman.', see: 'The net sales stand side by side, with a Total at the end. Total only brings back quantity, discount, gross profit and VAT.' },
      { do: 'In Show, choose Summary for the groups only, Documents for the invoices under each group, or Every line for the item lines.' },
      { do: 'Click + beside a group to open it and − to fold it, or Open all and Fold all. Click a column heading to sort.' },
      { do: 'Customer Wise, Sales by Customer Summary, Salesman Wise and Item Wise take returns off the sales. The others list the sales alone. Under Filters, Returns includes them, leaves them out or shows them alone.' },
    ] },
    { title: 'Open the invoices behind a total', clicks: [
      { do: 'Click a line, such as a customer or a day, or the total above the table.', see: 'The invoices behind it open full screen, with their total.' },
      { do: 'Click an invoice.', see: 'It opens. Click Back to return to the list.' },
      { do: 'Click Back to report.', see: 'The report is as you left it, with the same dates and filters.' },
    ] },
    { title: 'Share or change it', clicks: [
      { do: 'Above the page, click Preview to see it on paper, Print to print it, or Export and choose Excel, PDF, CSV or HTML.' },
      { do: 'Click Customise to open it in the report builder, add columns such as colour, size, substance or customer slab, and save it for the company.' },
    ] },
  ], terms: ['Transaction mode', 'POS'] },
  'reports:purchase-reports': { purpose: 'What was bought, from supplier bills less purchase returns: by supplier, by item under its category and by buyer, grouped with a total for each and split by month, quarter, year, branch or buyer.', steps: [
    { title: 'Run a purchase report', clicks: [
      { do: 'Click Reports, at the start of the bar, and pick Supplier Wise, Purchases by Supplier Summary, Item Wise or Buyer Wise.', see: 'The list closes and the report takes the page.' },
      { do: 'Set From and To dates in the row above the report. On a phone, tap Filters first.' },
      { do: 'Choose Group by and Then by for the groups, Columns to put the amounts side by side, and Show for the groups only, their documents or every line.', see: 'Each group has its total, and the Total at the end is the same whichever way you group it.' },
      { do: 'Click Filters to narrow it by supplier, supplier category, country, buyer, branch, item category, item or returns.' },
    ] },
    { title: 'Open the bills behind a total', clicks: [
      { do: 'Click a line, or the total above the table.', see: 'The bills and returns behind it are listed. Click one to open it.' },
      { do: 'Above the page, click Print, or Export and choose Excel, PDF, CSV or HTML.' },
    ] },
  ], tips: ['The buyer is the person who made the purchase order, or who entered the bill when there was none.', 'Opening balances are not purchases, so they are not in these reports.'] },
  'reports:my-dashboards': { purpose: 'Your own dashboards. Each widget shows one figure, trend, bar chart, share or top list from the books, for the period and branch you choose. Saved for you, for this company, in this browser.', steps: [
    { title: 'Make a dashboard', clicks: [
      { do: 'Click New dashboard, give it a name and pick a template (Sales overview, Profitability, Cash and receivables, Inventory) or Blank.', see: 'The dashboard opens with the template widgets, or empty.' },
      { do: 'Click Edit dashboard, then Add widget.', see: 'A side panel with what to show, how to show it, the period (or Custom dates), size and colour, and a live preview.' },
      { do: 'Click Add to dashboard.', see: 'The widget is added at the end.' },
    ] },
    { title: 'Arrange and colour', clicks: [
      { do: 'In Edit dashboard, use the up and down arrows on a widget to move it, and S, M or L to size it.', see: 'The layout changes at once and is kept.' },
      { do: 'Click the pencil on a widget and pick a colour, or Metric colour to keep the report colours (sales blue, gross profit teal, cost violet).', see: 'The widget takes the colour.' },
      { do: 'Click Done.', see: 'The editing buttons go away.' },
    ] },
  ], terms: ['Gross margin'] },
  'reports:report-explorer': { purpose: 'Only reports, with no charts or dashboards. The reports are in folders on the left and the chosen report fills the page. Look at it on paper first, then save it as PDF, Excel, CSV or HTML.', steps: [
    { title: 'Open a report', clicks: [
      { do: 'Click a folder, such as Sales, to open it, then click a report.', see: 'The report takes the page and the folders step aside. The menus stay.' },
      { do: 'Or type in Search reports, for example overdue or margin.', see: 'Every report that matches, whatever its folder.' },
      { do: 'Click Reports, beside the title, to bring the folders back and pick another.' },
      { do: 'Click Filters, beside the dates, for everything else you can narrow the report by. Click it again to close them.', see: 'The button shows how many are in use, such as Filters (2). They stay set while closed. Clear, beside Filters, takes them all off and puts the first dates back.' },
      { do: 'On a sales report, such as Item Wise or Salesman Reports, click Sales Profitability beside Preview.', see: 'Gross profit and margin % for the same dates, on the same page. Back returns to the report. Only roles that may see cost have the button.' },
    ] },
    { title: 'Preview and export', clicks: [
      { do: 'Set the dates and filters, then click Preview.', see: 'The report as it will print, with your company name, the period and the total.' },
      { do: 'Click Columns to leave a column out or bring one back.', see: 'Empty columns are left out already. Your choice is kept for this report, for its PDF and its print.' },
      { do: 'Click PDF, Excel, CSV, HTML or Print at the bottom.', see: 'The file is saved to your device, or the print window opens. A wide report turns the page sideways, one record to a row.' },
      { do: 'Or click Print, or Export and pick a format, without the preview.' },
    ] },
    { title: 'Full screen', clicks: [
      { do: 'Click Full screen, above the report.', see: 'The report takes the whole display.' },
      { do: 'Click Exit full screen, or press Esc, to go back.' },
    ] },
    { title: 'Send it on WhatsApp', clicks: [
      { do: 'Click WhatsApp, beside Export or in the preview.', see: 'A short message with the report ready as a PDF.' },
      { do: 'Type the mobile number, or leave it blank to choose the chat in WhatsApp. Then click Open WhatsApp.', see: 'On a phone the PDF goes into the chat. On a computer WhatsApp opens and the PDF is downloaded for you to attach.' },
    ] },
  ], tips: ['An administrator switches Report Explorer or Report Library off for the company in Settings › Company Profile › Industry and features › Fine-tune › Reports.', 'You see only the reports your role may open.'], terms: ['TRN'] },
  'reports:report-hub': { purpose: 'Every report in seven areas (Overview, Sales and customers, Profit, Purchasing, Stock, Finance and VAT, HR and Projects). Each area is in sections, always in the same order, such as By customer, By salesman or VAT and tax. Find a report by name or purpose, star the ones you use and reopen recent ones.', steps: [
    { title: 'Find a report', clicks: [
      { do: 'Pick an area on the left (on a phone, tap an area to open it).', see: 'Its reports in the middle, under a heading for each section, the main report of each section first.' },
      { do: 'Click a section button at the top, such as By customer, to see only that section. All brings the rest back.' },
      { do: 'Or type in the search box, for example margin, overdue or stock.', see: 'Matching reports from every area.' },
      { do: 'Click the report.', see: 'It opens. Reports marked Needs data open with what the books are missing instead of figures.' },
    ] },
    { title: 'Keep your reports close', clicks: [
      { do: 'Click the star next to a report.', see: 'It is added to Favourites, on the left and on the right.' },
      { do: 'Use Recently opened on the right to go back to a report.' },
    ] },
  ], tips: ['Favourites and recent reports are kept for you in this browser.', 'The classic list of all reports is still under All Reports.'] },
  'reports:mis': { purpose: 'The company on one page: net sales, cost of goods sold, gross profit and margin, operating expenses and profit for a period from the general ledger, compared with the previous period, beside receivables, payables, cash and stock on the end date, and what needs attention.', steps: [
    { title: 'Read it', clicks: [
      { do: 'Choose the period, Compare with and the branch at the top.', see: 'Figures marked Period add up the activity in the dates; figures marked Balance are what was open or held on the end date.' },
      { do: 'Read the arrow under each figure.', see: 'The change against the comparison period. Margins change in percentage points (pp).' },
      { do: 'Click Table on any chart.', see: 'The exact figures behind it.' },
    ] },
    { title: 'Go deeper', clicks: [
      { do: 'Click a branch bar, a balance card or an item under Needs attention.', see: 'The report behind it opens, with the same period.' },
      { do: 'Click Preview, Export or Print, above the page.', see: 'Every figure, with the period, branch and definitions.' },
    ] },
  ], tips: ['A figure the books cannot support shows Not available, never zero.', 'It needs view access to Finance.'] },
  'reports:profitability': { purpose: 'Every profitability report in one workspace: profit and loss, branch, item, category, brand, customer, salesperson, channel, invoice, discount, returns, below-cost sales, project, inventory economics, concentration, margin erosion, the profit bridge and what-if scenarios.', steps: [
    { title: 'Pick a report and a period', clicks: [
      { do: 'Click Reports, at the start of the bar, and choose one (on a phone, from the Report list).' },
      { do: 'Set the dates. Click Filters for Period, Compare with, branch, customer, salesperson, category, brand, item, channel or customer type.', see: 'Every filter in use is shown as a chip. Clear, beside Filters, takes them all off and puts the first dates back.' },
    ] },
    { title: 'Drill down', clicks: [
      { do: 'Click a bar or a row.', see: 'The invoice lines behind it, with the filter kept. Back returns to the report you came from.' },
      { do: 'In Gross profit heatmap, choose Branches or Categories.', see: 'Gross profit of every month, from the first month with sales to the last. Items with no category are under No category: click Show these items to find them.' },
      { do: 'Click Export.', see: 'The full filtered result, with the period, filters and definitions.' },
    ] },
  ], mistakes: ['Margin is gross profit ÷ net sales; markup is gross profit ÷ cost. They are different numbers.', 'Lines whose goods have not left stock yet have no cost, so they are kept out of the margin and listed as Not costed yet.'], tips: ['Cost is the cost posted when the goods left stock, never today\'s purchase price.', 'Reports marked needs data show what the books are missing instead of figures.'] },
  'reports:sales-performance': { purpose: 'How sales are going against target and where they come from: monthly targets per salesman, the salesman leaderboard, revenue by region and area with the top salesman in each, what each type of customer buys, and new, returning and slipping customers.', steps: [
    { title: 'Set and track targets', clicks: [
      { do: 'Open the Targets tab and pick a month.', see: 'Each salesman\'s target, what they have sold, the month-end forecast at the current pace, what is still to sell and how much is needed per day.' },
      { do: 'Type a new figure in the Monthly targets grid and press Enter.', see: 'The target is saved for that salesman and month, and the change is in the audit log.' },
      { do: 'To plan ahead, pick a month next to Copy, enter a raise such as 10% and click Copy.', see: 'That month\'s targets are copied to the next three months, raised by the percentage.' },
    ] },
    { title: 'See who sold the most, where and to whom', clicks: [
      { do: 'Choose a period at the top: this month, last month, the last 30 or 90 days, year to date or your own dates.' },
      { do: 'Salesman leaderboard ranks salesmen by net sales, with growth on the previous period, margin, new customers won, collections and target achieved.', see: 'The margin is on the sales whose goods have gone out; the rest show as Not costed yet.' },
      { do: 'Regions & areas shows sales by region or by area, and who leads each one. The heat table shows every salesman\'s sales in every area.' },
      { do: 'Business types shows which kind of business buys the most (contractors, hospitality, facility management…): sales, customers, spend per customer and growth, and the heat table shows what each business type buys by item category, brand or top items. Switch Group customers by to see customer type, ABC slab or region instead.' },
      { do: 'Customer base lists every customer as New, Returning, Slipping or Dormant, with their ABC class. Click a customer to open their card.' },
    ] },
    { title: 'Share or change it', clicks: [
      { do: 'Above the page, click Preview to see it on paper, Print to print it, or Export and choose Excel, PDF, CSV or HTML.' },
      { do: 'Click Open in report builder to change the columns, group by something else, add a chart and save it for the company.' },
    ] },
  ], terms: ['Sales target', 'ABC class', 'Gross margin'] },
  'reports:stock-valuation': report('How many of each item you have at each location on a date, and what that stock is worth at average cost.', { terms: ['On hand', 'Warehouse'] }),
  'reports:ledger': report('Every stock movement (receipts, deliveries, transfers, counts) in date order, with the running balance. Use it to answer "where did this stock go?"', { extra: [{ do: 'Click a document number such as SO-0104 or TRF-0042 to open what caused the movement.' }] }),
  'reports:in-transit': report('Transfers that have left one warehouse but are not yet received at the other, and how many days they have been on the road.', { flows: ['transfer'], terms: ['In transit'] }),
  'reports:low-stock': report('Items where available stock is below the reorder level, with stock at other locations you could transfer from.', { extra: [{ do: 'Click Transfer on a row to move stock from another warehouse, or Purchase to buy more.', see: 'The new document opens with the item and warehouses already filled in.' }], flows: ['low-stock'], terms: ['Reorder level', 'Available'] }),
  'reports:stock-status': report('For each item and warehouse: what is on hand, what is sold on open sales orders and not yet delivered (committed), what is free (available, never below 0), the part of it stock does not cover (back order), what is on the way on transfers (in transit) and what is coming on purchase orders (on order).', { extra: [{ do: 'Click a figure such as Back order or On order to see the sales orders, transfers or purchase orders behind it, and open one from there.' }], terms: ['Available', 'Back order', 'In transit'] }),
  'reports:procurement-status': report('Every open purchase order line: what was ordered, what has arrived and what is still to come, with late orders flagged.', { flows: ['procure-to-pay'] }),
  'reports:receivables-aging': report('Unpaid customer invoices grouped by how late they are. Chase the oldest first.', { extra: [{ do: 'Click a customer name to see all their invoices, or an invoice number to record a payment.' }], flows: ['quote-to-cash'], terms: ['Receivables', 'Ageing'] }),
  'reports:stock-aging': report('How long your current stock has been sitting, in age bands. Old stock ties up money: consider a discount or a transfer to a busier branch.'),
  'reports:sales-margin': report('Delivered sales with revenue, cost of goods sold and gross margin, so you can see what really makes money.', { terms: ['Cost of goods sold (COGS)', 'Gross margin'] }),
  // ---------- Inventory ----------
  'inventory:home': home('stock', ['transfer', 'low-stock', 'count']),
  'inventory:items': { purpose: 'Your product list (item master): code, barcode, unit, category, cost, selling price and reorder level for every item you keep or sell.', steps: [
    { title: 'Find an item', clicks: [
      { do: 'Type in Filter this list, or scan a barcode anywhere in the app.', see: 'The item opens with stock at every location and its recent movements.' },
    ] },
    { title: 'Add an item', clicks: [
      { do: 'Click New item.' },
      { do: 'Fill in the SKU (a short code like LED-12), the name, unit, category, cost and list price. Add the brand and barcode if it has them.' },
      { do: 'Set the reorder level: below this quantity the item shows as low stock.' },
      { do: 'Tick batch or serial tracking only if you must trace lots or individual units.' },
      { do: 'Click Save.' },
    ] },
    { title: 'Change a price or reorder level', clicks: [{ do: 'Double-click the price or reorder level in the list, type the new value and press Enter.' }] },
    { title: 'Give an item its own ledger accounts (Owner and Finance)', clicks: [
      { do: 'Open the item and click Change under Ledger accounts, or go to Ledger accounts on the item form.' },
      { do: 'Choose an account only for the entries that need their own, such as income, expense or stock. Income lists every ledger under Income, and Expense every ledger under Expenses. + New makes one without leaving the form.', see: 'Entries posted from now on go there. Everything left on Usual posts as before. A credit note goes back to the same income account.' },
    ] },
  ], mistakes: ['Two items with the same product under different codes. Search before you add.', 'Leaving the reorder level at 0: the item will never show as low stock.'], terms: ['SKU', 'Barcode', 'Unit (UOM)', 'Reorder level'] },
  'inventory:stock': { purpose: 'A grid of every item against every warehouse. Red cells are below the reorder level.', steps: [
    { title: 'Read the grid', clicks: [
      { do: 'Choose a branch at the top to see only its warehouses.' },
      { do: 'Click an item to open it and start a transfer from where there is spare.' },
    ] },
  ], flows: ['transfer', 'low-stock'], terms: ['Available', 'On hand'] },
  'inventory:transfers': { purpose: 'Move stock between warehouses: prepare a draft, dispatch it, then receive it at the other end.', steps: [
    list('transfers', 'New transfer'),
    { title: 'Send stock', clicks: [
      { do: 'Click New transfer. Choose From and To.' },
      { do: 'Scan or type each item, press Enter and type the quantity.', see: 'You see how many are available at the source.' },
      { do: 'Click Save, then Submit when it leaves.', see: 'Status becomes In Transit.' },
    ] },
    { title: 'Receive stock', clicks: [{ do: 'Open a transfer that is In Transit, check what arrived, type any shortfall and click Receive quantities.', see: 'Status becomes Received, or Partially Received if something is missing.' }] },
  ], mistakes: ['Receiving before the goods are physically there.', 'Dispatching from the wrong warehouse: check From before you click Submit.'], flows: ['transfer'], terms: ['Stock transfer', 'In transit'] },
  'inventory:pick-lists': { purpose: 'Collect the goods for several customer orders in one walk round the warehouse. The list merges the same item from different orders, puts the lines in shelf order and suggests which batch to take. Delivering it delivers and invoices every order.', steps: [
    { title: 'Make a pick list', clicks: [
      { do: 'Choose the warehouse at the top right.', see: 'Orders ready to pick lists every confirmed order there with goods still to deliver.' },
      { do: 'Tick the orders going out together, for example everything for today\'s van, and click Create pick list.', see: 'A pick list such as PL-0001 opens, one line per item, in shelf order (A-01-1, A-01-2 …).' },
      { do: 'Click Print pick sheet and give it to the storekeeper.' },
    ] },
    { title: 'Record what was picked', clicks: [
      { do: 'Type the quantity actually picked next to each line. Leave it as it is if everything was found.' },
      { do: 'Click Confirm picked.', see: 'If something was short, it comes off the most recent order first, so older orders go out complete.' },
    ] },
    { title: 'Send it', clicks: [
      { do: 'Click Deliver and invoice when the goods leave.', see: 'Each order gets its own delivery note and tax invoice, and the stock goes down.' },
    ] },
  ], mistakes: ['Picking from a different batch than the one suggested: the oldest stock then expires on the shelf.', 'Confirming the full quantity when an item was short: the delivery note will not match what the customer gets.'],
  flows: ['pick-pack'], terms: ['Pick list', 'Shelf location', 'FEFO'], tips: ['An order on credit hold cannot be picked until Finance releases it.'] },
  'inventory:back-orders': { purpose: 'Every confirmed sales order line still waiting for stock. When an order is confirmed it holds what is free in its warehouse, and the rest of each line waits here. Stock that comes in (a goods receipt, a transfer, a return or a count that finds more) goes to these lines first: the line it was bought or moved for, then the oldest order.', steps: [
    { title: 'See what is waiting', clicks: [
      { do: 'Open Inventory, Back Orders. Choose a warehouse at the top right, or leave All warehouses.', see: 'One row per order line: how much was ordered, how much is held for it, how much is back-ordered and what other warehouses have free.' },
      { do: 'Click an order number to open the order in the side panel.' },
    ] },
    { title: 'Get the stock', clicks: [
      { do: 'To buy it, click Raise PO. The supplier it was last bought from and its price are filled in. Check them and click Raise PO.', see: 'A purchase order for the back-ordered quantity, to the order\'s warehouse. Its number shows under Sourcing.' },
      { do: 'To take it from another warehouse, click Request transfer, choose the warehouse and click Request transfer.', see: 'A draft transfer for what that warehouse has free. Dispatch it from Transfers.' },
      { do: 'Click Set date to record when the goods are expected, so Sales can tell the customer.' },
    ] },
    { title: 'When the goods arrive', clicks: [
      { do: 'Receive the purchase order or the transfer as usual.', see: 'The stock is held for the order at once and the line leaves this list. The order can then be delivered.' },
    ] },
  ], mistakes: ['Raising a second purchase order by hand for a line that is already being sourced: the line shows the first one under Sourcing.', 'Selling the arriving goods over the counter: they are already held for the waiting orders.'],
  terms: ['Back order'], tips: ['A line is sourced once. If its purchase order or transfer is cancelled, Raise PO and Request transfer come back.', 'Sales staff see the back orders in their branches but cannot source them.'] },
  'inventory:entries': { purpose: 'Stock that moves for reasons other than buying, selling or transfers: items used on a job or for display (material issue), items found or donated (material receipt), and stock count differences.', steps: [
    { title: 'Record a movement', clicks: [
      { do: 'Click Material issue to take stock out, or Material receipt to bring stock in.' },
      { do: 'Choose the warehouse, add the items and quantities and write the reason.' },
      { do: 'Click Save, then Submit on the draft. The stock and its value change on Submit.' },
    ] },
  ], mistakes: ['Using a material issue for a sale. Sales must go through a sales order so the customer is invoiced.'] },
  'inventory:count': { purpose: 'Count what is on the shelves and post the differences as gains or losses in one go.', steps: [
    { title: 'Count a warehouse', clicks: [
      { do: 'Choose the warehouse at the top.' },
      { do: 'Click Print count sheet and count each shelf. Tick Blind count to hide the system quantities from the counter.' },
      { do: 'Type the counted quantity next to each item. Fill with system quantities copies the system figures if you only want to change a few.' },
      { do: 'Click Save. The button shows how many items you have counted.', see: 'The count is kept as a draft under the Draft tab.' },
      { do: 'Check the differences and click Submit.', see: 'Differences post as gains or losses.' },
    ] },
  ], flows: ['count'], terms: ['Stock count'] },
  'inventory:batches': { purpose: 'Batches of the items tracked by batch, with their expiry dates: how much came in, how much was sold and how much is left. The seller can choose the batch on the sale; without a choice the batch that expires first goes, and never an expired one.', steps: [
    { title: 'Check expiry', clicks: [
      { do: 'Choose Expiring soon or Expired to see what needs action.' },
      { do: 'Click a lot to see where it is and which deliveries used it.' },
    ] },
    { title: 'Enter the batches of a line', clicks: [
      { do: 'On a goods receipt, a purchase bill or any form that brings stock in, type the quantity of the item and click Enter batch under it.', see: 'A panel opens at the side, or from the bottom on a phone. The line itself stays one short row.' },
      { do: 'Type the batch number, the made-on date and the expiry.' },
      { do: 'The goods came in several batches? Click Add another batch and give each its own quantity and dates.', see: 'The panel adds the batches up against the quantity of the line and marks the one that expires first.' },
      { do: 'Click Done.', see: 'The line shows the batch, or how many there are, such as 3 batches.' },
    ] },
    { title: 'Choose the batches of a sale', clicks: [
      { do: 'Leave the button under the quantity on Auto and the batch that expires first goes.' },
      { do: 'To send another one, click that button and click Sell from this, or type how much to take from each batch.' },
      { do: 'Click Use these batches.', see: 'The line shows what you chose. Nearest expiry first in the panel goes back to Auto.' },
    ] },
  ], terms: ['Batch / lot'] },
  'inventory:serials': { purpose: 'Every unit of serial-tracked items: where it is, who bought it and whether it is still under warranty.', steps: [
    { title: 'Find a unit', clicks: [
      { do: 'Type the serial number in Filter this list.', see: 'You see its warehouse, or the customer and invoice it was sold on, and the warranty end date.' },
    ] },
  ], flows: ['service-call'], terms: ['Serial number'] },
  'inventory:variants': { purpose: 'Products that come in sizes, colours or wattages. You set up one template, and each combination becomes its own item with its own barcode, stock and price.', steps: [
    { title: 'Create variants', clicks: [
      { do: 'Click New template, name it and add the attributes, for example Wattage 12/18/24 and Colour 30/40/65.', see: 'Every combination is created as an item, such as PNL-SLIM-18-40.' },
      { do: 'The grid shows stock for each combination. Click Reprice all to change every variant\'s price at once.' },
    ] },
    { title: 'Add an attribute or more variants to a family you already have', clicks: [
      { do: 'Pick the family and click Add attributes or variants.' },
      { do: 'Tick new values, or a new attribute and its values. Say which value the variants made so far have.' },
      { do: 'Leave ticked only the variants you want under Variants to make, and click Save.', see: 'They join the same family, so reports by family count the old and the new ones together.' },
    ] },
  ], mistakes: ['Selling the template itself: orders and the till always use a variant.'], terms: ['Variant'] },
  'inventory:quality': { purpose: 'Check received goods against a quality template. Rejected units open a non-conformance report (NCR) with a decision and a fix.', steps: [
    { title: 'Inspect a receipt', clicks: [
      { do: 'Pick a receipt waiting for inspection.', see: 'The sample size is worked out from the lot size.' },
      { do: 'Enter readings or tick pass or fail, and the rejected quantity. Click Save inspection.' },
    ] },
    { title: 'Decide what to do with rejects', clicks: [{ do: 'Under Non-conformance reports, click Decide, choose Return to supplier or Scrap and click Save decision. Click Close report when it is fixed.' }] },
  ], flows: ['quality'], terms: ['NCR'] },
  // ---------- Procurement ----------
  'procurement:home': home('buying', ['procure-to-pay', 'material-request']),
  'procurement:orders': { purpose: 'Your orders to suppliers. Receive goods against them fully or in parts, record the supplier\'s bill and return faulty goods.', steps: [
    list('orders', 'New purchase order'),
    { title: 'Order from a supplier', clicks: [
      { do: 'Click New purchase order. Choose the supplier and the warehouse to deliver to.', see: 'The supplier\'s contact, phone, email, address and TRN show under the name.' },
      { do: 'Add each item, quantity and price, and the date you expect it.' },
      { do: 'Click Save.', see: 'The order is kept under the Draft tab. Nothing is ordered yet.' },
      { do: 'Click Submit.', see: 'The order shows as Pending receipt, or waits for approval if Workflow Studio asks for it.' },
    ] },
    { title: 'When goods arrive', clicks: [
      { do: 'Open the order and click Receive goods. In the popup lower Receive now if only part came, and add freight or duty under Landed costs.' },
      { do: 'Click Save, then Submit on the draft.', see: 'The goods receipt (GRN) gets its number and stock goes up.' },
      { do: 'Click Record supplier bill when their invoice comes, or Return goods for anything faulty.' },
    ] },
    CC_STEPS('the item\'s, then the supplier\'s.'),
  ], mistakes: ['Receiving the full quantity when only part arrived.'], flows: ['procure-to-pay', 'purchase-return'], terms: ['Purchase order (PO)', 'GRN'] },
  'procurement:requests': { purpose: 'Branches and sites ask for items here. Once approved, fill the request from a warehouse with spare stock, or ask suppliers for quotes.', steps: [
    list('requests', 'New material request'),
    { title: 'Ask for items', clicks: [
      { do: 'Click New material request, choose where they are needed and by when, add items and click Save, then Submit.', see: 'It shows Awaiting approval.' },
    ] },
    { title: 'Fill a request', clicks: [{ do: 'Open an approved request. Transfer from the warehouses listed as having spare, or request supplier quotes for the rest.' }] },
  ], flows: ['material-request'], terms: ['Material request (MR)'] },
  'procurement:rfqs': { purpose: 'Ask several suppliers for prices on the same items and compare them side by side, with each supplier\'s scorecard grade.', steps: [
    list('requests for quotation', 'New request for quotation'),
    { title: 'Compare and award', clicks: [
      { do: 'Click New request for quotation, add items and tick the suppliers. Click Save, then Submit.' },
      { do: 'To ask one more supplier after Submit, click Add supplier, tick them and click Add.', see: 'They get their own column. Prices already entered stay.' },
      { do: 'Type each supplier\'s prices as they reply.', see: 'The lowest price per item and the lowest total are highlighted.' },
      { do: 'Click Award and raise PO.', see: 'A purchase order is created for the winning supplier.' },
    ] },
  ], flows: ['procure-to-pay'], terms: ['RFQ', 'Supplier scorecard'] },
  'procurement:receipts': { purpose: 'Every goods receipt (GRN) posted against a purchase order, so you can check what came in and when. Start a new one here too.', steps: [
    { title: 'Receive goods', clicks: [
      { do: 'Click New goods receipt.', see: 'No order is listed yet.' },
      { do: 'Choose the supplier. Only their purchase orders still waiting for goods are listed. Or type an order number in the filter. Then click the order the goods came in on.', see: 'The purchase order opens at its receive form.' },
      { do: 'Enter the quantities that arrived (all, or part) and click Receive.', see: 'Stock goes up, a GRN number is given and the order shows Partially received, or Pending billing once everything is in.' },
    ] },
    { title: 'Check a receipt', clicks: [{ do: 'Click a row to open the receipt and its purchase order.' }] },
  ], flows: ['procure-to-pay'], terms: ['GRN'] },
  'procurement:returns': { purpose: 'Goods sent back to suppliers, each with a debit note that reduces what you owe.', steps: [
    { title: 'Return goods', clicks: [
      { do: 'Click New purchase return and choose the supplier.', see: 'Only their purchase orders with received goods that can still go back are listed. Typing an order number in the filter finds it too.' },
      { do: 'Click the order, type the quantity going back on each line and the reason, then post.', see: 'Stock goes down and a debit note is raised against the supplier.' },
      { do: 'You can also start a return from the purchase order itself with Return goods.' },
    ] },
  ], flows: ['purchase-return'], terms: ['Debit note'] },
  'procurement:landed-costs': { purpose: 'Add freight, customs duty and clearing charges to the cost of the imported goods they relate to, so your margins show the true cost.', steps: [
    { title: 'Add a landed cost', clicks: [
      { do: 'Click Add landed cost and choose the goods receipt.' },
      { do: 'Type each charge, who bills it and their invoice number, and how to spread the charges (by value or by quantity). Save.', see: 'The items\' average cost goes up by their share.' },
    ] },
  ], terms: ['Landed cost'] },
  'procurement:lcs': { purpose: 'Imports paid through the bank. A letter of credit (LC) is the bank\'s promise to pay the overseas supplier once the shipping documents arrive. The bank blocks a cash margin from your account when it opens the LC. When the documents come, the bank pays the supplier: the margin covers part, and the rest is paid from your account, or lent to you as a trust receipt (TR) that you repay with interest after 60 to 180 days.', steps: [
    { title: 'Open an LC', clicks: [
      { do: 'Click Open an LC. Choose the supplier, the bank account, and type the bank\'s LC number, the amount and currency.' },
      { do: 'Enter the cash margin %, the bank charges, the latest shipment date and the expiry. Click Open LC.', see: 'The margin moves to LC Margin Deposits and the charges to Bank Charges.' },
      { do: 'If the bank amends it, click Edit on the LC to change its number, dates, payment terms or port. The amount, margin and charges are already posted, so they stay.' },
    ] },
    { title: 'Documents in, then settle', clicks: [
      { do: 'When the bank calls with the bill of lading and invoice, click Documents in on the LC.' },
      { do: 'Record the mill\'s invoice as a bill, then click Settle, pick the bill and choose Trust receipt loan or Paid from our account. For another currency, type the rate the bank used that day.', see: 'The bill is paid, and a difference in the rate is posted as an exchange gain or loss. A trust receipt shows under Trust receipts with its due date and interest.' },
    ] },
    { title: 'Repay a trust receipt', clicks: [{ do: 'Click Repay on the trust receipt when the bank debits you.', see: 'The loan is cleared and the interest for the days it ran goes to Interest on Trust Receipts.' }] },
  ], mistakes: ['Settling before the documents are in: record them first, so the dates match the bank\'s.', 'Forgetting a TR due date: the Due in 14 days card lists the ones coming up.'] },
  'procurement:advances': { purpose: 'Money you pay a supplier or subcontractor before their bill: a mobilisation advance on a contract, or a deposit before an import ships. The advance is kept as money they owe you back, and is recovered from their bills so you never pay twice.', steps: [
    { title: 'Pay the advance', clicks: [
      { do: 'Click Pay an advance. Choose the supplier and, for an import, the purchase order.' },
      { do: 'Enter the amount and how much of each bill recovers it: 100% to take it all from the next bill, or a share such as 20% for a subcontractor\'s progress bills.', see: 'The bank goes down and Advances to Suppliers goes up.' },
    ] },
    { title: 'Recover it from their bills', clicks: [
      { do: 'When their bill is booked, open the advance. Their open bills are listed with the amount to recover worked out.' },
      { do: 'Check the amount and click Allocate.', see: 'The bill needs that much less cash, and the advance shows what is left to recover.' },
      { do: 'Pay the rest of the bill as usual from Supplier Payments.' },
    ] },
  ], mistakes: ['Paying the full bill before recovering the advance: the supplier is then paid twice. Recover first, then pay what is left.', 'Recovering 100% from a progress bill when the contract says 20%: the subcontractor runs short of cash and the account no longer matches the contract.'], flows: ['advance'], terms: ['Supplier advance', 'Advance recovery'] },
  'procurement:scorecards': { purpose: 'Each supplier scored out of 100: on time 40, quality 30, quantity filled 20 and price 10. Grades A to D help you pick suppliers.', steps: [
    { title: 'Read the scores', clicks: [{ do: 'Choose the period at the top right, or Custom dates for your own From and To.' }, { do: 'Click a supplier to see their late orders, rejected goods and price history.' }] },
  ], terms: ['Supplier scorecard'] },
  // ---------- Sales ----------
  'sales:home': home('selling', ['quote-to-cash', 'quick-sale']),
  'sales:pos': { purpose: 'The shop till. Scan or tap items, take cash or card, and close the shift by counting the drawer. Every sale is a tax invoice.', steps: [
    { title: 'Start the day', clicks: [{ do: 'Type the starting cash (float) and click Open shift.' }, { do: 'To rename a till or sell from another store, click Edit till while no shift is open (Owner and Finance).' }] },
    { title: 'Sell', clicks: [
      { do: 'Scan items or tap them. Change quantities in the basket.' },
      { do: 'Take cash, or click All on card and type the approval code. Click Charge.', see: 'The sale is saved and the basket clears.' },
    ] },
    { title: 'End the day', clicks: [{ do: 'Click Count the drawer, type the cash counted (and a note if it is more than AED 50 out) and click Close shift.', see: 'The Z report is saved under Closed shifts.' }] },
  ], flows: ['pos'], terms: ['POS', 'Shift / Z report'] },
  'sales:enquiries': { purpose: 'Customer requests for prices by phone, email, WhatsApp or walk-in. Prepare the quotation from here.', steps: [
    list('enquiries', 'New enquiry'),
    { title: 'Turn an enquiry into a quote', clicks: [
      { do: 'Open the enquiry and click Prepare quotation.', see: 'A Draft quotation opens with the same lines.' },
      { do: 'If the customer bought elsewhere, type the reason and click Mark lost.' },
    ] },
  ], flows: ['quote-to-cash'], terms: ['Enquiry'] },
  'sales:quotations': { purpose: 'Prices you offer customers. Accepting one creates the sales order with the same lines.', steps: [
    list('quotations', 'New quotation'),
    { title: 'Make a quotation', clicks: [
      { do: 'Click New quotation. Choose "From an enquiry", then the customer and one of their enquiries, or "Direct quote" and add the customer and items.' },
      { do: 'Check the prices and click Save, then Submit.', see: 'Save waits until there is a customer and an item line, and says which is missing. After Submit it is Ready to send. The button says Send for approval when Workflow Studio asks for it.' },
      { do: 'Click Email or WhatsApp to send it, or Mark as sent after handing it over.', see: 'The status becomes Sent.' },
    ] },
    { title: 'Send the item pictures to the customer', clicks: [
      { do: 'Add the picture on the item itself, in Items. The item then shows under Item pictures beside its quotations and orders.', see: 'Click a picture there to see it larger.' },
      { do: 'Open the quotation or the sales order and click Preview / PDF.', see: 'The pictures print under Item pictures, above the signatures, each with its line number and name. The PDF, the email and WhatsApp have the same page. An item without a picture is left out.' },
      { do: 'On the preview click Customise. Untick Item pictures to leave them out, or tick it on another document, such as the proforma, to have them there too. Someone who may change the settings can save it for everyone.' },
    ] },
    { title: 'Send a new version', clicks: [
      { do: 'On a sent or expired quotation click Revise, change what is different and click Save.', see: 'The new version has the same number with -R1, -R2 and so on. The one before it is marked Revised: it stays readable but can no longer be accepted.' },
      { do: 'Open any version from Versions on the quotation.' },
    ] },
    { title: 'Customer answers', clicks: [{ do: 'Open the quotation and click Make sales order, or Customer declined with a reason. If the customer took only some lines or part of a quantity, type what was declined and why in the popup and click Continue; the order opens with what was accepted. Save it, then Submit.' }] },
  ], mistakes: ['Letting quotations expire unnoticed: check the Expired tab weekly.'], flows: ['quote-to-cash'], terms: ['Quotation (QT)'] },
  'sales:orders': { purpose: 'Customer orders. A submitted order reserves stock; its delivery note takes the stock out, and the tax invoice follows for what was delivered.', steps: [
    list('orders', 'New sales order'),
    { title: 'Deliver', clicks: [
      { do: 'Open the order and click Create delivery note. Lower Deliver now for a part delivery, click Save, then Submit on the draft.', see: 'Stock goes down and the delivery note gets its number.' },
      { do: 'Click Invoice delivered goods, check the draft and click Submit.', see: 'The tax invoice is posted for what went out.' },
      { do: 'Deliver and invoice together does both from one draft, for roles that may do both.' },
      { do: 'Click Proforma invoice if the customer must pay before delivery.' },
    ] },
    { title: 'See what is invoiced and what changed', clicks: [
      { do: 'Open the order and look at Amounts on the side.', see: 'Invoiced so far shows the share already on invoices, and Left to invoice (before VAT) what is still to come.' },
      { do: 'Read the note above the lines when the order came from a quotation.', see: 'It lists each price or quantity changed, and each item added or left out. It only informs: nothing is held back.' },
    ] },
    CC_STEPS('the item\'s, then the customer\'s, then the salesman\'s.'),
  ], mistakes: ['Delivering an order that is On credit hold: Finance must release it first.'], flows: ['quote-to-cash', 'quick-sale'], terms: ['Sales order (SO)', 'Credit hold', 'Proforma invoice'] },
  'sales:invoices': { purpose: 'Tax invoices to customers, with 5% VAT. Raise an invoice directly (goods leave the warehouse in the same step), or let a sales order\'s delivery raise it. Record payments, print invoices and start returns from here.', steps: [
    { title: 'Raise a sales invoice directly', clicks: [
      { do: 'Click New invoice.', see: 'The New sales invoice panel opens.' },
      { do: 'Choose the customer, the invoice date and the warehouse the goods go from.', see: 'Their phone, email, address and TRN show under the name, and only their orders waiting to be invoiced are offered. Credit limit and overdue warnings show at once if the customer is over their limit.' },
      { do: 'Scan or type each item, then the quantity, unit price and any discount. Available stock, the last price they paid and the bottom price show under each line.' },
      { do: 'Click Save, then Submit on the draft.', see: 'Stock is issued, the tax invoice is posted with VAT, and it opens ready to print. Behind it a sales order and delivery note are made so every report stays the same.' },
      { do: 'If the customer is over the credit controls, it is saved as a sales order on credit hold instead; deliver it once Finance releases it.' },
    ] },
    { title: 'Make a cash sale', clicks: [
      { do: 'On the new invoice, set Sale type to Cash sale.', see: 'A Payment section shows under the total, filled with the whole amount paid in cash.' },
      { do: 'Choose Paid by: Cash, Card, Bank transfer or Cheque. Check Received into and the amount, and type a reference if there is one.', see: 'Received into follows how it was paid. A smaller amount leaves the rest to be paid on the invoice.' },
      { do: 'If the money has not come yet, choose Not paid yet.', see: 'The invoice stays unpaid and is followed up on Cash Sales Collection.' },
      { do: 'Click Save, then Submit on the draft.', see: 'The invoice and its receipt are recorded together, with the delivery note if you may send goods, and the invoice shows as paid.' },
    ] },
    { title: 'Collect payment', clicks: [
      { do: 'Click Receive payment to record money against one or several invoices of a customer, or open an invoice, click Receive payment, then Save and Submit.' },
      { do: 'Choose the Overdue tab to see who to chase.' },
    ] },
    { title: 'Other actions', clicks: [{ do: 'Preview / PDF for the customer’s copy (save it as PDF or HTML, or print it), or Return goods to issue a credit note.' }] },
    CC_STEPS('the item\'s, then the customer\'s, then the salesman\'s.'),
  ], mistakes: ['Raising a direct invoice for goods already invoiced from a sales order: use the order\'s delivery instead, or the goods are issued twice.'], flows: ['direct-invoice', 'quote-to-cash', 'sales-return'], terms: ['Tax invoice (INV)', 'TRN'] },
  'sales:returns': { purpose: 'Goods customers sent back. Each return puts the stock back and issues a credit note that reverses the sale and its VAT.', steps: [
    { title: 'Return goods', clicks: [
      { do: 'Click New sales return and choose the customer.', see: 'Only their invoices with goods that can still come back are listed.' },
      { do: 'Click the invoice. Or type an invoice number or an item in the filter to find it.', see: 'The return form opens with what can be returned on each line.' },
      { do: 'Enter the quantities coming back, the reason and the warehouse, click Save, then Submit on the draft.', see: 'Stock goes back and a credit note (CN) reduces what the customer owes.' },
      { do: 'Or open the invoice and click Return goods.' },
    ] },
  ], flows: ['sales-return'], terms: ['Credit note'] },
  'sales:commissions': { purpose: 'What each salesperson earns: a percentage of the money their customers actually paid in the month (VAT taken out), with a higher rate on everything above their monthly target. Approved commissions are paid with the payroll.', steps: [
    { title: 'Check a month', clicks: [
      { do: 'Choose the month at the top right. Last month is shown first, because its collections are complete.' },
      { do: 'Read each salesperson\'s line: what they collected, how far they got to target and the commission.', see: 'For example "AED 150,000 collected, 125% of target, commission AED 3,300".' },
      { do: 'Click Details to see every payment that earned commission. Click a line to open the invoice.' },
    ] },
    { title: 'Approve and send to payroll', clicks: [
      { do: 'Click Approve and send to payroll (Finance).', see: 'The Approved tile shows a number such as COM-0001 and the payroll month it will be paid in.' },
      { do: 'In HR › Payroll, run (or recalculate) that month\'s payroll.', see: 'A Commission column appears, and each payslip shows Sales commission.' },
    ] },
    { title: 'Change a plan', clicks: [
      { do: 'In Commission plans, click Change next to a salesperson, enter the rate, the monthly target and the rate above target, and click Save plan.' },
      { do: 'Paid on is what the rate is taken on: money collected, sales invoiced or gross profit. You can add an amount for each new customer.' },
      { do: 'To change who looks after a customer, open the customer in CRM and set Salesperson.' },
    ] },
    { title: 'Take commission back on returns', clicks: [
      { do: 'Finance ticks Commission is taken back when a sale is returned.', see: 'It starts with the first month that is not approved yet.' },
      { do: 'Click Details on a salesperson to see each credit note or refund that was taken back. What a month did not earn enough for comes off the next one.' },
    ] },
    { title: 'Let the sales manager agree first', clicks: [
      { do: 'Finance ticks The sales manager agrees each month before it is approved.' },
      { do: 'The sales manager opens the month and clicks Agree.', see: 'Finance now sees Approve. If a figure changes before that, the month has to be agreed again.' },
    ] },
  ], mistakes: ['Approving the current month before it ends: later payments in the month are then left out. Approve last month instead.', 'Expecting commission on unpaid invoices: only money received counts.'],
  flows: ['commissions', 'payroll'], terms: ['Commission', 'Sales target'], tips: ['If the payroll for a month is already approved, its commission is paid with the next month\'s payroll instead.'] },
  'sales:commission-dashboard': { purpose: 'Sales, targets and commission for a period. A salesman sees only their own figures; a manager sees everyone.', steps: [
    { title: 'Read the figures', clicks: [
      { do: 'Choose the period above the figures.' },
      { do: 'Read the six commission figures: estimated, earned, pending approval, pending collection, approved and paid.', see: 'Estimated counts everything sold. Earned is the part the policy has released.' },
      { do: 'Managers: choose a salesman, or click a line in the table, to see one person.' },
    ] },
  ], flows: ['commission-management'], terms: ['Commission', 'Sales target'], tips: ['Pending collection is commission that waits for the customer to pay.'] },
  'sales:commission-policies': { purpose: 'The rules commission is worked out by. The company makes and changes them here, without a developer.', steps: [
    { title: 'Set up a policy', clicks: [
      { do: 'Click New policy and choose the template closest to what you pay, or a plan you already have in Sales Commissions.' },
      { do: 'Fill in the name, the start date and your own rates. Only the fields the method needs are shown.' },
      { do: 'Choose when the commission is released: when invoiced, as the customer pays, when paid in full, when a target is reached, on approval, or by a step of your own logic.' },
      { do: 'Under Who and what it covers, leave a list as it is for all of them, or add the salesmen, teams, branches, customers and products it is for.' },
      { do: 'Click Save.', see: 'The policy is a draft. It pays nothing yet.' },
      { do: 'Open it and click Activate.', see: 'Commission is worked out from its start date.' },
    ] },
    { title: 'Build your own rule in steps', clicks: [
      { do: 'Click New policy and, under Custom logic, choose the rule closest to yours, or Build your own. On a policy that is open for editing, click Custom logic under How commission is worked out.' },
      { do: 'Give each step a name and choose what it does: Calculate, Read from a table, If, then, otherwise, or Type a formula.', see: 'Each step can use the figures of the period, your own figures, and the steps above it.' },
      { do: 'Fill in your rates. Under Add a step, add as many steps as the rule needs, up to 20.', see: 'Under each step, its result on example figures. A step that cannot be worked out says why.' },
      { do: 'Under The commission is, choose the step whose result is paid.' },
      { do: 'Change the example figures under Try it until the answer is what you expect, then click Save.' },
      { do: 'Click Test it to see what the rule would have paid on past sales.', see: 'Click a salesman for every figure and every step.' },
    ] },
    { title: 'Pay by the share of overdue collected', clicks: [
      { do: 'Click New policy and choose % of profit, by overdue collected.' },
      { do: 'Type your percentage in the first step.' },
      { do: 'Under When it is released, choose what happens to the part that is not paid: held for the next period, or lost.' },
      { do: 'Click Save, then Test it, then Activate.', see: 'If 70% of the overdue was collected in the month, 70% of the commission is released when the month is over.' },
    ] },
    { title: 'Work out last month on a fixed day', clicks: [
      { do: 'Open the policy form and, under When it is released, choose the Calculation day, such as day 9.', see: 'An example with dates is under the field: December is worked out on 9 January.' },
      { do: 'Choose the Payment day, such as day 10, if commission is paid on a fixed day too.' },
      { do: 'Click Save.', see: 'Until that day, commission shows Waiting for the calculation day. On the day, everything of the month before is released by the rule of the policy, with what was paid and what is overdue as of that day.' },
      { do: 'Send it for approval and prepare the settlement.', see: 'The settlement is dated on the payment day. Submit appears when that day comes.' },
    ] },
    { title: 'Take overhead off the profit', clicks: [
      { do: 'In a policy paid on profit, find Overhead cost under How commission is worked out.' },
      { do: 'Under Take off the profit, choose a share of sales, of what the goods cost, or of gross profit, and type the percentage.', see: 'Sales of 100,000 that cost 70,000 make 30,000. With overhead at 10% of sales, commission is worked out on 20,000.' },
      { do: 'Click Save, then Test it.', see: 'Open any sale to read the gross profit, the overhead and what is left.' },
    ] },
    { title: 'Add a figure of your own', clicks: [
      { do: 'In any list of figures inside a step, choose + New figure of your own.' },
      { do: 'Give it a name, say what it is, and click Save.', see: 'It is chosen in the step. Enter it for each salesman on Sales Targets.' },
    ] },
    { title: 'Copy or delete a policy', clicks: [
      { do: 'Open the policy and click Copy at the top for a new one filled in from it.' },
      { do: 'Delete is beside it while the policy is a draft.', see: 'A policy that was used is stopped with Stop using it, not deleted.' },
    ] },
    { title: 'Test a policy', clicks: [
      { do: 'Click Test it on the policy or on its form, or Test and compare above the list.' },
      { do: 'Choose past sales and a period, or type sample sales.' },
      { do: 'Click Work it out.', see: 'The commission of each policy, each salesman and each sale. Nothing is saved or booked.' },
      { do: 'Tick more than one policy to compare them.' },
    ] },
    { title: 'Change a policy that is in use', clicks: [
      { do: 'Open the policy and click Edit at the top.' },
      { do: 'Change what you need, choose the first day of the month it applies from, and write the reason.' },
      { do: 'Click Save.', see: 'A new version. Commission already approved keeps its old version.' },
    ] },
    { title: 'Work an approved period out again', clicks: [
      { do: 'Open the policy and find the period under Periods worked out.' },
      { do: 'Click Use the latest version and write the reason.', see: 'Any difference from what was approved waits for a new approval.' },
    ] },
    { title: 'Set how commission is booked and paid', clicks: [
      { do: 'Click Settings.' },
      { do: 'Choose the expense account, the payable account, when the expense is booked, and whether it is usually paid with payroll or by a payment voucher.' },
    ] },
  ], flows: ['commission-management'], terms: ['Commission', 'Sales target'], tips: ['Priority 1 goes first when two policies fit the same sale. Tick Another policy may pay on the same sale too to let both pay.', 'Profit is sales before VAT, less returns, less what the goods cost.', 'An invoice is overdue from the day after its due date, which is its date plus the credit days or payment terms of the customer.'] },
  'sales:commission-targets': { purpose: 'What each salesman should sell in each month. Commission policies and Sales Performance read the same targets.', steps: [
    { title: 'Set the targets of a year', clicks: [
      { do: 'Choose the year with the arrows.' },
      { do: 'Click a salesman.' },
      { do: 'Type each month, or type one amount and click Fill all, then click Save.', see: 'The year total and what was sold so far are in the table.' },
    ] },
    { title: 'Add another kind of target', clicks: [
      { do: 'Under Targets, click New target for a team, a branch, gross profit, quantity or new customers.' },
    ] },
    { title: 'Enter your own figures', clicks: [
      { do: 'Under Your own figures, choose the month. Click New figure if the figure is not there yet.' },
      { do: 'Click a salesman, type the figures and click Save.', see: 'Commission that uses them is worked out again.' },
    ] },
  ], flows: ['commission-management'], terms: ['Commission', 'Sales target'], tips: ['A month you have not set uses the standing monthly target from the Salesmen list.'] },
  'sales:commission-processing': { purpose: 'Every sale that earns commission, what it earned and how far it has come.', steps: [
    { title: 'Work commission out', clicks: [
      { do: 'It is worked out by itself every hour. To do it now, click Work it out.' },
      { do: 'Choose the period.' },
      { do: 'Look at the preview: the commission now, after, and the difference.', see: 'Under it, the sales that earn nothing, and why.' },
      { do: 'Click Save the figures.' },
    ] },
    { title: 'Check one sale', clicks: [
      { do: 'Click a line.' },
      { do: 'Read how the commission was worked out, item by item.', see: 'The four statuses: calculation, release, approval and payment.' },
    ] },
    { title: 'Send commission for approval', clicks: [
      { do: 'Click Prepare for approval.' },
      { do: 'Untick anyone who should wait, then click Save.', see: 'One draft sheet for each salesman, in Commission Approvals.' },
    ] },
    { title: 'Correct a commission by hand', clicks: [
      { do: 'Click Adjust by hand.' },
      { do: 'Choose the salesman, add or take off, the amount, and write the reason.' },
      { do: 'Click Save.', see: 'The adjustment goes on the next sheet and is approved like the rest.' },
    ] },
    { title: 'Share a sale between salesmen', clicks: [
      { do: 'Click the sale, then Share the sale.' },
      { do: 'Add each salesman and their share, write the reason, and click Save.', see: 'The shares must come to 100%.' },
    ] },
    { title: 'Send a rejected commission again', clicks: [
      { do: 'Click the sale, then Send again, and write the reason.' },
    ] },
  ], flows: ['commission-management'], terms: ['Commission', 'Sales target'], tips: ['Returns, credit notes and payments that bounce change the commission by themselves. If it was approved already, the difference waits for a new approval.'] },
  'sales:commission-approvals': { purpose: 'Commission sheets, one for each salesman: submitted, then approved or rejected.', steps: [
    { title: 'Submit a sheet', clicks: [
      { do: 'Click the sheet and check the sales on it.' },
      { do: 'Click Submit.', see: 'It follows the approval steps of Process Setup, then waits for the commission approval.' },
    ] },
    { title: 'Approve or reject', clicks: [
      { do: 'Click the sheet, or tick several.' },
      { do: 'Click Approve, or click Reject and write the reason.', see: 'Approved commission is owed to the salesman and can be paid.' },
    ] },
  ], flows: ['commission-management'], terms: ['Commission', 'Sales target'], tips: ['Nobody approves their own commission or a sheet they submitted, except an administrator.'] },
  'sales:commission-settlements': { purpose: 'Pay approved commission, with payroll or from the bank. Each amount is paid once.', steps: [
    { title: 'Pay approved commission', clicks: [
      { do: 'Click Pay commission.' },
      { do: 'Choose payroll or a payment voucher. For a voucher, choose the bank.' },
      { do: 'Untick anyone you do not pay now, then click Save.', see: 'When the policy has a payment day, the settlement is dated on it. To pay sooner, change the date to today.' },
      { do: 'Open the settlement and click Submit.', see: 'With payroll, it is on the next payroll run. With a voucher, it is paid and booked at once.' },
    ] },
    { title: 'Correct or delete a draft settlement', clicks: [
      { do: 'Click the settlement, then Edit or Delete at the top.', see: 'Once it is submitted, neither is there: cancel it instead.' },
    ] },
    { title: 'Cancel a settlement', clicks: [
      { do: 'Click the settlement, then Cancel the settlement, and write the reason.' },
    ] },
  ], flows: ['commission-management'], terms: ['Commission', 'Sales target'], tips: ['A salesman must be linked to an employee to be paid with payroll.'] },
  'sales:commission-reports': { purpose: 'Every commission report in one place, with the same filters.', steps: [
    { title: 'Open a report', clicks: [
      { do: 'Choose the report, the period and the filters.' },
      { do: 'Click a line to see the sales behind it.', see: 'Click a sale to see how it was worked out.' },
      { do: 'Click Export for Excel, PDF or CSV.' },
    ] },
    { title: 'Give a salesman their statement', clicks: [
      { do: 'Choose Salesman statement, the salesman and the period.' },
      { do: 'Read what was owed at the start, approved, paid and owed at the end.', see: 'Export it as a PDF to hand it over.' },
    ] },
  ], flows: ['commission-management'], terms: ['Commission', 'Sales target'] },
  'transactions:commission': { purpose: 'Every screen of Sales Commission Management: the dashboard, policies, targets, processing, approvals, settlements and reports.', steps: [
    { title: 'Use it', clicks: [{ do: 'Click a screen to open it. Start with Commission Policies.' }] },
  ], flows: ['commission-management'] },
  'sales:price-lists': { purpose: 'Different prices for different customers, such as wholesale, contractor or VIP. Quotations and orders start from the customer\'s list.', steps: [
    { title: 'Set up a list', clicks: [
      { do: 'Click New price list, name it and start from the standard prices plus or minus a percentage.' },
      { do: 'Double-click any price in the grid to change it.' },
      { do: 'Assign customers to the list in "Who buys on which list", or on the customer\'s record.' },
    ] },
    { title: 'Price several customers together', clicks: [
      { do: 'Under Customer groups, click New customer group. Give it a name, a discount and a price list.' },
      { do: 'Search and tick the customers, then Save. A customer is in one group at a time.' },
      { do: 'A customer\'s own fixed price, price list or discount is used before the group\'s.' },
    ] },
  ], terms: ['Price list'] },
  'sales:portal': { purpose: 'What your customers see when they sign in to your website: their orders, quotations, invoices to pay by card, statements and support.', steps: [
    { title: 'Give a customer access', clicks: [{ do: 'Under Who has access, click Invite and choose the customer contact. Click Remove to take access away.' }] },
    { title: 'See it as the customer', clicks: [{ do: 'The preview below shows the portal exactly as the customer sees it.' }] },
  ] },
  // ---------- Finance ----------
  'finance:home': home('money', ['month-end', 'pdc', 'procure-to-pay']),
  'finance:pnl': { purpose: 'Profit & Loss: income minus costs for a period. Did the company make money, and where? It opens by account group, with a total for each group; switch to Ledgers for a plain list of accounts.', steps: [
    { title: 'Read it', clicks: [
      { do: 'Set the dates in the row above the report.' },
      { do: 'Click any line to see the entries behind it in the General Ledger.' },
      { do: 'Click the arrow beside a group or a section to fold it and see only its total. Fold all and Open all do it for the whole statement.' },
      { do: 'Click Print to print or save as PDF.' },
    ] },
    { title: 'Put branches, departments or months side by side', clicks: [
      { do: 'In the row above the report, choose Columns: branch, department, project, cost centre, month, quarter or year. On a phone, tap Filters first.', see: 'One column for each, with a Total at the end. Amounts with no department, project or cost centre are in a column of their own, so the columns always add up.' },
      { do: 'The choice stays when you open Balance Sheet, Trial Balance or Cash Flow. Those two lists of balances show the balance at the end of each month, quarter or year, so they have no Total for periods.' },
      { do: 'Choose Total only to go back to one amount per line.' },
    ] },
  ], terms: ['Profit & Loss (P&L)', 'Gross margin'] },
  'finance:financial-statements': { purpose: 'All the financial statements on one page: Trial Balance, Profit & Loss, Balance Sheet, Cash Flow, Profit & Loss by Cost Centre and Budget vs Actual, as tabs under the title.', steps: [
    { title: 'Read them', clicks: [{ do: 'Click a tab to switch statement. The dates you pick carry over to the next tab, and the branch follows the top bar.' }, { do: 'Columns, in the row above the report, puts branches, departments, projects, cost centres or periods side by side. Click a line to see the entries behind it in the General Ledger. Preview, Print and Export, above the page, work on the tab you are on.' }] },
  ], terms: ['Trial balance', 'Profit & Loss (P&L)', 'Balance sheet'] },
  'finance:balance-sheet': { purpose: 'What the company owns (assets) and owes (liabilities) on a date, and the owners\' share (equity). Switch Ledgers / Groups to see it by account group, with sub-group totals you can fold open.', steps: [
    { title: 'Read it', clicks: [{ do: 'Choose the date. Click a line to see the entries behind it.' }, { do: 'Choose Columns to see branches, departments, projects or cost centres side by side, or the balances at the end of each month, quarter or year.' }] },
  ], terms: ['Balance sheet'] },
  'finance:trial-balance': { purpose: 'The closing balance of every account on a date. Your accountant uses it to check the books. Switch Ledgers / Groups to see it by account group, with sub-group totals you can fold open.', steps: [
    { title: 'Use it', clicks: [{ do: 'Choose the date. Click Export and choose a format to send it to your accountant.' }, { do: 'Choose Columns to see the net balance of every account per branch, department, project or cost centre, or at the end of each month, quarter or year.' }] },
  ], terms: ['Trial balance', 'Debit and credit'] },
  'finance:ledger': { purpose: 'Every entry to one account in date order, with the running balance.', steps: [
    { title: 'Look up an account', clicks: [{ do: 'Choose the account and the dates. Click a line to open the document that caused it.' }] },
  ], terms: ['General ledger'] },
  'finance:journal': { purpose: 'All accounting entries: the automatic ones from documents and the manual ones your accountant makes.', steps: [
    { title: 'Find or add an entry', clicks: [
      { do: 'Use the tabs (Sales, Purchases, Stock, Payments, Payroll, Manual) to filter.' },
      { do: 'To correct something manually, click New journal entry, add lines whose debits equal credits and click Save, then Submit on the draft.' },
    ] },
    { title: 'Split a journal between cost centres', clicks: [
      { do: 'In New journal entry, choose Cost centre once for the whole journal.' },
      { do: 'To split it, add a line for each part, click By line and choose the cost centre of each line in the side panel.', see: 'Each line shows its account and amount. A line left blank uses the journal\'s cost centre.' },
      { do: 'Click Save, then Submit on the draft.', see: 'Profit & Loss by cost centre shows each part under its own. A journal made recurring repeats the same split.' },
    ] },
  ], mistakes: ['Using a manual journal to fix stock or an invoice. Use the right document (return, credit note, count) so stock and customer balances also change.'], terms: ['Journal entry', 'Debit and credit'] },
  'finance:accounts': { purpose: 'The chart of accounts: the headings money is recorded under, filed in groups and sub-groups. Group totals roll up from the accounts and sub-groups beneath them. System accounts are used by automatic postings and cannot be removed.', steps: [
    { title: 'Add a group or sub-group', clicks: [
      { do: 'Click Sub-group on any group row, or click the group name (main groups such as Fixed Assets too) and type in Add a sub-group here.', see: 'It takes the nature of the group above it: a group under Sundry Debtors is an asset group.' },
      { do: 'In a group panel, Move an account here brings an existing account into the group, and New account here adds one.' },
      { do: 'Sub-groups can have their own sub-groups, as deep as you need.' },
    ] },
    { title: 'Add an account', clicks: [{ do: 'Click New account, give it a name and choose the group or sub-group it goes under. Its ledger code is given automatically from the group (the next free code after the highest one in it) and its type (asset, liability, equity, income, expense) comes from the group too. Click Save.' }] },
    { title: 'Find the accounts your company added', clicks: [
      { do: 'Look for the tag Your own beside the name. The line under the title says how many accounts and groups were added by you.' },
      { do: 'Accounts that may be the same lists names that look alike, such as Petty Cash New and Petty Cash. Open each, move its use to one account and switch the other off.', see: 'The form of a new account also says when one like it is already in the chart.' },
    ] },
    { title: 'Move or rename', clicks: [
      { do: 'Click an account to rename it or move it to any group: Under (group) lists them all, with + New group at the top. Click Open ledger to see its postings.', see: 'Its nature follows the group. When it changes, for example from income to expense, the form says so before you save.' },
      { do: 'Click one of your own groups to rename it, move it under any other group (what is in it moves too), or delete it once it is empty. The primary groups (such as Current Assets or Indirect Expenses) are fixed.' },
    ] },
  ], mistakes: ['Moving an expense account under Purchase Accounts or Direct Expenses makes it cost of sales, so gross profit changes (net profit does not).', 'Moving an account to a group of another nature changes past reports too. Bank and cash accounts, and balances kept from your documents such as customers, suppliers, stock and VAT, cannot go under income or expense.'], terms: ['Chart of accounts', 'Account group'] },
  'finance:bills': { purpose: 'Supplier invoices (bills), matched to what you received, plus expense bills such as rent.', steps: [
    list('bills', 'New bill'),
    { title: 'Record a bill', clicks: [
      { do: 'For goods, open the purchase order and click Record supplier bill. For goods bought without an order, click New bill and fill in Items (no PO). For an expense, click New bill, then Expense (no PO).' },
      { do: 'On Match a purchase order, choose the supplier first: Purchase order then lists only their orders. Choose one order, or click Bill received orders together for several.' },
      { do: 'Under Advances, money paid in advance on the order is set off by itself. To use an advance on account, type how much under Use now.', see: 'Left to pay shows what the supplier is still owed.' },
      { do: 'Type the supplier\'s invoice number, date and amounts from their paper and click Save, then Submit on the draft.', see: 'The supplier is owed the amount. A price that differs from the order is posted as a price difference.' },
      { do: 'Click Pay this bill to pay it now.' },
    ] },
    CC_STEPS('the order\'s on a bill for a purchase order, else the item\'s, then the supplier\'s.'),
  ], flows: ['procure-to-pay', 'ai-bill'], terms: ['Purchase bill', 'Payables'] },
  'finance:supplier-payments': { purpose: 'Payments you made to suppliers, allocated to the bills you tick or to their oldest open bills first, or kept on account until a bill comes. You can type the amount to pay on each bill.', steps: [
    { title: 'Pay a supplier', clicks: [{ do: 'Click Pay supplier, choose the supplier and bank account, tick the bills (or type the amount for the oldest first) and click Save payment, then Submit on the draft.' }] },
    { title: 'Pay on account, without a bill', clicks: [
      { do: 'Click Pay supplier and choose the supplier (or + New supplier for one who is not in the list yet) and the bank account. Click On account. When the supplier has no open bill, it is chosen for you.', see: 'The open bills are not touched. A note says the whole amount is kept on the supplier\'s account.' },
      { do: 'Type the amount and the reference, click Save payment, then Submit on the draft.', see: 'The payment shows On account in the list, and the money is listed under Supplier Advances.' },
    ] },
    { title: 'Set it against bills later', clicks: [
      { do: 'Open the payment and click Set against bills. The button shows only while some of the money is free.', see: 'The supplier\'s open bills are listed with the amount that can be used.' },
      { do: 'Check the amount and click Allocate.', see: 'The bill is paid by that much. The payment shows how much was used and how much is free.' },
    ] },
  ], flows: ['procure-to-pay'], terms: ['Supplier advance'] },
  'finance:balances': { purpose: 'How much each customer owes in total and how much is overdue.', steps: [
    { title: 'Use it', clicks: [{ do: 'Choose From and To for the invoices of a period, or leave them empty for everything. Clear puts them back.' }, { do: 'Sort by Overdue to see who to chase. Click a customer to open their record and invoices.' }] },
  ], terms: ['Receivables'] },
  'finance:receipts': { purpose: 'Money received from customers against their invoices, or on account when it is not for a particular invoice yet. One receipt can settle several invoices.', steps: [
    { title: 'Record a receipt', clicks: [
      { do: 'Click New receipt.', see: 'Customers who owe money come first in the list.' },
      { do: 'Choose the customer and the bank or cash account it went into.', see: 'Their unpaid invoices are listed, oldest first, with the total owed.' },
      { do: 'Tick the invoices being paid, or leave all unticked to settle the oldest first. Type the amount (empty means everything ticked, or everything owed).' },
      { do: 'Add the transfer reference or cheque number and click Save receipt, then Submit on the draft.', see: 'The receipt (RCT) is posted: bank debited, receivables credited, and each invoice\'s balance drops.' },
    ] },
    { title: 'Receive money on account, without an invoice', clicks: [
      { do: 'Click New receipt, choose the customer (or + New customer for someone who is not in the list yet) and the account it went into. Click On account. When the customer owes nothing, it is chosen for you.', see: 'Their open invoices are not touched. A note says the whole amount is kept on the customer\'s account.' },
      { do: 'Type the amount and the reference, click Save receipt, then Submit on the draft.', see: 'The receipt shows On account in the list, and the money is listed under Customer Advances.' },
    ] },
    { title: 'Set it against invoices later', clicks: [
      { do: 'Open the receipt and click Set against invoices. The button shows only while some of the money is free.', see: 'The customer\'s unpaid invoices are listed with the amount that can be used.' },
      { do: 'Check the amount and click Allocate.', see: 'The invoice is paid by that much. The receipt shows how much was used and how much is free.' },
      { do: 'Or choose it on the customer\'s next invoice, where the money held for them is offered.' },
    ] },
    { title: 'Find money received before the invoice', clicks: [{ do: 'Money taken before an invoice is a customer advance, not a receipt. When there are any, a line above this list says how much; click Open customer advances to see them.' }] },
    { title: 'Other ways in', clicks: [{ do: 'From a customer (Masters › Customers) click Receive payment, or from an invoice click Receive payment. Post-dated cheques go through Post-Dated Cheques.' }] },
  ], mistakes: ['Receiving foreign-currency invoices here: open the invoice and use its foreign-currency panel so the exchange difference is booked.'], flows: ['quote-to-cash', 'direct-invoice'] },
  'finance:cheques': { purpose: 'Post-dated cheques from customers and to suppliers. They settle invoices when received and reach the bank on their date.', steps: [
    { title: 'Received cheques', clicks: [
      { do: 'Click Receive cheque, fill in the customer, cheque number, bank, date, amount and invoices it pays. Click Save, then Submit on the draft.' },
      { do: 'On its date, open it and click Deposit, then Mark cleared, or Mark returned unpaid if it bounced.' },
    ] },
    { title: 'Cheques you give', clicks: [{ do: 'Click Issue cheque for a supplier. Mark it paid by bank when it clears.' }] },
  ], mistakes: ['Depositing before the cheque date: the Deposit button stays off until the date arrives.'], flows: ['pdc'], terms: ['PDC', 'Bounced cheque'] },
  'finance:statements': { purpose: 'Everything with one customer or supplier in date order, with a running balance and aging. Send it when chasing payment.', steps: [
    { title: 'Send a statement', clicks: [
      { do: 'Choose the customer or supplier at the top. Open balances, beside it, lists who owes.' },
      { do: 'Set the dates and click Preview / PDF, or email it. Customise, on that page, changes the look and the ageing periods. A page of your own is made in Settings › Print Templates.' },
    ] },
  ], terms: ['Statement of account', 'Ageing'] },
  'finance:payment-terms': { purpose: 'Split an invoice or bill into instalments with their own due dates, such as 40% on invoice, 50% at 60 days and 10% retention at 180 days. Common in contracting, where clients pay in stages and hold back retention.', steps: [
    { title: 'Set up the terms', clicks: [
      { do: 'Click New payment terms. Name them and add each instalment with its percentage and the days after the invoice date.', see: 'The percentages must add up to 100%.' },
      { do: 'Click Save terms.' },
    ] },
    { title: 'Give them to a customer or supplier', clicks: [
      { do: 'Under Terms, choose customer or supplier, the company and the terms, then click Save.', see: 'Their new invoices or bills follow the terms. The due date becomes the last instalment\'s.' },
      { do: 'To change one invoice or bill that is not paid yet, click its row below, choose the terms and click Apply.' },
    ] },
    { title: 'Follow the instalments', clicks: [
      { do: 'Instalments not yet paid lists every open instalment, earliest first. Overdue ones show in red.' },
      { do: 'Click a row to see the whole schedule.', see: 'Money received or paid is applied to the earliest instalment first.' },
    ] },
  ], mistakes: ['Changing a customer\'s terms and expecting old invoices to change: only new ones follow. Apply the terms to an unpaid invoice here if needed.', 'Forgetting retention: the last 5 to 10% on a contract is often due months later, so it stays open on purpose.'], flows: ['instalments'], terms: ['Payment terms', 'Instalment', 'Retention'] },
  'finance:reminders': { purpose: 'Chase customers who are late paying, in three steps that get firmer each time: a friendly reminder, a firm reminder and a final notice. The screen works out who is due which step today.', steps: [
    { title: 'See who to chase', clicks: [
      { do: 'Read the Overdue customers list. Customers due a reminder today are at the top, with the step they are due in the Next step column.' },
      { do: 'The Risk column (marked AI) shows how likely each customer is to pay late, from how they paid before. Chase the High ones first.' },
      { do: 'A customer reminded less than 7 days ago shows the date the next step can go.', see: 'For example "Firm reminder from 07 Dec".' },
    ] },
    { title: 'Send one reminder', clicks: [
      { do: 'Click Prepare on the customer\'s row.', see: 'The letter appears, listing every overdue invoice and the total due.' },
      { do: 'Choose how to send it in Send by: Email, WhatsApp or a printed Letter.' },
      { do: 'Click Open email draft (or Open in WhatsApp, or Preview letter) and send it.' },
      { do: 'Click Record as sent.', see: 'It is added to Reminders sent, and the next step waits 7 days.' },
    ] },
    { title: 'Final notice and putting an account on stop', clicks: [
      { do: 'For a final notice, tick "Put the account on stop" before Record as sent if you want new orders held.', see: 'Any new sales order for that customer goes On credit hold until Finance releases it in Approvals.' },
      { do: 'When the customer pays, click Lift stop on their row so orders go through as normal again.' },
    ] },
    { title: 'Send every reminder that is due', clicks: [{ do: 'Click Email all due at the top to send and record every reminder due today in one go. Accounts are never put on stop in bulk.' }] },
  ], mistakes: ['Recording a reminder you did not actually send: the next step then comes too soon.', 'Forgetting to lift the stop after the customer pays: their new orders keep waiting.', 'Sending a reminder for an invoice the customer has disputed. Sort out the dispute first, for example with a credit note.'],
  flows: ['reminders'], terms: ['Payment reminder', 'Account on stop', 'Ageing'], tips: ['Starter has no approval step, so an account on stop cannot take new orders at all until the stop is lifted.'] },
  'finance:bank': { purpose: 'Bank and cash balances, and bank reconciliation: matching your records to the bank statement. The AI suggests matches for you.', steps: [
    { title: 'Bring in the bank statement', clicks: [
      { do: 'Download the statement from your online banking in whatever format it offers: Excel, PDF, CSV, SWIFT MT940 or MT950, or ISO 20022 camt.053 (also camt.052 and camt.054).' },
      { do: 'Click Import bank statement and choose the file. You do not pick the format; it is worked out from the file.', see: 'A message says which format was read and how many new lines came in. Lines already brought in are skipped, so importing twice is safe.' },
      { do: 'To practise, choose a format under Try a sample file. A download link for the sample appears so you can open it.' },
    ] },
    { title: 'Reconcile the bank', clicks: [
      { do: 'Choose the bank account.' },
      { do: 'Click Accept on a suggested match, or Accept sure matches to take all the certain ones.' },
      { do: 'For bank lines with no match, such as charges, click Record and match.', see: 'The difference to the statement goes down to zero.' },
      { do: 'Under Not yet cleared, tick items that appear on the statement.' },
    ] },
  ], tips: ['A PDF statement works when its text can be selected. A scanned or photographed PDF needs the AI document reader, which is part of production, not this demo.', 'Ask your bank for MT940 or camt.053: the lines then carry the payer and invoice number exactly as sent, which gives better matches.'],
  flows: ['month-end'], terms: ['Bank reconciliation', 'Bank statement formats', 'MT940', 'camt.053'] },
  'finance:vat': { purpose: 'The UAE VAT return (VAT 201), with the FTA\'s boxes filled from your invoices, credit notes and bills.', steps: [
    { title: 'File the return', clicks: [
      { do: 'Choose the quarter. Click any box to see the invoices and bills in it.' },
      { do: 'After the quarter ends, click Mark as filed with the FTA.', see: 'The period is locked so its numbers cannot change.' },
      { do: 'Click FTA audit file if the FTA asks for your records.' },
    ] },
  ], flows: ['month-end'], terms: ['VAT', 'VAT 201', 'FTA', 'Reverse charge'] },
  'finance:einvoicing': { purpose: 'UAE e-invoicing: every tax invoice and credit note goes to your Accredited Service Provider (ASP) in PINT AE format, which delivers it to the buyer over Peppol and reports it to the FTA. Supplier e-invoices arrive here too.', steps: [
    { title: 'Connect once', clicks: [
      { do: 'Open the Connection tab, choose the ASP and paste its API key.' },
      { do: 'Enter the trade licence number, the emirate and the go-live date, then click Connect.', see: 'The Sent tab lists every invoice issued since the go-live date.' },
      { do: 'Tick automatic sending if every new invoice should go straight to the ASP.' },
    ] },
    { title: 'Send and track', clicks: [
      { do: 'Click Send all waiting, or open an invoice and click Send e-invoice.', see: 'The status moves from With the ASP to Delivered and then Reported to FTA, with the FTA acknowledgement.' },
      { do: 'For a Rejected document, read the reasons, fix the customer or company record, and click Send again.' },
      { do: 'Where it says PDF copy too, the buyer is not on Peppol yet: give them the printed tax invoice as well.' },
    ] },
    { title: 'Receive supplier e-invoices', clicks: [
      { do: 'Open Received and click Check for new e-invoices.' },
      { do: 'Choose the expense account and click Book as purchase bill, or Reject with a reason.' },
    ] },
    { title: 'In your own company: connect your provider in Setup', clicks: [
      { do: 'Open Setup and click Connect your provider. Enter its API address and sign-in method, keep Sandbox, and save.' },
      { do: 'Paste the key, click Save key, then Test the connection.', see: 'Switch sending on and Switch receiving on appear once the test passes.' },
      { do: 'When the sandbox works, change the provider system to Live and save the live key.', see: 'What was only sent as a test shows as Not sent, ready to go for real.' },
    ] },
    { title: 'In your own company: bills from supplier e-invoices', clicks: [
      { do: 'Open Received, choose an e-invoice and click Make the bill.', see: 'The bill opens filled in and matched to your order, with the points to check at the top.' },
      { do: 'Check it, click Save, then Submit. Mark a credit note as dealt with once the return is recorded, or set aside one that is not yours.' },
    ] },
  ], tips: ['Check the Customer readiness tab before go-live: each customer needs a 15-digit TRN and an emirate.', 'The demo ASP sandbox answers inside the browser. In production PROfixs connects to your chosen ASP from its server.'],
  flows: ['month-end'], terms: ['E-invoicing', 'ASP', 'Peppol', 'PINT AE', 'FTA', 'TRN'] },
  'finance:corporate-tax': { purpose: 'An estimate of UAE corporate tax for the year: 0% on the first AED 375,000 of taxable income and 9% above.', steps: [
    { title: 'Check and book', clicks: [
      { do: 'Choose the day under Profit up to. Clear puts it back to today.' },
      { do: 'Review the adjustments (for example entertainment not fully allowed).' },
      { do: 'Book the provision so the tax shows in the accounts.' },
    ] },
  ], terms: ['Corporate tax'] },
  'finance:opening': { purpose: 'Starting balances when you move from another system: bank, assets, loans and equity by account, and what each customer owes you and you owe each supplier on your go-live date.', steps: [
    { title: 'Account balances', clicks: [
      { do: 'Set the go-live date.' },
      { do: 'Type each account\'s balance in the Debit or Credit column: bank, cash, fixed assets, loans, capital.', see: 'The check at the top shows debits, credits and any difference, which goes to Opening Balance Equity.' },
    ] },
    { title: 'Customer and supplier opening balances (party-wise)', clicks: [
      { do: 'Under Customer opening balances click Add every customer.', see: 'One row per customer appears.' },
      { do: 'Type what each customer owed you. Leave the invoice number empty to enter just their total; rows left at zero are skipped.', see: 'A total-only line gets the reference OB- and the customer code.' },
      { do: 'To collect old invoices one by one, add a row per invoice with its number, date and due date instead.' },
      { do: 'Do the same for suppliers under Supplier opening balances (what you owe them).' },
      { do: 'Or click Paste from spreadsheet and paste lines: code or name, number, date, due date, amount.' },
      { do: 'Click Post opening balances.', see: 'Each customer shows a balance they can pay against; each supplier an open bill you can pay.' },
    ] },
    { title: 'One party at a time', clicks: [{ do: 'When creating a customer or supplier, fill in Opening balance in the same form. It posts in the same way.' }] },
  ], mistakes: ['Entering opening stock here: use Inventory › Opening Stock, so every item has a quantity and value.', 'Entering receivables on the 1200 account line: enter them as customer rows so they can be collected.'], flows: ['go-live'], terms: ['Opening balances'] },
  'finance:cash-flow': { purpose: 'Where the money in bank and cash came from and went: operating, investing and financing.', steps: [
    { title: 'Read it', clicks: [{ do: 'Set the dates.' }, { do: 'Choose Columns for months, quarters or years side by side.', see: 'Each column starts with the cash the one before it ended with.' }] },
  ] },
  'finance:cost-centres': { purpose: 'Profit & Loss side by side for each branch, department, project or cost centre.', steps: [
    { title: 'Compare branches', clicks: [{ do: 'Click Branch, Department, Project or All cost centres, and set the dates.', see: 'One column for each. The columns always add up to the Total, and what has none is under No department, No project or No cost centre.' }, { do: 'Click Export, then Excel, to analyse it.' }] },
  ], terms: ['Cost centre'] },
  'finance:group': { purpose: 'For groups with several legal companies: each keeps its own TRN, charges between them raise an invoice and a matching bill, and the consolidated P&L removes them.', steps: [
    { title: 'Charge another company', clicks: [{ do: 'Click Raise charge, choose the two companies, the amount and what it is for.', see: 'An invoice in one and a matching bill in the other.' }] },
  ] },
  'finance:budgets': { purpose: 'Yearly budgets per account compared with what was actually spent so far.', steps: [
    { title: 'Check spending', clicks: [
      { do: 'Choose Whole company or a branch.' },
      { do: 'Rows marked Over budget need a look. Double-click a budget to change it.' },
    ] },
  ] },
  'finance:assets': { purpose: 'Equipment, furniture and vehicles, depreciated straight-line each month.', steps: [
    { title: 'Add and depreciate', clicks: [
      { do: 'Click Add asset: name, cost, date bought, useful life and salvage value. Click Add asset.' },
      { do: 'To correct an asset, open it and click Edit. Once a month of depreciation is posted, only its name and category can change.' },
      { do: 'Each month, click Post depreciation.' },
      { do: 'When sold or scrapped, open the asset and dispose of it.' },
    ] },
  ], terms: ['Fixed asset', 'Depreciation'] },
  'finance:period-close': { purpose: 'Lock a finished month so nothing can be posted into it by mistake.', steps: [
    { title: 'Close a month', clicks: [
      { do: 'Work through the checklist; each line shows whether it passes. Unposted depreciation, prepaid costs, repeating entries and foreign balances are pointed out, but do not stop the close.' },
      { do: 'Click Close the books through the date shown.' },
      { do: 'If you must fix something, an Owner can click Reopen the last month.' },
    ] },
  ], flows: ['month-end'], terms: ['Period close'] },
  'finance:currencies': { purpose: 'Exchange rates for customers and suppliers who trade in other currencies. Each document keeps the rate of its day.', steps: [
    { title: 'Set a rate', clicks: [{ do: 'Choose the currency, type today\'s rate and click Save rate.' }] },
  ] },
  'finance:fx-revaluation': { purpose: 'At month end, restate open foreign-currency invoices and bills at the current rate.', steps: [
    { title: 'Revalue', clicks: [{ do: 'Click Post revaluation. It reverses itself the next day automatically.' }] },
  ], terms: ['Exchange revaluation'] },
  // ---------- CRM ----------
  'crm:home': {
    purpose: 'The starting point of the CRM: your pipeline, sales, target, conversion and follow-ups for the days you choose, compared with the days before.',
    steps: [{ title: 'Read the dashboard', clicks: [
      { do: 'Choose the period, salesperson, customer, territory or product in the row above the figures. The branch is the one at the top of the page.', see: 'Every figure and chart on the page follows.' },
      { do: 'Click a figure to see the records behind it.', see: 'The list, the report or the popup shows the same records the figure counts.' },
      { do: 'Click Choose figures to pick which ones you see.', see: 'Your choice is kept for you and changes nobody else\'s screen.' },
      { do: 'Use the shortcuts at the top and the lists at the side to open a screen, make a new record or run a report.' },
    ] }],
    tips: ['A salesperson opens on their own figures. Managers and owners open on everyone they may see.', 'The figures are compared with the same days of the month, quarter or year before. The open pipeline and overdue follow-ups are as they stand today, so they have no earlier figure.', 'Targets are set for people, branches and the company, so Target achieved has no figure when a customer, territory or product is chosen.'], flows: ['quote-to-cash'],
  },
  'crm:pipeline': { purpose: 'Deals (opportunities) by stage, from Lead to Won or Lost, with value, probability and the weighted forecast. Won deals become sales orders.', steps: [
    { title: 'Add a deal', clicks: [
      { do: 'Click New deal. Type a title, choose the customer, owner, stage, expected close date, source and contact.' },
      { do: 'Choose Item lines to add the items and prices now, or Estimated amount only if you only know the size of the business.' },
      { do: 'Click Add to pipeline.', see: 'The deal card shows in its stage column.' },
    ] },
    { title: 'Work the deal', clicks: [
      { do: 'Drag a card to the next stage, or use its arrows.', see: 'Probability and the weighted forecast change with the stage.' },
      { do: 'Open the deal. Under Activities add a Task, Call or Meeting with a date, so the next step is never forgotten.' },
      { do: 'Click Create quotation.', see: 'A draft quotation opens with the deal\'s lines and the deal moves to Proposal.' },
      { do: 'Click Edit to change its items, amount, currency, competitor, contact, next step, owner or the colleagues working on it.' },
    ] },
    { title: 'Close it', clicks: [
      { do: 'Won: click Mark won and create sales order (or accept the quotation).' },
      { do: 'Lost: click Mark lost and choose why, such as Price too high.', see: 'CRM Reports totals lost deals by reason.' },
    ] },
    { title: 'See the deals as a list', clicks: [
      { do: 'Click List beside the filters. Click a heading to sort. Board brings the columns back.', see: 'The same deals, with the same filters.' },
      { do: 'In Show, choose the inactive deals, those past their expected close, or yours.' },
    ] },
  ], flows: ['lead-to-order'], terms: ['Pipeline', 'Lead', 'Activity'] },
  'crm:leads': { purpose: 'People who may buy, kept apart from customers until they are qualified. Each lead has a source, rating, owner and estimated value; converting it makes the customer, its contact and a deal in one step.', steps: [
    { title: 'Add a lead', clicks: [
      { do: 'Click New lead.' },
      { do: 'Type the person\'s name, company, job title, email and mobile. Choose the industry, where the lead came from (website, referral, exhibition…) and the campaign if any.' },
      { do: 'Rate it Hot, Warm or Cold, set the owner and the estimated value, and add notes. Click Add lead.', see: 'It gets a number such as LD-0013 and shows as New.' },
    ] },
    { title: 'Work the lead', clicks: [
      { do: 'Open the lead and click Call, Meeting or Task under Activities to book the next follow-up, or log one that already happened.', see: 'Logging a call moves a New lead to Contacted.' },
      { do: 'Click Contacted or Qualified in the status bar as you learn more.' },
      { do: 'If it goes nowhere, click Not qualified and give the reason. Reopen it later if things change.' },
      { do: 'Use the tabs (Open, New, Contacted…), Owner and Source filters, and the Next follow-up column to see what needs doing.' },
    ] },
    { title: 'Convert a qualified lead', clicks: [
      { do: 'Open the lead and click Convert.' },
      { do: 'Keep Create a new customer, or choose Add to an existing customer if the company already buys from you.' },
      { do: 'Tick Also create a deal, check the title, amount, stage and close date, and click Convert.', see: 'The customer opens with the person as its contact and the deal in its Deals list. Open follow-ups move to the deal.' },
    ] },
  ], mistakes: ['Adding someone as a customer straight away: keep them as a lead until they are qualified, so the customer list and reports stay clean.', 'Leaving a lead with no next follow-up: the list shows "None booked" in red.'], flows: ['lead-to-order'], terms: ['Lead', 'Lead conversion', 'Activity'] },
  'crm:my-work': { purpose: 'What you have to do next, in one place: overdue and today\'s follow-ups, the week ahead, leads and deals that need a next step, and quotations waiting for the customer.', steps: [
    { title: 'Work through the day', clicks: [
      { do: 'Start with Overdue and today. Click Done and pick what came of it: the next step is filled in. Add a note, change the next step or untick it.', see: 'It leaves the list and the next step shows under Next 7 days.' },
      { do: 'Click the lead, customer or deal under a follow-up to open it without leaving the screen.' },
    ] },
    { title: 'Leave nothing without a next step', clicks: [
      { do: 'In Leads with no follow-up and Deals to chase, click Book a call on the row, or click the row to open it.' },
      { do: 'Quotations waiting for an answer lists those sent and not yet accepted or declined. Click one to follow it up.' },
      { do: 'A manager can pick a colleague in Work of to see their list.' },
    ] },
  ], mistakes: ['Cancelling a follow-up instead of marking it done: what the customer said is then lost.'], flows: ['lead-to-order'], terms: ['Activity', 'Lead'] },
  'crm:activities': { purpose: 'Every task, call, meeting, visit and email for leads, customers and deals, with a due date and an owner. Overdue follow-ups come first.', steps: [
    { title: 'Book a follow-up', clicks: [
      { do: 'Click New task, Log or schedule call, New meeting, New visit or New email. On the Calendar view, click the plus on a day.' },
      { do: 'Choose what it is about (a lead, a customer or a deal) and which one, the subject, the date and time, owner and priority. For a meeting or visit add where. Choose Repeat for something that comes back, and Remind to be told before it.' },
      { do: 'If it has already happened, tick It has happened and type the outcome. Click Schedule (or Log).', see: 'It appears under Today, Upcoming or Done.' },
    ] },
    { title: 'Close it with the outcome', clicks: [
      { do: 'Use the tiles or tabs: Overdue, Today, Upcoming, Done.' },
      { do: 'Hover a row and click Mark done. Pick what came of it and add a note if it helps.' },
      { do: 'The outcome fills in Schedule the next step. Change it, or tick it yourself for another one, then click Mark done.', see: 'The next activity is added with the same owner and subject link.' },
      { do: 'Click a row to open the lead, customer or deal it is about.' },
    ] },
    { title: 'Give them to someone else', clicks: [
      { do: 'Hover a row and click Hand over, or click Select, tick several and click Hand over. Choose the new owner and say why.', see: 'They move to the new owner\'s My Work. Edit an activity to see in its History who had it before.' },
    ] },
    { title: 'See them on a calendar', clicks: [
      { do: 'Click Calendar, then Month, Week or Day. Drag an open activity to another day to move it.' },
    ] },
  ], mistakes: ['Marking a call done without an outcome: the next person to pick it up won\'t know what was said.'], flows: ['lead-to-order'], terms: ['Activity'] },
  'crm:reports': { purpose: 'How the sales team is doing: leads by source and how many convert, the lead funnel, the pipeline by stage, lost deals by reason, each salesperson\'s pipeline, wins and follow-up discipline, and deals nobody is following up.', steps: [
    { title: 'Read the reports', clicks: [
      { do: 'Leads by source: which channel brings the most leads and the best conversion rate.' },
      { do: 'Pipeline by stage: deals, value and weighted value in each stage. Click a row for the pipeline board.' },
      { do: 'By salesperson: open leads, open deals, pipeline, won, win rate, and open and overdue activities.' },
      { do: 'Open deals with no follow-up: book an activity on each one from the deal.' },
    ] },
  ], flows: ['lead-to-order'], terms: ['Pipeline', 'Lead conversion'] },
  'crm:customers': { purpose: 'Your customer list with contacts, payment terms, credit limit, price list and balance.', steps: [
    list('customers', 'New customer'),
    { title: 'Add a customer', clicks: [
      { do: 'Click New customer. Fill in the name, contact, phone, email, city and payment terms. Add the TRN if they are a VAT registered company; an individual needs no tax details.' },
      { do: 'Set a credit limit if you give credit. Click Save.', see: 'A note above the address says when details do not agree, such as a phone number that is too short, a city in another emirate or a designated zone with another VAT status. It does not stop the save.' },
    ] },
  ], mistakes: ['Forgetting the customer\'s TRN: business customers need it on their tax invoices.'], terms: ['Credit limit', 'Price list', 'TRN'] },
  'crm:suppliers': { purpose: 'Your supplier list with contacts and payment terms.', steps: [
    list('suppliers', 'New supplier'),
    { title: 'Add a supplier', clicks: [
      { do: 'Click New supplier. Fill in the company name, phone, country, city and address. Fields marked * are required.' },
      { do: 'Under Tax / E-Invoice choose their VAT status and type the TRN and the trade licence with its expiry date.', see: 'Which of these are required depends on the VAT status.' },
      { do: 'Under Finance set the credit terms (how many days you have to pay) and the billing currency. Click Save.', see: 'A note above the address says when details do not agree, such as a phone number that is too short, a city in another emirate or a designated zone with another VAT status. It does not stop the save.' },
      { do: 'While you are typing a purchase order or a bill, choose + New supplier in the supplier list instead.', see: 'It opens over your document, and the new supplier is picked when you save it.' },
    ] },
  ], tips: ['Add more people at a supplier in CRM › Contacts.'] },
  'crm:contacts': { purpose: 'The people you deal with at each customer and supplier. Each company can have several contacts; one is the main contact that documents are addressed to.', steps: [
    { title: 'Add a contact', clicks: [
      { do: 'Click New contact, type the name, choose the company they work for and their job title.' },
      { do: 'Enter their email and mobile. Tick "Agreed to receive offers" only if they said yes.', see: 'Only contacts who agreed are included in campaigns. PROfixs keeps the day they agreed and how you know.' },
      { do: 'Tick "Main contact" if documents should be addressed to them, then click Save contact.' },
    ] },
    { title: 'Keep in touch', clicks: [
      { do: 'Click Log a call after you speak to someone and type what you talked about.', see: 'Last contact shows today\'s date.' },
      { do: 'The tile "Not contacted in 60 days" shows customer contacts nobody has spoken to lately.' },
      { do: 'Untick Marketing if someone asks not to receive offers.' },
      { do: 'Click Edit to correct a name, an email or a number.' },
    ] },
  ], mistakes: ['Ticking "Agreed to marketing" for someone who never agreed. UAE and GCC data rules expect consent.'], terms: ['Contact', 'Marketing consent'] },
  'crm:conversations': { purpose: 'The emails and WhatsApp messages with your customers and leads in one place. The ones waiting for an answer come first.', steps: [
    { title: 'Answer someone', clicks: [
      { do: 'Click a conversation on the left.', see: 'Everything written both ways opens on the right.' },
      { do: 'Click Write a message, choose email or WhatsApp, then write it or pick a template, and click Send.', see: 'The message is in the conversation, with whether it was sent, delivered or refused.' },
      { do: 'If nothing needs to be written, click No answer needed.', see: 'It is no longer waiting.' },
    ] },
    { title: 'Keep a message that went outside PROfixs', clicks: [
      { do: 'Click Note one, say who wrote, when and what, and click Save.' },
    ] },
    { title: 'Someone writes from a number you do not know', clicks: [
      { do: 'Open it, click Who is this? and choose the customer or the lead.', see: 'The messages move to its record.' },
    ] },
  ], tips: ['Answers on WhatsApp arrive here by themselves once your WhatsApp number is connected in Settings. Answers by email arrive in your own mailbox: write the important ones down with Note one.'], terms: ['Lead', 'Contact'] },
  'crm:complaints': { purpose: 'What customers complained about, who handles each complaint and by when it has to be resolved. The most pressing come first.', steps: [
    { title: 'Record a complaint', clicks: [
      { do: 'Click New complaint, choose the customer, write what it is about and pick a category and a priority.', see: 'The time to resolve for that priority is shown under it.' },
      { do: 'Choose the invoice or sales order it is about. Type a serial number to check the warranty.', see: 'Whether the unit is still under warranty.' },
      { do: 'Leave Handled by empty to give it to the team of the category, then click Save complaint.', see: 'The manager of the team is told.' },
    ] },
    { title: 'Work on it', clicks: [
      { do: 'Open it and click Start on it.', see: 'You are the one who handles it, and it says how much time is left.' },
      { do: 'If you need something from the customer, click Wait for customer.', see: 'The time stands still until you click Continue.' },
      { do: 'If someone has to go there, click Send a technician.', see: 'A service call is made in Projects, linked to the complaint.' },
      { do: 'Click Resolve, choose the result and write what was done.' },
    ] },
    { title: 'Ask if the customer is happy', clicks: [
      { do: 'Click Close with feedback, give the stars the customer gave and write what they said.', see: 'The rating counts in the figures at the top and in the report Complaints and Response.' },
      { do: 'If the trouble is back, click Open again.' },
    ] },
  ], tips: ['When a complaint passes its time the manager gets a message. Categories, teams and times are set in CRM Settings › Complaints.'], terms: ['Lead', 'Contact'] },
  'crm:campaigns': { purpose: 'Marketing pushes such as an exhibition stand, an email offer or a WhatsApp broadcast, with what each cost and the enquiries, quotations and orders it brought in.', steps: [
    { title: 'Plan a campaign', clicks: [
      { do: 'Click New campaign. Name it, choose the channel and the dates, and enter the budget.' },
      { do: 'Tick the customer stages and cities to reach.', see: 'Will reach shows how many contacts who agreed to marketing it will go to.' },
      { do: 'Click Narrow it down to reach only one customer group, buyers of a product, or customers who have not bought for a while.' },
      { do: 'Pick a message template or write the message, then click Create campaign.' },
    ] },
    { title: 'Run it', clicks: [
      { do: 'For an email or WhatsApp campaign, click Send while it is running, or Send later to choose a day and time.', see: 'You see how many messages are waiting, sent and failed. For WhatsApp you also see delivered and read.' },
      { do: 'If some failed, open Who did not get it to see why. Correct the address, then click Try the failed ones again.' },
      { do: 'Record what you spend as the bills come in: type the amount and click Record spend.' },
      { do: 'When someone enquires because of it, choose the campaign under From campaign on the new enquiry.' },
    ] },
    { title: 'See if it paid off', clicks: [
      { do: 'Click a campaign to see reached, enquiries, quotations, orders and the value won.', see: 'Return shows how many times the spend came back in orders, and Cost per enquiry what each enquiry cost.' },
    ] },
  ], mistakes: ['Not tagging enquiries with the campaign: the campaign then looks like it brought in nothing.'], flows: ['campaign'], terms: ['Campaign', 'Marketing consent'] },
  // ---------- HR ----------
  'hr:home': home('people', ['payroll', 'leave', 'visas']),
  'hr:employees': { purpose: 'One record for everyone who works for you: job, department, manager, salary, documents, their sign-in and whether they sell. Outside agents have their own tab.', steps: [
    { title: 'Find and update', clicks: [
      { do: 'Use the department tabs or the filter. Click a person to open their record.' },
      { do: 'Add a new employee from their Emirates ID with PROfixs Assist › Read a document.' },
    ] },
    { title: 'Add an employee', clicks: [
      { do: 'Click New employee. Type the name as on the passport, the branch, the joining date and the basic salary. Fields marked * are required.' },
      { do: 'Enter the visa, Emirates ID and passport with their expiry dates. If some are not issued yet, tick the box that says so.', see: 'You are alerted before a document expires.' },
      { do: 'Choose how the salary is paid. For a bank transfer type the labour card number and the IBAN. Click Save.' },
    ] },
    { title: 'Let an employee sign in or sell', clicks: [
      { do: 'Open their record and click Edit. Choose who they report to under Reports to.' },
      { do: 'Tick Can sign in to PROfixs. Type a username or an email, choose the role and the branches, and type a starting password.', see: 'They change the password when they first sign in. HR can give every role except Owner and those that manage the system settings.' },
      { do: 'Tick Sales representative and enter the area, sales branch and monthly target. Click Save changes.', see: 'They can be chosen as the salesman on every sale, under the name on their employee record.' },
    ] },
    { title: 'Stop access when someone leaves', clicks: [
      { do: 'Click Edit and enter the Last working day.', see: 'At the end of that day their sign-in stops and they can no longer be chosen as a salesman. Past documents keep their name.' },
      { do: 'To stop it at once, open their record and click Stop access now.' },
    ] },
    { title: 'Add an outside agent', clicks: [
      { do: 'Click New employee and choose External agent. Type the name, area, sales branch and monthly target, then click Save.', see: 'They are under the External agents tab and can be chosen as the salesman. They are not on the payroll and do not sign in.' },
    ] },
    { title: 'Match existing salesmen and users', clicks: [
      { do: 'Click Match people. It shows only while a salesman or user has no employee record.' },
      { do: 'Check the suggested employee, or choose another, and click Same person.', see: 'Customers, open orders and leads follow the employee. Posted invoices and their commission stay as they were.' },
      { do: 'Not on the list? Click New employee record, External agent or Not an employee.' },
    ] },
  ], flows: ['leave', 'visas'], terms: ['Emirates ID'] },
  'hr:documents': { purpose: 'Residence visas, Emirates IDs and passports that expire soon, plus mission visas for project staff.', steps: [
    { title: 'Stay ahead', clicks: [
      { do: 'Choose Within 30 days. The most urgent show at the top in red.' },
      { do: 'A document marked Date missing has no expiry date yet, so no alert can come for it. Click Add date, enter the date and click Save date.' },
      { do: 'Click a person to update their new expiry date after renewal.' },
      { do: 'For mission visas, click Start mission visa and choose the worker, the project and the first day. Renew 90 days works once for each worker.' },
    ] },
  ], flows: ['visas'], terms: ['Emirates ID', 'Mission visa'] },
  'hr:muster': { purpose: 'The daily roll call of the crew on each project site. The foreman marks every worker present, half day or absent, with overtime, or fills the sheet from the site\'s punching machine. Once the site engineer approves, the hours go on the project\'s timesheet as labour cost, and the marks go to attendance and payroll.', steps: [
    { title: 'Take the muster', clicks: [
      { do: 'Choose the date and the site, then click Start muster.', see: 'The crew from the site\'s last muster is listed, all marked P (present). Anyone on approved leave is left off.' },
      { do: 'Click H for a half day or A for absent. Double-click Overtime to enter extra hours on a full day (up to 8).', see: 'Hours and labour cost update on each line.' },
      { do: 'To add someone, choose them under Add a worker and click Add. A worker moved between two sites that day can be on both as a half day.' },
      { do: 'If the site has a punching machine and its log is imported, click Fill from punching machine.', see: 'Everyone who punched is marked present, with overtime from their hours beyond the shift. Someone who checked in at the site by phone or by hand is marked too, and the list says so.' },
    ] },
    { title: 'Approve', clicks: [
      { do: 'Click Submit. The site engineer (HR post permission) clicks Approve.', see: 'Each worker\'s hours go on the project\'s timesheet: billable on time-and-materials projects, cost only on fixed-price ones.' },
      { do: 'To correct an approved sheet, click Reopen.', see: 'Its timesheet entries are taken back. Hours already invoiced to the customer cannot be reopened.' },
    ] },
    { title: 'Send the month to payroll', clicks: [
      { do: 'Under Manpower by site, check the man-days, overtime and labour cost for each site, then click Update attendance for payroll.', see: 'Absences (half a day for H) and overtime go to the Attendance screen and the next payroll run. Days before the first check-in or muster of a person are not absences. Work on a rest day counts as overtime.' },
    ] },
  ], mistakes: ['Leaving sheets waiting approval at month end: only approved sheets count for attendance and project cost.', 'Marking a worker present on two sites the same day: a full day on one site leaves only a half day free on another, and two full days are refused.', 'Mustering after the month\'s payroll is approved: the month is locked by then.'], flows: ['muster'], terms: ['Site muster', 'Overtime', 'Punching machine'] },
  'hr:devices': { purpose: 'Fingerprint and face attendance devices at the warehouses and on project sites. Import a device\'s punch log and each person\'s day becomes a check-in, first punch in and last punch out, feeding late arrivals, overtime, the site muster and payroll.', steps: [
    { title: 'Set up a device', clicks: [
      { do: 'Click Add device. Give its name, model, serial number and where it stands: a branch, or a project site.', see: 'Punches from a device on a project site are tagged to that project.' },
      { do: 'Click Edit beside a device to correct its name, model, serial number or address.' },
      { do: 'Under Device user IDs, check each person\'s ID matches the number they are enrolled under on the device. It defaults to the number in their employee number.' },
    ] },
    { title: 'Import the punch log', clicks: [
      { do: 'Download the log from the device (USB stick or the vendor\'s software). Choose the device, then Choose file, or paste the log.', see: 'A preview shows each person-day: New, Out time added, Already imported, Skipped (with the reason) or Unknown ID.' },
      { do: 'Click Import.', see: 'New days become check-ins on the Check-in screen; the import is listed under Import history.' },
    ] },
    { title: 'Sort out unknown IDs', clicks: [
      { do: 'An ID that matches nobody is listed under Device user IDs. Set it on the right person and import the log again.', see: 'Days already imported are left alone, so importing again is safe.' },
    ] },
  ], mistakes: ['Importing before setting device user IDs: those days are skipped as Unknown ID until the ID is set.', 'A device clock set wrong: punches dated in the future are skipped. Correct the device clock.', 'Expecting a punch to replace a check-in made by hand or on the mobile app: the earlier record is kept.'], flows: ['muster', 'checkin'], terms: ['Punching machine', 'Check-in'] },
  'hr:checkins': { purpose: 'Staff clock in and out each day: on the warehouse device, the mobile app on site, or here by hand. Each day is checked against their shift, so late arrivals and overtime are counted for you and flow into payroll.', steps: [
    { title: 'Clock in and out', clicks: [
      { do: 'Under Today, type the time (it starts at the current time) and click Check in for the person.', see: 'The status shows In, or Late if they arrived more than 10 minutes after their shift started.' },
      { do: 'At the end of the day, click Check out.', see: 'Hours worked appear, less a one-hour break on days over six hours.' },
    ] },
    { title: 'Send the month to payroll', clicks: [
      { do: 'Under Month from check-ins, check the days absent, late arrivals and overtime for each person.' },
      { do: 'Click Update attendance for payroll.', see: 'The Attendance screen and the next payroll run use these numbers: unpaid absence is deducted and overtime paid at 1.25×. Days before the first check-in or muster of a person are not absences.' },
    ] },
    { title: 'Bill site hours', clicks: [
      { do: 'Check-ins made on a project site are listed under Site hours. Click Add to timesheet.', see: 'The hours go on the project as billable time.' },
    ] },
  ], mistakes: ['Updating attendance after the month\'s payroll is approved: it is locked by then. Update it before Finance approves the run.', 'Checking someone in on a day of approved leave: it is refused, because they are on leave.'], flows: ['checkin'], terms: ['Check-in', 'Late arrival', 'Overtime'] },
  'inventory:paper': { purpose: 'Paper and board are kept in sheets, bought by the tonne and sold by the ream. For an item set up with its weight (GSM) and sheet size, every quantity converts by formula: one sheet weighs GSM × width × length ÷ 1000 kg.', steps: [
    { title: 'Set up a paper item', clicks: [
      { do: 'For a new paper item, enter the GSM and size as attributes of its category, and add REAM and the pallet as packs in Unit & Pack. An item already set up as paper keeps its Paper or board section: open it and click Edit to change it.', see: 'The item sells by the sheet, the ream or the pallet.' },
    ] },
    { title: 'Convert and price', clicks: [
      { do: 'On this screen pick the paper, type a quantity and choose its unit: sheets, reams, pallets, kg or tonnes.', see: 'The same quantity in every unit.' },
      { do: 'Type a price per tonne, kg, ream or sheet to see it in the others.' },
    ] },
    { title: 'Order by weight', clicks: [{ do: 'On any order or receipt line for a paper item, type “250 KG” or “1.5 MT”.', see: 'It becomes the nearest whole number of sheets.' }] },
  ] },
  'inventory:units': { purpose: 'The units items are counted in: simple units such as PCS, BOX, CTN, MTR and KG, and compound units made of two of them, such as DZN of 12 PCS. Stock is always kept in each item\'s smallest unit; bigger packs are set on the item, so you can buy by the carton, sell by the box and still see exact stock.', steps: [
    { title: 'Add a simple unit', clicks: [
      { do: 'Click New unit and keep Simple unit selected.' },
      { do: 'Type the unit as it should print on documents, such as PLT. Add a description such as Pallet if you like. There is no separate code: the unit is its own code.' },
      { do: 'Untick Whole units only for things sold by length or weight. Click Create unit.', see: 'The unit appears in the list and in every item\'s unit choices.' },
    ] },
    { title: 'Add a compound unit', clicks: [
      { do: 'Click New compound unit (or New unit, then Compound unit).' },
      { do: 'Choose the first (bigger) unit from the list, type how many it holds, and choose the second (smaller) unit, for example BOX, 12, PCS. A unit that is not in the list yet is added with + New unit in the same list.', see: 'The preview reads BOX of 12 PCS.' },
      { do: 'Click Create unit.', see: 'It is listed under Compound units. Chains work: PLT of 40 CTN plus CTN of 10 BOX means a pallet is 400 boxes.' },
      { do: 'Click Edit beside a compound unit to correct it. Items keep the packs already saved on them.' },
      { do: 'Now when an item counted in PCS gets a BOX pack, the 12 is filled in for you. You can still change it for that item.' },
    ] },
    { title: 'Pack an item in boxes and cartons', clicks: [
      { do: 'Open the item and click Edit item. Under Units, click Add a unit, choose BOX and enter how many pieces it holds, for example 24.' },
      { do: 'Add CTN holding 240 (a carton of 10 boxes). Give each its barcode and, if you like, its own price.', see: 'The item now shows BOX = 24 PCS and CTN = 10 BOX (240 PCS).' },
      { do: 'Choose Buy in CTN and Sell in BOX.', see: 'New purchase orders start in cartons and new sales orders in boxes, at the box price.' },
    ] },
    { title: 'Correct a pack that is the wrong way round', clicks: [
      { do: 'The stock unit is the smallest one, such as PCS, and each pack says how many of it it holds: CTN = 1,000 PCS, never PCS = 1,000 CTN. When it is typed the other way, the item form says The pack is the wrong way round and the item is not saved.' },
      { do: 'On a new item, click Turn it round.', see: 'The small unit becomes the stock unit, the big one becomes its pack, and the cost and price are worked out again per piece.' },
      { do: 'On an item saved earlier, open it from the check above the item list, click Edit item and remove the row of the small unit. To sell by the piece, create a new item with PCS as the stock unit and CTN as its pack.', see: 'The stock unit of an item with movements cannot change, so its history stays right.' },
    ] },
    { title: 'Give one unit a second barcode', clicks: [
      { do: 'Open the item and click Edit item. Under the barcode of the piece, box or carton, click + Another barcode.' },
      { do: 'Scan or type the other barcode and press Enter. Click Done, then Save changes.', see: 'The link now reads +1 more. Scanning either barcode picks the same unit of the same item, and stock stays together.' },
    ] },
    { title: 'Enter mixed units', clicks: [
      { do: 'On a document line, open the unit list and pick Mixed units…, then type for example 2 CTN 3 BOX 5.', see: 'The line shows = 557 PCS. Scanning a carton\'s barcode adds one carton.' },
      { do: 'Save the order and open it again.', see: 'The quantity still reads 2 CTN 3 BOX 5 PCS, with 557 PCS underneath. Printed copies show it the same way.' },
      { do: 'When goods arrive, type the received quantity the same way in the Receive box of the purchase order or transfer, for example 1 CTN 5 BOX.', see: 'It shows = 360 PCS before you post. A plain number means pieces.' },
    ] },
  ], mistakes: ['Changing what a pack holds after it has been used: past documents were saved in pieces, so they stay right, but people may be confused. Add a new unit instead.', 'Making a compound unit both ways (BOX of 12 PCS and PCS of … BOX): only the bigger-to-smaller direction is allowed.'], terms: ['Unit of measure', 'Stock unit', 'Pack', 'Mixed units', 'Compound unit'] },
  'inventory:categories': { purpose: 'The categories and groups items are filed under, such as Lighting › Indoor Lighting. Reports, filters and price lists use them.', steps: [
    { title: 'Add a category or subcategory', clicks: [
      { do: 'Click New category, type its name and click Add.' },
      { do: 'For a level under it, click the category and add a subcategory there.' },
      { do: 'While you are adding an item, choose + New category… in its category list instead.', see: 'The new category is picked on the item.' },
    ] },
    { title: 'Tidy a group name', clicks: [
      { do: 'Find the group and click Rename. Type the new name and click Save.', see: 'Every item in that group now carries the new name.' },
      { do: 'To start a new category or group, type it on an item (Edit item › Stock category or Stock group).' },
    ] },
  ], terms: ['Master data'] },
  'hr:departments': { purpose: 'The one list of departments, used by employees, users, approvals and job openings, with headcount, monthly pay, head and cost centre. Job titles are listed beside it.', steps: [
    { title: 'Add a department', clicks: [
      { do: 'Click New department and type its name. You can also choose + New department on an employee or a job opening.' },
      { do: 'Leave Cost centre blank and one with the same name is made for it. Click Save.', see: 'Pay, expense claims and commission of its people are reported under that cost centre.' },
    ] },
    { title: 'Rename a department', clicks: [
      { do: 'Click Edit on the department\'s row, type the new name and click Save.', see: 'Its employees, users, head, approvals and job openings move to the new name.' },
      { do: 'To stop using one, click Edit, untick Active and click Save. Move its people first. Delete shows only while nothing uses the department.' },
      { do: 'For a job title, click Rename beside it.' },
      { do: 'To put someone in a department, edit the employee and set Department.' },
    ] },
  ], terms: ['Master data'] },
  'transactions:home': { purpose: 'Every transaction entry screen in one menu, grouped Sales, Purchase, Inventory, Finance, HR & Payroll, and Production & Projects. Each still lives in its own module too, with the same permissions.', steps: [
    { title: 'Find and start a transaction', clicks: [
      { do: 'Type in the search box, such as "invoice", "cheque" or "damage", to narrow the list.' },
      { do: 'Click a card name to open its list, or New to start one straight away.', see: 'The same screen opens as from its own module menu.' },
    ] },
  ], terms: ['Document'] },
  'transactions:sales': { purpose: 'Sales transactions in one place: enquiry, quotation, sales order, delivery and tax invoice, returns and the till.', steps: [
    { title: 'Find and start a transaction', clicks: [
      { do: 'Type in the search box, such as "invoice", "cheque" or "damage", to narrow the list.' },
      { do: 'Click a card name to open its list, or New to start one straight away.', see: 'The same screen opens as from its own module menu.' },
    ] },
  ], terms: ['Document'] },
  'transactions:purchase': { purpose: 'Purchase transactions in one place: material request, supplier quotes, purchase order, goods receipt, bill, returns, landed cost and advances.', steps: [
    { title: 'Find and start a transaction', clicks: [
      { do: 'Type in the search box, such as "invoice", "cheque" or "damage", to narrow the list.' },
      { do: 'Click a card name to open its list, or New to start one straight away.', see: 'The same screen opens as from its own module menu.' },
    ] },
  ], terms: ['Document'] },
  'transactions:inventory': { purpose: 'Stock transactions in one place: opening stock, branch transfers, material issue and receipt, damage write-off, physical stock adjustment and pick lists.', steps: [
    { title: 'Find and start a transaction', clicks: [
      { do: 'Type in the search box, such as "invoice", "cheque" or "damage", to narrow the list.' },
      { do: 'Click a card name to open its list, or New to start one straight away.', see: 'The same screen opens as from its own module menu.' },
    ] },
  ], terms: ['Document'] },
  'transactions:finance': { purpose: 'Money transactions in one place: customer receipts, supplier payments, post-dated cheques, cheque printing, journals, amortization, depreciation, payment reminders, opening balances, inter-company charges, exchange revaluation and period close.', steps: [
    { title: 'Find and start a transaction', clicks: [
      { do: 'Type in the search box, such as "invoice", "cheque" or "damage", to narrow the list.' },
      { do: 'Click a card name to open its list, or New to start one straight away.', see: 'The same screen opens as from its own module menu.' },
    ] },
  ], terms: ['Document'] },
  'transactions:hr': { purpose: 'People transactions in one place: payroll, leave, expense claims, end of service, attendance, check-in, visas and documents, recruitment and appraisals.', steps: [
    { title: 'Find and start a transaction', clicks: [
      { do: 'Type in the search box, such as "invoice", "cheque" or "damage", to narrow the list.' },
      { do: 'Click a card name to open its list, or New to start one straight away.', see: 'The same screen opens as from its own module menu.' },
    ] },
  ], terms: ['Document'] },
  'transactions:production': { purpose: 'Production and project transactions: work orders, subcontracting, timesheets, estimates and project tasks.', steps: [
    { title: 'Find and start a transaction', clicks: [
      { do: 'Type in the search box, such as "invoice", "cheque" or "damage", to narrow the list.' },
      { do: 'Click a card name to open its list, or New to start one straight away.', see: 'The same screen opens as from its own module menu.' },
    ] },
  ], terms: ['Document'] },
  'transactions:crm': { purpose: 'CRM transactions: pipeline deals and campaigns.', steps: [
    { title: 'Find and start a transaction', clicks: [
      { do: 'Type in the search box, such as "invoice", "cheque" or "damage", to narrow the list.' },
      { do: 'Click a card name to open its list, or New to start one straight away.', see: 'The same screen opens as from its own module menu.' },
    ] },
  ], terms: ['Document'] },
  'sales:salesmen': { purpose: 'The salesmen master: staff and outside agents who sell, with area, branch and monthly target.', steps: [
    { title: 'Add a salesman', clicks: [
      { do: 'Click New salesman. Under Who, choose A new person (no login) for an outside agent, An employee (HR completes the record), or A user who signs in.' },
      { do: 'Enter the area and monthly target, then click Save.' },
      { do: 'Open a customer and set Salesman so their orders and invoices are tagged automatically.' },
    ] },
    { title: 'Delete a salesman, or stop using one', clicks: [
      { do: 'Click the bin at the end of the row, then Delete. The bin shows only while nothing uses the salesman.', see: 'They leave the list. Someone who signs in keeps their login.' },
      { do: 'To clear several, click Select, tick them (the box in the header ticks every one shown) and click Delete selected.', see: 'Only salesmen nothing uses have a tick box.' },
      { do: 'No bin? Click the row: the note beside Save names the invoices, orders or customers that use them.' },
      { do: 'To stop using a salesman who has sales, untick Active and click Save changes.', see: 'They are not offered on new documents, and their past sales stay in the reports.' },
    ] },
    { title: 'Tag a salesman\'s sales to a cost centre', clicks: [
      { do: 'Set the cost centre on the salesman\'s employee record, or on their department in HR › Departments.', see: 'When they are chosen on a sale, Cost centre shows it as the default. Nothing has to be typed.' },
      { do: 'To report it, open the Sales Register and choose the Salesperson and the Cost centre together.' },
    ] },
  ], terms: ['Salesman', 'Sales target'] },
  'sales:salesman-reports': report('Sales, gross margin, target achieved, collections, outstanding and overdue by salesman, by customer, by item and by month.', { extra: [{ do: 'Use the tabs for Summary, By customer, By item, By month or the invoice register. Pick one salesman to narrow it.' }], tips: ['Gross margin is net sales less the cost of the goods that went out, before returns. Sales whose goods have not gone out show as Not costed yet and stay out of the margin.'], terms: ['Salesman', 'Sales target'] }),
  'sales:cash-collection': report('Every cash sale and how long its money took to come in. A cash sale is due the day it is made; one paid on its own invoice is collected at once. It shows as collected on time, collected late (it took more than the allowed days) or not collected yet, with a summary by salesman so slow payers and slow collectors stand out.', { extra: [{ do: 'Pick the dates. Click Filters to choose one salesman, or a branch on the full screen. Use Show to see only the sales still unpaid past the allowed days, or those collected late.' }, { do: 'Click a row to open the invoice and record the payment.' }, { do: 'An administrator can change the allowed days with Change next to the allowed days.' }], terms: ['Salesman'] }),
  'sales:daily-sales': report('The day\'s sales and collections in one place: every sales invoice of the day, cash and credit apart, and every customer receipt, with totals by salesman and by the account the money went into. A salesperson sees their own sales.', { extra: [{ do: 'The dates start on today. Use the arrows to step a day back or forward (on a phone they are under the dates), or pick From and To for a longer period.' }, { do: 'Click an invoice or a receipt to open it.' }], terms: ['Salesman'] }),
  'sales:pending-deliveries': report('Every confirmed sales order line whose goods have not all gone out yet, oldest first, with the stock on hand in the order\'s warehouse: ready to send, part in stock, waiting for stock, or on credit hold.', { extra: [{ do: 'Pick order dates if you like, and click Filters for one customer. Use the tiles or Show to see only the lines ready to send.' }, { do: 'Click a line to open the sales order and deliver it.' }, { do: 'Lines waiting for stock are sourced (purchase order or transfer) from Inventory › Back Orders.' }] }),
  'sales:last-rates': report('The last price each customer paid for each item, the price before it and the change. The same rate shows on each new sales order line.', { extra: [{ do: 'Choose a customer and an item to see every rate they paid, newest first.' }, { do: 'A warning sign beside the change means the price is three times the one before it or more, or a third of it or less. Check the price and the unit on that document.' }] }),
  'procurement:last-rates': report('The last rate each supplier charged for each item and the change since the time before. A new purchase order fills in this rate.', { extra: [{ do: 'Choose a supplier and an item to see every rate, newest first.' }, { do: 'A warning sign beside the change means the price is three times the one before it or more, or a third of it or less. Check the price and the unit on that document.' }] }),
  'inventory:opening-stock': { purpose: 'Bring in the stock you hold when you start: the quantity and value of each item in each location, with batch number and expiry for batch-tracked items.', steps: [
    { title: 'Enter opening stock', clicks: [
      { do: 'Set the opening date and the default location.' },
      { do: 'Pick each item, or click Add items with no stock here to list them all. Add the same item again for another location or another batch.' },
      { do: 'Type the quantity. Then type either the rate (cost of one) or the total value of that line.', see: 'Whichever you type, the other is worked out: 100 PCS with a value of 1,250 gives a rate of 12.50.' },
      { do: 'Check the location summary: items, quantity and value per location.' },
      { do: 'Click Post opening stock.', see: 'Stock is in each location at that value; Inventory is debited and Opening Balance Equity credited. The entry is listed under Opening stock already posted.' },
    ] },
  ], mistakes: ['Entering the selling price instead of the cost. The rate and value are what the stock cost you.'], flows: ['go-live'], terms: ['Opening stock', 'Batch / lot'] },
  'inventory:damage': { purpose: 'Write off goods that are broken, expired, water-damaged or missing. Their cost comes off stock and is charged to Stock Damage & Write-off in the P&L.', steps: [
    { title: 'Record damage', clicks: [
      { do: 'Click New damage entry. Choose the warehouse and what happened.' },
      { do: 'Add the items and quantities, describe the damage, and click Save, then Submit on the draft.', see: 'Stock is down and the P&L shows the loss.' },
    ] },
  ], terms: ['Damage write-off'] },
  'reports:category-brand': report('Sales, profitability, stock availability, variant valuation, family summary, fast and slow moving items and customer purchases, grouped by category (any level of the tree), subcategory, brand, product family, an attribute such as colour or size, or the item. Each item is counted once, and quantities are only added within one unit.', { extra: [{ do: 'Pick a report on the left. Choose the dates, Group by, and any category (its subcategories come with it), brand, family, attribute value, branch or warehouse.' }, { do: 'Click a group to see its items, then an item to see the invoices, credit notes and stock behind its figures. Click a document to open it. The trail above the table takes you back.' }, { do: 'Print or save as PDF, or export CSV, at any level.' }],
    mistakes: ['A group whose items are kept in different units (pieces and boxes, say) shows each unit\'s quantity side by side: units are never added together.'] }),
  'finance:payables-ageing': report('What the company owes each supplier on a date, by days past the due date (not due, due today, 1–30, 31–60, 61–90, over 90), with the bills behind each figure.', { extra: [{ do: 'Choose the as-of date, supplier, branch, currency or age. Click a supplier to list its bills, click a bill to open it. Print, save as PDF or export CSV.' }] }),
  'finance:vat-transactions': report('Every document in the VAT figures of a period: output VAT, input VAT, 5% sales, 5% purchases, and credit and debit notes. The totals are the same as the VAT 201 return.', { extra: [{ do: 'Pick a tab: Summary, Output VAT, Input VAT, 5% sales, 5% purchases, Credit and debit notes or All transactions.' }, { do: 'On Summary, click a line to see its documents. On the other tabs, click a line to open the document.' }], tips: ['Reverse charge purchases are in both output and input, as in the return.', 'It needs view access to Finance and to every branch, like the VAT return.'] }),
  'finance:cancelled-invoices': report('Sales invoices that no longer stand: deleted, or credited in full by credit notes. It shows when, by whom and why.', { extra: [{ do: 'Click Deleted or Credited in full to see one kind only.' }, { do: 'Click an invoice credited in full to open it. The record of a deleted one is in Settings › Deleted Documents.' }] }),
  'finance:payables-due': report('Supplier bills due today and overdue on a date, grouped by supplier with subtotals, ready to print or save as PDF for a payment run.', { extra: [{ do: 'Choose Due and overdue, Overdue only or All open, the date, supplier and branch. Preview, Print and Export are above the page.' }] }),
  'finance:cash-vat': report('From 1 Jan 2027 the VAT on a purchase paid in cash (or any way a bank cannot verify) may not be reclaimable when the purchase is over AED 100,000, or once cash purchases pass AED 1,000,000 in any 12 months in a row (Ministerial Decision No. 256 of 2026). This shows the cash total for the 12 months, the room left, the VAT at risk and the bills whose way of paying is not known yet. It warns only: VAT 201 figures do not change.', { extra: [{ do: 'Pick All bills, Cash, Needs a look or How paid not known. Click a bill to see how it is paid and set how the rest will be paid or its date of supply. Tick bills to set how they are paid in one go. Administrators change the limits in Settings, subject to FTA guidance.' }] }),
  'finance:purchase-register': report('Every supplier bill in a period with its order and goods receipt, gross, line and bill discounts, net, VAT, total and payment status. Purchase returns are shown negative.', { extra: [{ do: 'Choose the dates and any supplier, branch, currency, item, status or invoice number. Switch to Detail by line for each item, unit, quantity and rate.' }] }),
  'procurement:grn-register': report('Every goods receipt in a period with the supplier delivery note, the orders it received, the warehouse, quantities, value, batches and how much is billed.', { extra: [{ do: 'Choose the dates and any supplier, branch, warehouse, item, billing state, GRN or batch number. Switch to Detail by line for each order line, unit and batch.' }] }),
  'sales:register': report('Every sales document in a period on one page: enquiries, quotations, sales orders, delivery notes, invoices, returns and credit notes, customer receipts and customer advances, each with where it came from and what followed. Each document shows the same status as on its own screen. It opens on Sales invoices and returns, with returns negative. The small All button beside it lists every document, or for one type; each type is totalled on its own.', { extra: [{ do: 'Read Cost, Gross profit and Margin % beside the net amount of each invoice and return. A sale below cost is in red, and By line shows the profit of each item.', see: 'The total row and the Gross profit figure under the rows follow your filters. Not costed yet means the goods have not gone out. Only roles that may see cost have these columns.' }, { do: 'Choose the dates and any customer, branch, warehouse, salesperson, cost centre, status, item, amount or text. Switch to By line for each item, quantity, unit, cost centre, rate, discount and net. Tick rows to print or export only those.' }] }),
  'procurement:register': report('Every purchase document in a period on one page: material requests, RFQs, purchase orders, goods receipts, bills, returns and debit notes, landed costs, supplier payments and supplier advances, each with where it came from and what followed. Each document shows the same status as on its own screen. It opens on Purchase bills and returns, with returns negative. The small All button beside it lists every document, or for one type. The Purchase bills and Goods receipts buttons are the detailed purchase and goods receipt registers.', { extra: [{ do: 'Choose the dates and any supplier, branch, warehouse, buyer, cost centre, status, item, amount or text. Switch to By line for each item, quantity, unit, cost centre, rate, discount and net. Tick rows to print or export only those.' }] }),
  'finance:monthly-ageing': report('Open customer or supplier balances split by the month each invoice or bill was raised, with the overdue part.', { extra: [{ do: 'Switch between Receivables and Payables. Choose 3, 6 or 12 months.' }], terms: ['Monthly ageing'] }),
  'finance:amortization': { purpose: 'Spread costs paid in advance (rent, insurance, licences) over the months they cover.', steps: [
    { title: 'Set up and post', clicks: [
      { do: 'Click New schedule: what it is, amount, expense account, first month and number of months, the branch, and the bank it was paid from. Choose a cost centre if it is for one department or project.' },
      { do: 'Click Edit beside a schedule to correct it. What is already posted, such as the amount paid from the bank, stays.' },
      { do: 'Each month, click Post amortization for the month.', see: 'A journal charges the expense and reduces Prepaid Expenses.' },
    ] },
  ], terms: ['Amortization', 'Prepaid expense'] },
  'finance:cheque-printing': { purpose: 'Print the date, payee and amount in words and figures on the bank\'s cheque leaf.', steps: [
    { title: 'Print a cheque', clicks: [
      { do: 'Choose your cheque book\'s bank layout once. Tick "Test on plain paper" and print one to check alignment; nudge it if needed.' },
      { do: 'Type the payee and amount and click Print cheque, or click Print cheque on a cheque already issued to a supplier.' },
    ] },
  ], flows: ['pdc'] },
  'settings:controls': { purpose: 'Company-wide rules for selling and stock: bottom price, negative stock, credit limit, credit days with grace, freezing customers who do not pay, and the highest line discount.', steps: [
    { title: 'Set a control', clicks: [
      { do: 'For each rule choose Refuse, Hold for approval, Warn only or Off.' },
      { do: 'New sales orders, deliveries and stock entries follow the rule from now on.' },
      { do: 'For Grace days and Highest line discount, type the number, then click Save beside it.' },
    ] },
    { title: 'Freeze customers who do not pay', clicks: [
      { do: 'Beside Freeze customers who don\'t pay, type how many days an invoice may stay unpaid after its due date, then click Save. 0 turns it off.' },
      { do: 'For one customer, type a different number in Freeze after (days past due) on their form.' },
      { do: 'To let a frozen customer buy again, open them, or any new sale for them, and click Unlock: give a reason and the last day it holds.', see: 'A salesman sees Ask to unlock instead, and administrators and Finance are told.' },
    ] },
  ], terms: ['Bottom price', 'Negative stock', 'Credit days', 'Credit limit', 'Frozen customer'] },
  'settings:import': { purpose: 'Bring your old data in when you move from Tally, another system or spreadsheets: items, opening stock, customers, suppliers, employees, ledger accounts and opening balances, in bulk. Every row is checked before anything is saved.', steps: [
    { title: 'Import from Excel or CSV', clicks: [
      { do: 'Choose what you are bringing in, such as Items or Customers.' },
      { do: 'Click Download template and fill one row per record in Excel. Your own sheet also works: columns are matched by their heading (Item Code, Qty, Warehouse and so on).' },
      { do: 'Set the go-live date for opening stock and balances, and whether records already here are updated or left alone.' },
      { do: 'Click Choose Excel or CSV file, or paste the rows.', see: 'Each row shows New, Update, Skip or Error with the reason. Nothing is saved yet.' },
      { do: 'Fix the errors in your sheet (Download rows with errors gives you just those), or import the good rows now and the rest later. Click Import.', see: 'Records are added; opening stock and balances are posted on the go-live date against Opening Balance Equity. The import is in the Audit Log.' },
    ] },
    { title: 'Import items with categories, packs and attributes in one sheet', clicks: [
      { do: 'Choose Items and click Download template. Only the code, name and unit are needed for a new item; every other column may stay blank. What goes in each column explains them all.' },
      { do: 'Type the category, the sub category and, if you use a third level, Sub category 2. Give up to three packs with what each holds, and which one you buy and sell in.' },
      { do: 'For colour, size and the like, type the name in Attribute 1 name and this item\'s value beside it, up to four. A unit goes in brackets: Tip size (mm).' },
      { do: 'For one product in several colours or sizes, type the same Product family on each of its rows.', see: 'The items become variants of that family, each with its own code, price and stock.' },
      { do: 'Load the file. If it uses categories or attributes you do not have yet, click Add them to the lists.', see: 'They are added where the file places them, and the rows turn from Error to New.' },
      { do: 'Click Import.', see: 'The items are saved with everything in the sheet. Importing the file again updates them and adds no item twice; a blank cell leaves what the item has. Clear Opening qty first: an opening quantity in the file is added to the stock again.' },
    ] },
    { title: 'Move from Tally', clicks: [
      { do: 'In TallyPrime, press Alt+E and choose Masters. Press C and set Type of Master to All Masters, Export closing balance as opening balance to Yes, Closing balance as on to the day before you start here, and File Format to XML. Press Esc, then E.', see: 'Tally saves a file called Master.xml.' },
      { do: 'Here, click From Tally, then Choose the Tally XML file.', see: 'Step 2, Check, shows what the file holds. Customers and suppliers come with their open bills, ledgers under the same groups with their balances, and items with their units, batches and stock. Nothing is saved yet.' },
      { do: 'Choose Masters and balances, or Masters only to bring the lists in now and the amounts later. Check the start date, the branch and the warehouse of each Tally godown.', see: 'The opening balances table shows Agrees, or how much Tally itself differs by. Good to know lists anything that comes in differently.' },
      { do: 'Click Import masters and balances.', see: 'Step 3, Done, says what was added. Click Open Trial Balance and compare it with Tally\'s on the same day.' },
    ] },
    { title: 'Bring masters now and balances later', clicks: [
      { do: 'Import the Tally file with Masters only. Nothing is posted, so you can set up and train on your own lists.' },
      { do: 'On your start date, export from Tally again and import that file with Masters and balances.', see: 'Lists already here are kept as they are and are not added twice. The balances are posted once: a second file with balances from the same Tally company is refused.' },
    ] },
    { title: 'Connect Tally so new records come in by themselves', clicks: [
      { do: 'On the PC where Tally runs, open TallyPrime and your company. Press Alt+Z, choose Configure, then Client/Server configuration. Set TallyPrime acts as to Both and Port to 9000, save, and restart Tally.' },
      { do: 'Open PROfixs on that same PC, come to this screen, click Live from Tally, then Download the connector. Double-click the downloaded file.', see: 'A black window says Done. The page goes on by itself to Choose company. If Windows shows a warning first, click More info, then Run anyway.' },
      { do: 'Choose the Tally company. Keep Bring in sales invoices as history ticked if you want last rates, and set the day to start from. Click Read this company.', see: 'Step 3, Check, reads your customers, suppliers, ledgers and items, with their open bills, balances and stock. Nothing is added yet.' },
      { do: 'Keep Masters and balances, and set Start date in PROfixs to your first day here. Choose the branch and a warehouse for each Tally godown.', see: 'The balances are read as they stood at the end of the day before.' },
      { do: 'Open the Trial Balance in Tally for that day and compare it with Opening balances on the screen. Then click Bring in balances and start.', see: 'Step 4, Live. The balances, open bills and stock are posted once. New records come in by themselves while Tally is open, and What came in lists them. Records already here are never changed.' },
    ] },
    { title: 'Connect Tally now and bring the balances later', clicks: [
      { do: 'In step 3, Check, choose Masters only, then click Start.', see: 'Lists come in and nothing is posted.' },
      { do: 'On your start date, open Live from Tally and click Bring in opening balances. Check them, then click Bring in balances and start.', see: 'The button is gone once the balances are in, because they come in only once.' },
    ] },
    { title: 'Pause or disconnect Tally', clicks: [
      { do: 'Click Live from Tally, then Pause. Click Resume to go on.', see: 'Nothing comes in while it is paused.' },
      { do: 'To end the connection, click Disconnect and confirm.', see: 'The connector removes itself from that PC. Everything already brought in stays.' },
    ] },
  ], mistakes: ['Exporting from Tally without Export closing balance as opening balance: the file then holds the balances of the start of the year.', 'Importing customers with their balances twice: a customer that already has an opening balance is refused, so change it in Finance › Opening Balances instead.', 'Using a different go-live date for stock and for balances.', 'Old .xls files: save them as .xlsx or CSV first.', 'Giving a service or a non-stock item a reorder level, batches or opening stock: only stock items have them.'], flows: ['go-live'], terms: ['Opening balances', 'Opening stock'] },
  'masters:home': { purpose: 'Master data is the set of lists every document picks from: items, customers, suppliers, employees, accounts, warehouses and the rest. Masters puts them all in one menu, so you set them up in one place. Each list only shows when your industry, edition and role use it.', steps: [
    { title: 'Set up a list', clicks: [
      { do: 'Click a card, such as Customers, to open the full list.', see: 'The list opens with its own search, filters and export.' },
      { do: 'Or click New on the card to add one record straight away.' },
    ] },
    { title: 'Add a missing record while you work', clicks: [
      { do: 'In a document such as a sales order, open the Customer list and pick + New customer… at the bottom.', see: 'A short form opens on top of the document.' },
      { do: 'Fill it in and click Create.', see: 'You are back on the document with the new customer already chosen. Nothing you typed on the document is lost.' },
      { do: 'Click Open next to a chosen customer, supplier or item to see its full record without leaving the document.' },
    ] },
  ], mistakes: ['Creating a second record for someone who already exists, for example with a different spelling. Search the list first; duplicates split their history and balances.'], terms: ['Master data'] },
  'hr:attendance': { purpose: 'A monthly summary per employee. Unpaid absences and overtime flow into payroll.', steps: [
    { title: 'Correct a number', clicks: [{ do: 'Double-click a number, type the right value and press Enter.' }] },
  ], flows: ['payroll'] },
  'hr:leave': { purpose: 'Leave requests, approvals and annual leave balances (30 days a year). Unpaid leave is deducted in payroll.', steps: [
    { title: 'Ask', clicks: [{ do: 'Click New leave request, choose the person, type of leave and dates, and click Save. Then click Submit on the draft.', see: 'It shows under Requested.' }] },
    { title: 'Decide', clicks: [{ do: 'Under Requested, click Approve or Reject.' }] },
  ], flows: ['leave'] },
  'hr:payroll': { purpose: 'Monthly salaries: HR prepares the run, Finance approves and pays through WPS.', steps: [
    { title: 'Run it', clicks: [
      { do: 'Click Run payroll for the month.', see: 'Sales commission approved in Sales › Sales Commissions is added automatically.' },
      { do: 'Finance opens it and clicks Approve and post journal, then Pay salaries.' },
      { do: 'Click WPS SIF file to download the file for the bank.' },
    ] },
  ], flows: ['payroll'], terms: ['WPS', 'SIF'] },
  'hr:claims': { purpose: 'Staff claim back money they spent for work. Finance approves and reimburses.', steps: [
    { title: 'Claim', clicks: [{ do: 'Click New claim, add each expense and click Save. Then click Submit on the draft.', see: 'It goes to Finance to approve.' }] },
    { title: 'Approve', clicks: [{ do: 'Finance opens it and clicks Approve or Reject.' }] },
  ], flows: ['claims'] },
  'hr:shifts': { purpose: 'Who works which shift each day.', steps: [
    { title: 'Plan the week', clicks: [
      { do: 'Choose a shift in someone\'s cell for that day, or Off. It is saved at once.', see: 'You see the people of your branches. A day of approved leave shows On leave and takes no shift.' },
      { do: 'Click Copy this week to next week to repeat the pattern. Days of leave next week are left out.' },
    ] },
  ] },
  'hr:recruitment': { purpose: 'Hiring a new person: post a job opening with its pay range and skills, collect applicants, and move each one through screening, interview and offer. Hiring them adds them to Employees.', steps: [
    { title: 'Open a job', clicks: [
      { do: 'Click New job opening. Enter the title, department, branch, how many people, the monthly package range and the skills you need. Click Create opening.' },
      { do: 'To change an opening, pick it from the tabs and click Edit. A filled or closed opening has no Edit.' },
    ] },
    { title: 'Add applicants', clicks: [
      { do: 'Pick the job from the tabs, then click Add applicant and enter their details, experience, skills and expected pay.', see: 'They appear in the Applied column with an AI match score.' },
      { do: 'Click a card to open it. The AI match explains the score: skills they have and lack, years of experience and expected pay.' },
      { do: 'Click Edit on the open card to correct their details, until they are hired or rejected.' },
    ] },
    { title: 'Screen and interview', clicks: [
      { do: 'Click Shortlist for the ones worth talking to.', see: 'They move to Screening.' },
      { do: 'Choose a date and the interviewer, then click Book interview. After the interview, choose a score from 1 to 5 and click Save score.' },
    ] },
    { title: 'Offer and hire', clicks: [
      { do: 'Enter the basic salary, housing, transport and joining date, then click Make offer.', see: 'An offer above the job\'s pay range is refused.' },
      { do: 'When they accept, click Offer accepted: hire.', see: 'They are added to Employees with the offered pay and are paid from their joining date. When every position is filled, the opening shows Filled.' },
      { do: 'To turn someone down, type the reason and click Reject.' },
    ] },
  ], mistakes: ['Adding a new hire by hand in Employees as well as hiring them here: they would be on payroll twice.', 'Offering more than the range without changing the opening first: agree the budget, then update it.', 'Forgetting their visa and Emirates ID: new hires show in Visas & Documents until you record the real dates.'], flows: ['hiring'], terms: ['Job opening', 'Applicant'] },
  'hr:appraisals': { purpose: 'The yearly performance review: agree a few weighted goals with each person, they score themselves, the manager scores them, and the result gives a rating and a suggested pay rise.', steps: [
    { title: 'Set goals', clicks: [
      { do: 'In Set goals, choose the employee and who reviews them.', see: 'Starter goals for their department fill in. Change the wording and weights.' },
      { do: 'Make sure the weights add up to 100%, then click Save goals.' },
      { do: 'To change the goals later, click the person in Reviews in this cycle, then Edit goals. They stay once the self review is in.' },
    ] },
    { title: 'Self review', clicks: [
      { do: 'Click the person in Reviews in this cycle. Score each goal from 1 to 5 in the Self column, add a comment and click Save self review.' },
    ] },
    { title: 'Manager review', clicks: [
      { do: 'The reviewer scores each goal in the Manager column, writes what went well and what to work on, and clicks Complete review.', see: 'The weighted score gives the rating: 4.5 and above Outstanding (8% rise), 3.5 Exceeds (5%), 2.5 Meets (3%), below that no rise.' },
    ] },
    { title: 'Pay rise and close', clicks: [
      { do: 'Check the suggested pay rise, change it if needed and click Apply pay rise.', see: 'Basic salary goes up from the next payroll. Gratuity follows the new basic.' },
      { do: 'When every review is complete, click Close cycle.' },
    ] },
  ], mistakes: ['Weights that do not add up to 100%: the goals cannot be saved.', 'Applying the rise after the month\'s payroll is approved: it shows from the next run.'], flows: ['appraisal'], terms: ['Appraisal', 'Goal weight', 'Pay rise'] },
  'hr:gratuity': { purpose: 'End-of-service gratuity for each employee under UAE law, and the final settlement when someone leaves.', steps: [
    { title: 'Check or settle', clicks: [
      { do: 'Pick the employee and last working day to see the gratuity and final settlement.' },
      { do: 'Choose the reason and the account to pay from, then click Settle and close the record.', see: 'Their sign-in is switched off and they can no longer be chosen as a salesman. Past documents keep their name.' },
    ] },
  ], flows: ['gratuity'], terms: ['Gratuity'] },
  // ---------- Manufacturing ----------
  'manufacturing:home': home('production', ['make']),
  'manufacturing:boms': { purpose: 'The recipe for each item you make: components, work and the cost of one unit.', steps: [
    { title: 'Add a recipe', clicks: [
      { do: 'Click New BOM and choose the finished item and how many the recipe makes.' },
      { do: 'Add each component and its quantity. If a component is not in the items yet, pick "+ New" in the list: it opens in a popup and is selected here after you save it.' },
      { do: 'Add the work under Operations, with its minutes and rate per hour, if you want the labour in the cost. Click Save BOM.', see: 'The recipe opens with the cost of one unit. The first recipe of an item is its default.' },
    ] },
    { title: 'Use another recipe', clicks: [{ do: 'An item can have more than one. Open the one to use and click Make default.' }] },
  ], flows: ['make'], terms: ['BOM'] },
  'manufacturing:work-orders': { purpose: 'Orders to make items: check materials, request what is short, then book what was made.', steps: [
    { title: 'Make items', clicks: [
      { do: 'Click New work order, choose the recipe, quantity, warehouse and date, then Save. It is a draft: click Edit to change it.' },
      { do: 'Click Submit to start it.' },
      { do: 'Click Request missing materials if anything is short.' },
      { do: 'When done, fill in Book production with the quantity made. You can book part now and the rest later.', see: 'The components leave the stock and the finished goods come in at their cost.' },
    ] },
    { title: 'Stop an order', clicks: [
      { do: 'Before anything is made, click Cancel. After part of it is made, click Close short to end it at what was made.' },
    ] },
  ], flows: ['make'], terms: ['Work order'] },
  'manufacturing:subcontracting': { purpose: 'When an outside workshop makes or finishes goods for you from your own materials, for example wiring distribution boards. You send them the components, they send back the finished item and bill you only for their work.', steps: [
    { title: 'Create the order', clicks: [
      { do: 'Under New subcontract order, choose the subcontractor and the item to make (both start empty, so nothing goes to the wrong workshop; its bill of materials says which components they need).' },
      { do: 'Enter the quantity and their charge per unit, then click Save.', see: 'The order is a draft, with the list of components needed. Click Edit to change it.' },
      { do: 'Click Submit.', see: 'The order appears as To send.' },
    ] },
    { title: 'Send the materials', clicks: [
      { do: 'Click Send materials when the components leave.', see: 'They move to a warehouse named after the subcontractor, such as "At Al Noor Panel Wiring Workshop". They are still your stock and still counted in its value.' },
      { do: 'If something is short, buy or transfer it first; the message says how many are missing.' },
    ] },
    { title: 'Receive the finished goods', clicks: [
      { do: 'Type how many finished units came back and click Receive finished goods.', see: 'The components they used come off their warehouse, and the finished goods arrive in yours at material cost plus their charge.' },
      { do: 'Part deliveries are fine: the order shows Partly received until everything is back.' },
      { do: 'If no more will come, click Close and take the rest back. The materials they did not use come back to your warehouse.' },
    ] },
    { title: 'Book their bill', clicks: [
      { do: 'Type their invoice number and click Book their bill.', see: 'A purchase bill for their work only (plus VAT) is created, ready to pay in Finance.' },
    ] },
  ], mistakes: ['Raising a normal purchase order for the finished item: you would pay for the materials twice.', 'Forgetting to send the materials in the system: the finished goods cannot be received until the subcontractor holds the components.'],
  flows: ['subcontract'], terms: ['Subcontracting', 'BOM'] },
  'manufacturing:plan': { purpose: 'Everything the open work orders need, added up against free stock, so purchasing sees the whole picture.', steps: [
    { title: 'Cover shortages', clicks: [{ do: 'Click Request all shortages to raise material requests for everything missing. Each warehouse is counted on its own, and what is already requested is not asked for twice.' }] },
  ], flows: ['make'] },
  // ---------- Projects ----------
  'projects:home': home('projects', ['estimate-to-invoice', 'service-call']),
  'projects:estimates': { purpose: 'Price a job from its bill of quantities: materials with wastage, labour by trade, equipment or a subcontractor, then overheads and markup. When it is won, start the project with its price and cost.', steps: [
    { title: 'Build an estimate', clicks: [
      { do: 'Click New estimate and add the BOQ lines.' },
      { do: 'Click Edit on a draft to change its customer, job name or site.' },
      { do: 'For MEP drawings, use Drawing take-off to count points from a DXF plan.' },
      { do: 'Click Submit; a manager clicks Approve. Click Print and send proposal for the customer.' },
      { do: 'Click Won when awarded, or Revise to make a new revision.', see: 'Won asks for the customer\'s PO number and the dates. Create project then makes the project, with the price as contract value and the cost as budget, and raises a material request for stock items that are short.' },
      { do: 'Click Open project to assign the tasks and record the work.' },
    ] },
  ], flows: ['estimate-to-invoice'], terms: ['BOQ', 'Estimate'] },
  'projects:list': { purpose: 'Jobs for customers: tasks, hours, materials used, what has been billed and the margin so far.', steps: [
    { title: 'Run a project', clicks: [
      { do: 'Click New project, choose the customer and billing (by hour or by stage) and click Create project.' },
      { do: 'To correct a project, open it and click Edit. What its invoices already use, such as the customer, stays.' },
      { do: 'Open a project to see cost against budget and invoice unbilled hours or a stage.' },
      { do: 'Click Issue materials to take goods from a store for the project. Goods you buy for it come into the store first.', see: 'Stock goes down, and the cost shows under Materials and in the margin.' },
    ] },
  ], flows: ['estimate-to-invoice'] },
  'projects:tasks': { purpose: 'Work on open projects by status. Add tasks and move a card when the work moves.', steps: [
    { title: 'Add a task', clicks: [
      { do: 'Click New task. Choose the project, type the task, who does it, the due date and estimated hours.' },
      { do: 'Click Add task.', see: 'It appears under To do.' },
    ] },
    { title: 'Move work', clicks: [{ do: 'Click → In progress or → Done on a card.' }, { do: 'Click Edit on a card to change the task, who does it, its due date or hours.' }] },
  ] },
  'projects:timesheets': { purpose: 'Hours people spend on projects. Billable hours are invoiced from the project.', steps: [
    { title: 'Log time', clicks: [{ do: 'Click Log time, choose the project and task, type the hours and click Save.' }] },
    { title: 'Correct hours', clicks: [{ do: 'Click Edit on the line, change it and click Save changes. Hours already invoiced, or from a site muster, have no Edit.' }] },
  ], flows: ['estimate-to-invoice'], terms: ['Timesheet'] },
  'projects:service': { purpose: 'Customer faults and maintenance visits, with warranty checked from the serial number.', steps: [
    { title: 'Handle a call', clicks: [
      { do: 'Click New service call, fill in the customer, fault and serial number, and click Open call.' },
      { do: 'Click Edit to correct the call until it is resolved. The warranty is checked again if the serial number or customer changes.' },
      { do: 'Click Book visit, then Mark resolved, and Close call when done.' },
    ] },
  ], flows: ['service-call'], terms: ['Serial number'] },
  // ---------- Branches and settings ----------
  'branches:locations': { purpose: 'Your branches and the warehouses in each.', steps: [
    { title: 'Add a location', clicks: [
      { do: 'Click New branch for a new place of business, then New warehouse for each store room or shop in it.' },
      { do: 'Click View stock on a warehouse to see what it holds.' },
      { do: 'Click Edit beside a branch or warehouse to correct its name. The code does not change.' },
    ] },
  ], terms: ['Branch', 'Warehouse'] },
  'settings:company': { purpose: 'Your company details, brand colour, industry and edition. Details appear on printed invoices and reports.', steps: [
    { title: 'Company details', clicks: [
      { do: 'Fill in the name, TRN, address and contact, and click Save profile.' },
      { do: 'Write your terms and conditions in Notes and terms. The buttons above the box make words bold and number the lines.', see: 'They are printed above the signatures, formatted as you wrote them.' },
    ] },
    { title: 'Industry and edition', clicks: [
      { do: 'Tick every industry the company works in. Screens nobody uses are hidden; no data is deleted.' },
      { do: 'Pick the edition. Click Compare editions to see what each includes.' },
      { do: 'Open "Fine-tune modules and screens" to switch single screens on or off.' },
    ] },
  ], terms: ['TRN'] },
  'settings:organization': { purpose: 'This company\'s workspace and plan, proof that its books are separate, and your other companies.', steps: [
    { title: 'See this company', clicks: [
      { do: 'Read This company: workspace address (?org=…), plan, trial days left, users used of the plan limit, owner.' },
      { do: 'Read Separate books: chart of accounts, currency and fiscal year, stock, parties, documents and users that belong only to this company.' },
    ] },
    { title: 'Another company', clicks: [
      { do: 'Click Switch on one of Your other companies, or use the company button at the top right, next to your name.', see: 'The other company opens with its own menu, colours, users and books. Nothing carries over.' },
      { do: 'Click New company to sign up a new one: name and address, plan, owner and colour, then sample data or empty books.' },
    ] },
    { title: 'Manage every company', clicks: [{ do: 'Click Admin console to see all companies, change plans, extend trials, suspend, export or reset a company.' }] },
  ], mistakes: ['Expecting a customer or item to appear in every company: each company keeps its own. Add it in each company that needs it.'], terms: ['Tenant'] },
  'settings:users': { purpose: 'Who can sign in, what they can see and do, and in which branches.', steps: [
    { title: 'Add a person', clicks: [{ do: 'Click Add user, type their name, choose a role and the branches they work in.' }] },
    { title: 'Change what a role can do', clicks: [{ do: 'Under Role permissions, tick view, create, post or approve for each area.' }] },
  ] },
  'settings:navigation': { purpose: 'Arrange the menu, the shortcut buttons in the top bar and the Quick actions list for this device.', steps: [
    { title: 'Four menus or every module', clicks: [
      { do: 'Under What the menu shows, keep Four menus (default) for just Masters, Transactions, Reports and Settings.', see: 'Every screen is still one or two clicks away: entry screens under Transactions, lists under Masters, dashboards and reports under Reports › All Reports, setup under Settings.' },
      { do: 'Choose Every module to add the Inventory, Sales, Finance, HR and other module menus back. Edit menu in the menu bar has the same switch.' },
    ] },
    { title: 'Arrange', clicks: [{ do: 'Tick or untick items, use Pin for top-bar shortcuts and Add group for your own menu groups. Restore defaults undoes it.' }] },
  ] },
  'settings:print-templates': { purpose: 'Design your own documents. Make one template for invoices, another for quotations, or one for everything: where the logo goes, which details are shown and in what order, the font, the colours, the columns and the words. A document type without a template prints on the standard design. The preview, print, PDF, email and WhatsApp all use the same page.', steps: [
    { title: 'Make a template', clicks: [
      { do: 'Click New template and type a name, such as Invoice with logo on the right.' },
      { do: 'Choose the page to start from: logo on the left, on the right or in the centre, a colour band, boxed, or for paper with your heading already printed on it.' },
      { do: 'Under Use it for, tick the documents that print on it. All documents ticks every one.' },
      { do: 'Click Save and design.', see: 'The designer opens with the page as it prints.' },
    ] },
    { title: 'Move the logo and the other parts', clicks: [
      { do: 'Choose a document at the top to see the template on it. The names and amounts are samples; the company details and logo are yours.' },
      { do: 'Drag a part, such as the logo, to its new place. A green line shows where it goes: beside another part, above it or below it.' },
      { do: 'On a phone, or with the keyboard, choose the part from the list and use Up, Down, Left and Right. Beside the row above puts it in the same row.' },
      { do: 'Click a part to set its position, text size, background and the width of its column. Take off removes it from the page; Add a part, in the list, brings it back.' },
      { do: 'Click Undo to take back the last change.' },
      { do: 'Click Save template.', see: 'Every document of that type prints on the new page from now on, older ones too.' },
    ] },
    { title: 'Choose the details, columns and words', clicks: [
      { do: 'Click the customer, company or document details on the page. Untick what you do not want, use the arrows to change the order, and type your own words over a name to change it on paper.' },
      { do: 'Open the Columns tab for the items table: untick, rename and reorder its columns, set a width in millimetres, and choose what is shown under each item.' },
      { do: 'Tick or untick Item pictures there too. Quotations and sales orders have them unless you untick it.', see: 'They print above the signatures, not in the items table.' },
      { do: 'Add Your own text for anything else, such as delivery conditions. Put in from the document adds the number, the customer or the total to it.' },
      { do: 'Open the Page tab for the font, the text size, the colour, Arabic beside English, the logo height, the margins and blank space at the top for printed paper.' },
    ] },
    { title: 'Place your contact details and QR code', clicks: [
      { do: 'On the standard design: open any document, click Customise, and under Your contact details and QR code choose a place for the address, phone, email and contact QR code. Hide leaves one out.', see: 'The page changes as you choose.' },
      { do: 'For the code, choose what it opens: your contact details to save on the phone, a WhatsApp chat, or your website or another link. The words under it can be your own.' },
      { do: 'Click Save for everyone.', see: 'Every document on the standard design, and every printed report with your heading, follows it.' },
      { do: 'On a template of your own: open it, use Add a part for Your address, Your phone, Your email or Contact QR code, drag each to its place and click Save template.', see: 'A detail with its own part leaves the Company details, so it prints once.' },
    ] },
    { title: 'Choose the template for each document', clicks: [
      { do: 'Under Template for each document, choose a template beside the document. All documents sets them all at once.', see: 'It is saved straight away.' },
      { do: 'The eye beside it shows that document on its template.' },
      { do: 'Standard design takes a document back to the page it had before.' },
    ] },
    { title: 'Choose what files are called', clicks: [
      { do: 'Under File names, tick the parts: document number, customer or supplier name, document type, document date and your company name. The number is always in the name.' },
      { do: 'Use the arrows to put the parts in order, and choose what stands between them.', see: 'The example shows the name as it will be.' },
      { do: 'Click Save.', see: 'Every document saved, printed to PDF, emailed or sent on WhatsApp from now on has that name.' },
    ] },
  ], tips: ['For one document only, open it and click Customise: another template can be chosen there without changing anything for the others.', 'Copy makes a second template from the first, for example the same page with the logo on the other side.', 'A yellow note shows when a tax invoice would go out without something the UAE law asks for, such as the TRN.', 'The contact QR code is yours and can be on any document. The QR code of a tax invoice, with the invoice figures, stays beside it.'],
  mistakes: ['Deleting a template that is in use: its documents go back to the standard design. Choose another template for them first.'] },
  'settings:custom-fields': { purpose: 'Add your own fields to customers, items, orders and more, without code.', steps: [
    { title: 'Add a field', clicks: [{ do: 'Choose the record type, then fill in Add a field: name, type, required or not, show in list. Click Add field.' }] },
    { title: 'Fill it in', clicks: [{ do: 'Open the customer, item, order or other record. Under More details click Edit, fill in the fields and click Save.' }] },
    { title: 'Remove a field', clicks: [{ do: 'Click Remove on its row. What was filled in under it is removed too, so PROfixs asks first when records use it.' }] },
  ] },
  'settings:workflows': { purpose: 'Design approval stages: who approves, in what order, from what amount. Enterprise only.', steps: [
    { title: 'Create a workflow', clicks: [{ do: 'Click New workflow, choose the document, the amount it applies from and add stages with approver roles. Switch it on.' }] },
  ], terms: ['Approval'] },
  'settings:process': { purpose: 'Set how sales, purchases and stock transfers run in your company: which steps are used, what needs approval and by whom, and the rules on the way. One screen, for the company or for one branch or department. Nothing changes for users until you publish, and documents already in progress keep the setup they started with. A new delivery note, invoice, goods receipt or bill follows the approval rules live when it is submitted, even when its order is older. Only with the server.', steps: [
    { title: 'Choose the flow and who it applies to', clicks: [
      { do: 'Click Sales, Purchase, Stock transfer or Accounts, stock and staff entries, or pick a document in the Documents list to go straight to its approval rules. Leave Applies to on Company, or pick "+ New setup for a branch or department…" to give one branch or department its own setup.', see: 'The steps of the flow, top to bottom, as they run today.' },
    ] },
    { title: 'Set the steps', clicks: [
      { do: 'On a step click Optional, Mandatory or Off. Steps marked Built in always run.' },
      { do: 'Click Set up on a step to open its side panel: approval rules, allowed skips and mandatory fields.' },
    ] },
    { title: 'Add an approval rule', clicks: [
      { do: 'In the side panel click Add rule. Give it a name, set when it applies (amount from and to, discount above, margin below, over the credit limit, item category, branch) and who approves at each level, by role or by named user.', see: 'Levels run one after the other. Under "When is it asked?" a level can instead be asked at the same time as the one before it: both are told at once, and the document goes on when both have approved. Inside a level choose whether one approver is enough or all must approve.' },
      { do: 'On Supplier bill you can also ask for approval when the price is above the purchase order, when something is billed before it is received, or when a line is not on an order. On Supplier bill and Journal entry you can use Budget used with this document. Click Ready-made for these, or build them with "Add “any of” or grouped conditions".', see: 'The approver sees by how much the price or the budget is exceeded.' },
      { do: 'To send a reminder, enter the hours to wait under Remind after, and under Then remind every how often it is repeated.', see: 'Everyone who still has to approve is reminded in the bell, and by email where the approval itself is sent by email. At most 10 reminders are sent.' },
      { do: 'To escalate, enter the hours to wait and who it goes to after that.' },
    ] },
    { title: 'Set working hours and holidays', clicks: [
      { do: 'Click Working hours at the top and tick Count only working hours. Set the days and hours, tick a branch that works other hours, and add the holidays.', see: 'Reminders and late approvals are then counted only while the branch of the document is at work. This also counts for approvals that are waiting now.' },
    ] },
    { title: 'See where work waits', clicks: [
      { do: 'Click Where work waits at the top. Choose the flow, the branch and the period.', see: 'How long documents usually wait at each step, how many wait now, and your team’s longest wait. Click a line to see the documents.' },
      { do: 'Read What you could change, and click its button to open the setting.', see: 'The rule or step it is about. Nothing changes until you change it and publish.' },
      { do: 'After you publish a new version, choose it under Period.', see: 'Whether each step is faster or slower than before that version.' },
    ] },
    { title: 'Set the business rules and notifications', clicks: [
      { do: 'On the right choose what happens over the credit limit, whether part delivery, part invoicing or part receipt is allowed, and whether document numbers run per company or per branch.' },
      { do: 'Under Notifications choose who is told at each event, in the app or by email.' },
    ] },
    { title: 'Test, then publish', clicks: [
      { do: 'Click Test a document, enter a sample amount and branch.', see: 'Which rule would hold it and who would approve, before anyone is affected.' },
      { do: 'To test with a real document, type its number under Use a saved document.', see: 'Every step in order, with who can do it, who approves and by when, what it moves in stock and in the books, and a warning where nobody could act. The document is not changed.' },
      { do: 'If a message says someone changed this setup while you were working, read what they changed and click Keep both, or Use theirs.', see: 'Nothing is saved over the other person. Keep both puts your changes on top of theirs on the screen, for you to check and save.' },
      { do: 'Click Save draft to keep working later, or Publish and write a short note.', see: 'A new version is live for new documents. Versions lists every version; Restore into draft brings an earlier one back to check and publish again.' },
    ] },
    { title: 'See what changed between two versions', clicks: [
      { do: 'Click Versions, then Compare on a version.', see: 'Every difference, with how it was before and how it is after: steps, approval rules, business rules and notifications.' },
      { do: 'Choose other versions under Compare and With. Before you publish, compare the live version with your draft.', see: 'The list says what publishing would change.' },
    ] },
    { title: 'Publish at a set time', clicks: [
      { do: 'Click Publish, write a short note and choose At a set time. Pick the day and the time (UAE time), then click Set the time.', see: 'A line on the screen says when the draft goes live and who set it. Until then nothing changes and the draft cannot be edited.' },
      { do: 'To change your mind, click Change the time, Publish now or Cancel the time on that line.', see: 'Cancel the time keeps the draft, to edit or publish later.' },
      { do: 'At the set time PROfixs checks the setup again and publishes it.', see: 'The bell tells you it is live. If it could not be published, the bell and the screen say why, and the live version stays.' },
    ] },
    { title: 'Copy a workflow with a file', clicks: [
      { do: 'Click Versions, then Export on a version.', see: 'A file is saved on your computer. It holds the rules and the names they use, and no documents.' },
      { do: 'Open the company, branch or department to copy it to. Click Versions, then Import from a file, and choose the file.', see: 'Roles, people and branches are matched by name. For any that are not in this company, choose what to use instead.' },
      { do: 'Click Show it on the screen.', see: 'Every difference with the live version is listed. Nothing is saved until you click Save draft or Publish.' },
    ] },
    { title: 'Approve, reject or send back', clicks: [
      { do: 'Approvers open Transactions › My Tasks or the bell, and click Approve, Send back or Reject. A reason is needed to reject or send back.', see: 'The maker is told at once, and the next step appears on the document only after approval.' },
      { do: 'To approve several at once, tick them and click Approve together. Only documents whose rule allows it have a box.', see: 'A list with the total to check first. Afterwards it says what happened to each document.' },
      { do: 'Going on leave? Under Out of office on the My Tasks screen click Add delegate.' },
    ] },
  ], terms: ['Approval'] },
  'settings:web-shop': { purpose: 'Sell online from the same stock. Connect a WooCommerce shop, publish items with their price and free stock, push changes, and bring web orders in as sales orders (the shopper is added as a customer). Enterprise only. The demo checks the keys but sends nothing.', steps: [
    { title: 'Connect and publish', clicks: [
      { do: 'Paste the shop address and the consumer key and secret from WooCommerce › Settings › Advanced › REST API, pick the warehouse, and click Connect.' },
      { do: 'Tick items under Publish items and click Publish.', see: 'They appear under Products on the shop with their shop ID.' },
    ] },
    { title: 'Keep it in step', clicks: [{ do: 'Click Push stock & prices whenever rows show Push needed, for example after a delivery or a price change.' }] },
    { title: 'Bring orders in', clicks: [{ do: 'Click Fetch new orders, then Create sales order on each, or tick Bring new orders in automatically.', see: 'The order gets an SO number and goes through the normal delivery and invoice steps.' }] },
  ] },
  'settings:api': { purpose: 'Connect a web shop, BI tool or partner system with API keys and webhooks. Enterprise only.', steps: [
    { title: 'Connect a system', clicks: [{ do: 'Click New API key and tick only the permissions it needs. Click Add webhook to push events to another system.' }] },
  ] },
  'settings:email': { purpose: 'Set up the company\'s own mail account so quotations, sales orders, delivery notes, invoices, credit notes, statements and purchase orders are emailed from PROfixs, from the company\'s address, with their PDF attached. Until it is set up, Email opens each user\'s own email program.', steps: [
    { title: 'Set up the account', clicks: [
      { do: 'Click your provider under Fill in for, or type the mail server, port and security your provider gives.' },
      { do: 'Type the mail user name and password (for Microsoft 365 or Google, an app password), the sender name and the Send from address.', see: 'The password is stored encrypted and is never shown again.' },
      { do: 'Tick Send emails from PROfixs with this account and click Save.', see: 'The badge at the top turns On. The change is in the Audit Log.' },
    ] },
    { title: 'Check it works', clicks: [{ do: 'Type your own address under Send a test email and click Send test email.', see: 'The test email arrives in that inbox. If the mail server refuses, its reason is shown.' }] },
    { title: 'Email a document', clicks: [{ do: 'On a quotation, sales order, delivery note, invoice, credit note, statement or purchase order, click Email (add Cc addresses if wanted), check the address and message, and click Send.', see: 'It goes from the company\'s address with the PDF attached. Open in email still uses your own email program.' }] },
  ], mistakes: ['Using an address in Send from that the mail account may not send as: most providers refuse it.', 'Using the normal password where the provider asks for an app password.'] },
  'settings:assist': { purpose: 'Choose which smart alerts run and their limits, and set up the paid AI Ask add-on: the API key, the model and a monthly limit. Usage by user is shown here.', steps: [
    { title: 'Smart alerts', clicks: [
      { do: 'Switch each alert On or Off and change its limits, such as the days before a bill is due, how early to be told of an expiry date, or the margin below which a sale is flagged.', see: 'Save and Cancel appear once you change something.' },
      { do: 'Click Save.', see: 'Everyone\'s Smart alerts use the new settings. The change is in the Audit Log.' },
    ] },
    { title: 'AI Ask (paid add-on, off by default)', clicks: [
      { do: 'Paste the company\'s Anthropic API key and click Save.', see: 'Only the last four characters are shown again. The key is stored encrypted.' },
      { do: 'Choose the model and the monthly token limit, switch AI Ask On and click Save.', see: 'Anyone who can open reports can now ask questions on PROfixs Assist.' },
      { do: 'To stop it, switch it Off or click Remove key.' },
    ] },
    { title: 'Read supplier bills from a file (off by default)', clicks: [
      { do: 'With a key saved, switch Read supplier bills from a file On and click Save.', see: 'Those who enter bills get Read from file on New purchase bill. It shares the key and the monthly limit with AI Ask.' },
    ] },
    { title: 'Watch the usage', clicks: [{ do: 'AI usage this month shows the tokens used against the limit, by user, and the latest questions.' }] },
  ], mistakes: ['Setting the limit too low. A typical question uses a few thousand tokens.'], flows: ['ai-ask'] },
  'settings:whatsapp': { purpose: 'Send invoices, quotations, statements and payment reminders to customers on WhatsApp. Connect by hand (your own WhatsApp opens with the message filled in) or through the Meta WhatsApp Cloud API (sent straight from PROfixs with the PDF, with delivered and read ticks). Every message is logged.', steps: [
    { title: 'Connect your own WhatsApp Business number (online system)', clicks: [
      { do: 'Copy the phone number ID, the business account ID, a permanent access token and the app secret from your Meta app into the form, tick Send WhatsApp messages from PROfixs, and click Save.', see: 'PROfixs asks Meta for the number and shows On beside it.' },
      { do: 'Enter the callback URL and the verify token shown below the form in Meta, so that answers and delivery reports come in.', see: 'Last heard from WhatsApp shows a time after the first message.' },
      { do: 'Send a test message to your own mobile under Messages.', see: 'It arrives, and the list shows whether it was delivered and read.' },
      { do: 'In CRM Settings, Message templates, click Bring in from Meta. Check Used for on each template: invoice, quotation, statement or one of the three reminders.', see: 'The template is offered in the WhatsApp popup of that document.' },
      { do: 'Bring your approved templates in from CRM Settings › Message templates.' },
    ] },
    { title: 'Connect', clicks: [
      { do: 'Open the Connection tab and choose Manual or Meta WhatsApp Cloud API.' },
      { do: 'Manual: enter your business WhatsApp number, choose the WhatsApp app or WhatsApp Web, and click Save and switch on.' },
      { do: 'Cloud API: enter the number, then the phone number ID, business account ID and permanent access token from Meta (or click Fill in the demo sandbox details), and click Connect to Meta.', see: 'The approved templates are read from Meta.' },
      { do: 'Under Send a test message, type your own mobile and click Send test.', see: 'Under Messages it turns Delivered, then Read.' },
    ] },
    { title: 'Send a document', clicks: [
      { do: 'Open an invoice, a sent quotation, a customer\'s statement or a payment reminder and click WhatsApp.', see: 'A popup shows the number, the template and the message.' },
      { do: 'Check the number. With the Cloud API, tick that the customer agreed to WhatsApp messages if they have not before.' },
      { do: 'Click Send on WhatsApp (Cloud API) or Open in WhatsApp (manual) and press Send in WhatsApp.', see: 'The popup shows the status, and the message is in the log.' },
    ] },
    { title: 'Templates and customers', clicks: [
      { do: 'Templates: click New template, write the message with {{1}}, {{2}} for the values, choose what fills each and save.', see: 'With the Cloud API it goes to Meta for review and turns Approved.' },
      { do: 'Customer numbers: type each customer\'s WhatsApp mobile, tick Agreed to messages and click Save.' },
    ] },
  ], mistakes: ['Sending to a landline: it has no WhatsApp. Use the customer\'s mobile (05…).', 'Sending through the Cloud API before the customer agreed to WhatsApp messages. Meta can block the number.'], flows: ['whatsapp-send'], terms: ['WhatsApp template', 'WhatsApp opt-in'] },
  'settings:country': { purpose: 'The country pack: local tax, payroll and compliance rules. UAE is the full pack.', steps: [
    { title: 'Change country', clicks: [{ do: 'Click a country. New documents follow the new rules; issued documents keep theirs.' }] },
  ] },
  'settings:audit': { purpose: 'Who did what and when, with the role they acted in.', steps: [
    { title: 'Check history', clicks: [{ do: 'Filter by person, document or date. Click Export and choose a format for the auditor.' }] },
  ] },
  'settings:deleted': { purpose: 'Every chain of documents the Owner deleted with Delete with linked documents: who, when, why, and each document with its number, date and amount. The record cannot be changed or removed.', steps: [
    { title: 'Delete a chain', clicks: [{ do: 'Open any sales or purchase document as the Owner. At the foot of the panel click Delete with linked documents.' }, { do: 'Tick what goes. Every later document made from it is ticked with it. Read what changes, type the reason and your password, then click Delete.' }] },
    { title: 'Check a deletion', clicks: [{ do: 'Click a row to see each document deleted. Click Export to Excel for the auditor.' }] },
  ], mistakes: ['Deleting to correct a price: amend or return the document instead. Delete is for documents that should never have been posted.'] },
  'settings:demo': { purpose: 'The sample company used for demos, stored only in this browser.', steps: [
    { title: 'Start fresh', clicks: [{ do: 'Click Reset demo data to undo everything done in the demo.' }] },
  ] },
  'settings:backups': { purpose: 'The Owner downloads a copy of the company data. A platform admin, who runs the server, also sees the backups of the whole system here.', steps: [
    { title: 'Download your company data', clicks: [{ do: 'Click Download my company data. The zip has one file for each list, in folders, and each file opens in Excel.' }, { do: 'Keep the zip in a safe place. Earlier downloads shows who downloaded the data, and when.' }] },
    { title: 'Back up the whole system', clicks: [{ do: 'For a platform admin: a backup is taken every night at 2 AM. Click Back up now to take one at once, for example before a large import.' }] },
    { title: 'Restore a backup', clicks: [{ do: 'For a platform admin: click Restore beside the backup, type RESTORE and your password, then click Restore.' }, { do: 'Wait until it is done. Every company is back at that moment, and everybody signs in again.' }] },
  ], mistakes: ['Restoring to correct one document: a restore takes back the work of every company. Amend or delete the document instead.'] },
  'settings:danger': { purpose: 'Owner only: clear every transaction and master to start the company again. A backup is taken first and can be downloaded here.', steps: [
    { title: 'Clear the company', clicks: [{ do: 'Check the list of what will be cleared, then click Factory reset.' }, { do: 'Type the company name and your password, then click Clear everything.' }] },
    { title: 'Keep a copy', clicks: [{ do: 'Under the backups, click Download to save a backup taken before a reset. Passwords and connection keys are not in the file.' }] },
  ] },
}

/* Reports are grouped like Transactions: one help page per group. */
const GROUPS: [string, string, string, string][] = [
  ['sales', 'Sales', 'price lists, salesmen and customers', 'Sales Reports (every sales report from the old ERP), salesman reports, customer last rates and sales analytics'],
  ['purchase', 'Purchase', 'suppliers', 'supplier last rates, scorecards, purchase analytics and open purchase orders'],
  ['inventory', 'Inventory', 'items, variants, units, paper, categories, and branches and warehouses', 'stock on hand and valuation, stock balance, stock ledger, low stock and stock aging'],
  ['finance', 'Finance', 'the chart of accounts, payment terms, bank rules and currencies', 'balances, ageing, ledger, trial balance, profit and loss, balance sheet, VAT and cash flow'],
  ['hr', 'HR & Payroll', 'employees and departments', 'employee analytics, visa and ID expiry, leave balances, attendance and the salary register'],
  ['production', 'Production & Projects', 'bills of materials', 'BOM, work order, production planning, project and timesheet reports'],
  ['crm', 'CRM', 'contacts and lead scoring', 'CRM reports, forecast against target, lost opportunities and the pipeline'],
]
/* Masters come in four groups, each opening in place in the menu. */
const MASTER_HELP: [string, string, string][] = [
  ['finance', 'Accounts', 'customers, suppliers, salesmen, the chart of accounts, payment terms, bank rules and currencies'],
  ['inventory', 'Inventory', 'items, variants, units, paper, categories, price lists, bills of materials, and branches and warehouses'],
  ['hr', 'HR & Payroll', 'employees, departments and punching machines'],
  ['crm', 'CRM', 'contacts, countries and cities, and lead scoring'],
]
for (const [id, label, masters] of MASTER_HELP) {
  SCREEN_HELP[`masters:${id}`] = { purpose: `${label} masters in one place: ${masters}. In the menu, click ${label} under Masters to open the list in place.`, steps: [
    { title: 'Set up a list', clicks: [
      { do: 'Click a card to open the full list.', see: 'The list opens with its own search, filters and export.' },
      { do: 'Or click New on the card to add one record straight away.' },
    ] },
  ] }
}
for (const [id, label, , reports] of GROUPS) {
  SCREEN_HELP[`reports:${id}`] = { purpose: `${label} reports: ${reports}.`, steps: [
    { title: 'Open a report', clicks: [
      { do: 'The six main reports show first. Click More reports to see the rest of the group.' },
      { do: 'Type in the search box to find one by name.' },
      { do: 'Click a card to open it.' },
    ] },
  ] }
}
SCREEN_HELP['reports:dashboards'] = { purpose: 'Every dashboard in one place: sales, procurement, inventory, finance, CRM, HR, manufacturing and projects.', steps: [
  { title: 'Open a dashboard', clicks: [{ do: 'The six main dashboards show first. Click More reports for the rest, then click a card to open it.' }] },
] }

/* 14 Dec, combine pending documents: each screen these flows touch gets the steps, the mistakes to avoid and links to
   the two workflows. Added to the help above; nothing in it is replaced. */
const COMBINE_RULES: Click = { do: 'Only documents of one customer or supplier, one branch (and store where goods move) and one currency go together. The first one you tick decides; the others turn grey with the reason written under their number.' }
const COMBINE_HELP: Record<string, Pick<ScreenHelp, 'steps'> & Partial<ScreenHelp>> = {
  'sales:quotations': { steps: [
    { title: 'Customer orders several quotations at once: one sales order', clicks: [
      { do: 'Open the customer (Masters › Accounts › Customers, click the name) and click One order from quotations, or click New sales order and choose the customer.', see: 'With two or more sent, still valid quotations, a blue note says "… has 2 open quotations. Make one sales order from some or all of them."' },
      { do: 'Click One order from quotations. Check Ship from, tick the quotations (the box in the header ticks all) and type the customer\'s order number in Customer reference.', see: 'Order net adds up the ticked quotations.' },
      { do: 'Click Make sales order.', see: 'One order with the lines of every ticked quotation. Each quotation shows Accepted and the order number in the Sales order column.' },
      COMBINE_RULES,
    ] },
  ], mistakes: ['Making one order per quotation when the customer sent one order for all of them: use One order from quotations.'], flows: ['combine-selling'] },
  'sales:orders': { steps: [
    { title: 'One truck, several orders: one delivery note', clicks: [
      { do: 'Click New delivery note and choose the customer, or click Deliver several orders (it shows when a customer has two or more open orders).', see: 'The note says how many orders have goods still to deliver.' },
      { do: 'Click Deliver pending orders together. Tick the orders on the truck. Type the vehicle number if you want it printed.', see: 'Each order shows its customer reference, store and what is still to deliver.' },
      { do: 'In Deliver now, lower any quantity that is not going today. Untick a line to leave it out.', see: 'The rest stays open on its own order for next time.' },
      { do: 'Click Save, then Submit on the draft. Then Print the delivery note for the driver.', see: 'One delivery note number; each order shows Partly delivered or Delivered, and Invoice as the next step.' },
    ] },
    { title: 'Several orders on one tax invoice', clicks: [
      { do: 'Click Invoice several orders and choose the customer (Sales and Owner can also start from New invoice).', see: 'Each order shows "Delivery notes: DN-…" under its number and what is ready to invoice.' },
      { do: 'Tick the orders, check Invoice now and click Save, then Submit on the draft.', see: 'One tax invoice with VAT; each order keeps its own invoiced quantities.' },
      { do: 'Sales and Owner only: tick Also deliver goods not yet sent to bill and deliver in one step. Lines show "+2 not yet sent"; a delivery note is made with the invoice.' },
      COMBINE_RULES,
    ] },
  ], mistakes: ['Looking for an order with nothing delivered in the invoice panel as Finance: Finance invoices only what was delivered.', 'Expecting the buttons with only one open order: they show from two orders up.'], flows: ['combine-selling'], terms: ['Pending documents'] },
  'sales:invoices': { steps: [
    { title: 'Invoice several orders or delivery notes together', clicks: [
      { do: 'Click New invoice and choose the customer.', see: 'With two or more orders waiting, a blue note says "… has 3 orders waiting to be invoiced" with the button Invoice pending orders together.' },
      { do: 'Click the button. Match the delivery note numbers under each order to the signed delivery notes in your file, and tick those orders.' },
      { do: 'Lower Invoice now to invoice only part. Check the total with VAT at the bottom.' },
      { do: 'Click Save, then Submit on the draft.', see: 'The invoice opens. The message names every order on it.' },
      { do: 'To bill goods still in the warehouse too (Sales and Owner, not Finance), tick Also deliver goods not yet sent before ticking the orders.', see: 'The message ends "the goods went out on DN-…". Record the delivery receipt on the invoice once the customer signs.' },
      COMBINE_RULES,
    ] },
  ], mistakes: ['Raising a normal direct invoice for goods that are on open orders: the orders stay open and the goods are issued twice. Use Invoice pending orders together.'], flows: ['combine-selling'], terms: ['Pending documents'] },
  'procurement:orders': { steps: [
    { title: 'The supplier delivers or bills several orders at once', clicks: [
      { do: 'Several orders on one truck: Goods Receipts › New goods receipt › Receive several orders together.', see: 'One goods receipt lists every order it covers.' },
      { do: 'Several orders on one supplier invoice: open the supplier and click Bill received orders together, or New bill and choose the supplier.', see: 'One bill; each order shows it in its progress bar and Linked documents.' },
      { do: 'What was not received or not billed stays open on its own order.' },
    ] },
  ], flows: ['combine-buying'] },
  'procurement:receipts': { steps: [
    { title: 'One delivery for several purchase orders', clicks: [
      { do: 'Click New goods receipt, then Receive several orders together. (Or Receive without a purchase order, choose the supplier, and click Receive pending orders together in the blue note.)' },
      { do: 'Choose the supplier if asked. Tick the orders on the truck; the box in the header ticks all.', see: 'Each order shows its date, store and what is still to come.' },
      { do: 'Count the goods and type what really arrived on each line.', see: 'Anything short stays open on its order.' },
      { do: 'Click Save, then Submit on the draft.', see: 'Stock goes up. The receipt lists all its purchase orders, and each line shows the order and line it came from.' },
      COMBINE_RULES,
    ] },
  ], mistakes: ['Receiving the full ordered quantity on every line without counting: type what really came.'], flows: ['combine-buying'], terms: ['Pending documents'] },
  'finance:bills': { steps: [
    { title: 'One supplier invoice for several orders or goods receipts', clicks: [
      { do: 'Open the supplier (Masters › Accounts › Suppliers, click the name) and click Bill received orders together. Or click New bill on Match a purchase order and choose an order of that supplier.', see: 'The note says how many orders have goods received and not yet billed.' },
      { do: 'Tick the orders on the supplier\'s invoice. Orders of another branch or currency are greyed with the reason.' },
      { do: 'On each line: lower Bill now if they billed part; change Unit price if they charged a different price. Type the price before discount: the order\'s discount comes over by itself.' },
      { do: 'Type the Supplier invoice no. (Save stays grey without it) and check the net after order discounts against their invoice before VAT.' },
      { do: 'Click Save, then Submit on the draft.', see: 'One bill with VAT. The message names its orders; each order lists the bill. A price you changed is posted as a price difference.' },
    ] },
  ], mistakes: ['Recording one bill per order when the supplier sent one invoice: the supplier\'s invoice number would then appear twice.'], flows: ['combine-buying'], terms: ['Pending documents'] },
  'finance:supplier-payments': { steps: [
    { title: 'Pay several bills with one cheque or transfer', clicks: [
      { do: 'Click Pay supplier and choose the supplier.', see: 'Their open bills are listed, oldest due first, and Amount fills in with the total open.' },
      { do: 'Choose Pay from (bank or cash account) and the Payment date. Lower the Amount to pay part: the oldest bills are paid first.' },
      { do: 'Type the cheque number or transfer reference.' },
      { do: 'If the payment takes the account below zero, the balance before and after is shown: tick Pay it anyway, or pay from another account.' },
      { do: 'Click Save payment, then Submit on the draft, and open it from the list.', see: 'Allocated to lists each bill and the amount set against it.' },
    ] },
  ], mistakes: ['Leaving every bill unticked when the money is for one bill: with none ticked, the oldest bills are paid first. Tick the bill you are paying.'], flows: ['combine-buying'] },
  'finance:receipts': { steps: [
    { title: 'Check how one receipt was spread', clicks: [
      { do: 'Open the receipt from the list.', see: 'Allocated to lists each invoice and amount; Allocated and Unallocated show at the bottom. Click an invoice number to open it.' },
    ] },
  ], flows: ['combine-selling'] },
  'crm:customers': { steps: [
    { title: 'Start a document from the customer, and combine what is pending', clicks: [
      { do: 'Click the customer, then Profile.', see: 'The box "Start a document for …" has a button per document your role may make: Enquiry, Quotation, Sales order, Delivery note, Invoice, Receipt, Sales return.' },
      { do: 'When something can be combined, an extra button shows with the number pending in brackets: One order from quotations, Deliver pending orders together or Invoice pending orders together.', see: 'It opens the new document with the combine panel over it.' },
      { do: 'Open documents lists what is waiting, with the next step beside each (Make sales order, Create delivery note, Receive payment).' },
    ] },
  ], flows: ['combine-selling'] },
  'crm:suppliers': { steps: [
    { title: 'Start a document from the supplier, and combine what is pending', clicks: [
      { do: 'Click the supplier, then Profile.', see: 'The box "Start a document for …" has Purchase order, Goods receipt, Bill and Payment, as your role allows.' },
      { do: 'When something can be combined, an extra button shows: Receive pending orders together or Bill received orders together, with the number pending.' },
    ] },
  ], flows: ['combine-buying'] },
}
for (const [k, add] of Object.entries(COMBINE_HELP)) {
  const h = SCREEN_HELP[k]
  if (!h) continue
  h.steps = [...h.steps, ...add.steps]
  if (add.mistakes) h.mistakes = [...(h.mistakes ?? []), ...add.mistakes]
  if (add.flows) h.flows = [...new Set([...(h.flows ?? []), ...add.flows])]
  if (add.terms) h.terms = [...new Set([...(h.terms ?? []), ...add.terms])]
}

// round 12: the eight standard reports get help written for each of them (UAT 15 Dec), and the glossary the words they use
for (const [k, h] of Object.entries({ ...REPORT_HELP, ...CRM_REPORT_HELP })) SCREEN_HELP[k] = h
for (const g of REPORT_TERMS) if (!GLOSSARY.some(x => x.term === g.term)) GLOSSARY.push(g)

/* 15 Dec: what changed today, added to the help above (nothing in it is replaced).
   - Round six (UAT d10e5f4): the goods receipts list is one row per receipt naming every order and opens the receipt;
     Record supplier bill on a receipt of several orders opens one bill with all of them ticked; a bill or invoice made from
     several orders names every one of them; the Goods Receipts, Transfers and Purchase Returns lists show no item lines.
   - Order line insights: To deliver and Margin % on the sales order, the margin and stock flags while typing an order or a
     direct invoice (held for other orders, coming in on purchase orders), and Billed on the purchase order.
   - Mixed units (2 CTN 10 PKT) on the sales and purchase documents themselves, not only under Units. */
const MIXED_UNITS = (example: string, total: string): Click => ({ do: `On a line, open the unit box and pick a pack such as CTN, or pick Mixed units… and type ${example}.`, see: `The line shows = ${total}. Stock, prices and VAT are worked out in the stock unit for you.` })
const DEC15_HELP: Record<string, Pick<ScreenHelp, 'steps'> & Partial<ScreenHelp>> = {
  'procurement:receipts': { steps: [
    { title: 'Read the goods receipts list', clicks: [
      { do: 'Each goods receipt is one row, even when one truck brought goods for several purchase orders.', see: 'The PO column names every order on it, for example PO-0104, PO-0105, and Net (before VAT) is the value of the whole receipt. A receipt made without an order says Without an order.' },
      { do: 'The list does not show the items. To find a receipt by an item, type the item code or name in "Filter this list".', see: 'Only the receipts with that item stay in the list.' },
      { do: 'Click a row.', see: 'The goods receipt itself opens (not its purchase order), with every line and the order each line came from. Click an order number there to open that order.' },
    ] },
    { title: 'Bill a goods receipt that covers several orders (Finance, Owner)', clicks: [
      { do: 'Open the goods receipt and click Record supplier bill.', see: 'The button shows only to Finance and the Owner, and only while goods on the receipt are not billed. The warehouse never sees it.' },
      { do: 'For a receipt of two or more orders, Bill several orders together opens with every order of the receipt still to bill already ticked, and all their lines filled in. The receipt stays open underneath.', see: 'A receipt of one order opens the normal one-order bill, as before.' },
      { do: 'Type the Supplier invoice no., check the net after discounts against the supplier\'s invoice before VAT, and click Save, then Submit on the draft.', see: 'One bill for all the orders. Record supplier bill is no longer shown on the receipt.' },
      { do: 'Open Linked documents on the receipt.', see: 'Every order, the receipt itself and the bill.' },
    ] },
  ], mistakes: ['Billing each purchase order on its own when the supplier sent one invoice for the whole delivery: click Record supplier bill on the goods receipt instead.'], terms: ['Linked documents'] },
  'finance:bills': { steps: [
    { title: 'A bill that covers several purchase orders', clicks: [
      { do: 'In the Purchase Bills list, read the Source column.', see: 'A bill made from several orders is one row, and Source names every order.' },
      { do: 'Open the bill.', see: '"Covers PO-…, PO-…" names each order; click a number to open it. The details at the top and Linked documents show every order, the goods receipt once, and any return made on either order.' },
      { do: 'Open the second order of that bill.', see: 'Its details at the top name the bill, and its Linked documents list it.' },
    ] },
  ], terms: ['Linked documents'] },
  'procurement:orders': { steps: [
    { title: 'Read the order status', clicks: [
      { do: 'Pending receipt: the order is issued and nothing has come in yet.' },
      { do: 'Partially received: some goods are in and more are to come.' },
      { do: 'Pending billing: everything is in (or the order was closed short) and the supplier\'s bill is still to be recorded.' },
      { do: 'Closed (billed): everything received is on a supplier bill. Awaiting approval and Cancelled are as before.', see: 'The tabs on the list filter by the same words.' },
    ] },
    { title: 'Change an order after goods came in', clicks: [
      { do: 'Open the purchase order and click Edit (the buyer, Finance and the Owner; not shown once everything is received and billed).' },
      { do: 'Add items, raise a quantity, or change the expected date. A line with nothing received yet can also change its price, discount, unit or tax code.', see: 'Lines already received are marked: their price, unit and tax stay, and their quantity cannot go below what came in. Lines already on a supplier bill are locked.' },
      { do: 'Click Save changes.', see: 'The order shows Partially received again while added goods are to come, and the change is in its History.' },
    ] },
    { title: 'See how much of each line is billed (Billed column)', clicks: [
      { do: 'Open a purchase order.', see: 'Each line shows Ordered, Received, Remaining and Billed.' },
      { do: 'Read Billed: how much of the line is already on a supplier bill.', see: 'Underneath, in orange, "… to bill" is what was received and still waits for the supplier\'s bill. Nothing is shown when everything received is billed.' },
      { do: 'Who sees it: the buyer, Finance and the Owner. The warehouse sees no Billed column and no bills; on a fully billed order the details at the top simply read Billed.' },
    ] },
    { title: 'Order in cartons and packets (mixed units)', clicks: [
      { do: 'Click New purchase order and add the item.', see: 'The unit box lists the item\'s packs, for example CTN = 20 PKT, and Mixed units….' },
      MIXED_UNITS('2 CTN 10 PKT', '50 PKT'),
      { do: 'Issue the order and open it.', see: 'The quantity reads 2 CTN 10 PKT with 50 PKT underneath. A single pack reads 40 CTN · 800 PKT. The printed order shows the same.' },
      { do: 'Receive and bill it as usual.', see: 'The goods receipt and the bill take the unit from the order.' },
    ] },
  ], mistakes: ['Typing 2.5 on a carton line to mean 2 cartons and 10 packets: choose Mixed units… and type 2 CTN 10 PKT, so the quantity is exact.'], terms: ['Mixed units', 'Pack'] },
  'sales:orders': { steps: [
    { title: 'Read an order: To deliver and Margin %', clicks: [
      { do: 'Open a sales order.', see: 'Each line shows Ordered, Delivered, To deliver and Invoiced.' },
      { do: 'To deliver is what the warehouse still has to send: ordered, less what has gone out on delivery notes.', see: 'It is in bold while something is left, and 0 once everything has gone. Services and non-stock items show a dash.' },
      { do: 'Owner, Finance and Branch Manager also see Margin % on each line, and the margin of the whole order beside the totals.', see: 'Margin is worked out after every discount, against the item\'s current average cost. A negative margin is red.' },
      { do: 'An item with no cost yet (never received and no standard cost) shows No cost, never 100%.', see: 'The order margin is then worked out on the other lines and says, for example, (1 without cost left out).' },
      { do: 'Sales and the warehouse do not see margin or cost.' },
    ] },
    { title: 'Check stock and margin while you type a new order', clicks: [
      { do: 'Click New sales order, choose the customer and the warehouse, then add the items.', see: 'Each line has one row of small flags under it.' },
      { do: 'Point at (or tap) the stock flag, for example 120 available.', see: 'Available in this warehouse, then Held for open sales orders (what other confirmed orders already hold) and Coming in on purchase orders, with the expected date when the order has one.' },
      { do: 'When the flags do not fit on the row, a small +1 (or +2) button shows. Click it to see the rest, such as the Margin flag.' },
      { do: 'The Owner, Finance and buyers also see the purchase order numbers in brackets. Sales sees only the quantity and the date.' },
      { do: 'When a line is short, the red message says so and adds how much is held and how much is coming, so you can give the customer a date.' },
      { do: 'Owner, Finance and Branch Manager also see a Margin flag on each line (cost, sells for, margin) and the order margin under the total.', see: 'Change a price or a discount and the margin changes at once, before you save.' },
    ] },
    { title: 'Sell in cartons and packets (mixed units)', clicks: [
      MIXED_UNITS('1 CTN 5 PKT', '25 PKT'),
      { do: 'Save the order and open it.', see: 'The quantity reads 1 CTN 5 PKT with 25 PKT underneath. The delivery note, the invoice and every print show it the same way.' },
      { do: 'A quantity typed on the enquiry or quotation in CTN carries over to the order and then to the invoice.' },
    ] },
  ], mistakes: ['Promising a date to the customer from Available alone: point at the stock flag to see what other orders hold and what is coming in.', 'Reading No cost as a 100% margin: the item has no cost yet. Receive it, or give it a standard cost, and the margin appears.'], terms: ['To deliver', 'Line margin', 'No cost', 'Held for open orders', 'Coming in', 'Mixed units'] },
  'sales:invoices': { steps: [
    { title: 'An invoice made from several orders', clicks: [
      { do: 'Open the invoice.', see: 'The details at the top and Linked documents name every order on it, and each delivery note once.' },
      { do: 'Click one of the orders.', see: 'The order opens; its Linked documents list this invoice.' },
    ] },
    { title: 'Stock and margin on a direct invoice', clicks: [
      { do: 'On New invoice, each line has the same flags as a new sales order.', see: 'Stock available with what other orders hold and what is coming in. Owner, Finance and Branch Manager also see the margin per line and for the invoice under the total.' },
      MIXED_UNITS('1 CTN 3 PKT', '23 PKT'),
    ] },
  ], terms: ['Linked documents', 'Line margin', 'Mixed units'] },
  'sales:quotations': { steps: [
    { title: 'Quote in cartons and packets (mixed units)', clicks: [
      MIXED_UNITS('2 CTN 10 PKT', '50 PKT'),
      { do: 'Make the sales order from the quotation.', see: 'The order keeps 2 CTN 10 PKT, and the invoice after it does too.' },
    ] },
  ], terms: ['Mixed units'] },
  'sales:enquiries': { steps: [
    { title: 'Record what the customer asked in cartons', clicks: [
      { do: 'On a line, choose the unit the customer used, such as CTN, or Mixed units… for something like 3 CTN 4 PKT.', see: 'The quotation prepared from the enquiry keeps that unit.' },
    ] },
  ], terms: ['Mixed units'] },
  'inventory:transfers': { steps: [
    { title: 'Read the transfers list', clicks: [
      { do: 'Each transfer is one row with its number, date, from, to and status. The items are not listed on the list.' },
      { do: 'To find a transfer by an item, type the item code in "Filter this list".', see: 'Only the transfers with that item stay.' },
      { do: 'Click a row.', see: 'The transfer opens with all its lines.' },
    ] },
  ] },
  'procurement:returns': { steps: [
    { title: 'Read the returns list', clicks: [
      { do: 'Each return to a supplier is one row with its debit note and value. The items are not listed on the list.' },
      { do: 'Click a row to see what went back, line by line.' },
    ] },
  ] },
}
const DEC15_TERMS = [
  { term: 'To deliver', meaning: 'On a sales order line: what was ordered, less what has already gone out on delivery notes. What the warehouse still has to send.' },
  { term: 'Line margin', meaning: 'Profit on a sales line as a share of what it sells for after every discount, against the item\'s current average cost. Shown as Margin % to the Owner, Finance and Branch Manager only.' },
  { term: 'No cost', meaning: 'Shown instead of a margin when an item has no cost yet: it was never received and has no standard cost. It is never shown as 100%.' },
  { term: 'Held for open orders', meaning: 'Stock in a warehouse that other confirmed sales orders already hold. It is on the shelf, but promised to someone else.' },
  { term: 'Coming in', meaning: 'Quantity on open purchase orders for this warehouse that has not arrived yet, with the first expected date.' },
  { term: 'Linked documents', meaning: 'The documents before and after this one in the same chain: the orders, receipts or delivery notes it came from, and the bills, invoices, payments and returns made from it.' },
]
for (const g of DEC15_TERMS) if (!GLOSSARY.some(x => x.term === g.term)) GLOSSARY.push(g)
for (const [k, add] of Object.entries(DEC15_HELP)) {
  const h = SCREEN_HELP[k]
  if (!h) continue
  h.steps = [...h.steps, ...add.steps]
  if (add.mistakes) h.mistakes = [...(h.mistakes ?? []), ...add.mistakes]
  if (add.flows) h.flows = [...new Set([...(h.flows ?? []), ...add.flows])]
  if (add.terms) h.terms = [...new Set([...(h.terms ?? []), ...add.terms])]
}

/* 15 Dec, later: item lines come out of every remaining document list. A Lines count (how many item lines the document has)
   and other useful columns take their place; the document still lists its items, and the list filter still finds a row by
   item code. Added only. */
const NO_ITEMS = (what: string): Click => ({ do: `The list no longer shows the items of each ${what}. Lines says how many item lines it has. Click a row to see the items.`, see: `To find a ${what} by an item, type the item code in "Filter this list"; only the ones with that item stay.` })
const ITEM_LINES_HELP: Record<string, Pick<ScreenHelp, 'steps'>> = {
  'inventory:transfers': { steps: [
    { title: 'Read the Lines and Received columns', clicks: [
      { do: 'Lines says how many items the transfer moves. Dispatched is when it left, and Received is when the other warehouse took it in.', see: 'Received stays empty while the transfer is still on the road.' },
    ] },
  ] },
  'procurement:requests': { steps: [{ title: 'Read the material requests list', clicks: [NO_ITEMS('request')] }] },
  'inventory:damage': { steps: [{ title: 'Read the write-off list', clicks: [NO_ITEMS('write-off')] }] },
  'inventory:pick-lists': { steps: [
    { title: 'Read the orders ready to pick', clicks: [
      { do: 'Each order shows Lines (how many items are still to deliver) and Value, instead of every item.', see: 'Open the order, or start the pick list, to see the items and quantities.' },
    ] },
  ] },
  'sales:packages': { steps: [
    { title: 'Read the To pack queue', clicks: [
      { do: 'Each delivery shows its Invoice, the Orders it delivered (every one, when it covered several), the customer and Lines, the number of items in it.', see: 'Click Pack, or the package slip, to see the items.' },
    ] },
  ] },
  'settings:web-shop': { steps: [
    { title: 'Read the web orders list', clicks: [
      { do: 'Each web order shows the shopper\'s Phone and Lines (how many items) instead of the items.', see: 'Open the order to see what was bought.' },
    ] },
  ] },
}
for (const [k, add] of Object.entries(ITEM_LINES_HELP)) {
  const h = SCREEN_HELP[k]
  if (h) h.steps = [...h.steps, ...add.steps]
}

/* 22 Dec: draft and submit, approvals, stock requests, amend, customer prices and the masters that exist only with the
   server. Added only. The server masters have a page only in the server build, so their help is there only too. */
for (const g of DEC22_TERMS) if (!GLOSSARY.some(x => x.term === g.term)) GLOSSARY.push(g)
for (const [k, add] of Object.entries(DEC22_SCREENS)) {
  const h = SCREEN_HELP[k]
  if (!h) continue
  h.steps = [...h.steps, ...add.steps]
  if (add.flows) h.flows = [...new Set([...(h.flows ?? []), ...add.flows])]
  if (add.terms) h.terms = [...new Set([...(h.terms ?? []), ...add.terms])]
}
if (import.meta.env?.VITE_SERVER === '1') for (const [k, h] of Object.entries(SERVER_MASTER_HELP)) SCREEN_HELP[k] ??= h
