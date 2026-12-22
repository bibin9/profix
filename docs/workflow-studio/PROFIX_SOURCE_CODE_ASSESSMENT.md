# 1. Source code assessment

Read at `fa75a06` on `production/foundation`. Findings come from reading code, not from running it, unless stated.

## Architecture in use

| Layer | Finding | Where |
|---|---|---|
| Screens | React 19, Vite, TypeScript, Recharts, lucide icons; own components and CSS; no diagram library | `package.json`, `src/components/ui` |
| Server | One Fastify 5 process, Zod validation, routes per module | `server/src/app.ts`, `server/src/routes/` |
| Database | PostgreSQL through `pg`, plain SQL, numbered migrations, exact decimals | `server/src/db.ts`, `server/migrations/`, `server/src/money.ts` |
| Tenancy | Every row carries `company_id`; row-level security with the policy `company_scope`; the app connects as `profix_app`, which does not own the tables | `db.ts` `createPool`/`withCompany`, `003_row_security.sql` |
| Rights | Module or screen level; actions view, create, post, export; branch limits per user | `server/src/access.ts` (`can`, `canBranch`, `SCREEN_PATHS`) |
| Repeat protection | `Idempotency-Key` header, answers replayed from `save_once` | `server/src/once.ts` |
| Audit | `audit()` writes before and after values, user, role and IP in the same transaction | `server/src/audit.ts` |
| Hosting | Railway: build, `release` step for migrations, one start command, health check | `railway.json` |
| Tests | 152 entries in `server/tests`, 193 in `e2e-server`; 20 server and 9 browser tests for Process Setup | `process.test.ts`, `zzzzzz-process-setup.spec.ts` |

## The approval engine that already exists

`server/src/process/model.ts`, `server/src/process/engine.ts`, `server/src/routes/process.ts`, migration `076_process_setup.sql`.

| Capability | Exists | Detail |
|---|---|---|
| Versioned definitions | Yes | `process_template`, `process_version`: draft, published, retired. A trigger refuses changes to a published version |
| Scope inheritance | Yes | Company, then branch, then department (`effective`) |
| Version pinning | Yes | `pin` stores `process_snapshot_id` on the document; later changes do not move it |
| Conditions | Partly | Amount, line discount, margin, credit limit, item category, branch, services, cash sale, warranty. All joined by AND (`CondZ`, `matches`) |
| Approver levels | Yes | Up to 5, each "any" or "all", by role or named user (`LevelZ`) |
| Escalation | Yes | Once per level, by hours; checked every 5 minutes (`index.ts`) and when the inbox is read |
| Delegation | Yes | Date range, no overlaps (`approval_delegate`) |
| Reject, send back | Yes | Reason required by code and by a table check |
| Edit after sending | Yes | The request is tied to `doc_version`; edits call `cancelPending` |
| Self-approval | Refused | Except for the Owner role (`approvers`) |
| No approver left | Yes | Falls back to the Owners |
| Test panel | Yes | `POST /process/simulate`; writes nothing to documents |
| Inbox | Yes | `inbox`: mine, sent, all; newest 300 |
| Notifications | In the app | `notification`; email rows wait in `notification_outbox` |

Six documents are covered, each at one fixed action (`GATES`): quotation convert, sales order confirm, purchase order confirm, transfer dispatch, sales return post, purchase return post.

**Approval does not perform the action.** After the last approval the document is free to go, and a person with the right presses the button. `decide` only records the outcome.

A company that has published nothing is "plain": the engine returns at once and changes nothing. **This guarantee must be kept.**

## Approvals outside the engine

Each has its own code, with no levels, conditions, delegation or escalation.

