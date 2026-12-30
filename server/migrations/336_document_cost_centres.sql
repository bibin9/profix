-- 29 Dec (client: "cost centre selection common / line wise selection, sales / purchase / journal"): a cost centre chosen for the
-- whole document, and one chosen for a line in place of it. NULL = none chosen: the entries take the item's, the project's, the
-- customer's or supplier's, then the salesman's, as posted. Nothing already posted changes.
ALTER TABLE sales_order         ADD COLUMN cost_centre text;
ALTER TABLE sales_line          ADD COLUMN cost_centre text;
ALTER TABLE sales_invoice       ADD COLUMN cost_centre text;
ALTER TABLE sales_invoice_line  ADD COLUMN cost_centre text;
ALTER TABLE credit_note         ADD COLUMN cost_centre text;
ALTER TABLE purchase_order      ADD COLUMN cost_centre text;
ALTER TABLE purchase_order_line ADD COLUMN cost_centre text;
ALTER TABLE purchase_bill       ADD COLUMN cost_centre text;
ALTER TABLE purchase_bill_line  ADD COLUMN cost_centre text;
ALTER TABLE purchase_return     ADD COLUMN cost_centre text;

-- where a cost centre is used on a document, so it is switched off and not deleted
CREATE FUNCTION cost_centre_on_document(cid text, c text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM sales_order WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM sales_line WHERE company_id = cid AND cost_centre = c)
      OR EXISTS (SELECT 1 FROM sales_invoice WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM sales_invoice_line WHERE company_id = cid AND cost_centre = c)
      OR EXISTS (SELECT 1 FROM credit_note WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM purchase_return WHERE company_id = cid AND cost_centre = c)
      OR EXISTS (SELECT 1 FROM purchase_order WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM purchase_order_line WHERE company_id = cid AND cost_centre = c)
      OR EXISTS (SELECT 1 FROM purchase_bill WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM purchase_bill_line WHERE company_id = cid AND cost_centre = c)
$$;
CREATE OR REPLACE FUNCTION made_cost_centre_gone() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c text := OLD.cost_centre; cid text := OLD.company_id;
BEGIN
  IF c IS NULL THEN RETURN OLD; END IF;
  IF EXISTS (SELECT 1 FROM journal_line WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM item WHERE company_id = cid AND cost_centre = c)
     OR EXISTS (SELECT 1 FROM party WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM bank_account WHERE company_id = cid AND cost_centre = c)
     OR EXISTS (SELECT 1 FROM amortization WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM budget WHERE company_id = cid AND cc = c)
     OR EXISTS (SELECT 1 FROM employee WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM department WHERE company_id = cid AND cost_centre = c)
     OR cost_centre_on_document(cid, c)
  THEN UPDATE list_value SET active = false, version = version + 1 WHERE company_id = cid AND list = 'cost_centre' AND code = c AND made_for IN ('department','project') AND active;
  ELSE DELETE FROM list_value WHERE company_id = cid AND list = 'cost_centre' AND code = c AND made_for IN ('department','project');
  END IF;
  RETURN OLD;
END $$;
