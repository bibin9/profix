# 3. Open-source component evaluation

Versions and licences read from the npm registry and GitHub on 22 December 2026.

| Component | Version | Licence | Fit | Verdict |
|---|---|---|---|---|
| React Flow (`@xyflow/react`) | 13.1.0 | MIT | React 18+; drag, zoom, minimap, keyboard | **Use**, loaded only on the canvas |
| dagre (`@dagrejs/dagre`) | 3.1.5 | MIT | Automatic layout, small | **Use** |
| ELK (`elkjs`) | 0.12.2 | EPL-2.0 or GPL-3.0+ | Better layout; about 8 MB unpacked | No: heavier, less simple licence |
| bpmn-js | 18.33.1 | Own licence | Full BPMN; the bpmn.io watermark must stay visible | No: watermark, and technical notation |
| XState | 5.33.5 | MIT | State machines in code | No: does not store runs or approvals |
| Temporal | 1.28.0 (client) | MIT | Durable workflows on a separate service | No: another service to run, for approvals the database handles |
| Flowable | – | Apache-2.0 | Java BPMN engine | No: second language and server |
| pg-boss | 12.43.0 | MIT | Jobs in PostgreSQL | Not now: manages its own schema, outside our row security and migrations. Best fallback |
| Graphile Worker | 0.18.1 | MIT | Jobs in PostgreSQL | As above |
| BullMQ | 6.9.0 | MIT | Job queue | No need for another queue dependency |
| json-rules-engine | 7.3.1 | ISC | Rules as data | No: our evaluator also gives reasons in words |
| n8n | 2.50.18 | Sustainable Use License | – | **Must not be embedded** in a commercial product without a separate agreement |

## React Flow, checked by building it

A test bundle with the canvas, minimap, controls and dagre came to **105 KB of script and 3 KB of CSS, gzipped**, with React excluded. Its runtime dependencies are MIT, ISC or BSD-3-Clause; there is no copyleft.

**Attribution.** The library shows a small "React Flow" credit. Its makers ask that it be [removed only by Pro subscribers](https://reactflow.dev/attribution), from $169 a month. Recommendation: **keep the credit.** Only administrators see that screen. We will not use the Pro example code; undo, redo and copy will be our own.

## Engine choice

| Option | For | Against |
|---|---|---|
| **1. Native, extending Process Setup** | Same transaction as the document; row security, audit and tests already in place; no new service | We maintain it |
| 2. Third-party engine | Mature process features | Second system of record; approvals and documents can disagree; hosting cost |
| 3. Hybrid | Room to grow | The cost of both |

**Choose option 1.** The deciding point is accounting safety: an approval and the posting it allows must succeed or fail together, which needs one database transaction.
