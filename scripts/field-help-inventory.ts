/** BR-51 coverage inventory: every field found in the screens' source, the screen it is on, its help id and whether
 *  it has help. Writes docs/field-help-inventory.md (for people) and docs/field-help-inventory.csv (for tools).
 *  Run: npx tsx scripts/field-help-inventory.ts */
import { mkdirSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { scanFields } from './field-help-scan'
import { FIELD_HELP, NOT_A_FIELD, helpKey } from '../src/lib/help/fields'

/** Where each source file's fields appear, in the words of the menus. */
const SCREENS: Record<string, string> = {
  'Shell': 'Top bar on every screen',
  'components/CategorySelect': 'Item form › Category (+ New category popup)', 'components/CurrencySelect': 'Currency pickers (+ New currency popup)',
  'components/Customize': 'Custom fields on any record (More details)', 'components/FactoryReset': 'Settings › Sample Data › Wipe company',
  'components/ItemCatalogue': 'Item form › Catalogue, attributes and variants', 'components/ItemPicker': 'Find items picker on every document',
  'components/ListSelect': 'List pickers (+ New value popup)', 'components/ProcessBox': 'Approval box on documents',
  'components/ReportShare': 'Reports › Share on WhatsApp', 'components/ServerCompanies': 'Admin › Companies', 'components/Tenancy': 'Sign-up: new company',
  'components/WhatsApp': 'Send on WhatsApp popup', 'drawers/AnyStage': 'Document stages: delivery, receipt, invoice, bill, returns',
  'drawers/Books': 'Finance documents: supplier bill, payment, receipt, journal', 'drawers/Buying': 'Purchase request, RFQ, purchase return',
  'drawers/Cheques': 'Cheques received and issued', 'drawers/Control': 'Expense claims, fixed assets, period close', 'drawers/Crm': 'CRM: lead, contact, activity',
  'drawers/Deals': 'CRM: deal', 'drawers/Direct': 'Direct sale and receipt', 'drawers/Docs': 'Sales order, purchase order, delivery, GRN, transfer',
  'drawers/Fx': 'Foreign currency deals and payments', 'drawers/Manufacturing': 'Bills of materials and work orders',
  'drawers/Masters': 'Masters: items, customers, suppliers, branches, warehouses, accounts', 'drawers/People': 'HR: employee, leave, payslip',
  'drawers/Profile': 'User profile and documents', 'drawers/Projects': 'Projects, tasks, timesheets, service calls (demo)', 'drawers/Quotes': 'Enquiry and quotation',
  'drawers/Selling': 'Sales return', 'drawers/ServerProjects': 'Projects, tasks, timesheets, service calls', 'drawers/StockDocs': 'Stock entries, count, landed cost',
  'drawers/common': 'Line grid and journal lines on documents', 'lib/country': 'Company tax number (by country)', 'lib/process': 'Fields an approval rule asks for',
  'pages/AiTools': 'PROfixs Assist: read a document', 'pages/Api': 'Settings › API & Webhooks', 'pages/BackOrders': 'Sales › Back orders', 'pages/Books': 'Finance › Recurring, bank rules, amounts',
  'pages/Control': 'Finance › Period close', 'pages/Crm': 'CRM › Campaigns, contacts', 'pages/CrmPlus': 'CRM › Sales forecast targets', 'pages/Customize': 'Settings › Custom fields and rules',
  'pages/EInvoicing': 'Settings › E-invoicing (demo)', 'pages/Estimates': 'Projects › Estimates & BOQ', 'pages/Fx': 'Finance › Currencies & rates, revaluation',
  'pages/Group': 'Finance › Group companies', 'pages/ItemCategories': 'Masters › Item categories and attributes', 'pages/Lc': 'Purchase › Letters of credit (demo)',
  'pages/MasterLists': 'Masters › Lists', 'pages/Paper': 'Masters › Paper sizes', 'pages/Portal': 'Customer portal', 'pages/Pos': 'Sales › Point of sale, item variants',
  'pages/ProcessApprovals': 'Settings › Approvals: delegation', 'pages/ProcessSetup': 'Settings › Approval rules and numbering', 'pages/Projects': 'Projects › Tasks and time',
  'pages/PunchMachines': 'HR › Time clocks (demo)', 'pages/Quality': 'Inventory › Quality inspections', 'pages/Reminders': 'Finance › Payment reminders (demo)',
  'pages/Selling': 'Sales › Price lists', 'pages/ServerClosing': 'Finance › Reminders and period close', 'pages/ServerEInvoicing': 'Settings › E-invoicing and Tally',
  'pages/ServerHr': 'HR › Employees, leave, payroll', 'pages/ServerHrTime': 'HR › Time clocks', 'pages/ServerMasters': 'Masters › Lists, banks, opening balances',
  'pages/ServerProcurement': 'Purchase › Material requests, RFQ, letters of credit', 'pages/ServerSelling': 'Sales › Variants, shipping', 'pages/Settings': 'Settings › Company profile, documents',
  'pages/Shipping': 'Sales › Shipping (demo)', 'pages/Subcontracting': 'Manufacturing › Subcontracting', 'pages/Talent': 'HR › Recruitment', 'pages/Tax': 'Finance › Corporate Tax',
  'pages/Terms': 'Finance › Payment terms and advances', 'pages/Trade': 'Masters › Salesmen, prepaid costs, cheque layout', 'pages/Users': 'Settings › Users and roles',
  'pages/WebShop': 'Settings › Web shop', 'pages/WhatsApp': 'Settings › WhatsApp', 'pages/Workforce': 'HR › Final settlement', 'reports/Builder': 'Reports › Report builder',
  'reports/ReportView': 'Reports › Save a view', 'reports/SalesReports': 'Reports › Sales report filters', 'reports/dash/MyDashboards': 'Reports › My dashboards',
}
/** Field names not drawn by <Field> or <FieldLabel>, and why they have no ? yet. */
/** Tick boxes and radio buttons outside a <Field>, labelled by their own sentence. */
const TICKS = execSync(`grep -rhoE 'className="check(-row)?( inline)?"[^>]*><input type="(checkbox|radio)"' src --include=*.tsx | wc -l`, { encoding: 'utf8' }).trim()
const OTHER: { file: string; label: string; status: string; reason: string }[] = [
  { file: 'components/Login', label: 'Username or email, Password, New password, New password again', status: 'Approved exception (proposed)', reason: 'Sign-in screen, before the app opens: not business fields; the words on the screen say what to type.' },
  { file: '(many screens)', label: `${TICKS} tick boxes and choice buttons outside a field`, status: 'Approved exception (proposed)', reason: 'Each is labelled with a full sentence that says what it does, for example "Put the account on stop: new orders are held until Finance releases them". A ? would repeat it. Tick boxes inside a field (Billable, Already done?) have help.' },
  { file: 'drawers/Docs', label: 'Reason to sell on credit anyway', status: 'Deferred', reason: 'Help text is in the registry (reason-to-sell-on-credit-anyway); the one-line switch to <FieldLabel> waits until the line-height stream that edits Docs.tsx is merged, to avoid a clash.' },
  { file: 'drawers/Books', label: 'Items on the supplier\'s invoice that are not on the order; Other suppliers\' charges for these goods', status: 'Deferred', reason: 'Section headings over two small grids in the supplier bill. Help for the charges is in the registry; the switch waits for the line-height stream that edits drawers/Books.tsx.' },
]

const WRAPPERS = new Set(['{label}', '{FIELD_LABEL[f]?.label ?? f}', '{pk.tax.idLabel}'])
const found = scanFields('src')
const rows = found.flatMap(f => {
  const file = f.file.replace(/^src\//, '').replace(/\.tsx?$/, '')
  const screen = SCREENS[file] ?? file
  if (f.ownHelp) return [{ screen, file: f.file, line: f.line, label: f.raw.replace(/\s+/g, ' ').slice(0, 80), key: f.helpId ?? '(own)', status: 'Covered (help from its own set-up)', note: f.dynamic ? 'Name set by users' : '' }]
  if (f.helpId) return [{ screen, file: f.file, line: f.line, label: f.labels.join(' / ') || f.raw.slice(0, 80), key: f.helpId, status: FIELD_HELP[f.helpId] ? 'Covered' : 'Missing', note: 'Registry id named in the source' }]
  // a helper or wrapper that draws the Field for names it is handed: those names are listed where it is called
  // (txt(), num(), <WhSelect label="...">, FIELD_LABEL in lib/process, idLabel in lib/country)
  if (!f.labels.length && WRAPPERS.has(f.raw)) return [{ screen, file: f.file, line: f.line, label: f.raw, key: '', status: 'Wrapper', note: 'Draws the names it is handed; each is listed where it is called' }]
  if (!f.labels.length) return [{ screen, file: f.file, line: f.line, label: f.raw.replace(/\s+/g, ' ').slice(0, 80), key: '', status: 'Missing', note: 'Name not readable from the source' }]
  return f.labels.map(l => {
    const key = helpKey(l)
    return { screen, file: f.file, line: f.line, label: l, key, status: FIELD_HELP[key] ? 'Covered' : NOT_A_FIELD[key] ? 'Not a field' : 'Missing', note: NOT_A_FIELD[key] ?? (f.kind === 'grid' ? 'Column of a document grid' : f.dynamic ? 'One of the names this field can show' : '') }
  })
})

// table columns of lists and reports: shown read-only; they get the same help when their name is in the registry
const colLabels = new Map<string, number>()
const all = execSync("grep -rhoE \"\\{ ?key: '[^']+', label: '[^']+'\" src", { encoding: 'utf8' }).split('\n').filter(Boolean)
for (const l of all) { const m = /label: '([^']+)'/.exec(l); if (m) { const k = helpKey(m[1]); colLabels.set(k, (colLabels.get(k) ?? 0) + 1) } }
const colCovered = [...colLabels.keys()].filter(k => FIELD_HELP[k]).length

const count = (s: string) => rows.filter(r => r.status === s).length
const commit = (() => { try { return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() } catch { return '' } })()
const esc = (s: string | number) => String(s).replace(/\|/g, '\\|')
const byScreen = new Map<string, typeof rows>()
for (const r of rows) byScreen.set(r.screen, [...(byScreen.get(r.screen) ?? []), r])
const keys = new Set(rows.filter(r => r.status === 'Covered').map(r => r.key))

const md = [
  '# Field help coverage inventory (BR-51)',
  '',
  `Generated by \`npx tsx scripts/field-help-inventory.ts\` from the source at ${commit || 'the working tree'}. Do not edit by hand: change the registry (src/lib/help/fieldsAtoL.ts, fieldsMtoZ.ts) or the screens and run it again. tests/field-help.test.ts fails when a field has no help.`,
  '',
  '## How help is reached',
  '',
  '- **Mouse:** point at the small ? after a field\'s name; the description shows after a moment and goes when the pointer leaves.',
  '- **Keyboard:** press **F1** (or **Ctrl+/**) while the cursor is in the field, or in a box of a table column; **Esc** closes it and puts the cursor back. Screen readers read the same words when the field gets focus (aria-describedby).',
  '- **Touch:** tap the ?; tap anywhere else to close. Column headings: press and hold.',
  '- **Column headings** of every table, and the names in the header of a document drawn as paper (the sales order: Bill to, Ship from, Salesman), get a dotted underline and the same help, with no extra icon. On a phone, tap a paper-header name, or press and hold a column heading (a tap still sorts).',
  '- **Shared parts:** one component (src/components/FieldHelp.tsx) and one registry keyed by stable ids (src/lib/help/fields.ts). <Field> finds the help by the field\'s English name, so a screen gets it without being edited.',
  '',
  '## Totals',
  '',
  '| | Count |', '|---|---|',
  `| Field placements found in the source | ${rows.length} |`,
  `| Covered from the registry | ${count('Covered')} |`,
  `| Covered with help from their own set-up (category attributes, custom lists and fields, quality checks, targets) | ${count('Covered (help from its own set-up)')} |`,
  `| Not a field (message text inside a label expression) | ${count('Not a field')} |`,
  `| Helpers that draw fields for names listed elsewhere | ${count('Wrapper')} |`,
  `| Missing | ${count('Missing')} |`,
  `| Distinct field descriptions in the registry | ${Object.keys(FIELD_HELP).length} |`,
  `| Fields on other components, deferred or excepted (below) | ${OTHER.length} groups |`,
  `| Report and list column names | ${colLabels.size} distinct, ${colCovered} with help through the shared registry |`,
  '',
  '## Exceptions and deferred fields',
  '',
  '| Where | Field | Status | Reason |', '|---|---|---|---|',
  ...OTHER.map(o => `| ${o.file} | ${esc(o.label)} | ${o.status} | ${esc(o.reason)} |`),
  ...Object.entries(NOT_A_FIELD).map(([k, v]) => `| (source scan) | ${k} | Not a field | ${esc(v)} |`),
  `| Reports and lists | ${colLabels.size - colCovered} column names | Approved exception (proposed) | Read-only output columns, explained by the screen help (? next to the page title) and its "Words on this screen". The ${colCovered} that share a name with a field already show its help. |`,
  '| Arabic screens | help text, column headings | Known limit | The descriptions are written in English; in Arabic the ? shows the English words until Arabic is added (the text goes through t(), so an Arabic entry is picked up with no code change). A heading shown in Arabic is not matched to the registry, so it has no help; fields keep theirs, as they are looked up by their English name. |',
  '',
  '## Every field, by screen',
  '',
  ...[...byScreen].sort(([a], [b]) => a.localeCompare(b)).flatMap(([screen, rs]) => [
    `### ${screen}`, '', '| Field | Help id | Status | Source |', '|---|---|---|---|',
    ...rs.map(r => `| ${esc(r.label)} | ${r.key} | ${r.status}${r.note ? ` (${esc(r.note)})` : ''} | ${r.file}:${r.line} |`), '',
  ]),
  '## The registry',
  '',
  '| Help id | Description | Used on |', '|---|---|---|',
  ...Object.entries(FIELD_HELP).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `| ${k} | ${esc(v)} | ${keys.has(k) ? rows.filter(r => r.key === k).length : (/^dashboard-|^api-/.test(k) ? 1 : 0)} |`),
  '',
]
mkdirSync('docs', { recursive: true })
writeFileSync('docs/field-help-inventory.md', md.join('\n'))
const csv = [['Screen', 'Field', 'Help id', 'Status', 'Note', 'Source', 'Help'].join(','), ...rows.map(r => [r.screen, r.label, r.key, r.status, r.note, `${r.file}:${r.line}`, FIELD_HELP[r.key] ?? ''].map(x => `"${String(x).replace(/"/g, '""')}"`).join(','))]
writeFileSync('docs/field-help-inventory.csv', csv.join('\n') + '\n')
console.log(`${rows.length} field placements: ${count('Covered')} covered, ${count('Covered (help from its own set-up)')} own help, ${count('Not a field')} not fields, ${count('Missing')} missing; ${Object.keys(FIELD_HELP).length} descriptions; columns ${colCovered}/${colLabels.size}`)
