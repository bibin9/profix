-- Batch and expiry tracking. Switched on for the company (some trades never need it), then per item.
-- A batch number belongs to one item and carries its manufacturing and expiry dates company-wide;
-- stock of each batch is held per warehouse. Every stock movement of a batch item names its batch.
ALTER TABLE company ADD COLUMN batch_tracking boolean NOT NULL DEFAULT false;
ALTER TABLE company ADD COLUMN expiry_alert_days integer NOT NULL DEFAULT 30 CHECK (expiry_alert_days BETWEEN 0 AND 365);
ALTER TABLE item ADD COLUMN batch_tracked boolean NOT NULL DEFAULT false;
ALTER TABLE item ADD COLUMN has_expiry boolean NOT NULL DEFAULT false;
ALTER TABLE item ADD CONSTRAINT item_expiry_needs_batch CHECK (NOT has_expiry OR batch_tracked);

CREATE TABLE item_batch (
  company_id  text NOT NULL,
  sku         text NOT NULL,
  batch_no    text NOT NULL,
  mfg_date    date,
  expiry_date date,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, sku, batch_no),
  CHECK (expiry_date IS NULL OR mfg_date IS NULL OR expiry_date > mfg_date),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE TABLE stock_batch (
  company_id text NOT NULL,
  sku        text NOT NULL,
  wh         text NOT NULL,
  batch_no   text NOT NULL,
  on_hand    numeric(18,4) NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  PRIMARY KEY (company_id, sku, wh, batch_no),
  FOREIGN KEY (company_id, sku, batch_no) REFERENCES item_batch(company_id, sku, batch_no),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id)
);
ALTER TABLE stock_move ADD COLUMN batch_no text;

-- Batches sent on a transfer, so the receiving warehouse gets the same batches.
CREATE TABLE transfer_batch (
  company_id  text NOT NULL,
  transfer_id text NOT NULL,
  line_no     integer NOT NULL,
  batch_no    text NOT NULL,
  dispatched  numeric(18,4) NOT NULL CHECK (dispatched > 0),
  received    numeric(18,4) NOT NULL DEFAULT 0 CHECK (received >= 0),
  PRIMARY KEY (company_id, transfer_id, line_no, batch_no),
  CHECK (received <= dispatched)
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['item_batch','stock_batch','transfer_batch'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
