# Upgrade check (BRD v1.2 BR-34)

Old release: /home/user/old2d6 (89 migrations, last 120_multi_currency_accounting.sql).
This release applied 1 more: 122_party_title_vat_status.sql.

## Stored rows (old columns only)

| Table | Rows before | Rows after | Changed | Verdict |
|---|---|---|---|---|
| list_value | 62 | 68 | 0 | only rows added, every old row is as it was |
|  | added: `(marwa,title,Dr,Dr,,t,5,1,"2026-12-13 20:49:47.593497+00")` | | | |
|  | added: `(marwa,title,Eng,Eng,,t,6,1,"2026-12-13 20:49:47.593497+00")` | | | |

175 tables and 597 rows compared. Tables not listed above are unchanged row for row.

## Documents, ledger and stock through the API

| Check | Result |
|---|---|
| sales-invoices/103dc9f9-ef4f-498f-a182-129600e386f4 (INV-2026-00001) | same number, status, lines and totals |
| sales-invoices/7b1f744c-19a9-4dd6-a25c-3eceb505f5d8 (INV-2026-00002) | same number, status, lines and totals |
| sales-invoices/bb86427a-a3fb-432a-81c6-61114eba8e2a (INV-2026-00003) | same number, status, lines and totals |
| purchase-orders/782b2eb8-d45a-4dfc-98d4-833ea57c3e3a (PO-2026-00001) | same number, status, lines and totals |
| purchase-bills/3bc16cfe-5da0-498c-b970-40fa5af84cde (BILL-2026-00001) | same number, status, lines and totals |
| purchase-bills/f087459c-a062-48fb-8d95-d1844c0ae247 (BILL-2026-00002) | same number, status, lines and totals |
| sales-orders/df3bd61a-5b41-4ff1-8b4c-adedad14f706 (SO-2026-00001) | same number, status, lines and totals |
| transfers/3d5e229e-8d66-4288-becb-ae2063292ad4 (TRF-2026-00001) | same number, status, lines and totals |
| customer-receipts/f11e27ef-bac7-4ef1-8a61-39254cba9d73 (RCT-2026-00001) | same number, status, lines and totals |
| supplier-payments/bae44bd1-55ee-492c-931d-7708c336e556 (PAY-2026-00001) | same number, status, lines and totals |
| Trial balance (13 rows) | same |
| Every journal line (vouchers, accounts, amounts, branches) (37 rows) | same |
| Stock on hand by item and warehouse (64 rows) | same |
| Movement ledger (67 rows) | same |
| VAT return (form 201 boxes) (1 rows) | same |
| Profit and loss (1 rows) | same |
| Tally export (XML lines) (20 rows) | same |
| Item packs and barcodes (CMP-PACK) | same: BOX×6, CTN×48; the carton barcode still scans as CTN of 48 |
| Lists the screens read (15) | all open |

Result: PASSED.