| Document | Where | Rule today |
|---|---|---|
| Purchase request | `procurement.ts` approve/reject | Anyone with procurement create; not the requester, except the Owner |
| Branch transfer request | `inventory.ts` `/transfers/:id/approve` | Sending branch; can approve less, with a reason |
| Expense claim | `claims.ts` | Finance post; **approval also posts the journal** |
| Leave | `hr.ts` | HR create; not your own, except the Owner; changes the leave balance |
| Payroll | `hr.ts` `/payroll/:id/approve` | Posts salaries |
| Timesheet muster | `hrtime.ts` | Submit, approve, reopen |
| Estimate | `estimates.ts` | Under the minimum margin only the Owner |
| Commission | `commissions.ts` | `/commissions/approve` |
| Quality report | `quality.ts` | `/quality/ncrs/:id/decide` |

Expense claims, leave and payroll matter most for design: approving them has side effects. The engine must call their existing code, not replace it.

## Save, then Submit

`posting_draft` (`153_posting_drafts.sql`, `routes/postingDrafts.ts`) holds drafts for twelve documents: invoice, delivery, credit note, receipt, goods receipt, supplier bill, purchase return, supplier payment, journal, post-dated cheque, stock entry, landed cost. Submit replays the saved request through the document's normal posting route, as the submitting user.

This is the best place to add approvals for finance and stock. Two cautions:

1. **The posting routes also accept direct calls.** A gate only on `/posting-drafts/:id/submit` could be bypassed, so the check belongs in the posting routes.
2. **`posting_draft.amount` is a label sent by the browser.** Rules must never read it. Amounts must be worked out on the server.

## Gaps and defects found

| # | Finding | Evidence | Effect |
|---|---|---|---|
| G1 | Queued emails are never sent | Only `engine.ts` inserts into `notification_outbox`; nothing reads it to send. `/notifications/outbox` returns `mailService: false`, though `mail.ts` can now send | Approvers get no email |
| G2 | Cancelling a stale request is undone | `decide` sets `cancelled`, then throws; `run` in `db.ts` rolls back on any error. Escalations found in the same call are also undone | The request stays pending. Edits normally cancel first, so this should be rare. Not reproduced |
| G3 | No reporting manager | No such column on `app_user` or `employee` in the migrations | "Approve by manager" is impossible today |
| G4 | No branch manager or department head link | A Branch Manager *role* exists (`069_more_roles.sql`); departments are text | Approver by position needs new fields |
| G5 | Conditions cannot use OR or look at customer, supplier, warehouse, currency or payment terms | `CondZ` | Your example "new supplier" cannot be expressed |
| G6 | Delegation dates use a fixed Asia/Dubai time zone | `delegations` in `engine.ts` | Wrong by hours for companies elsewhere |
| G7 | Two approval setup screens | `src/pages/ProcessSetup.tsx`, and `WorkflowsPage` in `src/pages/Customize.tsx` (Enterprise edition). No server code for the latter was found | Breaks the no-duplicates rule |
| G9 | One person who holds two approver roles, or is named twice, can approve more than one level | `decide` checks for a repeat only within a level | Two levels may give one pair of eyes |
| G8 | No general background job runner | The only server timer is the 5-minute escalation check | Automations need one |

## Reuse, extend, replace, build

- **Reuse:** row security, audit, idempotency, rights, posting routes, `sendMail`, snapshots.
- **Extend:** `model.ts`, `engine.ts`, `approval_request`, the inbox, the test panel, Process Setup.
- **Replace, with approval:** the older Workflows screen.
- **Build:** the canvas, templates, position-based approvers, job runner, automatic actions, analytics.

## Found while building step 1A (22 December 2026)

| Finding | State |
| --- | --- |
| Later migrations had left Process Setup out of the list a factory reset keeps, so a reset would have wiped it | Fixed in migration 170, covered by `factory-reset.test.ts` |
| A user without an email address (username sign-in) on a rule with email notifications would have made sending for approval fail | Fixed in `engine.ts`, covered by `workflow-approvers.test.ts` |
| Pressing the Approvals tab already open left the list on "Loading…" | Fixed in `ProcessApprovals.tsx` |
| G6 needs a company time zone setting, which PROfix does not have anywhere | Open, affects the whole app |
