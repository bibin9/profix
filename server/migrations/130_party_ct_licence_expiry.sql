-- BRD v1.3 stream A (customer and supplier form on one page):
-- BR-80: the Corporate Tax (CT) registration number, kept beside the TRN in Tax / E-Invoice. Text, so leading zeros stay;
--        at most 15 characters (the UAE CT number is 15 digits) until the client confirms the format.
-- BR-81: the trade licence expiry date, shown with a warning from 30 days before it ends. Blank is allowed.
--
-- Additive only: two new columns with blank defaults. Nothing stored is changed or removed.
ALTER TABLE party ADD COLUMN IF NOT EXISTS ct_no text NOT NULL DEFAULT '' CHECK (length(ct_no) <= 15);
ALTER TABLE party ADD COLUMN IF NOT EXISTS trade_licence_expiry date;
