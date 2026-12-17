-- Client notes 17 Dec (6.1): a manual journal line on an expense or asset account can carry a tax code. With VAT, the
-- journal adds the VAT to VAT Input, and this row keeps the line's net and VAT so the VAT return counts it (box 9),
-- the same as a supplier bill. Kept with the journal it belongs to: added once, never changed.
CREATE TABLE journal_tax_line (
  company_id   text NOT NULL REFERENCES company(id),
  journal_id   text NOT NULL,
  line_no      integer NOT NULL,
  branch_id    text NOT NULL,
  account      text NOT NULL,
  tax_code     text NOT NULL,
  -- +1 a debit (an expense), -1 a credit (an expense taken back): net and VAT carry the sign
  net          numeric(18,2) NOT NULL,
  vat          numeric(18,2) NOT NULL,
  doc_date     date NOT NULL,
  PRIMARY KEY (company_id, journal_id, line_no),
  FOREIGN KEY (company_id, journal_id) REFERENCES journal(company_id, id),
  FOREIGN KEY (company_id, tax_code) REFERENCES tax_code(company_id, code)
);
CREATE INDEX journal_tax_line_date ON journal_tax_line (company_id, doc_date);
ALTER TABLE journal_tax_line ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON journal_tax_line USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
