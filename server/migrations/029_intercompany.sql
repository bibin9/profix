-- Inter-company charges and netting between companies of one group.
-- A charge is raised by one company on a sister company: the issuer books it as income and a receivable
-- from the group company, the sister books the same document as an expense and a payable to it, in one
-- transaction. Netting sets what a sister owes us against what we owe it, in both companies' books.

INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, a.code, a.name, a.type, false, true, a.purpose
  FROM company c
 CROSS JOIN (VALUES ('1260','Due from Group Companies','Asset','interco_ar'),
                    ('2160','Due to Group Companies','Liability','interco_ap'),
                    ('4060','Inter-company Income','Income','interco_income'),
                    ('6850','Inter-company Charges','Expense','interco_expense')) AS a(code, name, type, purpose)
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = a.purpose)
ON CONFLICT DO NOTHING;

-- One row in each company: 'out' in the company that raised it, 'in' in the company it was raised on.
-- Both rows share the id and document number. `settled` is how much netting has cleared.
CREATE TABLE interco_charge (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  direction    text NOT NULL CHECK (direction IN ('out','in')),
  peer_company text NOT NULL,
  peer_name    text NOT NULL,
  doc_date     date NOT NULL,
  branch_id    text NOT NULL,
  memo         text NOT NULL,
  account      text NOT NULL,
  net          numeric(18,2) NOT NULL CHECK (net > 0),
  vat          numeric(18,2) NOT NULL DEFAULT 0 CHECK (vat >= 0),
  total        numeric(18,2) NOT NULL,
  settled      numeric(18,2) NOT NULL DEFAULT 0 CHECK (settled >= 0 AND settled <= total),
  journal_id   text NOT NULL,
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id),
  FOREIGN KEY (company_id, account) REFERENCES account(company_id, code)
);
CREATE INDEX interco_charge_peer ON interco_charge (company_id, peer_company, direction);
ALTER TABLE interco_charge ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON interco_charge USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- A netting, recorded in both companies with the same id and number.
CREATE TABLE interco_netting (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  peer_company text NOT NULL,
  peer_name    text NOT NULL,
  net_date     date NOT NULL,
  amount       numeric(18,2) NOT NULL CHECK (amount > 0),
  journal_id   text NOT NULL,
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
ALTER TABLE interco_netting ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON interco_netting USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
