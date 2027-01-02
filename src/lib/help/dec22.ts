import type { Workflow } from './workflows'
import type { ScreenHelp } from './screens'
import type { Term } from './basics'

/* 22 Dec (client: "update the user manual and process flow, detailed, complete set"): the processes, screens and words that
   had no help yet. Added only; the older pages keep their place. Kept in one file so the next update can find it. */
type Add = Pick<ScreenHelp, 'steps'> & Partial<ScreenHelp>

export const DEC22_WORKFLOWS: Workflow[] = [
  { id: 'draft-submit', area: 'Setup', title: 'Save, Submit, Approve: how every document moves', who: 'Everyone',
    intro: 'Every transaction works the same way. Save keeps a draft and changes nothing. Submit sends it on: straight to posted, or to an approver when Workflow Studio asks for one. Only then do stock and money change.',
    steps: [
      { title: 'Save a draft', screen: 'sales:orders', clicks: [
        { do: 'Fill in the document and click Save.', see: 'It is a Draft. Orders, quotations and requests keep their own number; deliveries, invoices, receipts, bills, payments, returns, cheques, journals and stock entries get a draft number (DRF) until they are posted.' },
        { do: 'Click Edit to change it or Delete to drop it.', see: 'Nothing has to be reversed, because nothing was posted.' },
      ] },
      { title: 'Find your drafts', screen: 'reports:home', clicks: [
        { do: 'Home lists your own drafts under My drafts. Every list also has a Draft tab with a count.', see: 'Drafts older than 30 days are marked in red.' },
        { do: 'On an order or an invoice, a blue note names the draft made from it, with Open draft.', see: 'The button that made it is hidden, so the same delivery cannot be saved twice.' },
      ] },
      { title: 'Copy a document', screen: 'sales:orders', clicks: [
        { do: 'Open a saved document of the same kind and click Copy at the top. On a phone it is under the title.', see: 'A new form opens with the same customer or supplier, items, quantities and prices. The number, date, LPO, supplier invoice number, cheque number and batches are left for you.' },
        { do: 'Change what is different and click Save, then Submit as usual.', see: 'It is a document of its own: the old one does not change, and a copy of an invoice or a delivery is not tied to the old order. What could not be copied is named at the top.' },
      ] },
      { title: 'Submit', screen: 'sales:orders', clicks: [
        { do: 'Open the draft and click Submit.', see: 'Stock, credit limit, closed periods and permissions are checked now. If something is wrong the reason is shown and it stays a draft.' },
        { do: 'If the button says Send for approval, click it, with a note if you like.', see: 'The document shows Awaiting approval and nobody can use it yet.' },
      ] },
      { title: 'Approve', screen: 'reports:approvals', clicks: [
        { do: 'The approver opens it from the bell or Transactions › My Tasks › To approve and clicks Approve, Send back or Reject. A reason is needed to send back or reject.', see: 'The maker is told at once.' },
      ] },
    ],
    mistakes: ['Thinking Save finished the job: goods have not left and nobody owes anything until Submit.', 'Leaving old drafts: the DRF number is not a document number, so do not give it to a customer or supplier.'] },
  { id: 'keyboard-entry', area: 'Setup', title: 'Fill in any document from the keyboard', who: 'Everyone',
    intro: 'Every document can be entered without touching the mouse, and the mouse works as it always did. Use whichever is quicker, or both on the same document.',
    steps: [
      { title: 'Open a new document', screen: 'sales:orders', clicks: [
        { do: 'Press F8 for a sales invoice, F9 for a purchase bill, F5 for a payment, F6 for a receipt or F7 for a journal.', see: 'The form opens with the cursor in its first box.' },
        { do: 'Type a few letters of the customer or supplier, move with ↑ and ↓ and press Enter to pick. Tab goes to the next box.', see: 'Alt+C makes a new customer, supplier or item without leaving the document.' },
      ] },
      { title: 'Enter the items', screen: 'sales:orders', clicks: [
        { do: 'In the item list, type any part of the code or the name and press Enter.', see: 'The item becomes a line and the cursor is in its Description.' },
        { do: 'Press Tab to go to the quantity, then on to the unit and the price. If Tab stops on a button at the end of the line, such as 18 available, Space opens it and Enter still goes to the next line.' },
        { do: 'Press Enter anywhere on the last line, or on New line just below it, where Tab stops after the last box.', see: 'A new line opens below with the cursor in it, ready to type the item.' },
        { do: 'When there are no more items, press Tab on the empty new line.', see: 'The empty line goes away and the cursor moves on to the next part of the form.' },
      ] },
      { title: 'Correct a line', screen: 'sales:orders', clicks: [
        { do: 'Press Backspace (delete on a Mac) to clear the box you came to and go back to the one before it, such as from the price to the quantity, then to the description, then to the line above. While you are typing in a box it takes out one letter at a time. Shift+Tab goes back without clearing.', see: 'What the box holds is selected: type to replace it, or use ← and → to change part of it. Ctrl+Z brings back what was cleared.' },
        { do: 'Picked the wrong item? Press Backspace straight away.', see: 'The line is taken off and the item list opens again.' },
        { do: 'To change something on an earlier line without clearing anything, press ↑ until you are on it, type the new figure, and press ↓ to come back. Shift+Enter and Enter do the same.', see: 'The cursor stays in the same column, such as Quantity.' },
        { do: 'Press Ctrl+D to remove the line you are on, or Insert (or Ctrl+I) to put an item above it. On a Mac, Cmd works as Ctrl does.' },
      ] },
      { title: 'Undo and redo', screen: 'sales:orders', clicks: [
        { do: 'Press Ctrl+Z on the lines to undo the last change. Press it again to go further back.', see: 'A deleted line, a changed quantity or price, or an added item goes back to what it was. Changes made with the mouse are undone too.' },
        { do: 'Press Ctrl+Y (or Ctrl+Shift+Z) to redo what you undid.' },
      ] },
      { title: 'Save it', screen: 'sales:orders', clicks: [
        { do: 'Press Ctrl+A.', see: 'It is saved as a draft, the same as clicking Save. Esc closes the form.' },
      ] },
    ],
    mistakes: ['Choosing another customer or supplier updates the prices on the lines, so changes made before that can no longer be undone.', 'Looking for these on a phone: there the lines are filled in by touch, as before.'] },
  { id: 'approval-setup', area: 'Setup', title: 'Decide what needs approval, and by whom', who: 'Owner',
    intro: 'Quotations, sales orders, purchase orders, stock transfers and returns can each wait for approval. You set the rules once in Workflow Studio and publish them.',
    steps: [
      { title: 'Open the step', screen: 'settings:process', clicks: [
        { do: 'Open Settings › Workflow Studio and click Sales, Purchase, Stock transfer or Accounts, stock and staff entries.' },
        { do: 'Click Set up on the step, for example Sales order.', see: 'A side panel shows approval rules, allowed skips and mandatory fields.' },
      ] },
      { title: 'Add the rule', screen: 'settings:process', clicks: [
        { do: 'Click Add rule. Name it and say when it applies: amount from and to, discount above, margin below, over the credit limit, item categories, branches.', see: 'Every condition you fill in must be true for the rule to apply. Leave all empty to catch every document.' },
        { do: 'Under Who approves, tick a role or named people. Add a second level if two people must agree one after the other. Click Add rule.' },
        { do: 'Click Done, then Publish, and write a short note.', see: 'The new version is live. Documents already in progress keep the setup they started with. A new delivery note, invoice, goods receipt or bill follows the approval rules live when it is submitted, even when its order is older.' },
      ] },
      { title: 'Or draw it on the Canvas', screen: 'settings:process', clicks: [
        { do: 'Click Canvas next to Simple, then pick a document in the Documents list.', see: 'The same rules as a chart: rules from top to bottom, approvals from left to right.' },
        { do: 'Click Ready-made and pick one, for example Approval by amount. Set the amounts and who approves, then click Add to the draft.' },
        { do: 'Drag Rule or Approval onto a + to add a step, or drag a step to move it. Click a step to change it on the right.', see: 'Undo and Redo are above the chart. A red mark shows what still has to be finished.' },
        { do: 'Click Save draft, then Publish, as in the Simple view.' },
      ] },
      { title: 'Test it', screen: 'settings:process', clicks: [
        { do: 'Click Test a document, enter an amount and a branch.', see: 'It says which rule catches it and who would approve.' },
        { do: 'Or type the number of a saved quotation, order or transfer under Use a saved document.', see: 'The whole process from the first document to the last: who can do each step, who approves and by when, what moves in stock and in the books, and a warning where a step would get stuck. Nothing is saved.' },
      ] },
      { title: 'When someone is away', screen: 'reports:approvals', clicks: [
        { do: 'The approver clicks Add delegate under Out of office and picks who decides for them and until when.' },
      ] },
    ],
    mistakes: ['Saving a draft of the setup and forgetting to Publish: nothing changes for users until you publish.', 'Making the maker the only approver: nobody approves their own document.'] },
  { id: 'view-progress', area: 'Setup', title: 'See where a document stands', who: 'Everyone',
    intro: 'Every document of a sale, a purchase or a stock transfer shows how far it has come: what is done, who it waits for and what comes next.',
    steps: [
      { title: 'Open the progress', screen: 'sales:orders', clicks: [
        { do: 'Open the document and click View progress at the top, under its details.', see: 'A side panel lists every step in order. The line at the top says what is next, or who has to approve.' },
        { do: 'Click a document number in the list to open it.', see: 'It opens on top; close it to come back.' },
      ] },
      { title: 'Read a step', screen: 'sales:orders', clicks: [
        { do: 'Look at the word beside the step: Done, Partly done, Next step, Waiting for approval or Later.', see: 'Under it are the documents with who made them and when, how many units are left, and who can do it.' },
        { do: 'For an approval, read each level.', see: 'Who approved and when, who is waited for and by when, and any reason given for sending it back.' },
      ] },
    ],
    mistakes: ['Thinking a document is missing: one you have no permission to open is counted, but not named.'] },
  { id: 'notes', area: 'Setup', title: 'Write a note on a document or master', who: 'Everyone',
    intro: 'Every order, invoice, delivery, receipt, transfer, journal, customer, supplier and item has Notes at the bottom, above its history. A note shows who wrote it, the date and the time. Notes are for your team: they are never on a print, a PDF, an email or a WhatsApp message.',
    steps: [
      { title: 'Read and write a note', screen: 'sales:orders', clicks: [
        { do: 'Open the document and scroll to Notes at the bottom.', see: 'Notes is closed. The number beside it says how many there are.' },
        { do: 'Click Notes to open it.', see: 'The newest note is on top, with who wrote it, the date and the time. Click Notes again to hide them.' },
        { do: 'Type in the box and click Add note. The buttons above the box make words bold, add a list or a link.', see: 'Your note is on top. The document itself does not change, so a note can go on a posted document too.' },
      ] },
      { title: 'Tell a colleague', screen: 'sales:orders', clicks: [
        { do: 'In the note type @ and the first letters of the name, then click the name.', see: 'The full name is in the note.' },
        { do: 'Click Add note.', see: 'Your colleague finds it in the bell and opens the document from there. You are told if they have no permission to open it.' },
      ] },
      { title: 'Take a note off', screen: 'sales:orders', clicks: [
        { do: 'Click Remove on the note, then Remove again.', see: 'The text goes. The line stays and says who removed it and when. Only the person who wrote it, or an administrator, can do this.' },
      ] },
    ],
    mistakes: ['Trying to change a note: it stays as it was written. Remove it and write a new one.', 'Expecting the customer to read it: use the notes box of the quotation or invoice form for words that should be printed.'] },
  { id: 'rich-text', area: 'Setup', title: 'Make words bold, add a list or a link', who: 'Everyone',
    intro: 'Notes, descriptions, the closing message, the company\'s notes and terms, emails and WhatsApp messages are written in a box with buttons above it, called a rich text box. What you make bold there is bold on the screen, on the print and in the message. Short boxes, such as names, references and reasons, stay plain.',
    steps: [
      { title: 'Format what you write', screen: 'sales:orders', clicks: [
        { do: 'Select the words and click Bold, Italic or Underline above the box. The keys are Ctrl+B, Ctrl+I and Ctrl+U.', see: 'The words change at once. Click the same button again to take it off.' },
        { do: 'For a list, click Bulleted list or Numbered list and press Enter after each line. Press Enter twice to end the list.', see: 'Each line has its bullet or its number.' },
        { do: 'For a small title over a paragraph, click Heading.' },
      ] },
      { title: 'Add a link', screen: 'sales:orders', clicks: [
        { do: 'Select the words and click Link. Type a web address, an email address or a phone number, then click Add link.', see: 'The words are a link, also in the email the customer gets. Click Link again to change it or take it off.' },
      ] },
      { title: 'Format the description of a line', screen: 'sales:quotations', clicks: [
        { do: 'On the line click the small formatting button inside the Description box, or press Ctrl+B there.', see: 'The description opens in a larger box beside the document, and the lines stay as they are.' },
        { do: 'Write it, then click Done.', see: 'The line shows the plain words on one row. The print and the PDF show the formatting.' },
      ] },
      { title: 'Format a WhatsApp message', screen: 'crm:conversations', clicks: [
        { do: 'Use Bold, Italic, Strikethrough and the lists above the message.', see: 'WhatsApp has no headings, underline or named links, so those buttons are not there.' },
      ] },
    ],
    mistakes: ['Looking for the buttons on a message template Meta has approved: its wording is fixed, so it can only be read.', 'Expecting bold words when the email opens in your own mail program: it takes plain words only. Send it from PROfixs to keep the formatting.'] },
  { id: 'order-of-documents', area: 'Setup', title: 'Choose which document comes first', who: 'Owner',
    intro: 'Some companies deliver first and invoice later. Others invoice first, or wait for the money before the goods leave. Choose the order for the whole company, and a different one for a branch if it works another way.',
    steps: [
      { title: 'Choose the order', screen: 'settings:process', clicks: [
        { do: 'Open Settings › Workflow Studio and click Sales or Purchase. Pick the company or a branch at the top.' },
        { do: 'Under Business rules, choose the Order of sales documents or the Order of purchase documents.', see: 'The line below says what happens to stock and money.' },
        { do: 'Tick any other order you also allow. Payment before delivery stands alone, so goods never leave unpaid.' },
        { do: 'Click Publish and write a short note.', see: 'New orders follow it. Orders already started keep the order they started with.' },
      ] },
      { title: 'Sell with the invoice first', screen: 'sales:orders', clicks: [
        { do: 'Submit the sales order, then raise the invoice from it.', see: 'The goods stay reserved in the store and the order says a delivery note is due.' },
        { do: 'Open the invoice and send its delivery note. If payment comes first, receive the payment before that.', see: 'Stock leaves only now.' },
      ] },
      { title: 'Buy with the bill first', screen: 'procurement:orders', clicks: [
        { do: 'Submit the purchase order, then enter the supplier bill from it.', see: 'The value waits in Goods in Transit.' },
        { do: 'Receive the goods when they come.', see: 'You can receive only what is billed.' },
      ] },
    ],
    mistakes: ['Saving the setup and forgetting to Publish: new orders still follow the old one.', 'Expecting an old order to change: it keeps the order of documents it started with.'] },
  { id: 'transfer-request', area: 'Stock', title: 'Ask another branch for stock: request, approve, dispatch, receive', who: 'The branch that needs it, then the branch that has it', industries: ['trading', 'retail', 'manufacturing', 'contracting'],
    intro: 'A branch that is short asks another branch. The other branch decides how much it can spare, sends it with a vehicle and driver, and the first branch counts it in. Each button shows only to the branch whose turn it is.',
    steps: [
      { title: 'Ask for the stock', screen: 'inventory:transfers', clicks: [
        { do: 'Click Request stock. Choose the warehouse to ask, your own warehouse, when it is needed and why.', see: 'Each line shows how many the other warehouse has available.' },
        { do: 'Click Save, then Submit.', see: 'It shows Requested. You can still click Withdraw request.' },
      ] },
      { title: 'Approve all or part', screen: 'inventory:transfers', clicks: [
        { do: 'The other branch sees it on Home and in Transactions › My Tasks. They open it and click Approve.', see: 'A popup shows what was asked and what is available.' },
        { do: 'Lower a quantity if you cannot send it all, and say why. Click Approve. Or click Reject with a reason.', see: 'It shows Approved or Part approved.' },
      ] },
      { title: 'Dispatch', screen: 'inventory:transfers', clicks: [
        { do: 'Click Dispatch, enter the vehicle and the driver, and save.', see: 'Stock leaves the sending warehouse and is In transit.' },
        { do: 'Click Print dispatch note for the driver.' },
      ] },
      { title: 'Receive and report what is short', screen: 'inventory:transfers', clicks: [
        { do: 'The receiving branch counts the goods. For anything missing or damaged, type the quantity and the reason on its line, then click Receive quantities.', see: 'Good units go into stock. The short ones stay in transit.' },
      ] },
      { title: 'Settle the short goods', screen: 'inventory:transfers', clicks: [
        { do: 'The sending branch clicks Take back short goods with a reason, or Finance writes them off.', see: 'Nothing is left in transit and the transfer is closed.' },
      ] },
    ],
    mistakes: ['Receiving the full quantity when some is broken: report it on the line, or your stock will be wrong.', 'Using New transfer to ask for stock: that sends stock. Use Request stock to ask for it.'] },
  { id: 'amend-delete', area: 'Money', title: 'Correct a posted document: amend, delete or reverse', who: 'Owner and Finance',
    intro: 'A mistake was found after posting. Edit keeps the number and date and replaces the posting. Delete removes it. A return or credit note reverses it and leaves both on record. Workflow Studio says who may amend or delete each kind of document.',
    steps: [
      { title: 'Edit', screen: 'sales:invoices', clicks: [
        { do: 'Open the posted document and click Edit, at the top beside Delete. Type the reason and click Open to edit. It is the same on a document made from an order.', see: 'The form opens with everything as it was. The date and number stay. When it cannot be edited (it is paid, or something was made from it), the reason is written at the foot.' },
        { do: 'Change what is wrong and click Save.', see: 'The old posting is reversed and the new one posted together. If the new one is refused, the old one stays as it was.' },
      ] },
      { title: 'Delete', screen: 'sales:invoices', clicks: [
        { do: 'Click Delete at the top of the document. If other documents were made from it, the reason it cannot be deleted is written at the foot.' },
        { do: 'Posted returns, journals, stock entries, landed costs, cheques and deposits have no Edit or Delete. The foot says why, and what to do instead.' },
        { do: 'The Owner can click Delete with linked documents, tick what goes, read What changes, type a reason and their password.', see: 'Stock and the books go back as if it was never posted. The number is not used again.' },
      ] },
      { title: 'Check what was deleted', screen: 'settings:deleted', clicks: [
        { do: 'Open Settings › Deleted Documents.', see: 'Who deleted it, when, why, and every document that went with it.' },
      ] },
    ],
    mistakes: ['Deleting an invoice the customer already has. Issue a sales return and credit note instead, so both sides keep a record.', 'Amending in a closed period: reopen the period first, or correct it in the current month.'] },
  { id: 'landed-cost', area: 'Buying', title: 'Add freight, duty and clearing to the cost of goods', who: 'Warehouse or Buyer, then Finance', industries: ['trading', 'retail', 'manufacturing', 'contracting'],
    intro: 'Imported goods cost more than the supplier\'s price. Add the charges when you receive the goods, or later when the invoices arrive, and each item carries its share.',
    steps: [
      { title: 'Set up the charge types once', screen: 'procurement:landed-costs', clicks: [
        { do: 'Open Masters › Accounts › Landed Cost Charge Types. Freight, customs duty, insurance and others are there. Say whether each is billed by its supplier or owed on an account such as Customs duty payable, and if it has VAT.' },
      ] },
      { title: 'Add charges while receiving', screen: 'procurement:orders', clicks: [
        { do: 'On the purchase order click Receive goods, then Add landed cost. It is the same when you receive several orders together, or goods without an order. Choose the charge, its supplier and invoice number, and type the amount.', see: 'A table shows each item\'s share and its new cost per unit.' },
        { do: 'Choose how to spread the charges, for example by value, click Save, then Submit on the draft.', see: 'Stock comes in at the full cost and each charge becomes a bill to its own supplier.' },
      ] },
      { title: 'Or add them later', screen: 'procurement:landed-costs', clicks: [
        { do: 'Click Add landed cost, choose the goods receipt (of one order, several, or none) and type the charges. Each charge has its own supplier and invoice number; the ones at the top fill them all. For a charge that is not in the list choose + New charge type. Click Save, then Submit on the draft.', see: 'The cost of what is still in stock goes up, and each supplier invoice becomes its own bill.' },
      ] },
    ],
    mistakes: ['Recording the freight bill as an expense: margins then look better than they are.'] },
  { id: 'stock-out', area: 'Stock', title: 'Write off damage, or take goods for own use', who: 'Warehouse', industries: ['trading', 'retail', 'manufacturing', 'contracting'],
    intro: 'Goods can leave stock without a sale: broken, expired, or used in the showroom or on a job. Record it the same day so the shelf and the system agree.',
    steps: [
      { title: 'Damaged or missing goods', screen: 'inventory:damage', clicks: [
        { do: 'Click New damage entry. Choose the warehouse and what happened, add the items and describe the damage.' },
        { do: 'Click Save, then Submit on the draft.', see: 'The goods leave stock and their cost goes to the loss account.' },
      ] },
      { title: 'Goods for own use, or found', screen: 'inventory:entries', clicks: [
        { do: 'Click Material issue for goods taken for use, or Material receipt for free samples and goods found. Choose the account, say what it is for and add the items.' },
        { do: 'Click Save, then Submit on the draft.', see: 'Stock changes and the value goes to the account you chose.' },
      ] },
    ] },
  { id: 'new-user', area: 'Setup', title: 'Add a user and decide what they can see', who: 'Owner or user administrator',
    intro: 'Each person signs in as themselves. The role decides what they may do, and the branches decide where.',
    steps: [
      { title: 'Add the person', screen: 'settings:users', clicks: [
        { do: 'Click Add user. Type the name and an email address, a username, or both.' },
        { do: 'Choose the role and tick the branches. Type a temporary password and save.', see: 'They are asked to choose their own password the first time they sign in.' },
      ] },
      { title: 'Adjust the role', screen: 'settings:users', clicks: [
        { do: 'Under Role permissions choose the role. Tick view, create, post or approve for a whole area, or open the area to give single screens.' },
        { do: 'To make a new role, click Add role.' },
      ] },
    ],
    mistakes: ['Sharing one sign-in between people: the audit log then cannot say who did what.'] },
  { id: 'customer-price', area: 'Selling', title: 'Agree a special price with a customer', who: 'Sales manager or Owner', industries: ['trading', 'retail', 'manufacturing', 'contracting'],
    intro: 'A customer or a group of customers gets its own price for an item, for certain dates. It fills in by itself on their quotations, orders and invoices.',
    steps: [
      { title: 'Set the price', screen: 'sales:price-lists', clicks: [
        { do: 'Click New customer price. Choose one customer or a customer group, the item and the unit, and type the price.' },
        { do: 'Set Valid from, and Valid to if the offer ends. Click Save.', see: 'It is listed as Active, or as coming if it starts later.' },
        { do: 'Many prices at once: click Import from Excel.' },
      ] },
      { title: 'Use it', screen: 'sales:quotations', clicks: [
        { do: 'Add the item on a document for that customer.', see: 'The agreed price fills in. After the last day, lines start from the price list again.' },
      ] },
      { title: 'End or change it', screen: 'sales:price-lists', clicks: [
        { do: 'On the row click Edit for a new price, or End to stop it today.', see: 'History keeps every change and who made it.' },
      ] },
    ],
    mistakes: ['Expecting a group price to win over the customer\'s own price: the customer\'s own price is used first.'] },
]

