-- One company can be both a customer and a supplier. Customer and supplier stay separate records (and
-- separate screens, like Tally's Sundry Debtors and Sundry Creditors), linked to each other, so the
-- company is entered once and the two balances can be seen together and set off.
ALTER TABLE party ADD COLUMN counterpart_id text;
ALTER TABLE party ADD CONSTRAINT party_counterpart FOREIGN KEY (company_id, counterpart_id) REFERENCES party(company_id, id);
CREATE UNIQUE INDEX party_counterpart_once ON party (company_id, counterpart_id) WHERE counterpart_id IS NOT NULL;

-- A contra (set-off): what a company owes us on invoices is settled against what we owe it on bills.
CREATE TABLE contra (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  customer_id text NOT NULL,
  supplier_id text NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  branch_id   text NOT NULL,
  notes       text NOT NULL DEFAULT '',
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, supplier_id) REFERENCES party(company_id, id)
);
CREATE TABLE contra_invoice (
  company_id  text NOT NULL,
  contra_id   text NOT NULL,
  invoice_id  text NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (company_id, contra_id, invoice_id),
  FOREIGN KEY (company_id, contra_id) REFERENCES contra(company_id, id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES sales_invoice(company_id, id)
);
CREATE TABLE contra_bill (
  company_id  text NOT NULL,
  contra_id   text NOT NULL,
  bill_id     text NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (company_id, contra_id, bill_id),
  FOREIGN KEY (company_id, contra_id) REFERENCES contra(company_id, id),
  FOREIGN KEY (company_id, bill_id) REFERENCES purchase_bill(company_id, id)
);
CREATE INDEX contra_invoice_invoice ON contra_invoice (company_id, invoice_id);
ALTER TABLE contra ENABLE ROW LEVEL SECURITY;
ALTER TABLE contra_invoice ENABLE ROW LEVEL SECURITY;
ALTER TABLE contra_bill ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON contra USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE POLICY company_scope ON contra_invoice USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE POLICY company_scope ON contra_bill USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER contra_append_only BEFORE UPDATE OR DELETE ON contra FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER contra_invoice_append_only BEFORE UPDATE OR DELETE ON contra_invoice FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER contra_bill_append_only BEFORE UPDATE OR DELETE ON contra_bill FOR EACH ROW EXECUTE FUNCTION forbid_change();
