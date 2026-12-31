-- Manufacturing on the server (31 Dec, client: "This step is not connected to the server yet" on New bill of materials):
-- bills of materials, work orders with their production runs, and subcontract orders. Until now these screens worked only
-- in the browser demo. Everything here is new; nothing that exists is changed.

-- The recipe of an item we make: its components, and the work it takes. Shared by every branch, like the item itself.
CREATE TABLE bom (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),          -- how many the recipe makes
  operations  jsonb NOT NULL DEFAULT '[]'::jsonb,              -- [{ name, minutes, ratePerHour }]
  is_default  boolean NOT NULL DEFAULT false,
  active      boolean NOT NULL DEFAULT true,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE UNIQUE INDEX bom_default ON bom (company_id, sku) WHERE is_default;
CREATE TABLE bom_line (
  company_id  text NOT NULL,
  bom_id      text NOT NULL,
  line_no     integer NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (company_id, bom_id, line_no),
  UNIQUE (company_id, bom_id, sku),
  FOREIGN KEY (company_id, bom_id) REFERENCES bom(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE INDEX bom_line_item ON bom_line (company_id, sku);

-- An order to make a quantity: saved as a draft, submitted, then made in one or more runs.
CREATE TABLE work_order (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  bom_id      text NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  wh          text NOT NULL,                                   -- materials come from here and the goods arrive here
  branch_id   text NOT NULL,
  planned     date NOT NULL,
  status      text NOT NULL CHECK (status IN ('Draft','Not started','In process','Completed','Cancelled')),
  mr_ids      text[] NOT NULL DEFAULT '{}',
  version     integer NOT NULL DEFAULT 1,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, bom_id) REFERENCES bom(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
CREATE INDEX work_order_bom ON work_order (company_id, bom_id);

-- What was made on a work order, and what it cost. Posted with its stock and ledger entries, so it is never changed.
CREATE TABLE production_run (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  work_order_id text NOT NULL,
  doc_date    date NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  material    numeric(18,2) NOT NULL,
  ops_cost    numeric(18,2) NOT NULL,
  unit_cost   numeric(18,4) NOT NULL,
  used        jsonb NOT NULL,                                  -- [{ sku, qty }]
  note        text NOT NULL DEFAULT '',                        -- the quality inspection it passed
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, work_order_id) REFERENCES work_order(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE INDEX production_run_order ON production_run (company_id, work_order_id);

-- Our stock held at a subcontractor's premises. Kept inactive, so no other document can take goods from it or put goods in it.
ALTER TABLE warehouse ADD COLUMN subcontractor_id text;
ALTER TABLE warehouse ADD CONSTRAINT warehouse_subcontractor FOREIGN KEY (company_id, subcontractor_id) REFERENCES party(company_id, id);
CREATE UNIQUE INDEX warehouse_subcontractor_once ON warehouse (company_id, subcontractor_id, branch_id) WHERE subcontractor_id IS NOT NULL;

-- An outside workshop makes the goods from our materials and bills only for the work.
CREATE TABLE subcontract_order (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  expected    date NOT NULL,
  supplier_id text NOT NULL,
  bom_id      text NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  rate        numeric(18,4) NOT NULL CHECK (rate > 0),         -- their charge per finished unit, before VAT
  wh          text NOT NULL,
  sub_wh      text,
  branch_id   text NOT NULL,
  status      text NOT NULL CHECK (status IN ('Draft','To send','At subcontractor','Partly received','Received','Cancelled')),
  version     integer NOT NULL DEFAULT 1,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, supplier_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, bom_id) REFERENCES bom(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id),
  FOREIGN KEY (company_id, sub_wh) REFERENCES warehouse(company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
CREATE INDEX subcontract_order_bom ON subcontract_order (company_id, bom_id);
CREATE TABLE subcontract_sent (
  company_id  text NOT NULL,
  subcontract_id text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (company_id, subcontract_id, doc_no, sku),
  FOREIGN KEY (company_id, subcontract_id) REFERENCES subcontract_order(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE TABLE subcontract_receipt (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  subcontract_id text NOT NULL,
  doc_date    date NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  material    numeric(18,2) NOT NULL,
  service     numeric(18,2) NOT NULL,
  unit_cost   numeric(18,4) NOT NULL,
  used        jsonb NOT NULL,
  bill_id     text,                                            -- the supplier bill for the work
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, subcontract_id) REFERENCES subcontract_order(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku),
  FOREIGN KEY (company_id, bill_id) REFERENCES purchase_bill(company_id, id)
);
CREATE INDEX subcontract_receipt_order ON subcontract_receipt (company_id, subcontract_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bom','bom_line','work_order','production_run','subcontract_order','subcontract_sent','subcontract_receipt'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- The work put into goods made here goes into their cost; this account takes the other side (against wages and overheads).
-- Code 5200 as in the standard chart, or the next free one where the company uses 5200 for something else.
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id,
       (SELECT g::text FROM generate_series(5200, 5299) g WHERE NOT EXISTS (SELECT 1 FROM account a WHERE a.company_id = c.id AND a.code = g::text) ORDER BY g LIMIT 1),
       CASE WHEN EXISTS (SELECT 1 FROM account a WHERE a.company_id = c.id AND lower(a.name) = 'manufacturing overhead absorbed') THEN 'Manufacturing Overhead Absorbed (PROfix)' ELSE 'Manufacturing Overhead Absorbed' END,
       'Expense', false, true, 'mfg_absorbed'
  FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'mfg_absorbed')
ON CONFLICT DO NOTHING;
