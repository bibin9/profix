-- UAT review F07: a customer's own salesman, kept on the server, so new orders and invoices for the customer are
-- tagged with them by default (the user can still change it on the document).
ALTER TABLE party ADD COLUMN IF NOT EXISTS salesman_id text;
ALTER TABLE party ADD CONSTRAINT party_salesman FOREIGN KEY (company_id, salesman_id) REFERENCES app_user(company_id, id);
