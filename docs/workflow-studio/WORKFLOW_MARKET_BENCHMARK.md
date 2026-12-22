# 2. Market benchmark

Based on official documentation and public source read on 22 December 2026. No source code or assets were copied. Screenshots, videos and community feedback were **not** studied in depth; treat this as a functional comparison.

| Product | What was verified | Take | Avoid |
|---|---|---|---|
| ERPNext / Frappe | Transitions with roles and conditions; self-approval refused unless allowed (`has_approval_access`); bulk actions of 20 to 500 are queued ([source](https://github.com/frappe/frappe/blob/develop/frappe/model/workflow.py)). [Transition tasks](https://docs.frappe.io/erpnext/workflow-transition-tasks) run in step, where a failure reverses the transition, or after it, where a failure does not | The two kinds of action: "must succeed" and "afterwards" | Conditions are Python expressions typed by administrators. Your brief forbids this |
| Zoho Blueprint | [Before, during and after](https://www.zoho.com/en-in/erp/help/custom-modules/blueprints.html) each transition; owners; time limits per state; parallel or sequential sub-transitions, up to five; a published blueprint is changed only through a draft | Before / during / after as plain words; asking for missing information at the moment of the step | A process that starts only if the user picks it from a list |
| Kissflow | [Steps, parallel branches, conditions, go-to](https://docs.kissflow.com/article/ahlquze7te-process-workflow); [deadlines, reminders and escalations](https://docs.kissflow.com/article/m0ti5ia2ph-configure-deadline), before or after the deadline | "When does this step happen?" as the condition wording; reminders separate from escalation | Free backward jumps, which make loops hard to check |
| Odoo | [Approval rules on a button](https://www.odoo.com/documentation/19.0/applications/studio/approval_rules.html), numbered steps, exclusive approval, delegation until a date | Rules attached to a real button; "one person cannot approve two steps" | By default, users on a later step can also approve earlier ones |
| Power Automate | [Everyone must approve, or first to respond](https://learn.microsoft.com/en-us/learn/modules/approvals-power-automate/2-types); [pending steps time out after 30 days](https://learn.microsoft.com/en-us/learn/modules/approvals-power-automate/5-issues-limits) | Those two phrases | Runs that expire. Ours wait in the database with no limit |
| n8n | [Licence](https://github.com/n8n-io/n8n/blob/master/LICENSE.md) read. Canvas pattern known generally, not tested here | Left palette, centre canvas, right settings; showing the path a run took | Embedding it: the licence limits use to internal business purposes |
| Appian | [Live process view](https://docs.appian.com/suite/help/26.10/Monitoring_and_Editing_Processes.html): completed, active, paused and not-yet-reached steps by colour; errors and tasks per run | Colouring the path of a live document | Editing a running process. Ours stay pinned to their version |

Odoo's approval rules are documented under Studio. The pages read did not state which edition includes Studio, so confirm that before quoting it to a client.

## What PROfix should do differently

1. **Start from the documents.** Users pick "Purchase order" and see its real steps, not a blank canvas.
2. **Keep stock and accounts out of reach.** No workflow can post, skip or change a posting except by calling the document's own action.
3. **Say it in sentences.** "Above AED 20,000, Finance approves; after 4 hours, the Owner."
4. **Test before publishing,** using the same code that will run.
