# 5. Technical architecture

**Proposed.** One engine inside the existing server, using the same database transactions as the documents.

```mermaid
flowchart LR
  subgraph Screens
    S[Workflow Studio<br/>simple view + canvas]
    T[My Tasks]
    D[Document screens]
  end
  subgraph Server[PROfix server]
    API[Workflow API]
    E[Engine<br/>server/src/process]
    R[Condition evaluator<br/>+ approver resolver]
    M[Module adapters<br/>sales, purchase, stock, finance, HR]
    J[Job runner]
  end
  DB[(PostgreSQL<br/>row security)]
  X[Email, allowed outside systems]
  S --> API
  T --> API
  D --> M
  API --> E
  M --> E
  E --> R
  E --> M
  E --> DB
  M --> DB
  J --> DB
  J --> E
  J --> X
```

## The definition

One JSON document, checked by Zod on the server, holding steps and the links between them. It extends the format in `process/model.ts`.

```json
{
  "schema": 2,
  "trigger": { "doc": "purchase_order", "action": "confirm" },
  "nodes": [
    { "key": "start", "type": "start" },
    { "key": "big", "type": "condition",
      "when": { "all": [ { "field": "amount", "op": "gte", "value": "20000.00" } ] } },
    { "key": "bm", "type": "approval", "need": "any",
      "approvers": [ { "kind": "branch_manager" } ],
      "deadlineHours": 4, "escalateTo": [ { "kind": "role", "id": "owner" } ] },
    { "key": "end", "type": "end" }
  ],
  "edges": [
    { "from": "start", "to": "big" },
    { "from": "big", "to": "bm", "on": "yes" },
    { "from": "big", "to": "end", "on": "no" },
    { "from": "bm", "to": "end", "on": "approved" }
  ],
  "layout": { "bm": { "x": 320, "y": 120 } }
}
```

- **Old setups are read, never rewritten.** A pure function turns a version 1 rule list into this form in memory. Stored versions and snapshots stay as they are, so running documents are untouched.
- **Two views, one definition.** The simple view opens any definition shaped as conditions followed by levels. A flow with parallel branches or automatic actions opens on the canvas, and the simple view says so. It never flattens or drops anything.
- **Layout is separate from meaning.** Moving a box does not change the content hash that pins documents.
- **Fields and actions come from a register in code.** Each module lists what its documents offer. An unknown field or action cannot be saved.

## Module adapter

```ts
interface WorkflowSubject {
  doc: DocType
  actions: readonly string[]                              // fixed list
  facts(tx: Tx, companyId: string, id: string): Promise<Facts>   // always computed on the server
  state(tx: Tx, companyId: string, id: string): Promise<{ version: number; open: boolean }>
  perform?(tx: Tx, as: Principal, action: string, id: string, key: string): Promise<void>  // phase 3; calls the module's own code
}
```

This generalises `docRows`, `factsOf` and `GATES`. The engine holds no module's rules and writes no stock or accounting table.

## Approval of an order

Behaviour for the six existing documents does not change: approval frees the document, and a person presses the button.

```mermaid
sequenceDiagram
  actor U as Buyer
  participant P as Purchase route
  participant E as Engine
  participant DB as PostgreSQL
  actor A as Approver
  U->>P: Submit order
  P->>E: gate(purchase_order, id)
  E->>DB: lock document, compute facts, pin version
  E->>DB: create run, approval, notice, email job (one transaction)
  E-->>U: Waiting for Branch Manager
  A->>E: Approve
  E->>DB: lock request, check version and rights, record step
  E->>DB: run complete, tell the buyer
  U->>P: Confirm
  P->>E: gate check again
  P->>DB: confirm order
```

## Finance and stock documents

They are not saved as documents until posting; they wait as a `posting_draft`.

1. Submit sends the draft to its posting route, as today.
2. The posting route works out the real amount, party and accounts from the payload, using the same code as posting.
3. It asks the engine. If approval is needed, it posts nothing and links the draft to an approval request, along with a fingerprint of the payload.
4. After approval, the submitter sees **Post**. The route computes the fingerprint again; if anything differs, approval starts over.
5. Every posting check runs then: open month, stock on hand, credit limit, balanced entry.

The check lives **in the posting route**, so a direct call meets the same gate. A call without a draft gets `approval_required`. Other callers need a deliberate decision each:

| Caller found | Behaviour today | Proposed |
|---|---|---|
| `routes/recurring.ts` | Posts recurring documents and journals through the normal routes; if refused, gives the date back | Save a posting draft waiting for approval and keep the date as used, so it is not retried forever |
| `routes/imports.ts`, `routes/opening.ts` | Write documents directly for data take-on | No approval: restricted, audited set-up work |
| `routes/settle.ts`, `bankfeed.ts`, `contra.ts`, `advances.ts`, `fx.ts`, `banking.ts` and others that call `postJournal` | Post entries as part of their own action | List each one at the start of step 1B; gate only those a person starts as a payment or journal |

## Conditions

A small tree of all, any and not over typed comparisons. It is evaluated by one pure function, with money as decimals rather than floating point. There is no `eval`, SQL or script. It returns the result and a sentence for each test, which feeds the status line, the audit and the simulator.

## Jobs

A `workflow_job` row is written in the same transaction as the change that causes it, so nothing is lost or sent for something that was rolled back.

- The runner starts with the server, takes due rows with `FOR UPDATE SKIP LOCKED`, and is safe with several server copies.
- A claimed job carries a lease. If the server stops, another run takes it when the lease ends.
- Failures retry after 1, 5, 30 and 120 minutes, then show as failed with a Retry button.
- Email is at-least-once: a crash between sending and recording could repeat one. Database actions use an idempotency key and happen once.
- The existing 5-minute escalation check moves into this runner after both have been shown to give the same result.

## Running versions

A run keeps its snapshot to the end. A new version applies to documents started later. An administrator can cancel a run and send the document again, with a reason; nobody can edit a live path.

## Performance

- Companies with nothing published keep the early return and pay nothing.
- Definitions stay cached for 5 seconds as today, cleared on publish.
- My Tasks moves from "newest 300" to paging, backed by a table of current assignees.
- Targets to measure in Phase 1: gate check under 20 ms and My Tasks under 300 ms, each at the 95th percentile with 10,000 open approvals. These are targets, not measurements.

## Main decisions

| Decision | Chosen | Rejected because |
|---|---|---|
| Engine | Extend our own | External engines cannot share the document's transaction |
| Definition | JSON graph in `process_version` | A table row per step makes versions and rollback harder |
| Jobs | Small table and runner of our own | Redis or a job library adds a service or a schema outside row security |
| After approval | A person presses the button | Matches today. Automatic posting comes in Phase 3, per document type, if wanted |
