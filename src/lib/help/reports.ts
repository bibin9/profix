/** The user manual, part 3b (round 12, UAT 15 Dec): help for the eight standard stock and sales reports, written for
 *  each report instead of one general text. Each says what the report reads, how its chart filters the table, what its
 *  own words mean and which keys work on a report. The same words are in Arabic in src/lib/i18n-r12.ts. */
import type { ScreenHelp } from './screens'
import type { Click } from './workflows'
import { MARGIN_WORDS, marginOnInvoices } from '../../reports/defs'

/** Keys that work on a report page. The voucher keys (F5 to F9) still work on top of it and are listed after these. */
export const REPORT_KEYS: { key: string; label: string }[] = [
  { key: '/', label: 'Search the whole app (also Ctrl+K)' },
  { key: 'Tab, Enter', label: 'Move to a row and open it in the side panel' },
  { key: 'F1', label: 'Explain the column heading or box you are on (also Ctrl+/)' },
  { key: 'Esc', label: 'Close the side panel or this help' },
]

const filters: Click = { do: 'The dates are in the row above the report. Click Filters, beside the dates, for the date slider and everything else you can narrow the report by. Click it again to close them.', see: 'The button shows how many are in use, such as Filters (2). They stay set while closed. Clear, beside Filters, takes them all off and puts the first dates back.' }
const where: Click = { do: 'Under Filters, pick the branch and warehouse. The chips above the rows show everything applied: click × on a chip to remove it, or Clear, beside Filters, to remove them all.' }
export const chart = (title: string, what: string): Click => ({ do: `The ${title} chart shows ${what}. Click a bar or a slice of the Share of total donut to show only those rows in the table.`, see: 'A chip names the filter. Click the bar again, or × on the chip, to show every row.' })
const heads: Click = { do: 'Point at a column heading with a dotted underline to read what it means. On a phone, press and hold the heading.' }
const save: ScreenHelp['steps'][number] = { title: 'Save, export or print', clicks: [
  { do: 'Click Columns to choose which columns show.' },
  { do: 'Click Save view to keep these filters under a name; it appears in the Reports menu under Saved views.' },
  { do: 'Click Preview, above the page, to see the report on paper. Columns there leaves out the columns you do not need.', see: 'Each record is on one row. Empty columns are left out already, and a wide report turns the page sideways.' },
  { do: 'Click Print to print it, or Export and choose Excel, PDF, CSV or HTML.' },
  { do: 'The rows start right under the filters. Click Show cards and charts, under the rows, for the totals in one strip and the charts. Hide cards and charts puts them away.', see: 'Move the mouse over the small i beside the name of the report to read what it shows. On a phone, tap it.' },
  { do: 'Click Full screen, above the report, to give it the whole display.', see: 'Until then the menus, and the bar with Preview, Print and Export, stay in view while you scroll. Press Esc to leave full screen.' },
] }
export const rep = (purpose: string, read: Click[], o: Partial<ScreenHelp> = {}): ScreenHelp =>
  ({ purpose, steps: [{ title: 'Read the report', clicks: [filters, where, ...read, heads] }, save], keys: REPORT_KEYS, ...o })
export const range: Click = { do: 'Set From and To, or pick a Period such as Last 7 days, Last 30 days or This month.' }
export const asOf: Click = { do: 'Change As of to see the figures on any earlier day.' }

