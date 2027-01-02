# PROfixs ERP: rules for every change

## Keep the help up to date (owner's request, 28 Dec 2026)

Help, the FAQ and the question box answer from the files in `src/lib/help/`. A change to the app is finished only when its
help is changed with it, in the same pull request:

| What changed | What to update |
| --- | --- |
| New screen, or a screen works differently | its entry in `src/lib/help/screens.ts` (purpose, steps, tips) |
| New form or panel (a new `DrawerSpec` kind) | `src/lib/help/formHelp.ts` (it does not compile without this) |
| New popup that creates something (`<Modal title="New …">`) | its `help="<screen>#<steps>"` |
| A process has new, fewer or different steps | `src/lib/help/workflows.ts` |
| A button is renamed or removed | every step that names it (search `src/lib/help/`) |
| New field on a form | `src/lib/help/fieldsAtoL.ts` or `fieldsMtoZ.ts` |
| Something users will ask about ("how do I…", "why can't I…") | a question in `src/lib/help/faq.ts`, with its Arabic in `src/lib/i18n-help-ask.ts` |

Steps are written once. A question points to the steps with `from` and does not repeat them.

`npm run test:unit` checks this (`tests/help.test.ts`, `tests/help-ask.test.ts`). If one of these tests fails, correct the
help. Do not loosen the test.
