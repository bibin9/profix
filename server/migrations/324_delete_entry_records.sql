-- 27 Dec 2026 (client: "every entry screen must have Edit and Delete"): a fixed asset with nothing depreciated or disposed
-- of, an expense claim nobody has decided yet, a recurring profile that made nothing yet and a prepaid schedule with nothing
-- in the books can be deleted. The application role still has no DELETE right on
-- any of them (db/grants.sql); this one function, with the owner's rights, deletes a single such record of the signed-in
-- company and refuses anything else. The API calls it only after its own check (routes/records.ts).
CREATE OR REPLACE FUNCTION fixed_asset_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM asset_depreciation d WHERE d.company_id = OLD.company_id AND d.asset_id = OLD.id)
       OR EXISTS (SELECT 1 FROM asset_disposal d WHERE d.company_id = OLD.company_id AND d.asset_id = OLD.id)
       OR EXISTS (SELECT 1 FROM journal j WHERE j.company_id = OLD.company_id AND j.source_id = OLD.id)
      THEN RAISE EXCEPTION 'A fixed asset in the books cannot be deleted. Dispose of it.'; END IF;
    RETURN OLD;
  END IF;
  IF (NEW.company_id, NEW.id, NEW.doc_no, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.company_id, OLD.id, OLD.doc_no, OLD.created_by, OLD.created_at)
    THEN RAISE EXCEPTION 'The number and origin of a fixed asset cannot change.'; END IF;
  IF EXISTS (SELECT 1 FROM asset_disposal d WHERE d.company_id = OLD.company_id AND d.asset_id = OLD.id)
    THEN RAISE EXCEPTION 'A disposed asset cannot be changed.'; END IF;
  IF (NEW.account, NEW.branch_id, NEW.purchase_date, NEW.cost, NEW.salvage, NEW.life_months)
     IS DISTINCT FROM (OLD.account, OLD.branch_id, OLD.purchase_date, OLD.cost, OLD.salvage, OLD.life_months)
     AND EXISTS (SELECT 1 FROM asset_depreciation d WHERE d.company_id = OLD.company_id AND d.asset_id = OLD.id)
    THEN RAISE EXCEPTION 'An asset already being depreciated keeps its cost, dates and accounts.'; END IF;
  RETURN NEW;
END $$;

-- a claim's lines are still never changed; they go only with a claim that was not decided
CREATE OR REPLACE FUNCTION expense_claim_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM expense_claim c WHERE c.company_id = OLD.company_id AND c.id = OLD.claim_id AND c.status = 'Submitted') THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'expense_claim_line is append-only';
END $$;
DROP TRIGGER IF EXISTS expense_claim_line_append_only ON expense_claim_line;
CREATE TRIGGER expense_claim_line_append_only BEFORE UPDATE OR DELETE ON expense_claim_line FOR EACH ROW EXECUTE FUNCTION expense_claim_line_guard();

CREATE OR REPLACE FUNCTION amortization_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE charged boolean;
BEGIN
  charged := EXISTS (SELECT 1 FROM amortization_post x WHERE x.company_id = OLD.company_id AND x.amortization_id = OLD.id);
  IF TG_OP = 'DELETE' THEN
    IF charged OR OLD.open_journal_no IS NOT NULL THEN RAISE EXCEPTION 'A prepaid cost schedule in the books cannot be deleted.'; END IF;
    RETURN OLD;
  END IF;
  IF (NEW.company_id, NEW.id, NEW.doc_no, NEW.prepaid_account, NEW.paid_from, NEW.open_journal_no, NEW.created_on, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.company_id, OLD.id, OLD.doc_no, OLD.prepaid_account, OLD.paid_from, OLD.open_journal_no, OLD.created_on, OLD.created_by, OLD.created_at)
    THEN RAISE EXCEPTION 'The number, payment and origin of a schedule cannot change.'; END IF;
  IF (charged OR OLD.open_journal_no IS NOT NULL) AND (NEW.amount, NEW.branch_id, NEW.cost_centre) IS DISTINCT FROM (OLD.amount, OLD.branch_id, OLD.cost_centre)
    THEN RAISE EXCEPTION 'A schedule already in the books keeps its amount and cost centre.'; END IF;
  IF charged AND (NEW.start_month, NEW.months) IS DISTINCT FROM (OLD.start_month, OLD.months)
    THEN RAISE EXCEPTION 'A schedule already being charged keeps its months.'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION delete_open_record(p_type text, p_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c text := app_company_id(); st text;
BEGIN
  IF c IS NULL THEN RAISE EXCEPTION 'No company is signed in.'; END IF;
  IF p_type = 'fixed_asset' THEN
    PERFORM 1 FROM fixed_asset WHERE company_id = c AND id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Fixed asset not found.'; END IF;
    DELETE FROM fixed_asset WHERE company_id = c AND id = p_id;   -- the guard above refuses one in the books
  ELSIF p_type = 'expense_claim' THEN
    SELECT status INTO st FROM expense_claim WHERE company_id = c AND id = p_id FOR UPDATE;
    IF st IS NULL THEN RAISE EXCEPTION 'Expense claim not found.'; END IF;
    IF st <> 'Submitted' OR EXISTS (SELECT 1 FROM journal WHERE company_id = c AND source_id = p_id)
      THEN RAISE EXCEPTION 'Only an expense claim that was not decided can be deleted (this one is %).', st; END IF;
    DELETE FROM expense_claim_line WHERE company_id = c AND claim_id = p_id;
    DELETE FROM expense_claim WHERE company_id = c AND id = p_id;
  ELSIF p_type = 'recurring_profile' THEN
    PERFORM 1 FROM recurring_profile WHERE company_id = c AND id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Recurring document not found.'; END IF;
    DELETE FROM recurring_profile WHERE company_id = c AND id = p_id;   -- one that made anything has runs, whose key refuses it
  ELSIF p_type = 'amortization' THEN
    PERFORM 1 FROM amortization WHERE company_id = c AND id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Prepaid cost schedule not found.'; END IF;
    DELETE FROM amortization WHERE company_id = c AND id = p_id;   -- the guard above refuses one in the books
  ELSE
    RAISE EXCEPTION 'This kind of record is not deleted here.';
  END IF;
END $$;
