import type { EditionId, IndustryId } from '../industry'
import { DEC22_WORKFLOWS } from './dec22'

/** The user manual, part 2: end-to-end workflows, each a chain of screens with the clicks on each one. */
export interface Click { do: string; see?: string }
export interface FlowStep { title: string; screen: string; clicks: Click[] }
export interface Workflow {
  id: string; title: string; area: 'Selling' | 'Buying' | 'Stock' | 'Money' | 'People' | 'Projects' | 'Making' | 'Setup'
  who: string; intro: string; industries?: IndustryId[]; minEdition?: EditionId; steps: FlowStep[]; mistakes?: string[]
}
const STOCK: IndustryId[] = ['trading', 'retail', 'manufacturing', 'contracting']
const B2B: IndustryId[] = ['trading', 'services', 'manufacturing', 'contracting']
const JOBS: IndustryId[] = ['services', 'contracting']

export const WORKFLOWS: Workflow[] = [
  { id: 'quote-to-cash', area: 'Selling', title: 'Quote to cash: from a customer\'s enquiry to payment', who: 'Sales, then Warehouse, then Finance', industries: B2B,
    intro: 'The full sale: the customer asks, you quote, they order, you deliver and invoice, they pay. Each document is created from the one before it, so nothing is typed twice.',
    steps: [
      { title: 'Record the enquiry', screen: 'sales:enquiries', clicks: [
        { do: 'Click New enquiry.', see: 'A side panel opens.' },
        { do: 'Choose the customer, how they asked (phone, email, WhatsApp) and type what they need, for example "LED panels for a new office".' },
        { do: 'Scan or type each item code in the box and press Enter, then set the quantity.', see: 'Each item appears as a line with the customer\'s price filled in.' },
        { do: 'Click Save.', see: 'The enquiry is a Draft with a number such as ENQ-2026-00160. You can still edit or delete it.' },
        { do: 'Click Submit.', see: 'The enquiry is Open and Prepare quotation appears.' },
      ] },
      { title: 'Prepare and send the quotation', screen: 'sales:quotations', clicks: [
        { do: 'On the enquiry click Prepare quotation. (Or click New quotation: "From an enquiry", then the customer, to pick one, "Direct quote" if there was none.)', see: 'The quotation form opens with the customer and the lines filled in.' },
        { do: 'Check the prices, discount, validity and terms, then click Save.', see: 'The quotation is a Draft.' },
        { do: 'Click Submit.', see: 'It is Ready to send. If Workflow Studio asks for approval, the button says Send for approval and the approver decides first.' },
        { do: 'Click Email or WhatsApp to send it with its PDF, or print it, hand it over and click Mark as sent.', see: 'The status becomes Sent, with the date and how it was sent.' },
      ] },
      { title: 'Customer accepts: create the sales order', screen: 'sales:quotations', clicks: [
        { do: 'Open the quotation and click Make sales order.', see: 'A popup lists the quoted lines, all accepted.' },
        { do: 'If the customer did not take everything, type the declined quantity and the reason on that line. Click Continue.', see: 'The sales order form opens with what was accepted.' },
        { do: 'Type the customer\'s LPO number, check the lines and click Save.', see: 'The order is a Draft and the quotation is marked accepted. No stock is reserved yet.' },
        { do: 'Click Submit.', see: 'The order is Confirmed and the stock is reserved. If a rule asks for approval, the button says Send for approval.' },
        { do: 'If the order shows On credit hold, the customer is over their credit limit. Finance must release it before delivery.' },
      ] },
      { title: 'Deliver the goods', screen: 'sales:orders', clicks: [
        { do: 'The storekeeper opens the sales order and clicks Create delivery note.', see: 'A review popup shows what is still to go.' },
        { do: 'To send only part, lower Deliver now. Click Save.', see: 'A draft with a DRF number opens. Nothing has moved in stock or the books yet. Edit and Delete are there if something is wrong.' },
        { do: 'Click Submit on the draft.', see: 'The delivery note gets its DN number and stock goes down. The order shows Partly delivered or Delivered.' },
        { do: 'Click Print for the driver\'s copy.' },
        { do: 'If your role may do both, Deliver and invoice together makes the delivery note and the tax invoice from one draft.' },
      ] },
      { title: 'Send the invoice and collect payment', screen: 'sales:invoices', clicks: [
        { do: 'Finance opens the sales order and clicks Invoice delivered goods (or Invoice with changes to alter a price, a description or a quantity).', see: 'A draft tax invoice opens for what was delivered and not yet invoiced.' },
        { do: 'Check it and click Submit.', see: 'The tax invoice gets its INV number and the customer owes the amount, with 5% VAT.' },
        { do: 'Click Preview / PDF to open the invoice full screen, then Save PDF, HTML or Print. Email and WhatsApp send the same page.' },
        { do: 'When they pay, open the invoice and click Receive payment.' },
        { do: 'When the money arrives, type the amount (or leave it empty for the full balance), click Save, then Submit on the draft.', see: 'The invoice shows Paid, and the customer\'s balance goes down.' },
        { do: 'If they pay by a future-dated cheque, use Finance › Post-Dated Cheques instead.' },
      ] },
    ],
    mistakes: ['Typing a new sales order instead of clicking Make sales order on the quotation. Start from the quotation, so the chain stays linked.', 'Typing a payment on the wrong invoice. Check the invoice number on the customer\'s remittance.', 'Delivering more than is available. The line shows "short for delivery" in red when stock is not enough.'] },
  { id: 'lead-to-order', area: 'Selling', title: 'Lead to order: work a new lead into a customer and a sale (CRM)', who: 'Sales', industries: B2B,
    intro: 'A new prospect comes in. You record them as a lead, follow up with calls and meetings, qualify them, convert them into a customer with a deal, quote, and win the order.',
    steps: [
      { title: 'Record the lead', screen: 'crm:leads', clicks: [
        { do: 'Click New lead. Type the name, company, email, mobile, source and rating, and the estimated value. Click Add lead.', see: 'It shows as New with no follow-up booked.' },
      ] },
      { title: 'Follow up', screen: 'crm:activities', clicks: [
        { do: 'Click Log or schedule call. Choose A lead and the new lead, type the subject and today\'s date, tick It has happened and type the outcome. Click Log call.', see: 'The lead moves to Contacted.' },
        { do: 'Click New meeting for the site visit, with the date, time and place.', see: 'It shows under Upcoming, and under Today on the day.' },
        { do: 'After the meeting, click Mark done, type the outcome and tick Schedule the next step.' },
      ] },
      { title: 'Qualify and convert', screen: 'crm:leads', clicks: [
        { do: 'Open the lead and click Qualified.' },
        { do: 'Click Convert, tick Also create a deal, check the amount and close date, and click Convert.', see: 'A customer, its contact and a deal are created; open follow-ups move to the deal.' },
      ] },
      { title: 'Quote and win', screen: 'crm:pipeline', clicks: [
        { do: 'Open the deal, click Edit if you need to change the amount or next step.' },
        { do: 'For a deal with item lines click Create quotation; for an estimate-only deal, prepare the quotation in Sales › Quotations for the customer.', see: 'The deal moves to Proposal.' },
        { do: 'When the customer agrees, accept the quotation or click Mark won and create sales order.', see: 'The sales order goes on to delivery and invoicing as in Quote to cash.' },
        { do: 'If they say no, click Mark lost and choose the reason.' },
      ] },
      { title: 'Review', screen: 'crm:reports', clicks: [
        { do: 'Open CRM Reports to see conversion by source, pipeline by stage and each salesperson\'s follow-ups.' },
      ] },
    ], mistakes: ['Creating a customer for every enquiry: keep them as leads until qualified.', 'Not booking the next activity: deals with no follow-up are listed in CRM Reports.'] },
  { id: 'direct-invoice', area: 'Selling', title: 'Sell from stock with a direct sales invoice, then receive payment', who: 'Sales, then Finance', industries: STOCK,
    intro: 'For a sale with no quotation or order: raise the tax invoice directly. Goods leave the warehouse in the same step. Then record the money when it comes in.',
    steps: [
      { title: 'Raise the invoice', screen: 'sales:invoices', clicks: [
        { do: 'Click New invoice. Choose the customer, date and warehouse.' },
        { do: 'Add the items with quantity and price. Check the credit warning, available stock and last price shown.' },
        { do: 'Click Save.', see: 'A draft with a DRF number opens. Nothing has moved in stock or the books yet. Edit and Delete are there if something is wrong.' },
        { do: 'Click Submit.', see: 'The invoice is posted: stock is issued and VAT recorded. Click Preview / PDF for the customer’s copy.' },
      ] },
      { title: 'Receive payment', screen: 'finance:receipts', clicks: [
        { do: 'Click New receipt, choose the customer and the bank account.' },
        { do: 'Tick the invoices paid (or none for oldest first), type the amount and reference, and click Save receipt.', see: 'A draft receipt opens.' },
        { do: 'Money that is not for an invoice yet: click On account. Later open the receipt and click Set against invoices.' },
        { do: 'Click Submit.', see: 'The invoices show Paid or Partly paid.' },
      ] },
    ] },
  { id: 'campaign', area: 'Selling', title: 'Run a campaign and see what it brought in', who: 'Sales or Marketing', minEdition: 'business',
    intro: 'Plan an offer, an exhibition or a broadcast, tag the enquiries it brings in, and compare the orders won with what it cost.',
    steps: [
      { title: 'Check your contacts', screen: 'crm:contacts', clicks: [
        { do: 'Make sure the people you want to reach are contacts and have agreed to marketing.' },
      ] },
      { title: 'Create and send', screen: 'crm:campaigns', clicks: [
        { do: 'Click New campaign, choose who to reach and write the message. Click Create campaign.' },
        { do: 'For email or WhatsApp, click Send. Record spend as bills come in.' },
      ] },
      { title: 'Tag the enquiries', screen: 'sales:enquiries', clicks: [
        { do: 'When recording an enquiry it brought in, choose the campaign under From campaign.' },
      ] },
      { title: 'Measure', screen: 'crm:campaigns', clicks: [
        { do: 'Open the campaign to see enquiries, quotations, orders, value won and the return on spend.' },
      ] },
    ] },
  { id: 'quick-sale', area: 'Selling', title: 'Quick sale: order, deliver, get paid', who: 'Sales or the counter', industries: STOCK,
    intro: 'For customers who just want to buy: no enquiry or quotation needed. Three short documents: the order, the delivery with its invoice, and the receipt.',
    steps: [
      { title: 'Create the sales order', screen: 'sales:orders', clicks: [
        { do: 'Click Quick actions (top right, or Alt+Q) › Sales Order, or New sales order on this screen.' },
        { do: 'Choose the customer and the warehouse it ships from.' },
        { do: 'Scan or type each item, press Enter and set the quantity.', see: 'Under each line you see how many are available.' },
        { do: 'Click Save, then Submit on the draft.', see: 'The order shows Confirmed.' },
      ] },
      { title: 'Deliver and invoice in one click', screen: 'sales:orders', clicks: [
        { do: 'Click Deliver and invoice together, check the quantities and click Save.', see: 'One draft holds the delivery and the invoice.' },
        { do: 'Click Submit.', see: 'Stock goes down and the invoice is raised.' },
        { do: 'On the invoice click Receive payment, type the amount received, click Save, then Submit on the draft.', see: 'The invoice shows Paid.' },
      ] },
    ] },
  { id: 'pos', area: 'Selling', title: 'Shop counter: open the till, sell, close the drawer', who: 'Cashier', industries: ['retail'],
    intro: 'Walk-in customers pay at the till. Every sale is a tax invoice, so stock and VAT update straight away.',
    steps: [
      { title: 'Open a shift', screen: 'sales:pos', clicks: [
        { do: 'Type the cash you are starting with (the float) and click Open shift.', see: 'The till is ready and shows "Sales this shift".' },
      ] },
      { title: 'Sell', screen: 'sales:pos', clicks: [
        { do: 'Scan each item or tap it. Tap again to add one more.' },
        { do: 'Add a discount if allowed (up to 15%).' },
        { do: 'Take cash, or click All on card and type the approval code from the card machine. Click Charge.', see: 'The sale is recorded as a tax invoice and the basket empties.' },
      ] },
      { title: 'Close the shift', screen: 'sales:pos', clicks: [
        { do: 'Click Count the drawer, count the cash and type the amount.' },
        { do: 'If it differs from the expected cash by more than AED 50, write a note explaining why.' },
        { do: 'Click Close shift.', see: 'A Z report is saved under Closed shifts, and the takings move to the bank account.' },
      ] },
    ],
    mistakes: ['Selling before opening a shift: the till stays locked until a shift is open.', 'Forgetting the card approval code: card sales need the 4 to 6 digit code from the card machine.'] },
  { id: 'sales-return', area: 'Selling', title: 'Customer returns goods', who: 'Sales and Warehouse', industries: STOCK,
    intro: 'Goods come back. The stock goes back on the shelf and a credit note reduces what the customer owes, including the VAT.',
    steps: [
      { title: 'Start from the invoice', screen: 'sales:invoices', clicks: [
        { do: 'Open the invoice the goods were sold on and click Return goods.' },
        { do: 'Type how many of each item came back and choose a reason.' },
        { do: 'Click Save, then Submit on the draft. If your company approves returns first, Save keeps a return request instead, and it is posted once approved.', see: 'Stock goes up, a credit note is created and the invoice balance goes down. If the invoice was already paid, a "Credit due" balance shows.' },
      ] },
      { title: 'Refund if they already paid', screen: 'sales:invoices', clicks: [
        { do: 'On the same invoice, type the refund amount and click Record refund.', see: 'The money is paid out of the bank account.' },
      ] },
    ] },
  { id: 'procure-to-pay', area: 'Buying', title: 'Procure to pay: from a need to paying the supplier', who: 'Buyer, Warehouse, Finance', industries: STOCK,
    intro: 'You need stock: compare suppliers, order, receive the goods, record the supplier\'s bill and pay it.',
    steps: [
      { title: 'Ask suppliers for prices (Business and Enterprise)', screen: 'procurement:rfqs', clicks: [
        { do: 'Click New request for quotation, add the items and quantities and tick three suppliers.' },
        { do: 'Click Save, then Submit.', see: 'The request is Open and ready for the suppliers\' prices.' },
        { do: 'When their prices come back, type each price and lead time and click Save beside it. The lowest is highlighted, with each supplier\'s scorecard grade.' },
        { do: 'Choose the supplier and click Award and raise PO.', see: 'A purchase order is created for that supplier and linked here.' },
        { do: 'Open that purchase order, check it and click Submit.', see: 'It shows Pending receipt, or waits for approval if Workflow Studio asks for it. Print it or email it to the supplier.' },
      ] },
      { title: 'Or order directly', screen: 'procurement:orders', clicks: [
        { do: 'Click New purchase order, choose the supplier and the warehouse to deliver to.' },
        { do: 'Add items, quantities and prices, set the expected date and click Save.', see: 'It is kept as a Draft. Nothing is ordered yet, and Edit is there if something is wrong.' },
        { do: 'Click Submit.', see: 'The PO shows as Pending receipt. Large orders may wait for approval first.' },
      ] },
      { title: 'Receive the goods (GRN)', screen: 'procurement:orders', clicks: [
        { do: 'When the truck arrives, open the purchase order.' },
        { do: 'Count what arrived and click Receive goods.', see: 'A review popup opens with what is still to come.' },
        { do: 'Lower Receive now if only part came, type the supplier\'s delivery note number, and click Add landed cost for freight, duty or clearing. Click Save.', see: 'A draft with a DRF number opens. Nothing has moved in stock or the books yet. Edit and Delete are there if something is wrong.' },
        { do: 'Click Submit.', see: 'The goods receipt (GRN) gets its number and stock goes up. The PO shows Partially received until everything has arrived, then Pending billing until the supplier\'s bill is recorded, then Closed (billed).' },
      ] },
      { title: 'Record the supplier\'s bill', screen: 'finance:bills', clicks: [
        { do: 'On the purchase order, click Record supplier bill (or New bill here).' },
        { do: 'Type the supplier\'s invoice number, date and total from their paper.', see: 'A price that differs from the order is posted as a price difference.' },
        { do: 'Lower Bill now to what has arrived. A quantity not received yet can be billed too: it stays in Goods in Transit until it comes.' },
        { do: 'Click Save, then Submit on the draft.', see: 'The bill gets its number and the supplier is owed the amount.' },
      ] },
      { title: 'Pay the supplier', screen: 'finance:supplier-payments', clicks: [
        { do: 'Click Pay supplier, choose the supplier and the bank account.' },
        { do: 'Tick the bills to pay, or type the amount for the oldest first. Click Save payment.', see: 'A draft payment opens.' },
        { do: 'Paying before a bill comes: click On account. Later open the payment and click Set against bills.' },
        { do: 'Click Submit.', see: 'The bills show Paid or Partly paid. Print the payment voucher.' },
      ] },
    ],
    mistakes: ['Receiving goods that did not arrive. Only receive what you counted.', 'Recording the bill before the goods arrive: the system compares the bill with what was received.'] },
  { id: 'purchase-return', area: 'Buying', title: 'Return goods to a supplier', who: 'Warehouse and Finance', industries: STOCK,
    intro: 'Damaged or wrong goods go back. Stock goes down and a debit note reduces what you owe the supplier.',
    steps: [
      { title: 'Start from the purchase order', screen: 'procurement:orders', clicks: [
        { do: 'Open the purchase order the goods came on and click Return goods.' },
        { do: 'Type the quantities going back and the reason.' },
        { do: 'Click Save, then Submit on the draft.', see: 'Stock goes down and the return appears under Purchase › Purchase Returns with its debit note.' },
      ] },
    ] },
  { id: 'material-request', area: 'Buying', title: 'A site or branch asks for materials', who: 'Site staff, then a manager', industries: ['manufacturing', 'contracting'],
    intro: 'Someone needs items. Once approved, you send them from a warehouse that has spare, or buy them.',
    steps: [
      { title: 'Raise the request', screen: 'procurement:requests', clicks: [
        { do: 'Click New material request, choose where the items are needed and by when.' },
        { do: 'Add the items and quantities, say what they are for and click Save.', see: 'The request is a Draft.' },
        { do: 'Click Submit.', see: 'It shows Awaiting approval.' },
      ] },
      { title: 'Approve and fill it', screen: 'procurement:requests', clicks: [
        { do: 'The approver opens it and clicks Approve.' },
        { do: 'The request shows which warehouses have spare stock. Click Transfer what\'s spare, or tick suppliers and click Request quotes for the rest.', see: 'The request shows Fulfilled when everything is covered.' },
      ] },
    ] },
  { id: 'transfer', area: 'Stock', title: 'Move stock between warehouses', who: 'Warehouse', industries: STOCK,
    intro: 'Send stock from one warehouse to another. It leaves the first when dispatched and arrives in the second when received; in between it is "in transit".',
    steps: [
      { title: 'Prepare the transfer', screen: 'inventory:transfers', clicks: [
        { do: 'Click New transfer. Choose From and To warehouses.' },
        { do: 'Scan or type each item and set the quantity.', see: 'You see how many are available at the source.' },
        { do: 'Click Save.', see: 'It is kept as a Draft. Edit is there if something is wrong.' },
      ] },
      { title: 'Dispatch', screen: 'inventory:transfers', clicks: [
        { do: 'When the van leaves, open the transfer and click Submit.', see: 'The source warehouse goes down and the quantity shows In transit.' },
      ] },
      { title: 'Receive at the other end', screen: 'inventory:transfers', clicks: [
        { do: 'The receiving warehouse opens the transfer, checks the quantities and clicks Receive quantities.', see: 'Their stock goes up. If some is missing, receive what arrived; the rest stays in transit.' },
      ] },
    ] },
  { id: 'low-stock', area: 'Stock', title: 'Low stock: top up before you run out', who: 'Warehouse or Buyer', industries: STOCK,
    intro: 'Each morning, check what is below its reorder level and either move stock from another branch or buy more.',
    steps: [
      { title: 'See what is low', screen: 'reports:low-stock', clicks: [
        { do: 'Open Reports › Low Stock. Pick a branch at the top to focus on one location.', see: 'Each row shows what is available, the reorder level and stock at other locations.' },
      ] },
      { title: 'Fix it', screen: 'reports:low-stock', clicks: [
        { do: 'If another warehouse has spare, click Transfer on the row.', see: 'A transfer opens with the item and the warehouses already filled in.' },
        { do: 'If nobody has spare, click Purchase to start a purchase order.' },
      ] },
    ] },
  { id: 'count', area: 'Stock', title: 'Count the shelves (stock take)', who: 'Warehouse', industries: STOCK,
    intro: 'Check the system against what is really there. Differences are posted as stock gains or losses in one go.',
    steps: [
      { title: 'Count', screen: 'inventory:count', clicks: [
        { do: 'Choose the warehouse at the top. Click Print count sheet and count each shelf.' },
        { do: 'Type the counted quantity for each item. Leave an item empty if you did not count it.' },
        { do: 'Click Save.', see: 'The count is kept as a draft, with the difference on each item. Edit it if something was missed.' },
        { do: 'Click Submit.', see: 'Differences post as gains or losses and the stock now matches the shelves.' },
      ] },
    ],
    mistakes: ['Counting while goods are being received or delivered. Count when the warehouse is quiet.'] },
  { id: 'combine-selling', area: 'Selling', title: 'Combine a customer\'s pending documents: several quotations, orders or delivery notes on one document', who: 'Sales, Warehouse, Finance (each for their own step)', industries: STOCK,
    intro: 'When a customer has two or more documents waiting for the same next step, put them on one new document: several quotations into one sales order, several orders on one delivery note, several orders or delivery notes on one tax invoice, and one receipt for several invoices. Each order keeps its own delivered and invoiced quantities. Only documents of one branch, one store and one currency go together; the others are shown greyed with the reason. The note only appears when two or more are pending and your role may make the document.',
    steps: [
      { title: 'Several quotations into one sales order (Sales, Owner)', screen: 'sales:orders', clicks: [
        { do: 'Open the customer (Masters › Accounts › Customers, click the name) and click Sales order, or click New sales order and choose the customer.', see: 'A blue note says "… has 2 open quotations. Make one sales order from some or all of them."' },
        { do: 'Click One order from quotations. Check Ship from, tick the quotations (the header box ticks all) and type the customer\'s order number in Customer reference.', see: 'Order net adds up the ticked quotations.' },
        { do: 'Click Make sales order.', see: 'The order opens with the lines of every ticked quotation; each quotation shows Accepted and links to it.' },
        { do: 'The order is confirmed and holds the stock. If it shows On credit hold, the customer is over their credit limit (or an approval is needed): the Owner or Finance Manager types a reason and clicks Release credit hold.', see: 'The order becomes Confirmed and stock is reserved.' },
      ] },
      { title: 'Several orders on one delivery note (Warehouse, Sales, Owner)', screen: 'sales:orders', clicks: [
        { do: 'On Sales Orders click New delivery note and choose the customer (or click Deliver several orders).', see: 'The note says how many orders have goods still to deliver.' },
        { do: 'Click Deliver pending orders together. Tick the orders going on this truck and type the vehicle number if you want it printed.' },
        { do: 'In Deliver now, lower any quantity that is not going today. The rest stays open on its order.' },
        { do: 'Click Save, then Submit on the draft. Print the delivery note for the driver.', see: 'One delivery note; each order shows Partly delivered or Delivered.' },
      ] },
      { title: 'Several orders or delivery notes on one tax invoice (Sales, Finance, Owner)', screen: 'sales:invoices', clicks: [
        { do: 'Click New invoice and choose the customer (Finance: Sales Orders › Invoice several orders).', see: 'The note says how many orders are waiting to be invoiced.' },
        { do: 'Click Invoice pending orders together.', see: 'Each order shows its delivery note numbers and what is ready to invoice.' },
        { do: 'Tick the orders and check Invoice now (lower it to invoice part).', see: 'The total with VAT shows, with a Payment section under it.' },
        { do: 'For a cash sale, set Sale type to Cash sale and choose Paid by. Click Save, then Submit on the draft.', see: 'One tax invoice with VAT for all ticked orders, with its receipt if it was paid.' },
      ] },
      { title: 'Bill and deliver in one step: goods not yet sent (Sales, Owner; not Finance)', screen: 'sales:invoices', clicks: [
        { do: 'In the same panel tick Also deliver goods not yet sent.', see: 'Orders with goods still in the warehouse are listed; the lines show "+2 not yet sent".' },
        { do: 'Tick the orders, click Save, then Submit on the draft.', see: 'The invoice and its delivery note are made together. Record the delivery receipt on the invoice once the customer signs.' },
      ] },
      { title: 'One receipt for several invoices (Finance, Owner)', screen: 'finance:receipts', clicks: [
        { do: 'Click New receipt and choose the customer.', see: 'Their open invoices are listed and the amount fills in with what they owe.' },
        { do: 'Tick the invoices the money is for (none ticked: oldest first), choose Received into and type the transfer or cheque number.' },
        { do: 'Click Save receipt, then Submit on the draft.', see: 'The receipt lists each invoice under Allocated to.' },
      ] },
    ],
    mistakes: ['Expecting the note with only one pending order: it shows only when two or more are pending.', 'Ticking an order of another branch first: untick everything and start again; the first tick decides the branch, store and currency.', 'Looking for an undelivered order in the invoice panel as Finance: Finance invoices only what was delivered.'] },
  { id: 'combine-buying', area: 'Buying', title: 'Combine a supplier\'s pending documents: several purchase orders on one goods receipt or one bill', who: 'Warehouse for goods receipts, Finance for bills and payments', industries: STOCK,
    intro: 'When a supplier delivers or bills several of your purchase orders at once, receive them on one goods receipt and record their invoice as one bill. Each order keeps its own received and billed quantities, and the order discounts come over once. One payment can settle several bills.',
    steps: [
      { title: 'Several purchase orders on one goods receipt (Warehouse, Owner)', screen: 'procurement:receipts', clicks: [
        { do: 'Click New goods receipt, then Receive several orders together (or Receive without a purchase order and choose the supplier).', see: 'The note says how many open orders are waiting for goods.' },
        { do: 'Click Receive pending orders together and tick the orders on the truck.' },
        { do: 'Count the goods and type what really arrived. What did not come stays open on its order.' },
        { do: 'Click Save, then Submit on the draft.', see: 'One goods receipt lists every order it covers and the order line of each item.' },
      ] },
      { title: 'Several orders or goods receipts on one bill (Finance, Owner)', screen: 'finance:bills', clicks: [
        { do: 'Open the supplier (Masters › Accounts › Suppliers, click the name) and click Bill, or start a new bill and choose its order.', see: 'The note says how many orders have goods received and not billed.' },
        { do: 'Click Bill received orders together and tick the orders on the supplier\'s invoice. Orders of another branch or currency are greyed with the reason.' },
        { do: 'Lower Bill now if they billed part; change Unit price if they charged a different price. Type the Supplier invoice no.', see: 'The net after order discounts should match the supplier\'s invoice before VAT.' },
        { do: 'Click Save, then Submit on the draft.', see: 'One bill; each order shows it in its progress bar and linked documents.' },
      ] },
      { title: 'One payment for several bills (Finance, Owner)', screen: 'finance:supplier-payments', clicks: [
        { do: 'Click Pay supplier and choose the supplier.', see: 'Their open bills are listed, oldest due first, and the amount fills in with the total open.' },
        { do: 'Choose Pay from, type the cheque or transfer number and click Save payment, then Submit on the draft.', see: 'The oldest bills are settled first; the payment lists them under Allocated to.' },
      ] },
    ],
    mistakes: ['Saving the bill without the supplier\'s invoice number: Save stays grey until it is typed.', 'Typing the price after discount: type the supplier\'s unit price; the order discount is applied for you.'] },
  { id: 'pick-pack', area: 'Stock', title: 'Pick and deliver several orders in one go', who: 'Warehouse', industries: ['trading', 'retail', 'manufacturing'], minEdition: 'business',
    intro: 'Instead of walking the warehouse once per order, put the day\'s orders on one pick list, collect everything in shelf order, then deliver them together.',
    steps: [
      { title: 'Create the pick list', screen: 'inventory:pick-lists', clicks: [
        { do: 'Choose the warehouse, tick the orders going out and click Create pick list.' },
        { do: 'Click Print pick sheet.' },
      ] },
      { title: 'Pick', screen: 'inventory:pick-lists', clicks: [
        { do: 'Walk the shelves in the order printed, taking the batch shown. Write what you took in the Picked column.' },
        { do: 'Type the picked quantities in and click Confirm picked.' },
      ] },
      { title: 'Deliver', screen: 'inventory:pick-lists', clicks: [
        { do: 'Click Deliver and invoice.', see: 'Every order is delivered and invoiced; the invoices are listed under the pick list.' },
      ] },
    ] },
  { id: 'quality', area: 'Stock', title: 'Inspect goods and handle a failed check', who: 'Quality or Warehouse', industries: ['trading', 'manufacturing', 'contracting'], minEdition: 'business',
    intro: 'Check a sample of received goods. Rejected units open a non-conformance report (NCR), where you decide to return or scrap them.',
    steps: [
      { title: 'Inspect', screen: 'inventory:quality', clicks: [
        { do: 'Pick a receipt waiting for inspection. The sample size is worked out from the lot size.' },
        { do: 'Enter each reading or tick pass or fail, and the number of rejected units. Click Save inspection.', see: 'Rejects open an NCR automatically.' },
      ] },
      { title: 'Decide', screen: 'inventory:quality', clicks: [
        { do: 'In Non-conformance reports, click Decide, choose Return to supplier or Scrap and click Save decision.', see: 'Returning raises a purchase return and debit note; scrapping writes off the stock.' },
        { do: 'Click Close report once the fix is done.' },
      ] },
    ] },
  { id: 'advance', area: 'Buying', title: 'Pay a supplier advance and recover it from bills', who: 'Finance', minEdition: 'business',
    intro: 'A mobilisation advance to a subcontractor or a deposit on an import order, recovered from their bills so nothing is paid twice.',
    steps: [
      { title: 'Pay', screen: 'procurement:advances', clicks: [
        { do: 'Click Pay an advance, choose the supplier, the amount and how much of each bill recovers it.' },
      ] },
      { title: 'Book their bill', screen: 'finance:bills', clicks: [
        { do: 'Book the supplier\'s bill as usual when it arrives.' },
      ] },
      { title: 'Recover, then pay the rest', screen: 'procurement:advances', clicks: [
        { do: 'Open the advance and click Allocate beside the bill.', see: 'The bill needs that much less cash.' },
        { do: 'Pay what is left from Supplier Payments.' },
      ] },
    ] },
  { id: 'instalments', area: 'Money', title: 'Invoice and get paid in instalments', who: 'Finance', minEdition: 'business',
    intro: 'Stage payments and retention for contracts: each instalment has its own due date and is followed up on its own.',
    steps: [
      { title: 'Terms', screen: 'finance:payment-terms', clicks: [
        { do: 'Create the payment terms and give them to the customer or supplier.' },
      ] },
      { title: 'Invoice', screen: 'sales:orders', clicks: [
        { do: 'Deliver and invoice as usual.', see: 'The invoice follows the customer\'s terms.' },
      ] },
      { title: 'Collect each instalment', screen: 'finance:payment-terms', clicks: [
        { do: 'Instalments not yet paid shows what is due and overdue. Record receipts as usual; they settle the earliest instalment first.' },
      ] },
    ] },
  { id: 'reminders', area: 'Money', title: 'Chase late payers: friendly, firm, final notice', who: 'Finance',
    intro: 'When invoices go past their due date, remind the customer in three steps that get firmer each time. After the final notice you can hold their new orders until they pay.',
    steps: [
      { title: 'Check who is late', screen: 'finance:reminders', clicks: [
        { do: 'Open Finance, then Payment Reminders. Customers due a reminder today are at the top.' },
        { do: 'Look at the Risk column to decide who to chase first.' },
      ] },
      { title: 'Send the reminder', screen: 'finance:reminders', clicks: [
        { do: 'Click Prepare, choose Email, WhatsApp or Letter, send it, then click Record as sent.', see: 'The step shows in Reminders sent. The next step can go 7 days later if they still have not paid.' },
      ] },
      { title: 'Final notice', screen: 'finance:reminders', clicks: [
        { do: 'For the final notice, tick "Put the account on stop" if you want to hold their orders.', see: 'New sales orders for them wait in Approvals.' },
      ] },
      { title: 'They pay', screen: 'finance:receipts', clicks: [
        { do: 'Record the payment in Customer Receipts.', see: 'The invoices drop off the reminder list.' },
        { do: 'Go back to Payment Reminders and click Lift stop.' },
      ] },
    ], mistakes: ['Skipping straight to a final notice for a good customer who is a few days late. Start friendly.'] },
  { id: 'pdc', area: 'Money', title: 'Post-dated cheques: receive, deposit, clear', who: 'Finance',
    intro: 'Customers often pay with cheques dated weeks ahead. Record the cheque now; it settles the invoice and reaches the bank on its date.',
    steps: [
      { title: 'Receive the cheque', screen: 'finance:cheques', clicks: [
        { do: 'Click Receive cheque. Choose the customer, type the cheque number, bank, date and amount, and pick the invoices it pays.' },
        { do: 'Click Save, then Submit on the draft.', see: 'The cheque shows In hand and the invoices are settled.' },
      ] },
      { title: 'On the cheque date', screen: 'finance:cheques', clicks: [
        { do: 'Open the cheque and click Deposit.' },
        { do: 'When the bank confirms, click Mark cleared. If it bounces, click Mark returned unpaid.', see: 'A returned cheque makes the invoices unpaid again.' },
      ] },
    ] },
  { id: 'multi-company', area: 'Setup', title: 'Run several companies: sign up, switch and manage', who: 'Owner, or the platform admin',
    intro: 'Each company (tenant) on PROfixs has completely separate books: its own chart of accounts, ledgers, stock, customers, suppliers, document numbers, fiscal year, users, roles and branding. You can own several and switch between them.',
    steps: [
      { title: 'Sign up a new company', screen: 'settings:organization', clicks: [
        { do: 'On the start screen click New company, or in the app click the company button at the top right and choose Create a new company.' },
        { do: 'Type the company name; the workspace address fills in. Pick industries and country, then Next.' },
        { do: 'Pick a plan and keep the 14-day free trial ticked. Next.' },
        { do: 'Type the owner\'s name and email, pick a brand colour, choose sample data or empty books. Next, then Create company.', see: 'The new company opens with you signed in as Owner. Its menu uses its own colour.' },
      ] },
      { title: 'Switch company', screen: 'settings:organization', clicks: [
        { do: 'Click the company button at the top right and pick another company.', see: 'The other company\'s books open. Reports, documents and saved views are its own.' },
        { do: 'Or open its address, such as ?org=gulf-build, in the browser.' },
      ] },
      { title: 'Manage all companies', screen: 'settings:organization', clicks: [
        { do: 'Click Admin console (company button, or Admin on the start screen).' },
        { do: 'Click a company to see its plan, status and usage. Change the plan, extend or convert a trial, suspend or reactivate it, export or reset its books, or delete it.', see: 'A suspended company shows a notice instead of the sign-in screen; its books are kept.' },
      ] },
    ], mistakes: ['Deleting a company removes its books for good. Export them first.'] },
  { id: 'go-live', area: 'Setup', title: 'Go live: units, opening stock and opening balances', who: 'Owner or Finance, with the Warehouse',
    intro: 'Moving from Tally, another system or spreadsheets. Set up your units, import your lists, bring in the stock you hold with its value, and enter what customers owe you and you owe suppliers on the go-live date.',
    steps: [
      { title: 'Units', screen: 'inventory:units', clicks: [
        { do: 'Add any unit you use that is missing with New unit (just the unit, such as SQM, and whether it can be split).' },
        { do: 'Add compound units such as BOX of 12 PCS with New compound unit, picking both units from the list.' },
      ] },
      { title: 'Bring in your lists', screen: 'settings:import', clicks: [
        { do: 'Moving from Tally? Click From Tally and follow its three steps: export, check, done. Ledgers, customers and suppliers with their open bills, and items with their stock come across in one go, so the next two steps are already done.' },
        { do: 'Still working in Tally for a while? Click Live from Tally instead and connect it. It brings in the same lists, open bills, balances and stock without a file, and new customers, suppliers, ledgers and items keep coming in by themselves.' },
        { do: 'From spreadsheets or another system: import Items, Customers, Suppliers, Employees and the Chart of accounts from Excel, one template each.', see: 'Each row is checked first; only good rows are brought in.' },
      ] },
      { title: 'Opening stock', screen: 'inventory:opening-stock', clicks: [
        { do: 'Set the opening date. Click Add items with no stock here, or pick items one by one, per location.' },
        { do: 'Type each quantity and either the rate or the total value. Click Post opening stock.', see: 'Stock and its value are in each location.' },
      ] },
      { title: 'Opening balances', screen: 'finance:opening', clicks: [
        { do: 'Use the same go-live date. Enter bank, cash, assets, loans and capital by account.' },
        { do: 'Click Add every customer and type what each one owes; click Add every supplier and type what you owe each.' },
        { do: 'Click Post opening balances.', see: 'Customer Balances and supplier bills show the amounts, ready to collect and pay.' },
      ] },
    ], mistakes: ['Using different dates for opening stock and balances: use one go-live date for both.'] },
  { id: 'month-end', area: 'Money', title: 'Month end: bank, VAT and closing the month', who: 'Finance',
    intro: 'Once a month, agree the bank, check the numbers and lock the month so nothing changes behind you.',
    steps: [
      { title: 'Reconcile the bank', screen: 'finance:bank', clicks: [
        { do: 'Click Import bank statement and choose the file from your bank: Excel, PDF, CSV, SWIFT MT940 or MT950, or ISO 20022 camt.053.', see: 'The format is recognised by itself and the lines appear with a suggested match each.' },
        { do: 'Choose the bank account. Click Accept on each suggested match, or Accept sure matches (the button shows how many) to take all the certain ones at once.' },
        { do: 'For a bank line with no match, such as a bank charge, click Record and match.', see: 'The difference to the statement goes down to zero.' },
      ] },
      { title: 'Check the reports', screen: 'finance:pnl', clicks: [
        { do: 'Look at Profit & Loss and Balance Sheet. Click any figure to see the entries behind it.' },
      ] },
      { title: 'VAT return (each quarter)', screen: 'finance:vat', clicks: [
        { do: 'Open VAT Return (VAT 201). The FTA boxes are filled from your invoices and bills.' },
        { do: 'After the quarter ends, click Mark as filed with the FTA. Click FTA audit file if the FTA asks for it.', see: 'The quarter is locked so its numbers cannot change.' },
      ] },
      { title: 'Close the month', screen: 'finance:period-close', clicks: [
        { do: 'Work through the checklist. Each item shows whether it passes.' },
        { do: 'Click Close the books through the month end.', see: 'Nothing can be posted on or before that date. An Owner can reopen the last month if needed.' },
      ] },
    ] },
  { id: 'payroll', area: 'People', title: 'Monthly payroll through WPS', who: 'HR, then Finance', minEdition: 'business',
    intro: 'HR prepares the salaries, Finance approves and pays them through the bank (WPS).',
    steps: [
      { title: 'Check attendance and leave', screen: 'hr:attendance', clicks: [
        { do: 'Check unpaid absences and overtime. Double-click a number to change it.' },
      ] },
      { title: 'Run payroll', screen: 'hr:payroll', clicks: [
        { do: 'Click Run payroll for the month.', see: 'Each employee\'s pay, deductions, overtime and approved sales commission are worked out.' },
      ] },
      { title: 'Approve and pay', screen: 'hr:payroll', clicks: [
        { do: 'Finance opens the run and clicks Approve and post journal.' },
        { do: 'Click Pay salaries. Click WPS SIF file to download the file for the bank.', see: 'The run shows Paid; payslips are ready to print.' },
      ] },
    ] },
  { id: 'commissions', area: 'Selling', title: 'Pay sales commission with the salaries', who: 'Sales manager, then Finance and HR', minEdition: 'business',
    intro: 'Salespeople earn a percentage of what their customers pay. Once a month, approve last month\'s commission and it is added to the payroll.',
    steps: [
      { title: 'Check last month', screen: 'sales:commissions', clicks: [
        { do: 'Open Sales › Sales Commissions. Last month is shown.' },
        { do: 'Click Details on any salesperson to check the payments behind their commission.' },
      ] },
      { title: 'Approve', screen: 'sales:commissions', clicks: [
        { do: 'Click Approve and send to payroll.', see: 'The tile shows which payroll month pays it.' },
      ] },
      { title: 'Pay it', screen: 'hr:payroll', clicks: [
        { do: 'Run that month\'s payroll as usual.', see: 'The Commission column shows each salesperson\'s amount; the journal books it to Sales Commissions.' },
      ] },
    ] },
  { id: 'commission-management', area: 'Selling', title: 'Commission by policy, from the sale to the payment', who: 'Sales manager, then Finance and HR', minEdition: 'business',
    intro: 'The company sets its own commission policies. Commission is worked out from the invoices, released when the policy says so, approved, and paid once.',
    steps: [
      { title: 'Set the policy', screen: 'sales:commission-policies', clicks: [
        { do: 'Click New policy, choose a template and fill in your rates. If no template fits, build the rule in steps under Custom logic.', see: 'The policy is saved as a draft.' },
        { do: 'Click Test it to see what it would have paid, then Activate.' },
      ] },
      { title: 'Set the targets', screen: 'sales:commission-targets', clicks: [
        { do: 'Click a salesman and type the months. Skip this if no policy uses a target.' },
      ] },
      { title: 'Prepare the commission', screen: 'sales:commission-processing', clicks: [
        { do: 'Check the sales of the period, then click Prepare for approval. If the policy has a calculation day, do this on or after it.', see: 'One draft sheet for each salesman.' },
      ] },
      { title: 'Submit and approve', screen: 'sales:commission-approvals', clicks: [
        { do: 'Click the sheet and click Submit.' },
        { do: 'The approver clicks Approve.', see: 'The commission is owed to the salesman.' },
      ] },
      { title: 'Pay it', screen: 'sales:commission-settlements', clicks: [
        { do: 'Click Pay commission, choose payroll or a payment voucher, click Save, then Submit. If the policy has a payment day, Submit appears on that day.', see: 'With payroll, the next payroll run has it in the Commission column.' },
      ] },
    ] },
  { id: 'muster', area: 'People', title: 'Site muster to project cost and payroll', who: 'Foreman, site engineer, then HR', industries: ['services', 'contracting'], minEdition: 'business',
    intro: 'Every day the foreman takes the muster of the crew on each site. Approved sheets put the hours on the project and the attendance into payroll.',
    steps: [
      { title: 'Each morning', screen: 'hr:devices', clicks: [
        { do: 'Import the site punching machine\'s log, if the site has one.' },
      ] },
      { title: 'Each day', screen: 'hr:muster', clicks: [
        { do: 'Start the muster for the site, mark P, H or A and overtime (or fill it from the punching machine), then Submit.' },
        { do: 'The site engineer approves.', see: 'The hours go on the project timesheet as labour cost.' },
      ] },
      { title: 'Month end', screen: 'hr:muster', clicks: [
        { do: 'Click Update attendance for payroll.' },
      ] },
      { title: 'Payroll', screen: 'hr:payroll', clicks: [
        { do: 'Prepare the payroll run.', see: 'Absences are deducted and overtime paid from the musters.' },
      ] },
    ] },
  { id: 'checkin', area: 'People', title: 'Daily check-in to payroll and timesheets', who: 'Staff, then HR', minEdition: 'business',
    intro: 'Clock in and out every day; at month end the late arrivals, absences and overtime go to payroll, and site hours go to project timesheets.',
    steps: [
      { title: 'Every day', screen: 'hr:checkins', clicks: [
        { do: 'Each person checks in on arrival and checks out when they leave.' },
      ] },
      { title: 'Month end', screen: 'hr:checkins', clicks: [
        { do: 'Click Update attendance for payroll, and Add to timesheet for site hours.' },
      ] },
      { title: 'Payroll', screen: 'hr:payroll', clicks: [
        { do: 'Prepare the payroll run.', see: 'Unpaid absence is deducted and overtime paid from the check-ins.' },
      ] },
    ] },
  { id: 'hiring', area: 'People', title: 'Hire someone new', who: 'HR, with the hiring manager', minEdition: 'business',
    intro: 'From a job opening to a new employee on payroll, with every applicant tracked.',
    steps: [
      { title: 'Post the job', screen: 'hr:recruitment', clicks: [
        { do: 'Click New job opening and enter the title, pay range and skills.' },
      ] },
      { title: 'Choose', screen: 'hr:recruitment', clicks: [
        { do: 'Add applicants, shortlist the best matches, book and score interviews.' },
        { do: 'Make an offer within the range. When they accept, click Offer accepted: hire.' },
      ] },
      { title: 'Get them ready', screen: 'hr:documents', clicks: [
        { do: 'Record their visa and Emirates ID dates once issued.', see: 'They are paid from their joining date in the next payroll.' },
      ] },
    ] },
  { id: 'appraisal', area: 'People', title: 'Yearly performance review and pay rise', who: 'HR, each employee and their manager', minEdition: 'business',
    intro: 'Agree goals, review them at year end and turn the rating into a pay rise.',
    steps: [
      { title: 'Goals', screen: 'hr:appraisals', clicks: [
        { do: 'Set three or four weighted goals for each person at the start of the cycle.' },
      ] },
      { title: 'Review', screen: 'hr:appraisals', clicks: [
        { do: 'The employee opens My Tasks and clicks Score my goals. HR can enter the scores for someone with no sign-in.', see: 'The review moves to the manager.' },
        { do: 'The manager scores each goal and comments.', see: 'The employee reads the result in My Tasks.' },
      ] },
      { title: 'Pay', screen: 'hr:appraisals', clicks: [
        { do: 'Apply the suggested pay rise.', see: 'Basic salary goes up from the next payroll run.' },
      ] },
    ] },
  { id: 'leave', area: 'People', title: 'Leave request and approval', who: 'Any employee, then their manager',
    intro: 'Ask for leave and get it approved. Unpaid leave is deducted in payroll automatically.',
    steps: [
      { title: 'Ask', screen: 'hr:leave', clicks: [
        { do: 'Click New leave request, choose the employee, type of leave and the dates. Click Save.', see: 'It is kept as a draft under the Draft tab.' },
        { do: 'Click Submit.', see: 'It shows under Requested and waits for a decision.' },
      ] },
      { title: 'Decide', screen: 'hr:leave', clicks: [
        { do: 'The manager clicks Approve or Reject on the request.', see: 'Approved days come off the annual leave balance (30 days a year).' },
      ] },
    ] },
  { id: 'claims', area: 'People', title: 'Expense claims', who: 'Any employee, then Finance',
    intro: 'Staff claim back money they spent for work, such as taxis or parking.',
    steps: [
      { title: 'Claim', screen: 'hr:claims', clicks: [
        { do: 'Click New claim, add each expense with its amount and click Save.', see: 'It is kept as a draft under the Draft tab.' },
        { do: 'Click Submit.', see: 'It goes to Finance to approve. It has no Edit from then on: to change it, copy it into a new claim and delete the old one.' },
      ] },
      { title: 'Approve and reimburse', screen: 'hr:claims', clicks: [
        { do: 'Finance clicks Approve (or Reject), then reimburses it.', see: 'The claim shows Paid.' },
      ] },
    ] },
  { id: 'visas', area: 'People', title: 'Renew visas and Emirates IDs on time', who: 'HR',
    intro: 'Expired documents mean fines. Check monthly and start renewals at least 30 days ahead.',
    steps: [
      { title: 'See what expires', screen: 'hr:documents', clicks: [
        { do: 'Choose Within 30 days or Within 60 days.', see: 'Each document shows the employee and the expiry date.' },
        { do: 'Click the employee to open their record and update the new expiry date once the renewed document is issued.' },
        { do: 'Mission visas for project staff are listed below; click Renew 90 days to extend one.' },
      ] },
    ] },
  { id: 'gratuity', area: 'People', title: 'An employee leaves: final settlement', who: 'HR', minEdition: 'business',
    intro: 'Work out end-of-service gratuity and the final settlement under UAE law.',
    steps: [
      { title: 'Calculate', screen: 'hr:gratuity', clicks: [
        { do: 'Pick the employee and the last working day.', see: 'Gratuity is 21 days of basic pay a year for the first 5 years and 30 days after, with nothing under 1 year.' },
        { do: 'Choose the reason and the account to pay from, then click Settle and close the record.', see: 'The settlement is paid, their sign-in is switched off and they can no longer be chosen as a salesman.' },
      ] },
    ] },
  { id: 'estimate-to-invoice', area: 'Projects', title: 'Job from estimate to invoice', who: 'Estimator, Project manager, Finance', industries: JOBS,
    intro: 'Price the job, win it, run it as a project and bill it by hours or by stage.',
    steps: [
      { title: 'Estimate (contracting)', screen: 'projects:estimates', clicks: [
        { do: 'Click New estimate. Add BOQ lines with materials, labour hours, equipment or a subcontractor\'s rate.', see: 'Overheads, contingency and markup are added to give the price.' },
        { do: 'Use Drawing take-off to count lights and sockets from a DXF plan.' },
        { do: 'Click Submit. A manager clicks Approve; click Print and send proposal for the customer. When you win the job, click Won, type the customer\'s PO number and the dates, and click Create project.', see: 'The project is created with the selling price as its contract value, the estimate\'s cost as its budget and one task for each section of the BOQ. A material request is raised for stock items that are short.' },
      ] },
      { title: 'Run the project', screen: 'projects:list', clicks: [
        { do: 'Open the project made from the estimate. For a job without an estimate, click New project, type the name, customer, start and end, choose Fixed price or Time and materials, type the contract value and the cost budget, and click Create project.' },
        { do: 'Open the project to see budget used, cost so far and margin.' },
        { do: 'Add tasks under Projects › Tasks and move them as work moves.' },
      ] },
      { title: 'Log time', screen: 'projects:timesheets', clicks: [
        { do: 'Click Log time, choose the project and task and type the hours. Click Save.' },
      ] },
      { title: 'Bill the customer', screen: 'projects:list', clicks: [
        { do: 'Open the project and invoice the unbilled hours or the next contract stage.', see: 'A tax invoice is raised for the customer.' },
      ] },
    ] },
  { id: 'service-call', area: 'Projects', title: 'Service call: fault to fixed', who: 'Service desk and technician', industries: ['services', 'contracting'],
    intro: 'A customer reports a fault. Check the warranty, send a technician and bill the visit if it is not covered.',
    steps: [
      { title: 'Log the call', screen: 'projects:service', clicks: [
        { do: 'Click New service call, choose the customer, type the fault and the serial number if there is one. Click Open call.', see: 'The warranty status shows straight away.' },
      ] },
      { title: 'Visit and resolve', screen: 'projects:service', clicks: [
        { do: 'Click Book visit, then Mark resolved after the work. If it was not under warranty, invoice the visit. Click Close call when done.' },
      ] },
    ] },
  { id: 'subcontract', area: 'Making', title: 'Have an outside workshop make it from your materials', who: 'Production, then Finance', industries: ['manufacturing'], minEdition: 'business',
    intro: 'Send components to a subcontractor, get the finished goods back, and pay only for their work. The finished goods cost your materials plus their charge.',
    steps: [
      { title: 'Order and send', screen: 'manufacturing:subcontracting', clicks: [
        { do: 'Create a subcontract order for the item and quantity, with their charge per unit. Click Save, then Submit.' },
        { do: 'Click Send materials.', see: 'The components move to the subcontractor\'s warehouse.' },
      ] },
      { title: 'Receive', screen: 'manufacturing:subcontracting', clicks: [
        { do: 'Enter the units received and click Receive finished goods.' },
      ] },
      { title: 'Bill and pay', screen: 'manufacturing:subcontracting', clicks: [
        { do: 'Enter their invoice number and click Book their bill. Pay it from Finance › Supplier Payments.' },
      ] },
    ] },
  { id: 'make', area: 'Making', title: 'Make or assemble items', who: 'Production', industries: ['manufacturing'],
    intro: 'Use the recipe (BOM) to make items from components in stock.',
    steps: [
      { title: 'Set up the recipe', screen: 'manufacturing:boms', clicks: [
        { do: 'Click New BOM, choose the finished item and add each component with its quantity. Click Save BOM.', see: 'The cost of one unit at today\'s stock prices is shown.' },
      ] },
      { title: 'Create a work order', screen: 'manufacturing:work-orders', clicks: [
        { do: 'Click New work order, choose the recipe, quantity, warehouse and date. Click Save, then Submit.', see: 'Missing components are shown in red.' },
        { do: 'If something is short, click Request missing materials.' },
      ] },
      { title: 'Book production', screen: 'manufacturing:work-orders', clicks: [
        { do: 'When made, fill in Book production with the quantity made and the quality check. Part now and the rest later is fine.', see: 'Components go out of stock and finished items come in at their cost.' },
      ] },
    ] },
  { id: 'ai-bill', area: 'Money', title: 'Let the AI read a supplier bill', who: 'Finance',
    intro: 'Instead of typing a bill, let PROfixs Assist read it and prepare a draft for you to check.',
    steps: [
      { title: 'Read the document', screen: 'reports:assist', clicks: [
        { do: 'In Read a document, choose a sample or paste the bill text, then click Read.', see: 'The supplier, date, invoice number, lines and total are filled in for you.' },
        { do: 'Check every field, then click Book the bill.', see: 'The bill appears under Finance › Purchase Bills.' },
      ] },
      { title: 'Read a PDF or photo on the bill itself (once an administrator switches it on)', screen: 'finance:bills', clicks: [
        { do: 'Click New bill, then Read from file, and choose the PDF or take a photo of the bill.', see: 'The form fills itself, with the bill beside it. The file is attached for you.' },
        { do: 'Look at each point listed at the top: correct the amber field, or tick the point if it is right. Click Save.', see: 'A draft. Submit appears on it once every point is checked.' },
        { do: 'Click Submit on the draft.', see: 'It is posted, or sent for approval, as any other bill.' },
      ] },
    ],
    mistakes: ['Posting without checking. The AI prepares a draft; a person always checks it.'] },
  { id: 'smart-alerts', area: 'Money', title: 'Act on the smart alerts', who: 'Owner, Finance, Sales and Warehouse, each for their own area and branches',
    intro: 'Smart alerts check your books every time you open PROfixs Assist, with no AI and no cost, and list only what needs attention.',
    steps: [
      { title: 'See what needs attention', screen: 'reports:assist', clicks: [
        { do: 'Click an alert in the Alerts bell, or click Quick actions at the top and type Assist.', see: 'Smart alerts list the worst first.' },
        { do: 'Click a line to open the invoice, bill, item or customer in a side panel and act on it there.' },
      ] },
      { title: 'Tune the alerts', screen: 'settings:assist', clicks: [{ do: 'An administrator switches alerts on or off and changes their limits, then clicks Save.' }] },
    ] },
  { id: 'ai-ask', area: 'Money', title: 'Ask a question about your books (AI add-on)', who: 'Owner sets it up once; then anyone who can open reports',
    intro: 'AI Ask answers plain questions from the reports you may already open, with a chart and a table. It is a paid add-on with a monthly limit, and it never changes your books.',
    steps: [
      { title: 'Switch it on', screen: 'settings:assist', clicks: [
        { do: 'Paste the API key, choose the model and the monthly limit, switch AI Ask On and click Save.' },
      ] },
      { title: 'Ask', screen: 'reports:assist', clicks: [
        { do: 'Type a question such as "Sales last month by customer" and click Ask.', see: 'A short answer, a chart, the table behind it and a link to the report.' },
      ] },
    ],
    mistakes: ['Asking about a branch or report your role cannot open. AI Ask says it is not allowed, as the report would.'] },
  { id: 'whatsapp-send', area: 'Selling', title: 'Send an invoice, quotation or statement on WhatsApp', who: 'Owner sets it up once; then Sales and Finance send',
    intro: 'Customers in the UAE answer WhatsApp faster than email. Set it up once, then every invoice, sent quotation, statement and payment reminder has a WhatsApp button that opens a popup on the same screen.',
    steps: [
      { title: 'Set up WhatsApp', screen: 'settings:whatsapp', clicks: [
        { do: 'Choose Manual (your own WhatsApp) or Meta WhatsApp Cloud API, fill in the number (and the Meta ids and token for the Cloud API) and save.' },
        { do: 'Send a test message to your own phone.', see: 'It shows under Messages.' },
      ] },
      { title: 'Send the invoice', screen: 'sales:invoices', clicks: [
        { do: 'Open the invoice and click WhatsApp.', see: 'The popup fills in the customer\'s WhatsApp number, the invoice template and the PDF.' },
        { do: 'Click Send on WhatsApp (or Open in WhatsApp and press Send there).', see: 'The status turns Sent, Delivered and Read. The invoice history shows Sent on WhatsApp.' },
      ] },
      { title: 'Send a statement', screen: 'finance:statements', clicks: [{ do: 'Pick the customer and click WhatsApp beside Email.' }] },
      { title: 'Chase a late payer', screen: 'finance:reminders', clicks: [{ do: 'Click Prepare, choose WhatsApp in Send by and click Send on WhatsApp and record.', see: 'The reminder is sent and recorded in one step.' }] },
    ],
    mistakes: ['Using the customer\'s office landline. WhatsApp needs a mobile number.'] },
]

