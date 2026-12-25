-- Findings 14 and 15 of the acceptance test (25 Dec): invoices, quotations, statements and payment reminders go out from the
-- company's own WhatsApp number with their PDF, and the document keeps who sent it, when, to which number and what became of it.
-- Additive only.
ALTER TABLE crm_message
  -- the document it is about: invoice, quotation, statement, reminder; test: the test message of Settings
  ADD COLUMN IF NOT EXISTS doc_type  text CHECK (doc_type IN ('invoice','quotation','statement','reminder','test')),
  ADD COLUMN IF NOT EXISTS doc_id    text,
  ADD COLUMN IF NOT EXISTS doc_no    text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS branch_id text,
  -- the PDF as Meta keeps it: {"id": "...", "name": "INV-1.pdf"}. Only the name when it went with the user's own WhatsApp
  ADD COLUMN IF NOT EXISTS file      jsonb;
CREATE INDEX IF NOT EXISTS crm_message_doc ON crm_message (company_id, doc_type, doc_id, seq) WHERE doc_type IS NOT NULL;

-- what a template is for: '' is written by hand and in campaigns, as before; the others are offered on that document only and
-- may take its number, dates and amounts. doc_file: Meta approved it with a document in the heading
ALTER TABLE crm_template
  ADD COLUMN IF NOT EXISTS kind     text NOT NULL DEFAULT '' CHECK (kind IN ('','invoice','quotation','statement','reminder_1','reminder_2','reminder_3')),
  ADD COLUMN IF NOT EXISTS doc_file boolean NOT NULL DEFAULT false;
