-- 26 Dec 2026 (client): a discount on the whole bill and a typed round-off, each shown as its own entry in the ledger.
--
-- 1. The part of a line's discount that is its share of the discount on the whole document. `discount` stays the line's whole
--    discount, so net = qty x price - discount as before. Documents already saved keep 0: their discount is posted (and is
--    returned) inside Sales or the item cost, exactly as it was.
ALTER TABLE sales_line         ADD COLUMN IF NOT EXISTS doc_discount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE sales_invoice_line ADD COLUMN IF NOT EXISTS doc_discount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE credit_note_line   ADD COLUMN IF NOT EXISTS doc_discount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE pos_sale           ADD COLUMN IF NOT EXISTS doc_discount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE purchase_return_line ADD COLUMN IF NOT EXISTS doc_discount numeric(18,2) NOT NULL DEFAULT 0;
-- what of a bill line's share went to the discount ledger (0: it lowered the item's cost, as before this change)
ALTER TABLE purchase_bill_line ADD COLUMN IF NOT EXISTS discount_posted numeric(18,2) NOT NULL DEFAULT 0;

-- 2. The round-off, signed, in the base currency; total = subtotal + VAT + round_off. fx_round_off is the same amount as it was
--    typed in the document's own currency (empty: worked out from the rate).
ALTER TABLE quotation       ADD COLUMN IF NOT EXISTS round_off numeric(18,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS fx_round_off numeric(18,4);
ALTER TABLE sales_order     ADD COLUMN IF NOT EXISTS round_off numeric(18,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS fx_round_off numeric(18,4);
ALTER TABLE sales_invoice   ADD COLUMN IF NOT EXISTS round_off numeric(18,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS fx_round_off numeric(18,4);
ALTER TABLE purchase_order  ADD COLUMN IF NOT EXISTS round_off numeric(18,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS fx_round_off numeric(18,4);
ALTER TABLE purchase_bill   ADD COLUMN IF NOT EXISTS round_off numeric(18,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS fx_round_off numeric(18,4);
ALTER TABLE credit_note     ADD COLUMN IF NOT EXISTS round_off numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE purchase_return ADD COLUMN IF NOT EXISTS round_off numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE pos_sale        ADD COLUMN IF NOT EXISTS round_off numeric(18,2) NOT NULL DEFAULT 0;

-- 3. Purchases (client's answer, 26 Dec): the supplier's discount on the whole bill goes to its own ledger, so goods come in at
--    their cost before it. Orders made from now on say so (discount_apart); older ones keep the cost they were received at.
ALTER TABLE purchase_order_line ADD COLUMN IF NOT EXISTS discount_apart boolean NOT NULL DEFAULT false;
-- compat: net_unit is worked out by the database (nothing writes it) and only its formula changes; it is put back at once under
-- the same name and type, and with discount_apart false every existing line gets exactly the value it had.
ALTER TABLE purchase_order_line DROP COLUMN net_unit; -- compat: put back in the next statement
ALTER TABLE purchase_order_line ADD COLUMN net_unit numeric(18,4)
  GENERATED ALWAYS AS (CASE WHEN line_discount + (CASE WHEN discount_apart THEN 0 ELSE doc_discount END) = 0 THEN unit_price
                            ELSE round((net + CASE WHEN discount_apart THEN doc_discount ELSE 0 END) / qty, 4) END) STORED;

-- 4. The ledger accounts the two entries go to: the standard ones, unless the company chooses others.
ALTER TABLE company ADD COLUMN IF NOT EXISTS sales_discount_account text;
ALTER TABLE company ADD COLUMN IF NOT EXISTS purchase_discount_account text;
ALTER TABLE company ADD COLUMN IF NOT EXISTS round_off_account text;
-- The standard accounts, where a company does not have them (its own account on that number or name is left alone: the next
-- free number, and a name that says what it is for, are used).
DO $$
DECLARE c record; v record; n int; nm text;
BEGIN
  FOR c IN SELECT id FROM company LOOP
    FOR v IN SELECT * FROM (VALUES (4400, 'Discount Received', 'Income', 'discount_received'), (5300, 'Discount Allowed', 'Expense', 'discount_allowed'),
                                   (6800, 'Rounding Differences', 'Expense', 'rounding')) AS t(code, name, type, purpose) LOOP
      IF EXISTS (SELECT 1 FROM account a WHERE a.company_id = c.id AND a.purpose = v.purpose) THEN CONTINUE; END IF;
      n := v.code; nm := v.name;
      WHILE EXISTS (SELECT 1 FROM account a WHERE a.company_id = c.id AND a.code = n::text) LOOP n := n + 1; END LOOP;
      IF EXISTS (SELECT 1 FROM account a WHERE a.company_id = c.id AND lower(a.name) = lower(nm)) THEN nm := nm || ' (automatic)'; END IF;
      INSERT INTO account (company_id, code, name, type, bank, system, purpose) VALUES (c.id, n::text, nm, v.type, false, true, v.purpose);
    END LOOP;
  END LOOP;
END $$;
