-- Expense claims (HR > Expense Claims) on the server: staff spend their own money on taxis, parking or small purchases
-- and claim it back. HR submits the claim for the employee; Finance approves it (the expense is booked to the
-- employee's branch, with the 5% VAT recovered on tax invoices, against what is owed to the employee in 2310) or
-- rejects it with a reason, then reimburses it from a bank or cash account.
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '2310', 'Expense Claims Payable', 'Liability', false, true, 'claims_payable' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'claims_payable')
ON CONFLICT DO NOTHING;

CREATE TABLE expense_claim (
  company_id    text NOT NULL,
  id            text NOT NULL,
  doc_no        text NOT NULL,
  emp_id        text NOT NULL,
  branch_id     text NOT NULL,          -- the employee's branch when the claim was made: the cost goes there
  claim_date    date NOT NULL,
  status        text NOT NULL DEFAULT 'Submitted' CHECK (status IN ('Submitted','Approved','Rejected','Paid')),
  subtotal      numeric(18,2) NOT NULL CHECK (subtotal > 0),
  vat           numeric(18,2) NOT NULL DEFAULT 0 CHECK (vat >= 0),
  total         numeric(18,2) NOT NULL CHECK (total > 0),
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  decided_by    text,
  decided_on    date,
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  journal_no    text,                   -- the expense, on approval
  paid_on       date,
  bank_account  text,
  pay_journal_no text,
  version       int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, emp_id) REFERENCES employee(company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
CREATE INDEX expense_claim_status ON expense_claim (company_id, status);
CREATE TABLE expense_claim_line (
  company_id   text NOT NULL,
  claim_id     text NOT NULL,
  line_no      int NOT NULL,
  account      text NOT NULL,
  description  text NOT NULL CHECK (length(description) BETWEEN 1 AND 200),
  amount       numeric(18,2) NOT NULL CHECK (amount > 0),
  vat          numeric(18,2) NOT NULL DEFAULT 0 CHECK (vat >= 0),
  PRIMARY KEY (company_id, claim_id, line_no),
  FOREIGN KEY (company_id, claim_id) REFERENCES expense_claim(company_id, id)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['expense_claim','expense_claim_line'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
CREATE TRIGGER expense_claim_line_append_only BEFORE UPDATE OR DELETE ON expense_claim_line FOR EACH ROW EXECUTE FUNCTION forbid_change();
