-- Opening balances on the server (Finance > Opening Balances, full test 9 Dec): one batch posts the account balances on the
-- go-live date and the open customer invoices and supplier bills; any difference goes to Opening Balance Equity.
CREATE TABLE opening_batch (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  go_live      date NOT NULL,
  branch_id    text NOT NULL,
  journal_no   text,
  accounts     integer NOT NULL DEFAULT 0,
  invoices     integer NOT NULL DEFAULT 0,
  bills        integer NOT NULL DEFAULT 0,
  to_equity    numeric(18,2) NOT NULL DEFAULT 0,
  posted_by    text,
  posted_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);
ALTER TABLE opening_batch ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON opening_batch USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER opening_batch_append_only BEFORE UPDATE OR DELETE ON opening_batch FOR EACH ROW EXECUTE FUNCTION forbid_change();
