# 6. Database design

**Proposed**, except tables marked Exists. Migration numbers are taken when work starts; the latest today is `156`. Every migration only adds, and each has an undo script in `server/db/undo/`, as the project does now.

```mermaid
erDiagram
  process_template ||--o{ process_version : has
  process_snapshot ||--o{ workflow_run : pins
  workflow_run ||--o{ workflow_run_step : passes
  workflow_run ||--o{ workflow_event : records
  workflow_run_step ||--o| approval_request : opens
  approval_request ||--o{ approval_step : decided_by
  approval_request ||--o{ approval_assignee : waits_for
  posting_draft ||--o| approval_request : gated_by
  approver_group ||--o{ approver_group_member : contains
  workflow_run ||--o{ workflow_job : schedules
```

## Existing tables, extended

| Table | Change | Undo |
|---|---|---|
| `process_template` | Flow list gains `finance` and `hr`; the current `sales`, `purchase`, `transfer`, `books` stay | Refuse if rows use them, then restore the check |
| `process_version` | `activate_at timestamptz` for scheduled publishing (P2) | Drop column |
| `approval_request` | `doc_type` check widened; `run_id`, `node_key`, `content_hash`, `due_at`, all nullable. The status list gains `withdrawn` | As above |
| `posting_draft` | `approval_request_id`, nullable | Drop column |
| `app_user` | `manager_user_id`, nullable. It sits on the user because approvers must sign in. Employees can be linked to users (`employee.user_id`, migration 041), but not every approver has an employee record | Drop column |
| `branch` | `manager_user_id`, nullable | Drop column |
| `notification_outbox` | Stays; `workflow_job` sends its rows | None |

Rows already in `approval_request` stay valid with the new columns empty.

`approval_request_open` allows one pending request per document. Phase 2 needs several for parallel branches, so the index is replaced with one that includes `node_key`. Its undo refuses to run while two are open.

## New tables

```sql
CREATE TABLE workflow_run (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  snapshot_id text NOT NULL,
  doc_type    text NOT NULL,
  doc_id      text NOT NULL,
  doc_version integer NOT NULL,
  branch_id   text NOT NULL,
  status      text NOT NULL CHECK (status IN ('running','completed','rejected','returned','cancelled','failed')),
  started_by  text NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, snapshot_id) REFERENCES process_snapshot(company_id, id)
);
CREATE UNIQUE INDEX workflow_run_open ON workflow_run (company_id, doc_type, doc_id) WHERE status = 'running';

CREATE TABLE workflow_run_step (
  company_id text NOT NULL,
  id         text NOT NULL,
  run_id     text NOT NULL,
  node_key   text NOT NULL,
  visit      integer NOT NULL DEFAULT 1,
  status     text NOT NULL CHECK (status IN ('active','done','skipped','failed','cancelled')),
  outcome    text,
  started_at timestamptz NOT NULL DEFAULT now(),
  due_at     timestamptz,
  ended_at   timestamptz,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, run_id, node_key, visit),
  FOREIGN KEY (company_id, run_id) REFERENCES workflow_run(company_id, id)
);

-- append only, using the existing forbid_change() trigger
CREATE TABLE workflow_event (
  company_id text NOT NULL,
  id         bigserial,
  run_id     text NOT NULL,
  node_key   text,
  kind       text NOT NULL,
  actor_id   text,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb,
  at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, run_id) REFERENCES workflow_run(company_id, id)
);

CREATE TABLE workflow_job (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('email','reminder','escalate','activate','action','webhook')),
  dedupe_key   text NOT NULL,
  run_id       text,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  run_at       timestamptz NOT NULL DEFAULT now(),
  attempts     integer NOT NULL DEFAULT 0,
  leased_until timestamptz,
  status       text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','done','failed','cancelled')),
  last_error   text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, dedupe_key)
);
CREATE INDEX workflow_job_due ON workflow_job (run_at) WHERE status = 'waiting';
```

Also: `approver_group` and `approver_group_member`; `approval_assignee` (request, user, why), rebuilt when a level starts or people change; `department_head` (department name, user), because departments are text today. `POST /departments/rename` must rename it too, and should be checked for department-level Process Setup; `workflow_template` for company templates (P2); `workflow_endpoint` for allowed outside addresses (P3).

## Rules for every new table

- `company_id` first in every key, row security on, and the same `company_scope` policy.
- Rights granted to `profix_app` as earlier migrations do.
- Cross-company lookups for the job runner follow `approval_companies_pending()`: a function that returns only company ids. Each company's work then runs through `withCompany`.
- History is never deleted. Finished jobs may be cleared after 90 days.

## Release order

Add tables and columns, release code that can use them, then let companies publish. Going back means releasing the previous code; new columns are ignored by it. The undo scripts are for a full removal and refuse to run if live approvals would be lost.
