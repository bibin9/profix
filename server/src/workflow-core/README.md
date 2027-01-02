# Workflow core

The parts of Workflow Studio that know nothing about PROfixs, so that another product (Superfix, a help desk, an HR system) can use the
same engine. PROfixs itself runs on this code: there is no second copy to keep in step.

It is a folder, not a service. It has no database, no network, no web framework and no words for the screen. It needs only `zod` and
`decimal.js` (both MIT). A test (`tests/workflow-core.test.ts`) fails when something in here starts to import from the rest of PROfixs.

| File | What it does |
| --- | --- |
| `conditions.ts` | Conditions as data: compare a value, groups where all or any must hold, and the reasons in the product's own words |
| `approvals.ts` | Levels one after the other or at the same time; roles, people, positions and groups; any, all or a number of people; delegates; reassignment; escalation; reminders; a different person for each level |
| `hours.ts` | Working hours and holidays: how much working time has passed, and when an approval is late |

## Use it in another product

1. Copy the folder, or publish it as a private package. Import only from `index.ts`.
2. Keep a request in your own table with the fields of `Request`, and the decisions with the fields of `Step`. Store the rule with the
   request: a rule that is changed later must not change what is already waiting.
3. Tell the core about your people with one `People` object: who is active and in which role, who may see a document, who holds a
   position for it, and which role stands in when nobody else can decide.
4. Then ask:

| Question | Call |
| --- | --- |
| Does this document need approval, and why? | `groupHolds(rule.when, test => holds(test, valueOf(test)) ? words(test) : null)` |
| Who may decide now? | `approvers(side, people, delegations, steps)`, or `allApprovers` for the whole request |
| What may this person decide? | `mine(request, people, delegations, steps, userId)`; an empty list means nothing |
| They approved: what now? | `afterApproval(request, people, delegations, steps, given, userId)` before you save the decision |
| Is it late? Remind anyone? | `isLate(side, calendar)`, `remindersDue(side, calendar)` from a timer |

A refusal or "send back" needs no call: it ends the request.

## Rules the product must keep

- Lock the request while a decision is saved, so that two people pressing at once are handled one after the other.
- Check `mine` again on the server at the moment of the decision, never only on the screen.
- When the document changed after it was sent, cancel the request and ask again.
- Write every decision to a log that cannot be changed.
- Your own controls (permissions, stock, credit, closed periods) are checked when the document goes ahead, also after an approval. The
  core only says whether someone agreed.

## What stays in PROfixs

`src/process/` holds what belongs to this product: its documents and steps (`model.ts`), reading facts from its tables and saving requests
(`engine.ts`), versions and publishing (`versions.ts`), automatic tasks (`actions.ts`), messages to outside systems (`links.ts`), waiting
times (`times.ts`) and "Describe it" (`suggest.ts`). The canvas and the settings screens are in `src/pages/process/` of the web application.
Another product brings its own of these; the ones here can serve as the example.
