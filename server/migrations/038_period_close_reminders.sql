-- Period close and payment reminders on the server (functionality list, item 4).

-- Books closed through a day: no journal and no stock movement can be dated on or before it. Enforced in the database,
-- so every way of posting is covered. Reopening moves the date back (the reason is kept in the audit log).
ALTER TABLE company ADD COLUMN IF NOT EXISTS books_closed_through date;

CREATE OR REPLACE FUNCTION books_closed_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  closed date;
  d date;
BEGIN
  SELECT books_closed_through INTO closed FROM company WHERE id = NEW.company_id;
  IF TG_TABLE_NAME = 'journal' THEN d := NEW.journal_date; ELSE d := NEW.move_date; END IF;
  IF closed IS NOT NULL AND d <= closed THEN
    RAISE EXCEPTION 'The books are closed through %, so nothing can be dated %. Date it after the closed period, or ask Finance to reopen it.',
      to_char(closed, 'DD Mon YYYY'), to_char(d, 'DD Mon YYYY') USING ERRCODE = 'PX001';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS journal_books_closed ON journal;
CREATE TRIGGER journal_books_closed BEFORE INSERT ON journal FOR EACH ROW EXECUTE FUNCTION books_closed_guard();
DROP TRIGGER IF EXISTS stock_move_books_closed ON stock_move;
CREATE TRIGGER stock_move_books_closed BEFORE INSERT ON stock_move FOR EACH ROW EXECUTE FUNCTION books_closed_guard();

-- Payment reminders (dunning): three steps that get firmer each time. A final notice can put the account on stop.
ALTER TABLE party ADD COLUMN IF NOT EXISTS on_stop boolean NOT NULL DEFAULT false;

CREATE TABLE payment_reminder (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  customer_id text NOT NULL,
  level       smallint NOT NULL CHECK (level BETWEEN 1 AND 3),
  channel     text NOT NULL CHECK (channel IN ('Email','WhatsApp','Letter')),
  invoice_ids text[] NOT NULL,
  amount      numeric(18,2) NOT NULL,
  stop        boolean NOT NULL DEFAULT false,
  sent_by     text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id)
);
ALTER TABLE payment_reminder ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON payment_reminder USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
