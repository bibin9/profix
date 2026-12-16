-- Client answers of 15 Dec.
--
-- 3.1 / 2.4: Goods in Transit means goods billed but not yet received. An import order (overseas supplier) may be billed
-- before its goods arrive: the part billed ahead is debited to Goods in Transit and kept on the order line (how many units
-- and at what value), and the goods receipt that brings them in takes them out of transit instead of GRNI.
ALTER TABLE purchase_order_line ADD COLUMN IF NOT EXISTS transit_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (transit_qty >= 0);
ALTER TABLE purchase_order_line ADD COLUMN IF NOT EXISTS transit_value numeric(18,2) NOT NULL DEFAULT 0 CHECK (transit_value >= 0);
-- 2.3: an Admin may change the cost on the goods receipt. GRNI is credited at that cost; what it differs from the order's
-- net cost, for the units received and not yet billed, is kept here so the bill clears GRNI at exactly what was credited.
ALTER TABLE purchase_order_line ADD COLUMN IF NOT EXISTS recv_cost_adj numeric(18,2) NOT NULL DEFAULT 0;

-- 3.3 / 15 Dec 4.8: the tax codes carry the client's names (VAT 5%, VAT 0%, VAT-RCM IMPORT, UNREG). The codes behind
-- them stay, so every document keeps its code; only names still at the starting words are changed.
UPDATE tax_code SET name = 'VAT 5%' WHERE code = 'SR' AND name = 'Standard rated 5%';
UPDATE tax_code SET name = 'VAT 0%' WHERE code = 'ZR' AND name = 'Zero rated (exports, qualifying supplies)';
UPDATE tax_code SET name = 'VAT-RCM IMPORT' WHERE code = 'RC' AND name = 'Reverse charge 5% (imports of services and goods)';
UPDATE tax_code SET name = 'EXEMPT' WHERE code = 'EX' AND name = 'Exempt';
UPDATE tax_code SET name = 'OUT OF SCOPE' WHERE code = 'OS' AND name = 'Out of scope';
-- UNREG: a supplier not registered for VAT, who charges none. Outside the VAT return.
INSERT INTO tax_code (company_id, code, name, rate, kind, active)
SELECT c.id, 'UNREG', 'UNREG', 0, 'out', true FROM company c
ON CONFLICT DO NOTHING;
