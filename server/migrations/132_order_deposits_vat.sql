-- Client feedback 16 Dec (sheet 4.3, 5a): a customer deposit collected from a sales order may include VAT, as the client
-- asked ("an option with VAT, not mandatory"). The VAT is due when the deposit is received, so it is posted to VAT Output
-- then, against 1415 VAT on Customer Deposits; when the deposit is set against the invoice (which charges the VAT in full)
-- or refunded, that share is taken back. vat on party_advance is the VAT inside the amount; vat on party_advance_use is the
-- share of it taken back by that use. 0 for every advance until now.
ALTER TABLE party_advance ADD COLUMN IF NOT EXISTS vat numeric(18,2) NOT NULL DEFAULT 0 CHECK (vat >= 0);
ALTER TABLE party_advance ADD CONSTRAINT party_advance_vat_inside CHECK (vat < amount);
ALTER TABLE party_advance_use ADD COLUMN IF NOT EXISTS vat numeric(18,2) NOT NULL DEFAULT 0 CHECK (vat >= 0);
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '1415', 'VAT on Customer Deposits', 'Asset', false, true, 'vat_on_advance' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'vat_on_advance')
ON CONFLICT DO NOTHING;
