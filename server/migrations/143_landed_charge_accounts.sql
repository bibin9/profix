-- Landed cost charge types with their own payable account (client, 21 Dec: "Landed cost charge can be configurable and
-- account mapping?", then "Ya that it"). Each charge type in the Landed cost charge types master may name the account the
-- charge is owed on, for example "Customs duty payable" for duty paid through the clearing agent, and whether it carries
-- VAT by default. A charge of a type with no account set is billed to its supplier on Accounts Payable, as before.
-- A charge owed on its own account raises no supplier bill: the landed cost voucher credits that account, and the
-- stock (or cost of goods sold, for goods already sold) is debited as for any landed cost.
--
-- Additive: one new table, two new nullable columns, and the voucher's supplier and bill made optional for vouchers owed
-- on an account. Every existing voucher keeps its supplier and bill.
CREATE TABLE landed_charge_setting (
  company_id      text NOT NULL REFERENCES company(id),
  code            text NOT NULL,
  payable_account text,
  vat_default     boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, code)
);
ALTER TABLE landed_charge_setting ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON landed_charge_setting USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

ALTER TABLE landed_voucher ALTER COLUMN supplier_id DROP NOT NULL;
ALTER TABLE landed_voucher ALTER COLUMN charge_bill_id DROP NOT NULL;
ALTER TABLE landed_voucher ADD COLUMN payable_account text;
-- a voucher is owed either to a supplier on its bill, or on an account
ALTER TABLE landed_voucher ADD CONSTRAINT landed_voucher_owed CHECK (
  (supplier_id IS NOT NULL AND charge_bill_id IS NOT NULL AND payable_account IS NULL)
  OR (charge_bill_id IS NULL AND payable_account IS NOT NULL));
ALTER TABLE landed_voucher_charge ADD COLUMN charge_type text;
-- one voucher per receipt for each account owed on (the supplier vouchers keep theirs, by supplier invoice, from 142)
CREATE UNIQUE INDEX landed_voucher_receipt_account ON landed_voucher (company_id, receipt_id, payable_account) WHERE payable_account IS NOT NULL;
