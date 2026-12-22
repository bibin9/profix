# 10. Security and controls

## Controls that already exist and stay

Company row security, branch limits, module and screen rights, append-only decisions, fixed published versions, reasons for reject and send back, no approving your own document (except the Owner), row locks and version checks on decisions, and database rules that block changes to posted entries.

**Workflow can only add a control. It can never remove one.** An approved document still passes every normal posting check.

## Threats and answers

| Threat | Answer | Phase |
|---|---|---|
| Calling the posting address directly to avoid approval | The gate sits in the posting route, not in the screen or the draft route | P1 |
| Changing the amount after approval | Approval is tied to the version, and for drafts to a fingerprint of the content | P1 |
| Sending a false amount so a rule does not match | Facts are computed on the server. The draft's display amount is never used | P1 |
| Splitting an order to stay under a limit | Test: same supplier, same day, total of orders. Offered as a warning, not a block | P2 |
| Approving your own document through a delegate | The requester is excluded after delegation is applied | P1 |
| One person approving every level | Option per workflow; on by default for payments and journals | P1 |
| The administrator writes a rule that suits them | Publishing is audited with the difference. Optional: publishing a finance workflow needs a second person | P1 audit, P2 second person |
| Two people approve at once | Row lock, one winner | Exists |
| A user leaves with approvals waiting | Warning on deactivation, and reassign | P1 |
| Reading another company's or branch's documents | Row security, branch check on every read, tests for each new table | P1 |
| Seeing cost or margin in an approval | Fields hidden by the viewer's rights, also in emails | P1 |
| Script in a name or note | Text only; no HTML in definitions or emails | P1 |
| A workflow calling an internal address | Address list set by an administrator, HTTPS only, private ranges refused after name lookup, no redirects, time and size limits | P3 |
| A huge or endless flow | Limits: 100 steps, 3 condition levels, 1,000 moves per run; loops must contain a person | P1 |
| AI making a change | It can only create a draft, with no publish or approve right | P4 |

## Accounting rules the engine must respect

1. Only module code writes stock and ledger entries.
2. An action and its completion are recorded in one transaction. If posting fails, the step has failed and the document is unposted.
3. A retry uses the same key, so a posting cannot happen twice.
4. If the month closes while a document waits, posting is refused as normal, and the person is told.
5. Rejecting never reverses a posted entry. Corrections use the existing reversal documents.
6. Payroll, payments and journals are never in bulk approval.

## Segregation of duties

Default pairs that one person may not do on one document: enter and approve; create a supplier and approve its first payment; approve a purchase order and approve its payment (warning only, since small companies often need this).

**The Owner exception** stays because one-owner companies would otherwise stop. A company can turn it off per workflow, provided another approver exists. Each use is marked in the history.

## Audit

Recorded with user, role, time and address: publish, retire, reassign, delegate, withdraw, each decision, automatic action, failure and retry. The history says in words why a rule matched and which version was used.

Definitions, messages and test results must not hold passwords. Outside connections refer to a stored secret by name.

## Before each phase goes live

Row security test per new table; direct-call test per gated route; every role against every new call; review of the change by a second pair of eyes; dependency licence check.
