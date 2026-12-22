# 9. Module-wise workflow mapping

**Today** is what the code does at `fa75a06`. **Phase** is when the document joins the studio. "None found" means no approval was seen in the code read; it is not proof that none exists.

## Sales and CRM

| Document | Today | Gate | Main facts | Phase |
|---|---|---|---|---|
| Quotation | Engine, at convert | Convert to order | Amount, discount, margin, customer | Live, extended P1 |
| Quotation, sending | None found | Before sending to the customer | Same | P2 |
| Sales order | Engine, at confirm, with credit limit | Confirm | Amount, discount, margin, credit, outstanding, terms | Live, extended P1 |
| Delivery | None found | Post | Quantity, customer overdue | P1 |
| Tax invoice | None found | Post | Amount, discount, no order | P1 |
| Credit note | None found on direct ones | Post | Amount, reason | P1 |
| Sales return | Engine | Post | Amount, warranty | Live |
| Receipt | None found | Post | Amount, write-off | P1 |
| Estimate | Own rule: under minimum margin, Owner only | Accept | Margin | P3 |
| Credit release | Own route in `sales.ts` | Release | Overdue, limit | P3 |

## Procurement

| Document | Today | Gate | Main facts | Phase |
|---|---|---|---|---|
| Purchase request | Own approve and reject | Approve | Amount, department | Inbox P1, engine P3 |
| Purchase order | Engine, at confirm | Confirm | Amount, supplier, new supplier, category | Live, extended P1 |
| Goods receipt | None found | Post | Over or short quantity | P1 |
| Supplier bill | None found | Post | Amount, difference from order and receipt (three-way match) | P1 amount, P2 match |
| Purchase return | Engine for the request | Post | Amount | Live |
| Supplier payment | None found | Post | Amount, supplier, bank change | P1 |
| Landed cost | None found | Post | Amount, share of goods value | P1 |

## Stock

| Document | Today | Gate | Main facts | Phase |
|---|---|---|---|---|
| Transfer | Engine, at dispatch | Dispatch | Value, branches | Live |
| Branch transfer request | Own approval by the sending branch, may be partial | Approve | Quantity | Inbox P1, engine P3 |
| Stock entry (adjustment, write-off) | None found | Post | Value, reason, warehouse | P1 |

## Finance

| Document | Today | Gate | Main facts | Phase |
|---|---|---|---|---|
| Journal | None found | Post | Amount, accounts, back-dated | P1 |
| Post-dated cheque | None found | Post | Amount, due date | P1 |
| Expense claim | Finance approves, which posts the journal | Approve | Amount, person | Inbox P1, engine P3 |
| Month reopen | Not reviewed | Reopen | Month | P3 |
| Budget | Yearly budgets exist (`063_budgets.sql`) | As a condition: over budget | Account, cost centre | P2 |

## HR and other

| Document | Today | Gate | Phase |
|---|---|---|---|
| Leave | Own approval, changes the balance | Approve | Inbox P1, engine P3 |
| Payroll | Own approval, posts salaries | Approve | Inbox P1, engine P3 |
| Timesheet | Own submit and approve | Approve | P3 |
| Commission | Own approval | Approve | P3 |
| Quality report | Own decision | Decide | P3 |
| Customer, supplier, item, price list | None found | Activate or change | P3 |
| Production order | Not reviewed in depth | Release | P3 |

## How documents with their own approval move over

Their current buttons, checks and results stay. In Phase 3 the module registers its existing approve code as the action the engine calls at the end. With nothing published, the present rule applies unchanged. Each move is tested against the old behaviour first.

## Whole processes (Phase 3)

```mermaid
flowchart LR
  PR[Purchase request] --> A1{Approve} --> PO[Draft order made] --> A2{Approve} --> GR[Goods received] --> SB[Supplier bill] --> M{Matches?}
  M -- yes --> PAY[Payment request] --> A3{Approve} --> P[Payment]
  M -- no --> Q[Task for purchasing] --> SB
```

Automatic actions create **drafts**. A person still submits, unless the company turns on automatic posting for that document type.
