import type { Route } from './store'

/* Report step 4 (21 Dec): the eight steps of a new company's setup checklist, in the order the server gives them, with
   what each is in plain words and the screen where it is done. The server decides which are done (from the company's
   own records) and which were put off; see server/src/routes/setup.ts. */
export type SetupStepId = 'company' | 'vat' | 'branches' | 'import' | 'opening' | 'users' | 'first-sale' | 'einvoicing'

/** What each step is, in plain words, and where it is done. */
export const SETUP_TEXT: Record<SetupStepId, { title: string; why: string; go: Route | 'quote-new'; button: string }> = {
  company: { title: 'Company details', why: 'Your legal name and address, as they print on every invoice.', go: { module: 'settings', page: 'company' }, button: 'Open Company Profile' },
  vat: { title: 'VAT number (TRN)', why: 'Your 15-digit Tax Registration Number, on Company Profile. Every tax invoice must show it. Not registered for VAT yet? Choose Do later.', go: { module: 'settings', page: 'company' }, button: 'Open Company Profile' },
  branches: { title: 'Branches and warehouses', why: 'Where you sell from and where you keep stock. Each branch needs at least one warehouse.', go: { module: 'branches', page: 'locations' }, button: 'Open Branches' },
  import: { title: 'Items, customers and suppliers', why: 'Bring them in from Excel, a CSV file or Tally, or add them one by one.', go: { module: 'settings', page: 'import' }, button: 'Open Data Import' },
  opening: { title: 'Opening balances (optional)', why: 'What you had on the day you start: stock, what customers owe you, what you owe suppliers, and bank balances. Skip it if you are starting fresh.', go: { module: 'finance', page: 'opening' }, button: 'Open Opening Balances' },
  users: { title: 'Invite your team', why: 'Add your staff and your accountant. Each person gets a role, so they see only their own work.', go: { module: 'settings', page: 'users' }, button: 'Open Users & Roles' },
  'first-sale': { title: 'Your first quotation', why: 'Make a quotation for a customer. If it was only a try, you can delete the draft.', go: 'quote-new', button: 'New quotation' },
  einvoicing: { title: 'E-invoicing readiness', why: 'Choose your Accredited Service Provider and enter your trade licence, so your invoices can be checked before e-invoicing starts.', go: { module: 'finance', page: 'einvoicing' }, button: 'Open E-Invoicing' },
}

