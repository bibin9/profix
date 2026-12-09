-- Supplier advances (Procurement > Supplier Advances) and customer advances (Finance > Customer Advances) as their own
-- documents: money paid to a supplier, or received from a customer, before the bill or invoice. Each is posted to the
-- advance account for that party (supplier_advance / customer_advance purposes), then set off against their bills or
-- invoices (recorded as an advance_application, like "Apply advance" on a bill or invoice), or, for a customer,
-- refunded. Every use is kept with the advance it came from, so each advance shows what is left of it.
CREATE TABLE party_advance (
  company_id   text NOT NULL,
  id           text NOT NULL,
  doc_no       text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('customer','supplier')),
  doc_date     date NOT NULL,
  party_id     text NOT NULL,
  branch_id    text NOT NULL,
  amount       numeric(18,2) NOT NULL CHECK (amount > 0),
  bank_account text NOT NULL,
  -- supplier advances: the share of each bill that recovers it (100 = from the next bill in full)
  recovery_pct numeric(5,2) CHECK (recovery_pct IS NULL OR (recovery_pct > 0 AND recovery_pct <= 100)),
  order_id     text,
  ref          text NOT NULL DEFAULT '' CHECK (length(ref) <= 60),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  posted_by    text,
  posted_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, party_id) REFERENCES party(company_id, id)
);
CREATE INDEX party_advance_party ON party_advance (company_id, party_id);
CREATE TABLE party_advance_use (
  company_id   text NOT NULL,
  id           text NOT NULL,
  advance_id   text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('apply','refund')),
  doc_id       text,           -- the invoice or bill it was set against (apply)
  application_id text,         -- its advance_application row (apply)
  doc_date     date NOT NULL,
  amount       numeric(18,2) NOT NULL CHECK (amount > 0),
  bank_account text,           -- refund: paid back from
  reason       text NOT NULL DEFAULT '' CHECK (length(reason) <= 200),
  posted_by    text,
  posted_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  CHECK ((kind = 'apply' AND doc_id IS NOT NULL) OR (kind = 'refund' AND bank_account IS NOT NULL)),
  FOREIGN KEY (company_id, advance_id) REFERENCES party_advance(company_id, id)
);
CREATE INDEX party_advance_use_adv ON party_advance_use (company_id, advance_id);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['party_advance','party_advance_use'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t || '_append_only', t);
  END LOOP;
END $$;
