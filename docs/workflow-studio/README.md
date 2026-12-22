# PROfix Workflow Studio: Phase 0

Prepared 22 December 2026 against `production/foundation` at `fa75a06` (the UAT branch). **Status: for approval. No product code has been changed.**

**Recommendation:** extend the Process Setup engine that is already live. Do not add a second engine or a third-party one. Process Setup becomes Workflow Studio in the same menu place, with a simple view and a visual view of one definition.

| # | Document | Answers |
|---|---|---|
| 1 | [Source code assessment](PROFIX_SOURCE_CODE_ASSESSMENT.md) | What exists, with file references, and its gaps |
| 2 | [Market benchmark](WORKFLOW_MARKET_BENCHMARK.md) | What to learn from ERPNext, Zoho, Kissflow, Odoo, n8n, Power Automate, Appian |
| 3 | [Component evaluation](OPEN_SOURCE_COMPONENT_EVALUATION.md) | Which libraries, under which licences |
| 4 | [Functional requirements](WORKFLOW_FUNCTIONAL_REQUIREMENTS.md) | What will be built, per phase |
| 5 | [Technical architecture](WORKFLOW_TECHNICAL_ARCHITECTURE.md) | How it works |
| 6 | [Database design](WORKFLOW_DATABASE_DESIGN.md) | Tables, migrations, undo |
| 7 | [API specification](WORKFLOW_API_SPECIFICATION.md) | Endpoints |
| 8 | [UI/UX design](WORKFLOW_UI_UX_DESIGN.md) | Screens and wireframes |
| 9 | [Module mapping](MODULE_WISE_WORKFLOW_MAPPING.md) | Every document type and its gate |
| 10 | [Security and controls](WORKFLOW_SECURITY_AND_CONTROLS.md) | Threats, controls, accounting integrity |
| 11 | [Implementation plan](WORKFLOW_IMPLEMENTATION_PLAN.md) | Phases, sizes, risks, decisions |
| 12 | [Test cases](WORKFLOW_TEST_CASES.md) | What must pass |

Throughout, **Exists** means read in the code at `fa75a06`; **Proposed** means not built.
