-- BR-105 (20 Dec): amend a posted document on the same number. The amend reverses the old posting and hides the old
-- document (as Delete does), then posts the changed one. For the new one to take the number, the old row's number moves
-- aside (INV-2026-00001~DEL-2026-00004). That is the only change ever allowed to a posted row, and only to the one row the
-- amend names in its own transaction (app.amend_release, set with set_config(..., true) and gone at commit). Everything
-- else stays append-only, exactly as before.
CREATE OR REPLACE FUNCTION amend_release_ok(old_row jsonb, new_row jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('app.amend_release', true), '') <> ''
     AND current_setting('app.amend_release', true) = old_row->>'id'
     AND (new_row->>'doc_no') LIKE (old_row->>'doc_no') || '~%'
     AND (new_row - 'doc_no') = (old_row - 'doc_no')
$$;

CREATE OR REPLACE FUNCTION forbid_change_unless_amend() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND amend_release_ok(to_jsonb(OLD), to_jsonb(NEW)) THEN RETURN NEW; END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['goods_receipt','supplier_payment','delivery_note','customer_receipt'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change_unless_amend()', t || '_append_only', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Invoices cannot be deleted. Issue a credit note.'; END IF;
  IF amend_release_ok(to_jsonb(OLD), to_jsonb(NEW)) THEN RETURN NEW; END IF;
  IF (NEW.doc_no, NEW.doc_date, NEW.customer_id, NEW.subtotal, NEW.vat, NEW.total, NEW.sale_type, NEW.salesman_id)
     IS DISTINCT FROM (OLD.doc_no, OLD.doc_date, OLD.customer_id, OLD.subtotal, OLD.vat, OLD.total, OLD.sale_type, OLD.salesman_id)
    THEN RAISE EXCEPTION 'A posted invoice cannot be changed. Issue a credit note.'; END IF;
  RETURN NEW;
END $$;
