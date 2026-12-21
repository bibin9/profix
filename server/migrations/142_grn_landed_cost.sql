-- 20 Dec (client): landed costs are entered on the goods receipt itself, each charge line with its own supplier.
-- A receipt then takes one landed cost voucher (and one bill) per supplier invoice, so the one-voucher-per-receipt rule
-- becomes one voucher per receipt and supplier invoice.
DO $$ DECLARE c text; BEGIN
  SELECT conname INTO c FROM pg_constraint WHERE conrelid = 'landed_voucher'::regclass AND contype = 'u'
     AND pg_get_constraintdef(oid) = 'UNIQUE (company_id, receipt_id)';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE landed_voucher DROP CONSTRAINT %I', c); END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS landed_voucher_receipt_invoice ON landed_voucher (company_id, receipt_id, supplier_id, lower(supplier_invoice_no));
