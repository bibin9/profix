-- Acceptance test 25 Dec (QAF-003): an LC in a foreign currency is settled at the bank's rate of the day; the difference to the
-- rate of the supplier's bill is a realised exchange gain (+) or loss (-).
ALTER TABLE letter_of_credit ADD COLUMN settle_rate numeric(18,6), ADD COLUMN fx_diff numeric(18,2);
