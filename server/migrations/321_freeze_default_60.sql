-- 26 Dec (client): customers are frozen after 60 days unpaid unless the company chooses another number.
-- Additive: a company where someone already saved a number, 0 (off) included, keeps it.
ALTER TABLE company ALTER COLUMN freeze_after_days SET DEFAULT 60;
UPDATE company c SET freeze_after_days = 60
 WHERE c.freeze_after_days = 0
   AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.company_id = c.id AND a.entity = 'company_setting' AND a.entity_id = 'freeze_after_days');
