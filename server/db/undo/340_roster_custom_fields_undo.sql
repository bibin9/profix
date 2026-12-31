-- The roster and the values filled in are lost.
DROP TRIGGER custom_value_gone ON party; DROP TRIGGER custom_value_gone ON item; DROP TRIGGER custom_value_gone ON employee;
DROP TRIGGER custom_value_gone ON sales_order; DROP TRIGGER custom_value_gone ON purchase_order; DROP TRIGGER custom_value_gone ON sales_invoice; DROP TRIGGER custom_value_gone ON project;
DROP FUNCTION custom_value_gone();
DROP TABLE custom_value, custom_field, shift_roster;
DO $undo$
BEGIN
  EXECUTE format('CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L', format('SELECT %L::text[]', array_remove(factory_reset_kept(), 'custom_field')));
END
$undo$;
