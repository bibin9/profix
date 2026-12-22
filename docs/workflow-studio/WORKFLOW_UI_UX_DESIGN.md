# 8. UI and UX design

**Proposed.** These are layout sketches, not final visuals. Everything uses PROfix's existing page header, buttons, side panels and popups.

## One place

- **Settings › Rules & forms › Workflow Studio** replaces the name "Process Setup" in the same position. The old address still opens it.
- The older **Workflows** screen (Enterprise edition) goes only with your approval.
- **My Tasks** is today's Approvals screen, extended. There is no second inbox.
- Staff who only raise documents see neither setup screen.

## Studio, simple view

This is what opens first. Today's Process Setup layout and wording stay.

```text
Workflow Studio                      [History] [Test] [Publish]
Company: Main ▾   Applies to: Whole company ▾     Draft, saved 3:12 PM
----------------------------------------------------------------
 DOCUMENTS          PURCHASE ORDER              View: (Simple) Canvas
 Sales
   Quotation        Rules are checked from the top. The first match wins.
   Sales order
 Purchase           1  Amount is AED 20,000 or more            [Edit]
 > Purchase order      Branch manager, then Finance
   Supplier bill       After 4 hours: Owner
   Supplier payment 2  Amount is AED 5,000 to 19,999.99        [Edit]
 Stock                 Branch manager
 Finance            Otherwise: no approval needed
 HR                 [+ Add rule]
```

Editing opens a side panel and reads as a sentence:

```text
 Edit rule                                             [x]
 WHEN   ( All ) Any of these
        Amount        is at least     20,000 AED      [-]
        + Add condition   + Add group
 THEN   Level 1   Branch manager            Any one ▾ [-]
        Level 2   Role: Finance             Any one ▾ [-]
        + Add level
 IF LATE  after 4 hours, also ask: Owner
 ----------------------------------------------------------
 In words: Purchase orders of AED 20,000 or more need the
 branch manager, then Finance.              [Cancel] [Save]
```

**Save** keeps a draft. Nothing changes for staff until **Publish**, whose popup shows what changed, any problems, and how many documents are in progress on the old version.

## Studio, canvas view

```text
[Undo][Redo] [Arrange] [Fit] [Check: 1 problem] [Test] [Publish]
+---------+---------------------------------------+------------+
| STEPS   |            (Start)                    | APPROVAL   |
| Approval|               |                       | Name       |
| Decision|       <Amount >= 20,000?>             | Who        |
| Parallel|        yes |      | no                | Any / all  |
| Notify  |   [Branch manager] |                  | Deadline   |
| Wait    |        |           |                  | If late    |
| Action  |    [Finance]       |                  |            |
|         |        +-->(End)<--+        [minimap] |            |
+---------+---------------------------------------+------------+
```

- A step can be dragged, or added with the **+** on a line. Every action has a keyboard way.
- Problems appear on the step and in a list; choosing one moves to it.
- Kinds of step differ by icon, shape and label, not only colour.
- On a phone the canvas is read only; the simple view can be edited.

## My Tasks

```text
My Tasks   [To approve 6] [Sent by me 3] [Returned 1] [Done]
Search...        Document ▾   Branch ▾   Overdue only
--------------------------------------------------------------
PO-0231   Gulf Trading LLC     AED 24,500    waiting 3 h
          Amount is 20,000 or more          [Review]
```

**Review** opens a side panel with lines, totals, margin where the person may see it, the reason, history and attachments. It has **Approve**, **Send back** and **Reject**. The last two ask for a reason. On a phone each task is a card and the buttons stay at the bottom.

## On the document

One line under the header:

```text
Waiting for Branch Manager (level 1 of 2), due 5:20 PM      [View progress]
```

| State | Requester sees | Approver sees |
|---|---|---|
| Draft, no approval needed | Submit | – |
| Draft, approval needed | Submit | – |
| Waiting | Withdraw | Approve, Send back, Reject |
| Sent back | Edit, Submit | – |
| Approved | The next step, for example Confirm or Post | – |
| Rejected | Edit, or cancel the document | – |

Every button also checks the person's rights, and disappears once its step is done.

## Words

Use "Waiting for", "Send back", "Otherwise". Avoid "node", "gateway", "token", "instance". A message says what happened and what to do: "PO-0231 was changed after you opened it. Reload to see the new version."

## Acceptance

Works at 375, 768 and 1440 px; keyboard only; screen reader names on every control; text contrast at least 4.5 to 1; empty, loading, error and no-permission states drawn for each screen.
