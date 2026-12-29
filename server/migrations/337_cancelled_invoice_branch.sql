-- 29 Dec, combined check: Cancelled Invoices showed a branch manager the deleted invoices of every branch. A deleted invoice is
-- hidden from the app by row security, so its branch is read here, and only for the company of the signed-in session.
CREATE FUNCTION deleted_invoice_branches()
RETURNS TABLE (id text, branch_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.id, v.branch_id FROM hidden_doc h JOIN sales_invoice v ON v.company_id = h.company_id AND v.id = h.id
   WHERE h.company_id = app_company_id() AND h.kind = 'sales_invoice'
$$;
