-- Fixed assets on the server (Finance > Fixed Assets, full test 9 Dec): equipment, furniture and vehicles depreciated
-- straight-line each month to their salvage value (Dr Depreciation, Cr Accumulated Depreciation), and sold or scrapped
-- with the gain or loss booked. The purchase itself is booked through its bill or a journal.
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, v.code, v.name, v.type, false, true, v.purpose FROM company c
 CROSS JOIN (VALUES ('1590','Accumulated Depreciation','Asset','acc_dep'), ('6950','Depreciation','Expense','depreciation'),
                    ('4200','Gain on Disposal of Assets','Income','disposal_gain'), ('6960','Loss on Disposal of Assets','Expense','disposal_loss')) AS v(code, name, type, purpose)
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = v.purpose)
ON CONFLICT DO NOTHING;

CREATE TABLE fixed_asset (
  company_id     text NOT NULL REFERENCES company(id),
  id             text NOT NULL,
  doc_no         text NOT NULL,
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  category       text NOT NULL,
  account        text NOT NULL,
  branch_id      text NOT NULL,
  purchase_date  date NOT NULL,
  cost           numeric(18,2) NOT NULL CHECK (cost > 0),
  salvage        numeric(18,2) NOT NULL DEFAULT 0 CHECK (salvage >= 0),
  life_months    integer NOT NULL CHECK (life_months BETWEEN 1 AND 600),
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  CHECK (salvage < cost)
);
CREATE TABLE asset_depreciation (
  company_id  text NOT NULL,
  asset_id    text NOT NULL,
  month       text NOT NULL CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  journal_no  text,
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, asset_id, month),
  FOREIGN KEY (company_id, asset_id) REFERENCES fixed_asset(company_id, id)
);
CREATE TABLE asset_disposal (
  company_id  text NOT NULL,
  asset_id    text NOT NULL,
  disposed_on date NOT NULL,
  proceeds    numeric(18,2) NOT NULL CHECK (proceeds >= 0),
  bank        text,
  gain_loss   numeric(18,2) NOT NULL,
  journal_no  text,
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, asset_id),
  FOREIGN KEY (company_id, asset_id) REFERENCES fixed_asset(company_id, id)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['fixed_asset','asset_depreciation','asset_disposal'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t || '_append_only', t);
  END LOOP;
END $$;
