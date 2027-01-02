-- 2 Jan 2027 (owner): the product is now called PROfixs. The one place where the old name was written into a company's own books:
-- the overhead account that 339_manufacturing.sql named after the product when the plain name was already taken.
UPDATE account SET name = 'Manufacturing Overhead Absorbed (PROfixs)' WHERE purpose = 'mfg_absorbed' AND name = 'Manufacturing Overhead Absorbed (PROfix)';
