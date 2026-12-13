-- Draft purchase orders and transfers can be deleted (BRD v1.2 stream G, decision of 13 Dec: "draft POs and transfers
-- deletable: yes"). The application role still has no DELETE right on purchase_order or transfer (db/grants.sql keeps
-- them revoked); instead this one function, with the owner's rights, deletes a single draft of the signed-in company and
-- refuses anything else. The API calls it only after its own check of role, branch, state and what uses the document
-- (routes/records.ts), so the rule is enforced twice. Posted, issued, received or referenced documents stay.
--
-- Additive: one new function, nothing changed in any table.

CREATE OR REPLACE FUNCTION delete_draft_document(p_type text, p_id text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c text := app_company_id(); st text;
BEGIN
  IF c IS NULL THEN RAISE EXCEPTION 'No company is signed in.'; END IF;
  IF p_type = 'purchase_order' THEN
    SELECT status INTO st FROM purchase_order WHERE company_id = c AND id = p_id FOR UPDATE;
    IF st IS NULL THEN RAISE EXCEPTION 'Purchase order not found.'; END IF;
    IF st <> 'draft' THEN RAISE EXCEPTION 'Only a draft purchase order can be deleted (this one is %).', st; END IF;
    IF EXISTS (SELECT 1 FROM goods_receipt WHERE company_id = c AND po_id = p_id)
       OR EXISTS (SELECT 1 FROM goods_receipt_line WHERE company_id = c AND po_id = p_id)
       OR EXISTS (SELECT 1 FROM purchase_bill WHERE company_id = c AND po_id = p_id)
       OR EXISTS (SELECT 1 FROM purchase_return WHERE company_id = c AND po_id = p_id)
       OR EXISTS (SELECT 1 FROM landed_voucher WHERE company_id = c AND po_id = p_id)
       OR EXISTS (SELECT 1 FROM journal WHERE company_id = c AND source_id = p_id)
       OR EXISTS (SELECT 1 FROM stock_move WHERE company_id = c AND doc_id = p_id) THEN
      RAISE EXCEPTION 'This purchase order has documents made from it and is kept.';
    END IF;
    DELETE FROM purchase_order_line WHERE company_id = c AND po_id = p_id;
    DELETE FROM purchase_order WHERE company_id = c AND id = p_id;
  ELSIF p_type = 'transfer' THEN
    SELECT status INTO st FROM transfer WHERE company_id = c AND id = p_id FOR UPDATE;
    IF st IS NULL THEN RAISE EXCEPTION 'Transfer not found.'; END IF;
    IF st <> 'draft' THEN RAISE EXCEPTION 'Only a draft transfer can be deleted (this one is %).', st; END IF;
    IF EXISTS (SELECT 1 FROM stock_move WHERE company_id = c AND doc_id = p_id)
       OR EXISTS (SELECT 1 FROM transfer_batch WHERE company_id = c AND transfer_id = p_id)
       OR EXISTS (SELECT 1 FROM journal WHERE company_id = c AND source_id = p_id) THEN
      RAISE EXCEPTION 'This transfer has moved stock and is kept.';
    END IF;
    DELETE FROM transfer_line WHERE company_id = c AND transfer_id = p_id;
    DELETE FROM transfer WHERE company_id = c AND id = p_id;
  ELSE
    RAISE EXCEPTION 'Only draft purchase orders and transfers are deleted here.';
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION delete_draft_document(text, text) FROM PUBLIC;
