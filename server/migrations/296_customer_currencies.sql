-- 25 Dec: the currencies a customer may be sold in, kept beside the billing currency on the customer. An empty list means
-- any currency, as before. New quotations, orders, delivery notes, invoices and deals may only be in a currency on the
-- list; documents that exist already are not touched. Additive only: one new column, empty for every customer.
ALTER TABLE party ADD COLUMN IF NOT EXISTS allowed_currencies text[] NOT NULL DEFAULT '{}';
