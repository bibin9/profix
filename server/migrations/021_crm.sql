-- CRM on the server: enquiries (what a customer asked for, before the quotation) and pipeline deals with their stages.
CREATE TABLE enquiry (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  customer_id text NOT NULL,
  source      text NOT NULL,
  subject     text NOT NULL DEFAULT '',
  owner       text NOT NULL DEFAULT '',
  wh          text,
  status      text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Quoted','Lost')),
  quote_id    text,
  lost_reason text,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, quote_id) REFERENCES quotation(company_id, id)
);
CREATE TABLE enquiry_line (
  company_id  text NOT NULL,
  enquiry_id  text NOT NULL,
  line_no     integer NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  unit_price  numeric(18,4) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  PRIMARY KEY (company_id, enquiry_id, line_no),
  FOREIGN KEY (company_id, enquiry_id) REFERENCES enquiry(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE TABLE deal (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  title       text NOT NULL,
  customer_id text NOT NULL,
  owner       text NOT NULL DEFAULT '',
  stage       text NOT NULL DEFAULT 'Lead' CHECK (stage IN ('Lead','Qualified','Proposal','Negotiation','Won','Lost')),
  created     date NOT NULL,
  expected_close date NOT NULL,
  wh          text,
  amount      numeric(18,2) CHECK (amount >= 0),
  source      text NOT NULL DEFAULT '',
  lost_reason text,
  next_step   text NOT NULL DEFAULT '',
  so_id       text,
  created_by  text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, so_id) REFERENCES sales_order(company_id, id)
);
CREATE TABLE deal_line (
  company_id  text NOT NULL,
  deal_id     text NOT NULL,
  line_no     integer NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  unit_price  numeric(18,4) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  PRIMARY KEY (company_id, deal_id, line_no),
  FOREIGN KEY (company_id, deal_id) REFERENCES deal(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE TABLE deal_stage_log (
  company_id  text NOT NULL,
  deal_id     text NOT NULL,
  seq         integer NOT NULL,
  at_date     date NOT NULL,
  stage       text NOT NULL,
  by_user     text,
  PRIMARY KEY (company_id, deal_id, seq),
  FOREIGN KEY (company_id, deal_id) REFERENCES deal(company_id, id)
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['enquiry','enquiry_line','deal','deal_line','deal_stage_log']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
