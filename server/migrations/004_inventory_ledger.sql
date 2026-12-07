-- Inventory and the general ledger.
-- Costing: moving weighted average per item for the whole company (as in the PROfix prototype),
-- recalculated on every receipt. Stock in transit counts towards the item's quantity, so a
-- transfer never changes the average. Stock may not go negative.
-- Stock ledger and journal patterns adapted from SuperFixERP (003_stock.sql, 011_accounting.sql).

-- Company-wide average cost and the quantity it covers (all warehouses plus goods in transit).
CREATE TABLE item_cost (
  company_id text NOT NULL,
  sku        text NOT NULL,
  qty        numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty >= 0),
  avg_cost   numeric(18,4) NOT NULL DEFAULT 0 CHECK (avg_cost >= 0),
  PRIMARY KEY (company_id, sku),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);

-- On hand per warehouse. reserved = held for confirmed sales orders (used from the sales step).
CREATE TABLE stock_balance (
  company_id text NOT NULL,
  sku        text NOT NULL,
  wh         text NOT NULL,
  on_hand    numeric(18,4) NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved   numeric(18,4) NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  last_move_at timestamptz,
  PRIMARY KEY (company_id, sku, wh),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id)
);

-- The stock ledger. Append-only: corrections are new movements.
CREATE TABLE stock_move (
  id          bigserial PRIMARY KEY,
  company_id  text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now(),
  move_date   date NOT NULL,
  sku         text NOT NULL,
  wh          text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('opening','receipt','issue','return_in','return_out','adjust_in','adjust_out','transfer_out','transfer_in')),
  qty_in      numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty_in >= 0),
  qty_out     numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty_out >= 0),
  unit_cost   numeric(18,4) NOT NULL CHECK (unit_cost >= 0),
  value       numeric(18,2) NOT NULL,
  balance_qty numeric(18,4) NOT NULL,
  doc_type    text NOT NULL,
  doc_id      text NOT NULL,
  doc_no      text NOT NULL,
  party_id    text,
  user_id     text,
  CHECK ((qty_in > 0) <> (qty_out > 0)),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id)
);
CREATE INDEX stock_move_item ON stock_move (company_id, sku, wh, move_date, id);
CREATE INDEX stock_move_doc ON stock_move (company_id, doc_id);
CREATE TRIGGER stock_move_append_only BEFORE UPDATE OR DELETE ON stock_move FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- General ledger. A journal must balance; posted journals are never changed (reverse instead).
CREATE TABLE journal (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  journal_date date NOT NULL,
  branch_id   text NOT NULL,
  source_type text NOT NULL,
  source_id   text NOT NULL,
  narration   text NOT NULL DEFAULT '',
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
CREATE INDEX journal_source ON journal (company_id, source_id);

CREATE TABLE journal_line (
  id          bigserial PRIMARY KEY,
  company_id  text NOT NULL,
  journal_id  text NOT NULL,
  account     text NOT NULL,
  branch_id   text NOT NULL,
  debit       numeric(18,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit      numeric(18,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  party_id    text,
  narration   text,
  CHECK ((debit > 0) <> (credit > 0)),
  FOREIGN KEY (company_id, journal_id) REFERENCES journal(company_id, id),
  FOREIGN KEY (company_id, account) REFERENCES account(company_id, code)
);
CREATE INDEX journal_line_account ON journal_line (company_id, account);
CREATE TRIGGER journal_append_only BEFORE UPDATE OR DELETE ON journal FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER journal_line_append_only BEFORE UPDATE OR DELETE ON journal_line FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Checked at commit: every journal balances, whatever code wrote it.
CREATE OR REPLACE FUNCTION journal_must_balance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE dr numeric; cr numeric;
BEGIN
  SELECT coalesce(sum(debit),0), coalesce(sum(credit),0) INTO dr, cr FROM journal_line
   WHERE company_id = NEW.company_id AND journal_id = NEW.journal_id;
  IF dr <> cr THEN RAISE EXCEPTION 'Journal % does not balance (debit %, credit %)', NEW.journal_id, dr, cr; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_line_balanced AFTER INSERT ON journal_line DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION journal_must_balance();

-- Transfers between warehouses: draft, dispatched (stock in transit), partly received, received.
CREATE TABLE transfer (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  from_wh     text NOT NULL,
  to_wh       text NOT NULL,
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','dispatched','partly_received','received','cancelled')),
  notes       text NOT NULL DEFAULT '',
  created_by  text,
  dispatched_by text, dispatched_at timestamptz,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  CHECK (from_wh <> to_wh),
  FOREIGN KEY (company_id, from_wh) REFERENCES warehouse(company_id, id),
  FOREIGN KEY (company_id, to_wh) REFERENCES warehouse(company_id, id)
);

CREATE TABLE transfer_line (
  company_id  text NOT NULL,
  transfer_id text NOT NULL,
  line_no     integer NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  dispatched_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (dispatched_qty >= 0),
  received_qty   numeric(18,4) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  -- Average cost at dispatch: the receipt comes in at the same cost, so goods in transit clears to zero.
  unit_cost   numeric(18,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, transfer_id, line_no),
  CHECK (received_qty <= dispatched_qty),
  FOREIGN KEY (company_id, transfer_id) REFERENCES transfer(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);

-- Lines of a transfer can be replaced only while it is a draft; after dispatch they are a record.
CREATE OR REPLACE FUNCTION transfer_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM transfer WHERE company_id = OLD.company_id AND id = OLD.transfer_id;
  IF st IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'Lines of a % transfer cannot be removed', st; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER transfer_line_delete_guard BEFORE DELETE ON transfer_line FOR EACH ROW EXECUTE FUNCTION transfer_line_guard();

-- Stock adjustments and opening stock: count differences, damage, write-off, opening balances.
CREATE TABLE stock_adjustment (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  wh          text NOT NULL,
  reason      text NOT NULL CHECK (reason IN ('opening','count','damage','write_off','found','other')),
  notes       text NOT NULL DEFAULT '',
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id)
);
CREATE TABLE stock_adjustment_line (
  company_id    text NOT NULL,
  adjustment_id text NOT NULL,
  line_no       integer NOT NULL,
  sku           text NOT NULL,
  -- Positive adds stock, negative removes it.
  qty           numeric(18,4) NOT NULL CHECK (qty <> 0),
  unit_cost     numeric(18,4) NOT NULL CHECK (unit_cost >= 0),
  PRIMARY KEY (company_id, adjustment_id, line_no),
  FOREIGN KEY (company_id, adjustment_id) REFERENCES stock_adjustment(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE TRIGGER stock_adjustment_append_only BEFORE UPDATE OR DELETE ON stock_adjustment FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER stock_adjustment_line_append_only BEFORE UPDATE OR DELETE ON stock_adjustment_line FOR EACH ROW EXECUTE FUNCTION forbid_change();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['item_cost','stock_balance','stock_move','journal','journal_line','transfer','transfer_line','stock_adjustment','stock_adjustment_line']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
