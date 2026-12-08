-- Serial numbers and pick lists on the server (functionality list, item 3).

-- One row per unit of a serial-tracked item. A unit gets its number when it first comes into the company
-- (receipt, opening stock, count gain) and keeps it: a transfer moves it, a sale or write-off takes it out,
-- a customer return brings the same unit back.
CREATE TABLE item_serial (
  company_id   text NOT NULL REFERENCES company(id),
  serial_no    text NOT NULL,
  sku          text NOT NULL,
  seq          integer NOT NULL,
  status       text NOT NULL CHECK (status IN ('in_stock','in_transit','out')),
  wh           text,
  received_on  date NOT NULL,
  in_doc_type  text NOT NULL,
  in_doc_no    text NOT NULL,
  out_date     date,
  out_kind     text,
  out_doc_type text,
  out_doc_id   text,
  out_doc_no   text,
  party_id     text,
  transit_doc  text,
  last_wh      text,            -- where it last was: limits who sees a unit that has left
  PRIMARY KEY (company_id, serial_no),
  UNIQUE (company_id, sku, seq),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE INDEX item_serial_stock ON item_serial (company_id, sku, wh, status, seq);
ALTER TABLE item_serial ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON item_serial USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- Pick lists: the goods of several confirmed sales orders gathered in one walk round a warehouse.
CREATE TABLE pick_list (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  doc_date     date NOT NULL,
  wh           text NOT NULL,
  branch_id    text NOT NULL,
  status       text NOT NULL CHECK (status IN ('Open','Picked','Delivered','Cancelled')),
  picker       text NOT NULL DEFAULT '',
  created_by   text,
  picked_on    date,
  delivered_on date,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
ALTER TABLE pick_list ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON pick_list USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- What each order gets from each item line of the list (qty to pick; picked once confirmed).
CREATE TABLE pick_list_line (
  company_id  text NOT NULL,
  pick_id     text NOT NULL,
  so_id       text NOT NULL,
  so_line_no  integer NOT NULL,
  sku         text NOT NULL,
  bin         text NOT NULL DEFAULT '',
  batch_no    text,
  qty         numeric(18,4) NOT NULL CHECK (qty >= 0),
  short       numeric(18,4) NOT NULL DEFAULT 0 CHECK (short >= 0),
  picked      numeric(18,4),
  invoice_id  text,
  PRIMARY KEY (company_id, pick_id, so_id, so_line_no),
  FOREIGN KEY (company_id, pick_id) REFERENCES pick_list(company_id, id)
);
ALTER TABLE pick_list_line ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON pick_list_line USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