export const DEC22_SCREENS: Record<string, Add> = {
  'settings:process': { steps: [
    { title: 'Turn the draft step on or off', clicks: [
      { do: 'On a step such as Sales order or Delivery note, use Save as draft, then Submit.', see: 'On (the default): Save keeps a draft and Submit moves it on. Off: Save also submits, through the same approval rules.' },
      { do: 'Accounts, stock and staff entries holds the same switch for journals, post-dated cheques, stock entries, landed cost, stock counts, expense claims and leave requests.' },
    ] },
    { title: 'Say who may amend or delete after posting', clicks: [
      { do: 'On a delivery note, invoice, goods receipt, bill or payment, choose Owner and Finance, Owner only, or nobody.', see: 'Edit and Delete show on the posted document only to them.' },
    ] },
  ], flows: ['approval-setup', 'draft-submit'], terms: ['Draft', 'Approval'] },
  'reports:approvals': { steps: [
    { title: 'Approve without opening each document', clicks: [
      { do: 'On Waiting for me, read Why it needs approval on the row, then click Approve, Send back or Reject there.' },
      { do: 'Sent by me shows what you sent and who it is waiting for.' },
    ] },
    { title: 'Let someone decide while you are away', clicks: [{ do: 'Under Out of office click Add delegate and choose the person and the dates.' }] },
  ], flows: ['draft-submit', 'approval-setup'] },
  'inventory:transfers': { steps: [
    { title: 'Ask another branch for stock', clicks: [
      { do: 'Click Request stock, choose the warehouse to ask and your own, add the items and say why. Click Save, then Submit.', see: 'The other branch sees it on Home and in Approvals.' },
      { do: 'Awaiting my approval lists the requests other branches sent to you.' },
    ] },
    { title: 'Report short or damaged goods', clicks: [
      { do: 'When receiving, type the short quantity and the reason on the line.', see: 'It stays in transit until the sender takes it back or Finance writes it off.' },
    ] },
  ], flows: ['transfer-request'] },
  'procurement:landed-costs': { steps: [
    { title: 'Save, then Submit', clicks: [{ do: 'Click Save to keep a draft and Submit to post it. The charges can also be added on the goods receipt itself.' }] },
  ], flows: ['landed-cost'] },
  'inventory:damage': { steps: [{ title: 'Correct a mistake before it is posted', clicks: [{ do: 'Until you click Submit the write-off is a draft: open it from the Draft tab to edit or delete it.' }] }], flows: ['stock-out'] },
  'inventory:entries': { steps: [{ title: 'Find entries not posted yet', clicks: [{ do: 'Open the Draft tab.', see: 'Entries that were saved but not submitted. Stock changes only on Submit.' }] }], flows: ['stock-out'] },
  'settings:users': { steps: [
    { title: 'Let someone sign in with a username', clicks: [{ do: 'On Add user type a Username, an email or both. A storekeeper without an email can sign in with the username.' }] },
    { title: 'Give single screens', clicks: [{ do: 'Under Role permissions open an area and tick only the screens the role needs.', see: 'The role sees those screens and nothing else in that area.' }] },
    { title: 'Forgotten password', clicks: [{ do: 'Click Reset a password, choose the person and set a temporary one.' }] },
  ], flows: ['new-user'] },
  'sales:price-lists': { steps: [
    { title: 'Give a customer or a group a price with dates', clicks: [
      { do: 'Click New customer price, choose the customer or the group, the item, the unit and the price, then Valid from and Valid to. Click Save.', see: 'Their sales lines use it between those dates.' },
      { do: 'Click Import from Excel to load many at once.' },
    ] },
  ], flows: ['customer-price'] },
  'settings:email': { steps: [
    { title: 'Write your own message for each document', clicks: [
      { do: 'Under Message templates choose the kind of document, such as Quotation or Invoice.' },
      { do: 'Change the subject and the message. The buttons above the message make words bold, add a list or a link. Click a field under Add a field to put it where the cursor is; it is filled in from the document.', see: 'The preview shows it with sample values.' },
      { do: 'Click Save template. Back to standard brings the first wording back.' },
    ] },
  ] },
  'sales:returns': { steps: [
    { title: 'When returns are approved first', clicks: [
      { do: 'If Workflow Studio asks for it, Save keeps a return request (SRR) and sends it for approval.', see: 'No stock moves and no credit note is made yet.' },
      { do: 'Once approved, open the request and click Post return and credit note.', see: 'The goods are back in stock and the credit note is issued.' },
    ] },
  ] },
  'sales:invoices': { steps: [
    { title: 'Correct an invoice after posting', clicks: [
      { do: 'Owner and Finance: open it, click Edit, type the reason and click Open to edit. Change it and Save.', see: 'The number and date stay; the old posting is replaced.' },
    ] },
  ], flows: ['amend-delete'] },
  'reports:builder': { steps: [
    { title: 'Build it step by step', clicks: [
      { do: 'A new report starts on a first page: type its name, choose the kind (List, Summary, Matrix or Month wise) and what it is about, then click Continue to the steps.' },
      { do: 'In Step 1 pick the columns: click one under Available columns and add it to Display columns. Double-click moves it across too.' },
      { do: 'In the next steps set the dates and filters, choose a column to group by, choose what to total, and pick a chart. Skip any step you do not need.' },
      { do: 'Click Run report.', see: 'The steps slide away and the report takes the whole page. Click the Steps arrow at the side to bring them back.' },
      { do: 'On any screen, a round arrow on the edge of a side panel or a list\'s filter bar slides it away, so the page takes the whole width.', see: 'The small tab left there brings it back, with your filters as they were.' },
      { do: 'To drag fields into boxes instead, choose Drag and drop under Builder layout.', see: 'Your choice is remembered.' },
    ] },
  ] },
  'settings:deleted': { steps: [], flows: ['amend-delete'] },
}