export const REPORT_HELP: Record<string, ScreenHelp> = {
  'reports:stock-valuation': rep('Quantity and value on hand at each location on the as-of date, valued at moving average cost.', [
    asOf,
    { do: 'Narrow the list with Category, Brand, Stock group or SKU.' },
    chart('Value by category', 'where the money in stock sits'),
    { do: 'Click a SKU to open the item: its stock at every location, its movements and its prices.' },
  ], { terms: ['On hand', 'Warehouse', 'Moving average cost'], tips: ['The value uses the cost method set in Company Profile: moving average, or first in, first out.'] }),
  'reports:ledger': rep('Every posted stock movement in the date range, with the running balance at each SKU and warehouse. Use it to answer "where did this stock go?"', [
    range,
    { do: 'Pick a SKU to follow one item. The Opening and closing quantity table beside the chart sums each SKU and warehouse.' },
    chart('Quantity moved by type', 'receipts, deliveries, transfers and returns'),
    { do: 'When opening stock is far larger than the other movements, it is left out of the bars so they can be read. Click Show it to put it back.' },
    { do: 'Click a document number such as INV-0005 or TRF-0042 to open what caused the movement.' },
  ], { terms: ['Stock transfer', 'Moving average cost'], tips: ['Balance is the quantity at that SKU and warehouse after each movement, so the last row of an item is its closing stock.'] }),
  'reports:in-transit': rep('Transfers that have left one warehouse but are not yet fully received, plus transfers completed in the last 14 days.', [
    chart('Outstanding quantity by destination', 'which warehouse is still waiting for goods'),
    { do: 'Days shows how long a transfer has been on the road. Chase the oldest first.' },
    { do: 'Click a transfer number to open it and receive the goods.', see: 'Received quantities update this report straight away.' },
  ], { flows: ['transfer'], terms: ['In transit', 'Stock transfer'] }),
  'reports:low-stock': rep('Locations where available stock is below the reorder level, with stock at other locations to transfer from.', [
    { do: 'Available is on hand less what is reserved for confirmed sales orders. Suggested qty brings it to twice the reorder level, rounded up to a carton of 10.' },
    { do: 'Click Transfer to move stock from the location with the most to spare. The button shows only when another location has stock that is not reserved; otherwise the row says No stock elsewhere or Reserved elsewhere.', see: 'The transfer opens with the item, quantity and both warehouses filled in.' },
    { do: 'Click Purchase to raise a purchase order, or Get quotes to ask two or more suppliers to price this and the other low items at that warehouse.' },
  ], { flows: ['low-stock'], terms: ['Reorder level', 'Available', 'Back order'] }),
  'reports:stock-status': rep('Six stock figures per item and warehouse, with totals per item: on hand, committed, available, back order, in transit and on order.', [
    { do: 'Committed is everything sold on open sales orders and not yet delivered, in stock or not. Available is on hand less committed, never below 0. Back order is the part of committed that stock does not cover.' },
    { do: 'In transit is dispatched on transfers to the warehouse and not yet received. On order is still to come on purchase orders that are not cancelled or fully received.' },
    { do: 'The report opens grouped by item, so the group row is the item\'s total across warehouses. Pick another grouping in Group by.' },
    { do: 'Click a figure to see the documents behind it in a side panel, then click a document number to open it.', see: 'The panel lists each sales order, transfer or purchase order with its quantity; they add up to the figure.' },
  ], { flows: ['low-stock'], terms: ['Available', 'Back order', 'In transit'] }),
  'reports:procurement-status': rep('Purchase order lines with ordered, received and outstanding quantities. Includes every open order plus orders raised in the date range.', [
    range,
    chart('Outstanding value by status', 'how much is still to arrive, split into open, partly received and overdue'),
    { do: 'Overdue means the expected date has passed and quantity is still outstanding. Click a PO number to open it and record what has arrived.' },
  ], { flows: ['procure-to-pay'], terms: ['Purchase order (PO)', 'GRN'] }),
  'reports:receivables-aging': rep('Unpaid customer invoices grouped by how far past their due date they are. Chase the oldest first.', [
    asOf,
    { do: 'Due date is the invoice date plus the customer\'s credit days. Days overdue counts from the due date.' },
    chart('Outstanding by age', 'the balance in Current, 1–30, 31–60, 61–90 and over 90 days'),
    { do: 'Click a customer name to see all their invoices, or an invoice number to record a payment.' },
  ], { flows: ['quote-to-cash'], terms: ['Receivables', 'Ageing', 'Credit limit'], tips: ['Balances include VAT. A payment is applied in full to the invoice it was recorded against.'] }),
  'reports:stock-aging': rep('How long current stock has been held at each location, split into age bands. Old stock ties up money: consider a discount or a transfer to a busier branch.', [
    asOf,
    { do: 'Stock is aged first in, first out: what is on hand is matched to the most recent receipts, and each lot is aged from the day it came in.' },
    chart('Stock value by age', 'how much money sits in each age band'),
  ], { terms: ['On hand', 'Stock transfer'] }),
  'reports:sales-margin': {
    get purpose() { return `${marginOnInvoices() ? MARGIN_WORDS.invoice.description : MARGIN_WORDS.delivery.description} Use it to see what really makes money.` },
    steps: [{ title: 'Read the report', clicks: [where, range,
      { do: 'Narrow it by Customer, Category, Brand, Stock group or SKU.' },
      chart('Gross margin by category', 'which categories earn the most'),
      { get do() { return marginOnInvoices()
        ? 'Credit notes show as minus lines under the invoice they reduce, so revenue and margin are net of returns. A line whose goods have not left the warehouse shows Not costed yet and is kept out of the margin.'
        : 'Each delivered line is costed at the moving average cost on the day it was delivered.' } },
      heads] }, save],
    keys: REPORT_KEYS, terms: ['Cost of goods sold (COGS)', 'Gross margin', 'Credit note'],
  },
}

/** Words used by these reports that the glossary did not have. */
export const REPORT_TERMS: { term: string; meaning: string }[] = [
  { term: 'Moving average cost', meaning: 'The cost of one unit, worked out again after each purchase receipt: the value in stock divided by the quantity in stock.' },
  { term: 'Ageing', meaning: 'Grouping amounts or stock by how old they are, for example invoices 31 to 60 days past due.' },
  { term: 'Receivables', meaning: 'Money customers owe you for invoices they have not paid yet.' },
]
