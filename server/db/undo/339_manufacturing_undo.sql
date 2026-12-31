-- Only while nothing was made on it: the production postings stay in the ledger and the stock.
DROP TABLE subcontract_receipt, subcontract_sent, subcontract_order, production_run, work_order, bom_line, bom;
DROP INDEX warehouse_subcontractor_once;
ALTER TABLE warehouse DROP CONSTRAINT warehouse_subcontractor;
ALTER TABLE warehouse DROP COLUMN subcontractor_id;
DELETE FROM account a WHERE a.purpose = 'mfg_absorbed' AND NOT EXISTS (SELECT 1 FROM journal_line l WHERE l.company_id = a.company_id AND l.account = a.code);
