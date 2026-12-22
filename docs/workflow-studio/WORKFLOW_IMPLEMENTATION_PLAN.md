# 11. Implementation plan

Work happens on feature branches from `production/foundation`. **Nothing is merged or put on UAT without your approval, each time.** Each step ends with test results, screenshots and a checked list of the areas it touches.

## Phase 1: approvals everywhere they matter

| Step | You get | Size |
|---|---|---|
| **1A. Stronger engine** | OR and grouped conditions; customer, supplier, warehouse and terms facts; managers, department heads and groups as approvers; at least N; withdraw and reassign; defects G1, G2 and G9 closed (G6 is left: PROfix has no company time zone setting, so the whole app uses Asia/Dubai); approval emails sent | Large: about 3 migrations, engine, 1 screen |
| **1B. Finance and stock** | Approval before posting on the twelve draft-and-submit documents | Large: 12 posting routes |
| **1C. One studio, one inbox** | Process Setup becomes Workflow Studio (simple view); My Tasks shows every approval; status line on documents | Medium: 3 screens |

**Done when:** a company with nothing published shows no difference in the impacted tests; every document in 1B refuses a direct post without approval; every role has been tested with screenshots.

## Phase 2: the visual studio

**Step 2A. Document orders by company and branch** comes first, because the canvas has to show them. It adds the setting, invoice before delivery from an order, bill before goods receipt for local suppliers, and payment before delivery. The full list is in document 4. Size: large, since each order must be tested through stock, ledger, returns and partial quantities.

Then: Canvas; templates; parallel branches; reminders, working hours and holidays; whole-flow simulation; live path; compare, schedule, export and import; bulk approval; three-way match and budget conditions. Size: large.

## Phase 3: whole processes

Automatic actions; triggers; tasks; claims, leave, payroll, purchase requests and the rest on the engine; master data approval; outside systems; analytics. Size: largest. Each module is its own step.

## Phase 4: assistance and reuse

AI drafts and suggestions, never publishing or approving; the engine separated so another product, such as Superfix, can use it. Size: medium.

## About time

No dates are given because none can be backed up yet. What sets the pace is test runs, your review of each step, and decisions, more than writing code. Step 1A will give the first real measure, and the plan will be updated from it.

## Risks

| Risk | Chance | Harm | Answer |
|---|---|---|---|
| Existing approvals behave differently | Medium | High | Old definitions are read, not rewritten; the same cases run through old and new code and must agree |
| Approval is bypassed by another route | Medium | High | Gate in the posting routes; list every caller first; direct-call tests |
| Recurring documents get stuck | Medium | Medium | They wait as drafts and appear in My Tasks |
| Staff find it slow | Medium | Medium | Nothing is on until published; amount limits in every template |
| The canvas is too complex | Medium | Medium | Simple view opens first; canvas optional |
| Other threads change the same files | High | Medium | Small steps, frequent updates from `production/foundation`, one combined regression later |
| Emails fail or repeat | Low | Low | Retry, visible failure list, approval never depends on email |
| Slow with many approvals | Low | Medium | Measure in 1A against the targets |
| Scope grows | High | Medium | Each phase needs your approval |

## Decisions

| # | Question | Recommendation |
|---|---|---|
| 1 | Start step 1A? | Yes |
| 2 | Remove the older Settings › Workflows screen (Enterprise edition)? | Yes, in 1C, after checking whether anyone has saved workflows there |
| 3 | After approval, does a person press Post, or does it post by itself? | A person, as with orders today |
| 4 | May the Owner approve their own documents? | Keep as today, with a switch per workflow |
| 5 | Keep the small "React Flow" credit on the canvas? | Yes; removing it needs a paid plan |
| 6 | Which document orders should companies be able to choose? | All those listed in document 4, with today's order as the standard |

Only decision 1 is needed now.

## Going back

Each step can be switched off by retiring the published workflow. Releasing the previous code also works, because new columns are ignored. Undo scripts exist for every migration.