/* 14 Dec: the end-to-end workflows point to the combine steps where a customer or supplier has several documents waiting. Added only. */
const addClick = (flow: string, step: string, c: Click) => { const st = WORKFLOWS.find(w => w.id === flow)?.steps.find(x => x.title === step); if (st) st.clicks.push(c) }
addClick('quote-to-cash', 'Customer accepts: create the sales order', { do: 'Customer accepted several quotations in one order? Use One order from quotations on the new sales order (see "Combine a customer\'s pending documents").' })
addClick('quote-to-cash', 'Deliver the goods', { do: 'Several orders of the same customer on one truck? Click New delivery note, choose the customer and click Deliver pending orders together.' })
addClick('quote-to-cash', 'Send the invoice and collect payment', { do: 'One invoice for several delivered orders: New invoice, choose the customer, Invoice pending orders together. One receipt can pay several invoices: tick them on New receipt.' })
addClick('procure-to-pay', 'Receive the goods (GRN)', { do: 'Goods for several orders on one truck: Goods Receipts › New goods receipt › Receive several orders together.' })
addClick('procure-to-pay', 'Record the supplier\'s bill', { do: 'One supplier invoice for several orders: open the supplier and click Bill received orders together.' })
addClick('procure-to-pay', 'Pay the supplier', { do: 'One payment settles several bills, oldest first.' })

