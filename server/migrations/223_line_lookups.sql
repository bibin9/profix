-- Performance report, 25 Dec 2026: the lines of one delivery note, goods receipt, credit note or purchase return. Their other
-- indexes cover only some of the lines, so a list that adds up the lines of each document read the whole table for every
-- document (delivery notes: 12 s for 500 rows on two years of books). Adds indexes only; no data changes.
CREATE INDEX IF NOT EXISTS delivery_note_line_note ON delivery_note_line (company_id, delivery_id);
CREATE INDEX IF NOT EXISTS goods_receipt_line_receipt ON goods_receipt_line (company_id, receipt_id);
CREATE INDEX IF NOT EXISTS credit_note_line_credit ON credit_note_line (company_id, credit_id);
CREATE INDEX IF NOT EXISTS purchase_return_line_return ON purchase_return_line (company_id, return_id);
