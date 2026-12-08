-- UAT 8 Dec. A customer's or supplier's bank details: where we pay a supplier, or a customer's bank for refunds.
-- Each side keeps its own (a linked customer and supplier do not share them).
ALTER TABLE party ADD COLUMN bank_name text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN bank_account_name text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN bank_account_no text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN iban text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN swift text NOT NULL DEFAULT '';
-- A salesman who never signs in (an outside agent, or staff with no login): a user row so sales can be credited to them,
-- marked as an agent. An agent cannot sign in and is not listed under Users & Roles.
ALTER TABLE app_user ADD COLUMN agent boolean NOT NULL DEFAULT false;