/* 15 Dec: the end-to-end workflows mention what changed today: To deliver, margin and the stock flag on the sales order,
   the goods receipts list (one row per receipt, opens the receipt), billing a receipt of several orders in one step, the
   Billed column on the purchase order, and mixed units on both sides. Added only. */
addClick('quote-to-cash', 'Customer accepts: create the sales order', { do: 'Before you save the order, point at the stock flag under each line.', see: 'Available, what other open orders already hold, and what is coming in on purchase orders (with the expected date when the order has one).' })
addClick('quote-to-cash', 'Customer accepts: create the sales order', { do: 'Owner, Finance and Branch Manager: check the margin flag on each line and the order margin under the total. No cost means the item has no cost yet, not a 100% margin.' })
addClick('quote-to-cash', 'Customer accepts: create the sales order', { do: 'Customer orders in cartons and packets? Pick the pack in the unit box, or Mixed units… and type for example 2 CTN 10 PKT.', see: 'The unit carries from the enquiry and quotation to the order, the delivery and the invoice.' })
addClick('quote-to-cash', 'Deliver the goods', { do: 'Open the order to see To deliver on each line: what is still to send after earlier deliveries.' })
addClick('procure-to-pay', 'Or order directly', { do: 'Ordering in cartons and packets? Pick CTN in the unit box, or Mixed units… and type 2 CTN 10 PKT.', see: 'The receipt and the bill take the unit from the order.' })
addClick('procure-to-pay', 'Receive the goods (GRN)', { do: 'Purchase › Goods Receipts lists each receipt once, naming every order on it. Click a row to open the receipt; type an item code in the filter to find a receipt by item.' })
addClick('procure-to-pay', 'Record the supplier\'s bill', { do: 'A goods receipt that covers several orders: open the receipt and click Record supplier bill.', see: 'One bill opens with every order of that receipt ticked. Save it and the button disappears from the receipt.' })
addClick('procure-to-pay', 'Record the supplier\'s bill', { do: 'On the purchase order, the Billed column shows how much of each line is billed and, underneath, what is still to bill.' })
addClick('combine-buying', 'Several orders or goods receipts on one bill (Finance, Owner)', { do: 'Quicker from the receipt: open the goods receipt that took several orders and click Record supplier bill.', see: 'Bill several orders together opens with all its orders ticked. The bill list then shows one row naming every order.' })
addClick('combine-selling', 'Several orders or delivery notes on one tax invoice (Sales, Finance, Owner)', { do: 'Open the invoice afterwards.', see: 'The details at its top and Linked documents name every order, and each delivery note once.' })
addClick('transfer', 'Receive at the other end', { do: 'In the Transfers list each transfer is one row: Lines says how many items it moves, Received when it arrived. Click a row to see the items.' })

/* 22 Dec: how every document moves, approvals, stock requests between branches, corrections, landed cost, write-offs, users
   and customer prices. Added only. */
WORKFLOWS.push(...DEC22_WORKFLOWS)
