-- Two more screens that said "This step is not connected to the server yet" (31 Dec, found while fixing the bill of
-- materials): the Shift Roster and Custom Fields. Everything here is new; nothing that exists is changed.

-- Who works which shift on which day. No row: the person is off.
CREATE TABLE shift_roster (
  company_id  text NOT NULL REFERENCES company(id),
  emp_id      text NOT NULL,
  work_date   date NOT NULL,
  shift_id    text NOT NULL CHECK (shift_id IN ('sh-am', 'sh-pm', 'sh-off')),
  PRIMARY KEY (company_id, emp_id, work_date),
  FOREIGN KEY (company_id, emp_id) REFERENCES employee(company_id, id) ON DELETE CASCADE
);
CREATE INDEX shift_roster_day ON shift_roster (company_id, work_date);

-- A field the company added to its own records.
CREATE TABLE custom_field (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doctype      text NOT NULL CHECK (doctype IN ('customer', 'supplier', 'item', 'employee', 'so', 'po', 'invoice', 'project')),
  label        text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  type         text NOT NULL CHECK (type IN ('text', 'number', 'date', 'select', 'check')),
  options      jsonb NOT NULL DEFAULT '[]'::jsonb,
  required     boolean NOT NULL DEFAULT false,
  show_in_list boolean NOT NULL DEFAULT false,
  hint         text NOT NULL DEFAULT '',
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX custom_field_label ON custom_field (company_id, doctype, lower(label));

-- What was filled in on one record, by field id.
CREATE TABLE custom_value (
  company_id  text NOT NULL REFERENCES company(id),
  doctype     text NOT NULL,
  record_id   text NOT NULL,
  vals        jsonb NOT NULL,
  PRIMARY KEY (company_id, doctype, record_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shift_roster', 'custom_field', 'custom_value'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- A record that is deleted takes its extra values with it: an item code used again must not start with the old item's.
CREATE FUNCTION custom_value_gone() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM custom_value WHERE company_id = OLD.company_id AND doctype = ANY(string_to_array(TG_ARGV[0], ',')) AND record_id = to_jsonb(OLD) ->> TG_ARGV[1];
  RETURN NULL;
END $$;
CREATE TRIGGER custom_value_gone AFTER DELETE ON party FOR EACH ROW EXECUTE FUNCTION custom_value_gone('customer,supplier', 'id');
CREATE TRIGGER custom_value_gone AFTER DELETE ON item FOR EACH ROW EXECUTE FUNCTION custom_value_gone('item', 'sku');
CREATE TRIGGER custom_value_gone AFTER DELETE ON employee FOR EACH ROW EXECUTE FUNCTION custom_value_gone('employee', 'id');
CREATE TRIGGER custom_value_gone AFTER DELETE ON sales_order FOR EACH ROW EXECUTE FUNCTION custom_value_gone('so', 'id');
CREATE TRIGGER custom_value_gone AFTER DELETE ON purchase_order FOR EACH ROW EXECUTE FUNCTION custom_value_gone('po', 'id');
CREATE TRIGGER custom_value_gone AFTER DELETE ON sales_invoice FOR EACH ROW EXECUTE FUNCTION custom_value_gone('invoice', 'id');
CREATE TRIGGER custom_value_gone AFTER DELETE ON project FOR EACH ROW EXECUTE FUNCTION custom_value_gone('project', 'id');

-- The fields are settings, so a factory reset keeps them. What was filled in goes with the records.
DO $mig$
DECLARE kept text[] := factory_reset_kept();
BEGIN
  kept := kept || ARRAY(SELECT x FROM unnest(ARRAY['custom_field']::text[]) x WHERE NOT x = ANY(kept));
  EXECUTE format('CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L', format('SELECT %L::text[]', kept));
END
$mig$;
