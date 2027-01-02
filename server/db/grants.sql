-- Re-applied after every migration run (src/migrate.ts). The application role never owns
-- tables, so row-level security applies to it, and it can never change append-only records.
-- Pattern adapted from SuperFixERP (db/grants.sql).
GRANT USAGE ON SCHEMA public TO profix_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO profix_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO profix_app;
REVOKE ALL ON schema_migration FROM profix_app;
REVOKE UPDATE, DELETE ON audit_log FROM profix_app;
-- Companies are created and closed by the platform (owner connection), not by a company's own users.
REVOKE INSERT, DELETE ON company FROM profix_app;
GRANT EXECUTE ON FUNCTION auth_find_user(text), auth_session(text), auth_end_session(text), app_company_id() TO profix_app;
GRANT EXECUTE ON FUNCTION company_create(text, text, text, text), company_group(text) TO profix_app;
-- Posted stock and accounting records are never changed or deleted; corrections are new entries.
REVOKE UPDATE, DELETE ON stock_move, journal, journal_line, stock_adjustment, stock_adjustment_line FROM profix_app;
-- client notes 17 Dec: a journal line's VAT, kept with the journal (never changed)
REVOKE UPDATE, DELETE ON journal_tax_line FROM profix_app;
REVOKE DELETE ON transfer FROM profix_app;
REVOKE UPDATE, DELETE ON goods_receipt, goods_receipt_line, purchase_bill_line, supplier_payment, supplier_payment_allocation FROM profix_app;
-- BR-105: an amend moves the old document's number aside (migration 154); its trigger refuses every other change
GRANT UPDATE (doc_no) ON goods_receipt, supplier_payment TO profix_app;
REVOKE DELETE ON purchase_order, purchase_bill FROM profix_app;
REVOKE UPDATE, DELETE ON landed_cost_alloc FROM profix_app;
REVOKE DELETE ON party_address FROM profix_app;
REVOKE DELETE ON item_batch, stock_batch, transfer_batch FROM profix_app;
REVOKE UPDATE ON item_batch FROM profix_app;
-- an expiry date left blank is filled once (migration 299 keeps it to rows with none); a batch no live document
-- moved any more takes its dates from the next receipt (migration 325 keeps it to those)
GRANT UPDATE (expiry_date, mfg_date) ON item_batch TO profix_app;
REVOKE UPDATE, DELETE ON data_import FROM profix_app;
REVOKE UPDATE, DELETE ON contra, contra_invoice, contra_bill FROM profix_app;
GRANT EXECUTE ON FUNCTION auth_companies(text), auth_switch(text, text, text, timestamptz), group_user_hash(text, text), auth_set_group_password(text, text), auth_mark_login(text, text) TO profix_app;
REVOKE DELETE ON attachment FROM profix_app;
REVOKE DELETE ON salesman_profile, salesman_target FROM profix_app;
REVOKE DELETE ON enquiry, deal, deal_stage_log FROM profix_app;
REVOKE UPDATE, DELETE ON enquiry_line, deal_line FROM profix_app;
REVOKE DELETE ON fx_rate FROM profix_app;
REVOKE DELETE ON pos_terminal, pos_shift FROM profix_app;
REVOKE UPDATE, DELETE ON pos_sale, pos_sale_line FROM profix_app;
REVOKE DELETE ON interco_charge FROM profix_app;
REVOKE UPDATE, DELETE ON interco_netting FROM profix_app;
REVOKE DELETE ON price_list, price_list_price, payment_terms FROM profix_app;
REVOKE DELETE ON pdc, pdc_allocation FROM profix_app;
REVOKE UPDATE, DELETE ON pdc_allocation, pdc_history FROM profix_app;
REVOKE DELETE ON vat_return, bank_rec FROM profix_app;
-- The AI usage log is the record behind the monthly cap: added to, never changed (15 Dec).
REVOKE UPDATE, DELETE ON ai_usage FROM profix_app;
-- Functions that run with the owner's rights are for the application role only, not every database role
-- (PostgreSQL lets PUBLIC run new functions by default). Security retest L3, e.g. auth_admin_reset_password.
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.prosecdef LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO profix_app', f);
  END LOOP;
