# 7. API specification

All calls use the signed-in session, act inside one company, and need `Idempotency-Key` on writes that start or decide something. Errors keep today's shape: status, message, code.

## Kept exactly as they are (Exists)

| Call | Purpose |
|---|---|
| `GET /process/setup` | Setup for the screen |
| `POST /process/templates`, `PUT` and `DELETE /process/templates/:id/draft` | Scopes and drafts |
| `POST /process/templates/:id/publish`, `/restore`, `/retire` | Lifecycle |
| `POST /process/simulate` | Test |
| `GET` and `POST /approvals`; `POST /approvals/:id/approve`, `/reject`, `/send-back` | Inbox and decisions |
| `GET` and `POST /approvals/delegates`; `POST /approvals/delegates/:id/end` | Delegation |
| `GET /notifications`, `POST /notifications/read`, `GET /notifications/outbox` | Notices |

`PUT .../draft` accepts both definition formats. No second set of approval calls is added.

## Added (Proposed)

| Phase | Call | Purpose | Right |
|---|---|---|---|
| P1 | `GET /process/catalog` | Fields, operators, actions and approver kinds per document | settings view |
| P1 | `POST /process/templates/:id/validate` | Problems and warnings, each with its step | settings view |
| P1 | `GET /approvals/tasks?box=&doc=&branch=&cursor=` | My Tasks with paging | signed in |
| P1 | `GET /approvals/tasks/count` | Badge | signed in |
| P1 | `POST /approvals/:id/withdraw` | Requester takes it back | requester |
| P1 | `POST /approvals/:id/reassign` | Move to another person, with a reason | settings post |
| P1 | `GET`, `POST`, `PATCH /approvals/groups` | Approver groups | settings create |
| P1 | `GET /process/runs/:doc/:id` | Status and timeline of one document | view on that document |
| P1 | `GET /process/jobs?status=failed`, `POST /process/jobs/:id/retry` | Failed emails and actions | settings post |
| P2 | `GET /process/templates/:id/compare?from=&to=` | Differences | settings view |
| P2 | `POST /process/templates/:id/schedule` | Publish later | settings post |
| P2 | `GET /process/gallery`, `POST /process/gallery/:id/use` | Templates, always creating a draft | settings create |
| P2 | `GET /process/templates/:id/export`, `POST /process/import` | File; import creates a draft and lists what must be mapped | settings export, create |
| P2 | `POST /approvals/bulk` | Up to 50, allowed types only, a result per item | approver |
| P3 | `GET /process/analytics` | Measures | reports view |
| P3 | `POST /process/runs/:id/retry`, `/cancel` | Handle a failed run, with a reason | settings post |

## Example: approve

```http
POST /approvals/APR-1042/approve
Idempotency-Key: 6c0f...
{ "note": "Price checked against the last order", "docVersion": 3 }
```

```json
{ "status": "pending", "level": 2, "waitingFor": ["Finance Manager"], "docNo": "PO-0231" }
```

`docVersion` is new and optional, so today's screens keep working. If it does not match, the answer is 409 `document_changed`.

## Refusals

| Code | Status | When |
|---|---|---|
| `approval_required` (Exists) | 409 | The action needs approval first |
| `document_changed` | 409 | Edited since it was sent |
| `not_your_task` | 403 | Not an approver, or your own document |
| `already_decided` | 409 | Someone was faster |
| `definition_invalid` | 422 | Publish refused, with a list of problems |
| `unknown_field`, `unknown_action` | 422 | Not in the register |