const M = (purpose: string, where: string, clicks: ScreenHelp['steps'][number]['clicks'], o: Partial<ScreenHelp> = {}): ScreenHelp => ({
  purpose, steps: [
    { title: 'Add one', clicks },
    { title: 'Change or stop using one', clicks: [
      { do: 'Rename changes it everywhere it is used. Switch off takes it out of the dropdowns and keeps old records as they are.' },
      { do: 'Delete is only for one that nothing uses.', see: 'Used by says how many records have it.' },
    ] },
    { title: 'Add one while filling in a form', clicks: [{ do: `On ${where}, choose + New in the dropdown.`, see: 'It opens full screen. Save or Back returns to your form with nothing you typed lost, and a new one saved is chosen for you.' }] },
  ], ...o })

/** Masters that exist only with the server (masters.ts SERVER_MASTERS). */
export const SERVER_MASTER_HELP: Record<string, ScreenHelp> = {
  'finance:cost-centre-master': M('Each department and project has one, made with it, and you can add your own. Set one on items, customers, suppliers, bank accounts and journal lines to see income and expense by cost centre.', 'a journal, an item or a customer', [{ do: 'Click New cost centre, type the name and a short code, and click Add.' }]),
  'finance:bank-accounts': { purpose: 'Your bank accounts with IBAN, SWIFT, account number and currency. Receipts, payments and cheques pick from these.', steps: [
    { title: 'Add a bank account', clicks: [
      { do: 'Click New bank account. Type the bank, account number, IBAN, SWIFT and currency, and save.', see: 'A ledger account is made for it in the chart of accounts, or it uses one you already have. An opening balance can be posted at the same time.' },
    ] },
    { title: 'Check the balance', clicks: [{ do: 'Balance (AED) is the book balance. Reconcile it with the bank under Finance › Bank & Cash.' }] },
  ] },
  'inventory:item-lists': M('Brands, divisions, item departments and item types. Reports such as Brand Wise sales group by them.', 'an item', [{ do: 'Click New brand (or New division, New item department, New item type), type the name and click Add.', see: 'Brand is optional on an item; items with none show as "No brand" in the reports.' }]),
  'crm:customer-types': M('How customers are classed, such as Trade, Project, Retail or Export. Reports can group by it.', 'a customer', [{ do: 'Click New customer type, type the name and click Add.' }]),
  'crm:titles': M('Mr, Mrs, Ms, Dr, Eng and the rest, picked for a person who is a customer or supplier and for a contact person.', 'a customer or supplier', [{ do: 'Click New title, type it and click Add.' }]),
  'crm:places': M('Countries, and the cities under each, picked on customers and suppliers.', 'a customer or supplier', [{ do: 'Click New country and give its name and two-letter code, or New city and the country it belongs to.' }]),
  'procurement:landed-charge-types': { purpose: 'The charges added to the cost of goods received: freight, customs duty, insurance, clearing. Each is billed by its supplier, or owed on an account of its own, and may carry VAT.', steps: [
    { title: 'Add or change a charge type', clicks: [
      { do: 'Click New charge type, or click a row to change it.' },
      { do: 'Choose Owed on: the supplier\'s bill, or an account such as Customs duty payable. Say if it usually has VAT and save.', see: 'It is offered on the goods receipt and on Landed Costs.' },
    ] },
  ], flows: ['landed-cost'] },
  'settings:lists': { purpose: 'Lists you make yourself, such as Warranty, Season or Sales region, shown as a dropdown on items, customers or suppliers.', steps: [
    { title: 'Make a list', clicks: [
      { do: 'Click New list, name it and tick where it shows: Items, Customers or Suppliers. Click Make the list.' },
      { do: 'Open the list and add its values.', see: 'The dropdown is on the form at once, with + New to add values there.' },
    ] },
  ] },
}