END $$;
-- the screens moved to the server on 9 Dec: vouchers, advances and their uses are append-only; a profile goes only through delete_open_record (324), while it made nothing
REVOKE UPDATE, DELETE ON landed_voucher, landed_voucher_charge, landed_voucher_alloc, party_advance, party_advance_use FROM profix_app;
REVOKE DELETE ON recurring_profile FROM profix_app;
REVOKE UPDATE, DELETE ON amortization, amortization_post FROM profix_app;
-- 26 Dec: an open schedule can be edited; its trigger (migration 298) keeps what is already posted
GRANT UPDATE (name, expense_account, amount, start_month, months, branch_id, cost_centre) ON amortization TO profix_app;
REVOKE DELETE ON expense_claim FROM profix_app;
REVOKE UPDATE, DELETE ON expense_claim_line FROM profix_app;
REVOKE DELETE ON job_opening, job_applicant FROM profix_app;
REVOKE DELETE ON estimate FROM profix_app;
REVOKE DELETE ON crm_contact, crm_campaign, crm_lead, crm_activity FROM profix_app;
REVOKE DELETE ON bank_rule, bank_feed_line FROM profix_app;
REVOKE UPDATE, DELETE ON opening_batch FROM profix_app;
REVOKE UPDATE, DELETE ON fixed_asset, asset_depreciation, asset_disposal FROM profix_app;
-- 26 Dec: an open asset can be edited; its trigger (migration 298) keeps what is already depreciated
GRANT UPDATE (name, category, account, branch_id, purchase_date, cost, salvage, life_months) ON fixed_asset TO profix_app;
REVOKE DELETE ON portal_access FROM profix_app;
REVOKE DELETE ON appraisal_cycle, appraisal FROM profix_app;
REVOKE DELETE ON project, project_task FROM profix_app;
-- time_entry keeps DELETE for one path only: reopening an approved site muster takes back its un-invoiced hours (audited)
REVOKE UPDATE, DELETE ON project_bill FROM profix_app;
REVOKE DELETE ON lead_routing FROM profix_app;
REVOKE DELETE ON budget FROM profix_app;
REVOKE DELETE ON ct_settings FROM profix_app;
REVOKE DELETE ON service_call FROM profix_app;
REVOKE DELETE ON punch_device, checkin, muster_sheet FROM profix_app;
REVOKE UPDATE, DELETE ON punch_import FROM profix_app;
REVOKE DELETE ON einv_settings FROM profix_app;
REVOKE DELETE ON tally_feed_key FROM profix_app;
-- factory reset backups are written only by factory_reset() (owner rights) and never changed or deleted by the app
REVOKE INSERT, UPDATE, DELETE ON company_backup FROM profix_app;
-- Delete on every screen (9 Dec): a master or unposted document that nothing uses can be deleted, with its own
-- detail rows, through /records/:type/:id only (it re-checks the dependents and writes the whole record to the audit
-- log first). Posted documents stay append-only above.
GRANT DELETE ON party_address, crm_contact, enquiry, enquiry_line, deal, deal_line, deal_stage_log, price_list, price_list_price, payment_terms TO profix_app;
-- Process Setup (11 Dec): approval decisions and document snapshots are append-only; requests and templates are never deleted
REVOKE UPDATE, DELETE ON approval_step, process_snapshot FROM profix_app;
REVOKE DELETE ON approval_request, process_template, notification FROM profix_app;
GRANT EXECUTE ON FUNCTION approval_companies_pending() TO profix_app;
-- Workflow Studio 1A (22 Dec): a group is switched off, not deleted (its members can be changed); emails due, by company id only
REVOKE DELETE ON approver_group FROM profix_app;
GRANT EXECUTE ON FUNCTION outbox_companies_due() TO profix_app;
-- 21 Dec: the record of emails sent from PROfixs is never changed
REVOKE UPDATE ON mail_log FROM profix_app;
-- 21 Dec: sales history imported from Tally is never changed
REVOKE UPDATE ON sales_history FROM profix_app;
-- BR-106 chain delete: the record of a deletion and the hidden ids are added to, never changed
REVOKE UPDATE, DELETE ON chain_deletion, hidden_doc FROM profix_app;
-- 25 Dec: a salesman nothing uses can be deleted with their targets, through /records/salesman/:id only (it checks what uses them)
GRANT DELETE ON salesman_profile, salesman_target TO profix_app;
-- 27 Dec (client: Edit and Delete on every entry screen): a record nothing was made from can be deleted through
-- /records/:type/:id only (it checks the role, the branch, the state and what uses it). An asset and an expense claim
-- stay without the right: delete_open_record (migration 324) deletes one only while nothing is posted for it.
GRANT DELETE ON crm_lead, crm_activity, crm_campaign, project, project_task, service_call, estimate, job_opening, job_applicant TO profix_app;
-- 31 Dec: what was made and what went to a subcontractor is added to, never changed; a receipt only learns its bill
REVOKE UPDATE, DELETE ON production_run, subcontract_sent FROM profix_app;
REVOKE DELETE ON subcontract_receipt FROM profix_app;
-- 2 Jan 2027: the live link from Tally; the connector on the Tally PC signs in with a code once, then with its key
GRANT EXECUTE ON FUNCTION tally_link_pair(text, text, text), tally_link_company(text) TO profix_app;
REVOKE UPDATE, DELETE ON tally_link_log FROM profix_app;
