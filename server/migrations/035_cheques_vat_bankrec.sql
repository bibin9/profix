-- Post-dated cheques, VAT 201 filing and bank reconciliation on the server (functionality list, item 2).

-- Two system accounts for cheques: received ones sit in "Cheques in Hand" until the bank clears them,
-- issued ones in "Cheques Issued" until the bank pays them.
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '1270', 'Post-Dated Cheques Received', 'Asset', false, true, 'pdc_in' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'pdc_in')
ON CONFLICT DO NOTHING;
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '2165', 'Post-Dated Cheques Issued', 'Liability', false, true, 'pdc_out' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'pdc_out')
ON CONFLICT DO NOTHING;

CREATE TABLE pdc (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  direction    text NOT NULL CHECK (direction IN ('in','out')),
  party_id     text NOT NULL,
  cheque_no    text NOT NULL,
  bank_name    text NOT NULL,
  cheque_date  date NOT NULL,
  received_on  date NOT NULL,
  amount       numeric(18,2) NOT NULL CHECK (amount > 0),
  bank_account text NOT NULL,
  branch_id    text NOT NULL,
  status       text NOT NULL CHECK (status IN ('In hand','Deposited','Cleared','Bounced','Issued','Cancelled')),
  deposited_on date, cleared_on date, bounced_on date, cancelled_on date,
  reason       text,
  posted_by    text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, party_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, bank_account) REFERENCES account(company_id, code),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
-- the same cheque cannot be recorded twice for one customer or supplier (a cancelled one can be written again)
CREATE UNIQUE INDEX pdc_cheque ON pdc (company_id, direction, party_id, cheque_no) WHERE status <> 'Cancelled';
ALTER TABLE pdc ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON pdc USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE pdc_allocation (
  company_id text NOT NULL,
  pdc_id     text NOT NULL,
  doc_id     text NOT NULL,
  amount     numeric(18,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (company_id, pdc_id, doc_id),
  FOREIGN KEY (company_id, pdc_id) REFERENCES pdc(company_id, id)
);
ALTER TABLE pdc_allocation ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON pdc_allocation USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE pdc_history (
  company_id text NOT NULL,
  pdc_id     text NOT NULL,
  seq        integer NOT NULL,
  on_date    date NOT NULL,
  status     text NOT NULL,
  by_user    text,
  note       text,
  at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, pdc_id, seq),
  FOREIGN KEY (company_id, pdc_id) REFERENCES pdc(company_id, id)
);
ALTER TABLE pdc_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON pdc_history USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- A filed VAT 201 return: its period is locked for VAT documents, and its VAT moved to VAT Due to the FTA.
CREATE TABLE vat_return (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  period_id    text NOT NULL,
  label        text NOT NULL,
  period_from  date NOT NULL,
  period_to    date NOT NULL,
  filed_on     date NOT NULL,
  filed_by     text,
  out_vat      numeric(18,2) NOT NULL,
  in_vat       numeric(18,2) NOT NULL,
  payable      numeric(18,2) NOT NULL,
  journal_id   text,
  paid_on      date,
  paid_from    text,
  payment_journal_id text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, period_id),
  CHECK (period_from <= period_to)
);
ALTER TABLE vat_return ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON vat_return USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- Bank reconciliation: the statement date and balance per bank account, and the book entries ticked as on the statement.
CREATE TABLE bank_rec (
  company_id        text NOT NULL REFERENCES company(id),
  account           text NOT NULL,
  statement_date    date NOT NULL,
  statement_balance numeric(18,2) NOT NULL DEFAULT 0,
  version           integer NOT NULL DEFAULT 1,
  updated_by        text,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, account),
  FOREIGN KEY (company_id, account) REFERENCES account(company_id, code)
);
ALTER TABLE bank_rec ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON bank_rec USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE bank_rec_cleared (
  company_id text NOT NULL,
  account    text NOT NULL,
  entry_key  text NOT NULL,
  cleared_by text,
  cleared_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, account, entry_key),
  FOREIGN KEY (company_id, account) REFERENCES account(company_id, code)
);
ALTER TABLE bank_rec_cleared ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON bank_rec_cleared USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
