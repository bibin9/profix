-- UAT 8 Dec: what goes on printed documents, kept with the company on the server: the bank details customers pay into,
-- standing notes or terms, the authorised signature (an image, like the logo) and the footer line.
ALTER TABLE company
  ADD COLUMN print_bank text NOT NULL DEFAULT '' CHECK (length(print_bank) <= 1000),
  ADD COLUMN print_notes text NOT NULL DEFAULT '' CHECK (length(print_notes) <= 2000),
  ADD COLUMN signature_url text CHECK (signature_url IS NULL OR length(signature_url) <= 560000),
  ADD COLUMN doc_footer text NOT NULL DEFAULT '' CHECK (length(doc_footer) <= 300);
