# 12. Test cases

**To be written and run in each phase. None has been run yet.** Tests use test companies only, never live financial data. They extend `server/tests/process.test.ts` and `e2e-server/zzzzzz-process-setup.spec.ts`.

## Test setting

One company, branches Dubai (main), Abu Dhabi and Sharjah. Users: Owner, Finance, Purchasing, Sales, Storekeeper, Branch Manager for Abu Dhabi, HR, and a view-only user. A second company checks separation. Items include stock, service, serial-tracked and non-stock. Currencies AED and USD.

## Nothing changes unless asked

| ID | Test | Expected |
|---|---|---|
| N1 | Nothing published: run the full sales, purchase and transfer flows | Same results and buttons as UAT |
| N2 | An old rule and a pending approval exist before the update | Same approvers, level and outcome afterwards |
| N3 | Every rule shape in version 1, 500 generated cases | Old and new engines agree |
| N4 | Apply each migration, undo it, apply it again | No error, no lost data |

## Conditions

| ID | Test | Expected |
|---|---|---|
| C1 | "From 20,000" with 19,999.99, 20,000.00 and 20,000.01 | No, yes, yes |
| C2 | Discount above 10% or margin below 12% | Either is enough |
| C3 | Nested: (A or B) and not C, all eight combinations | Correct each time |
| C4 | Margin not known, on a service line | "Below" does not match; "is empty" does |
| C5 | Two rules match | The upper one runs |
| C6 | USD order and an AED limit | Compared in company currency at the document rate |
| C7 | Unknown field or script text in a definition | Refused |

## Approval

| ID | Test | Expected |
|---|---|---|
| A1 | Purchase order AED 24,500: branch manager, then Finance | Two steps, then Confirm appears |
| A2 | Requester opens their own task | No approve button; direct call refused |
| A3 | Requester is the approver's delegate | Still refused |
| A4 | Any, all, at least 2 of 3 | Completes at the right moment |
| A5 | Same person on two levels, option on and off | Asks someone else, or counts once |
| A6 | Send back without a reason, then with one | Refused, then accepted |
| A7 | Edit after approval | Approval cancelled and stays cancelled (closes G2) |
| A8 | Two approvers press at the same time | One wins; the other is told |
| A9 | Approver is inactive, no one else | Owners are asked |
| A10 | Abu Dhabi manager and a Dubai order | Not visible, call refused |
| A11 | No decision after 4 hours | Escalated once, recorded, emailed |
| A12 | Withdraw while waiting, and after approval | Works; refused |

## Finance and stock

| ID | Test | Expected |
|---|---|---|
| F1 | For each of the twelve documents: submit, approve, post | Posted once, balanced, right stock |
| F2 | For each: direct call without approval | Refused, nothing posted |
| F3 | Screen sends amount 1, lines total 60,000 | The rule sees 60,000 |
| F4 | Payload changed after approval | Approval starts again |
| F5 | Month closed while waiting | Posting refused with a clear message |
| F6 | Stock sold while a delivery waits | Posting refused as normal |
| F7 | Post pressed twice, and a lost connection | One posting |
| F8 | Partial receipt and partial payment | Rule uses this document's amount |
| F9 | Recurring journal that needs approval | Waits once, no repeat |

## Whole flows

| ID | Flow |
|---|---|
| E1 | Enquiry, quotation with 15% discount, approval, order over the credit limit, approval, delivery, invoice, receipt |
| E2 | Purchase request, order, two approvals, partial receipt, bill, payment approval, payment |
| E3 | Branch request, transfer, approval, dispatch, receive |
| E4 | Stock write-off, sent back, corrected, approved, posted |
| E5 | Journal rejected; no entry exists |

Each is run from first step to last, as every role involved, with a screenshot of each stage.

## Canvas and lifecycle (Phase 2)

| ID | Test | Expected |
|---|---|---|
| V1 | Build in simple view, open in canvas, return | Identical definition |
| V2 | Complex flow opened in simple view | Explains why, changes nothing |
| V3 | 20 actions, undo all, redo all | Exact match |
| V4 | Each publishing check in document 4 | Refused, pointing to the step |
| V5 | Publish while documents are waiting | They finish on the old version |
| V6 | Simulate | No new row outside logs |
| V7 | Keyboard only, and a screen reader | Can build and publish a two-level flow |
| V8 | 375 px phone: approve, send back | Works without sideways scrolling |

## Document orders (Phase 2, step 2A)

| ID | Test | Expected |
|---|---|---|
| O1 | Company with nothing chosen | Same buttons, refusals and postings as today |
| O2 | Two companies with different orders | Each sees only its own next step |
| O3 | Branch set differently from its company | The branch's documents follow the branch |
| O4 | Setting changed while orders are open | They finish in the order they started |
| O5 | Every order offered: full, partial, service, non-stock, return and credit note | Stock equals the ledger's inventory account; Goods in Transit and Goods Received Not Invoiced clear to zero |
| O6 | Invoice before delivery, then too little stock | Invoice stays, goods stay owed, no cost posted |
| O7 | A step out of turn sent straight to the server | Refused with the step to do first |
| O8 | Payment before delivery, part paid | Delivery refused, with the amount still to pay |

## Safety

| ID | Test | Expected |
|---|---|---|
| S1 | Second company reads or decides anything | Not found, for every new table and call |
| S2 | Each role against each new call | Matches the rights table |
| S3 | Margin hidden for a role | Absent from screen, API and email |
| S4 | Outside call to a private address or a redirect | Refused |
| S5 | Server stopped during a job | Job runs again; database action happens once |
| S6 | Bulk approval including a payment | Payment refused |
