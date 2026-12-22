# 4. Functional requirements

Everything here is **proposed** unless marked Exists. "P1" to "P4" are the phases in [the plan](WORKFLOW_IMPLEMENTATION_PLAN.md).

## People

| Who | Uses |
|---|---|
| Staff who raise documents | The document's own screen: Save, Submit, and a status line |
| Approvers | My Tasks, the document, phone or computer |
| Administrator | Workflow Studio, simple view |
| Implementation partner | Workflow Studio, canvas view, export and import |
| Auditor | History and reports, read only |

## Requirements

| ID | Requirement | Phase |
|---|---|---|
| F1 | A company with nothing published behaves exactly as today | P1 |
| F2 | Existing Process Setup rules, drafts, history and pending approvals carry over with no re-entry | P1 |
| F3 | One definition behind the simple and canvas views | P2 (step 1A extends the existing rule list; the node graph comes with the canvas) |
| F4 | Conditions in groups: all of, any of, nested up to 3 deep. Operators: is, is not, is one of, at least, below, between, is empty | P1 |
| F5 | Rules run top to bottom; first match wins; an "otherwise" result is always stated | P1 |
| F6 | A missing value never matches a comparison. It can be tested only with "is empty". The test panel shows it as "not known" | P1 |
| F7 | Approvers: user, role (Exists); reporting manager, branch manager, department head, approver group | P1 |
| F8 | Finance manager, managing director and owner are roles, not special cases | P1 |
| F9 | Level needs any one, all (Exists), or at least N | P1 |
| F10 | Skip or keep a level when its approver is the requester or has already approved. Default: ask someone else | P1 |
| F11 | No approver found: fall back to the Owners (Exists), and warn before publishing | P1 |
| F12 | Send back, reject (Exists); withdraw by the requester; resubmit; cancel | P1 |
| F13 | A material change after approval needs a fresh approval. Every edit that bumps the document version counts as material at first; a list of harmless fields may be allowed later | P1 |
| F14 | Emails are really sent, with retry and a visible failure list | P1 |
| F15 | My Tasks: to approve, sent by me, returned, overdue, delegated, done | P1 |
| F16 | My Tasks also lists items that keep their own approval (claims, leave, purchase requests), opening their own screens | P1 |
| F17 | Finance and stock documents can need approval before posting | P1 |
| F18 | Drag-and-drop canvas with undo, redo, copy, auto layout, minimap, full screen, keyboard use | P2 |
| F19 | Parallel branches and join | P2 |
| F20 | Reminders before the deadline, escalation after, working hours and holidays per branch | P2 |
| F21 | Templates gallery | P2 |
| F22 | Simulator: a saved document or typed values; shows the path and the people; writes nothing | P1 for approvals (Exists), P2 for whole flows |
| F23 | Live path on each document: done, waiting, not reached | P2 |
| F24 | Compare versions, scheduled activation, export and import | P2 |
| F25 | Bulk approval, only for types an administrator marks low risk; never payments, journals or payroll | P2 |
| F26 | Human tasks and document checks inside a process | P3 |
| F27 | Automatic actions from a fixed list, for example "create the draft purchase order" | P3 |
| F28 | Triggers on events and dates | P3 |
| F29 | Calls to outside systems, only to addresses on an administrator's list | P3 |
| F30 | Analytics: time per step, bottlenecks, returns, overdue, with a link to each document | P3 |
| F31 | AI drafts a workflow from a sentence. It can never publish or approve | P4 |
| F32 | Each company chooses its document orders from the tested list below; a branch may differ from its company | P2, step 2A |
| F33 | Only the next document that the chosen order allows is offered, and the server refuses any other | P2, step 2A |
| F34 | A document keeps the order it started with when the setting changes | P2, step 2A |

## Document orders

Asked for on 22 December 2026: the order of documents must be changeable, and different companies will have different policies. The orders are a fixed list, not free dragging, because the order decides when stock moves and what is posted. **Exists** was read in the code and not run again for this section.

| Order | Today | Stock and accounts |
|---|---|---|
| **Sales** | | |
| Order, delivery note, invoice (standard) | Exists. The invoice covers only what was delivered | Stock and cost move on delivery; income on invoice |
| Order, then delivery note and invoice together | Exists as a button; making it the rule is new | Both in one step; short stock refuses both |
| Order, invoice, delivery note | **New.** Refused today for stock items | Income on invoice; stock stays reserved, and stock and cost move on delivery |
| Invoice without an order, goods with it or later | Exists | Income on invoice; stock and cost on delivery |
| Delivery note without an order, invoice later | Exists. An order is recorded behind it | As the standard order |
| Payment before delivery | **New.** Receipts in advance exist, but nothing holds the delivery | Money sits in Advances from Customers until the invoice |
| **Purchase** | | |
| Order, goods receipt, bill (standard) | Exists. The bill covers only what was received | Stock and Goods Received Not Invoiced on receipt; supplier owed on bill |
| Order, bill, goods receipt | Exists for overseas suppliers only; local suppliers are **new** | Bill to Goods in Transit; receipt moves it to stock |
| Goods receipt without an order, bill later | Exists | As the standard order |
| Bill without an order | Exists. The bill brings the goods in | Stock and supplier in one entry |

Rules:

- The setting lives in Process Setup's existing company, branch and department versions; no second settings screen. Department is not offered for document orders.
- One order is the standard, and others can also be allowed. A company that chooses nothing works exactly as today.
- An order can be closed to everyone, for example "no invoice without an order". Making the sales order mandatory already does this.
- Quantities never pass what was ordered, delivered or invoiced, whichever comes first in the chosen order.
- Returns, credit notes, partial quantities, services and non-stock items must work in every order offered.
- To confirm with the accountant before building: income on an invoice raised before delivery is posted at once, as direct invoices do today. Holding it back until delivery would be a further option.

## Checks before publishing

Publishing is refused for: no start or end, a step nothing leads to, a step that leads nowhere, a parallel branch that never joins, a loop without a person in it, a condition with a missing value, a role with no active user and no fallback, an unknown field, an action the module does not offer.

Publishing warns for: a rule that can never match because an earlier one catches it, gaps or overlaps between amount ranges, a single person covering every level, no deadline.

## Not included

No code or formulas typed by users. No way to skip a posting check. No new business modules. No editing of a running process.

## Worked examples

1. **Purchase order by amount.** Up to AED 5,000 none; to 20,000 the branch manager; above, branch manager then Finance, escalating to the Owner after 4 hours.
2. **Quotation discount.** Discount above 10% *or* margin below 12%: sales manager. Margin below 5%: also the Owner.
3. **New supplier.** Supplier has no posted bill *and* the order is above AED 2,000: purchase manager and Finance, both.
4. **Supplier payment.** Always the finance manager; above AED 50,000 also the Owner. The person who entered it can never approve it.
