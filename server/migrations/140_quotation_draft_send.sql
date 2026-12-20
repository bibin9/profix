-- BRD 20 Dec (BR-104, BR-107): a quotation is a Draft until it is submitted, then Ready to send, and Sent only once it
-- was sent to the customer (email, WhatsApp) or marked as sent. Before this, a saved quotation was stored as 'draft' and
-- every screen showed it as Sent, so quotations already saved stay Sent (the client's answer to Q2 may change this).
ALTER TABLE quotation DROP CONSTRAINT IF EXISTS quotation_status_check;
UPDATE quotation SET status = 'sent' WHERE status = 'draft';
ALTER TABLE quotation ADD CONSTRAINT quotation_status_check CHECK (status IN ('draft','ready','sent','accepted','lost'));
-- how and when it went to the customer: the latest send (every send is also in the audit trail)
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS sent_on date;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS sent_via text CHECK (sent_via IN ('email','whatsapp','hand','phone','other'));
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS sent_to text;

-- Quotation lines can now be replaced while the quotation is Draft, Ready to send or Sent (Edit); order lines as before.
CREATE OR REPLACE FUNCTION sales_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  IF OLD.doc_kind = 'q' THEN
    SELECT status INTO st FROM quotation WHERE company_id = OLD.company_id AND id = OLD.doc_id;
    IF st IS NULL OR st NOT IN ('draft','ready','sent') THEN RAISE EXCEPTION 'Lines of a % document cannot be removed', st; END IF;
  ELSE
    SELECT status INTO st FROM sales_order WHERE company_id = OLD.company_id AND id = OLD.doc_id;
    IF st IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'Lines of a % document cannot be removed', st; END IF;
  END IF;
  RETURN OLD;
END $$;
