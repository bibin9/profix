-- Notes on a document or a master record (client request, 28 Dec 2026): what a user wrote under an order, an invoice, a
-- customer…, with who and when. A note is never changed; taking it off keeps the row and says who did it. Additive only.
CREATE TABLE document_note (
  company_id text NOT NULL REFERENCES company(id),
  id         bigserial,
  doc_type   text NOT NULL CHECK (length(doc_type) BETWEEN 1 AND 40),
  doc_id     text NOT NULL,
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  by_user    text NOT NULL,
  at         timestamptz NOT NULL DEFAULT now(),
  -- the colleagues named with @ who were told in the bell
  told       text[] NOT NULL DEFAULT '{}',
  removed_by text,
  removed_at timestamptz,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, by_user) REFERENCES app_user (company_id, id)
);
CREATE INDEX document_note_of ON document_note (company_id, doc_type, doc_id, id);
ALTER TABLE document_note ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON document_note USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