export const DEC22_TERMS: Term[] = [
  { term: 'Submit', meaning: 'The button that moves a draft on: to an approver if Workflow Studio asks for one, otherwise straight to posted.' },
  { term: 'Draft number (DRF)', meaning: 'The temporary number of a saved draft. The document gets its own number, such as INV or GRN, when it is posted.' },
  { term: 'Edit after posting', meaning: 'Correct a posted document with a reason. It keeps its number and date; the old posting is replaced by the new one.' },
  { term: 'Workflow Studio', meaning: 'The screen where the Owner decides which steps are used, what needs approval and by whom.' },
  { term: 'Canvas', meaning: 'The chart view in Workflow Studio. It shows and changes the same approval rules as the Simple view.' },
  { term: 'View progress', meaning: 'The link on a document that shows what is done, who it waits for and what comes next.' },
  { term: 'Delegate', meaning: 'The person who decides approvals for someone who is away.' },
  { term: 'Part approved', meaning: 'A stock request where the other branch agreed to send less than was asked, with the reason.' },
  { term: 'Landed cost', meaning: 'The full cost of goods once freight, duty and clearing are added to the supplier\'s price.' },
  { term: 'Return request (SRR)', meaning: 'A customer or supplier return that waits for approval before stock moves and the credit or debit note is made.' },
]
