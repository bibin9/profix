-- Undo of 344_tally_link.sql. Records already brought in stay; only the link and its settings go.
DROP FUNCTION IF EXISTS tally_link_pair(text, text, text);
DROP FUNCTION IF EXISTS tally_link_company(text);
DROP INDEX IF EXISTS sales_history_source;
DROP TABLE IF EXISTS tally_link_opening;
DROP TABLE IF EXISTS tally_link_record;
DROP TABLE IF EXISTS tally_link_log;
DROP TABLE IF EXISTS tally_link;
DELETE FROM schema_migration WHERE name = '344_tally_link.sql';
