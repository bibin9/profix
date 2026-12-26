-- 26 Dec 2026 (client): a fixed asset and a prepaid cost schedule can be edited while they are open. Both tables were
-- append-only because nothing could edit them. What the books were worked out from still never changes: an asset once a
-- month is depreciated keeps all but its name and category, and is closed once sold or scrapped; a schedule once paid or
-- charged keeps its amount and where it is booked, and once a month is charged its months. Neither is ever deleted, and
-- the posted months (asset_depreciation, asset_disposal, amortization_post) stay append-only.
CREATE OR REPLACE FUNCTION fixed_asset_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A fixed asset cannot be deleted. Dispose of it.'; END IF;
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

CREATE OR REPLACE FUNCTION amortization_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE charged boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A prepaid cost schedule cannot be deleted.'; END IF;
  IF (NEW.company_id, NEW.id, NEW.doc_no, NEW.prepaid_account, NEW.paid_from, NEW.open_journal_no, NEW.created_on, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.company_id, OLD.id, OLD.doc_no, OLD.prepaid_account, OLD.paid_from, OLD.open_journal_no, OLD.created_on, OLD.created_by, OLD.created_at)
    THEN RAISE EXCEPTION 'The number, payment and origin of a schedule cannot change.'; END IF;
  charged := EXISTS (SELECT 1 FROM amortization_post x WHERE x.company_id = OLD.company_id AND x.amortization_id = OLD.id);
  IF (charged OR OLD.open_journal_no IS NOT NULL) AND (NEW.amount, NEW.branch_id, NEW.cost_centre) IS DISTINCT FROM (OLD.amount, OLD.branch_id, OLD.cost_centre)
    THEN RAISE EXCEPTION 'A schedule already in the books keeps its amount and cost centre.'; END IF;
  IF charged AND (NEW.start_month, NEW.months) IS DISTINCT FROM (OLD.start_month, OLD.months)
    THEN RAISE EXCEPTION 'A schedule already being charged keeps its months.'; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS fixed_asset_append_only ON fixed_asset;
CREATE TRIGGER fixed_asset_guard BEFORE UPDATE OR DELETE ON fixed_asset FOR EACH ROW EXECUTE FUNCTION fixed_asset_guard();
DROP TRIGGER IF EXISTS amortization_append_only ON amortization;
CREATE TRIGGER amortization_guard BEFORE UPDATE OR DELETE ON amortization FOR EACH ROW EXECUTE FUNCTION amortization_guard();
