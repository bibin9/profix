-- 29 Dec: one Department master, and cost centres that are not branches (client: "reuse the same master data").
--   * A department was typed on employees, users, department heads, process setups and job openings. It is now one list; whatever
--     is typed anywhere joins it once, with one spelling, and a rename moves all of them.
--   * A department and a project each have a cost centre made with them. A branch no longer has one: every entry already
--     carries its branch. Posted entries are not touched.
CREATE TABLE department (
  company_id  text NOT NULL REFERENCES company(id),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  cost_centre text,
  active      boolean NOT NULL DEFAULT true,
  version     int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, name)
);
CREATE UNIQUE INDEX department_name ON department (company_id, lower(name));
ALTER TABLE department ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON department USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- what a cost centre was made for: a branch (as until now), a department or a project; NULL = added by hand
ALTER TABLE list_value ADD COLUMN made_for text CHECK (made_for IN ('branch','department','project'));
ALTER TABLE employee ADD COLUMN cost_centre text;  -- NULL = the one of the department
ALTER TABLE project ADD COLUMN cost_centre text;

CREATE FUNCTION department_cost_centre() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE base text; c text; k int := 1;
BEGIN
  IF NEW.cost_centre IS NOT NULL THEN RETURN NEW; END IF;
  -- one with the same name that somebody added by hand is this department's
  SELECT code INTO c FROM list_value WHERE company_id = NEW.company_id AND list = 'cost_centre' AND lower(name) = lower(NEW.name);
  IF c IS NOT NULL THEN
    UPDATE list_value SET made_for = 'department' WHERE company_id = NEW.company_id AND list = 'cost_centre' AND code = c AND made_for IS NULL AND code <> 'HO';
    NEW.cost_centre := c; RETURN NEW;
  END IF;
  base := btrim(left(btrim(regexp_replace(upper(NEW.name), '[^A-Z0-9]+', '-', 'g'), '-'), 12), '-');
  IF base = '' THEN base := 'DEPT'; END IF;
  c := base;
  WHILE EXISTS (SELECT 1 FROM list_value WHERE company_id = NEW.company_id AND list = 'cost_centre' AND code = c)
     OR EXISTS (SELECT 1 FROM branch WHERE company_id = NEW.company_id AND upper(code) = c) LOOP
    k := k + 1; c := left(base, 9) || '-' || k;
  END LOOP;
  INSERT INTO list_value (company_id, list, code, name, made_for) VALUES (NEW.company_id, 'cost_centre', c, NEW.name, 'department');
  NEW.cost_centre := c;
  RETURN NEW;
END $$;
CREATE TRIGGER department_cost_centre BEFORE INSERT ON department FOR EACH ROW EXECUTE FUNCTION department_cost_centre();

-- the department as the master spells it; a new one joins the master
CREATE FUNCTION department_of(cid text, n text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF btrim(COALESCE(n, '')) = '' THEN RETURN n; END IF;
  SELECT name INTO v FROM department WHERE company_id = cid AND lower(name) = lower(btrim(n));
  IF v IS NULL THEN
    INSERT INTO department (company_id, name) VALUES (cid, btrim(n)) ON CONFLICT DO NOTHING;
    v := btrim(n);
  END IF;
  RETURN v;
END $$;
CREATE FUNCTION department_from_master() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.department := department_of(NEW.company_id, NEW.department);
  RETURN NEW;
END $$;

-- everyone's departments as they are today
INSERT INTO department (company_id, name)
  SELECT DISTINCT ON (company_id, lower(name)) company_id, name FROM (
    SELECT company_id, btrim(department) AS name, 1 AS o FROM employee WHERE status = 'Active'
    UNION ALL SELECT company_id, btrim(department), 2 FROM department_head
    UNION ALL SELECT company_id, btrim(department), 3 FROM process_template WHERE department IS NOT NULL
    UNION ALL SELECT company_id, btrim(department), 4 FROM app_user
    UNION ALL SELECT company_id, btrim(department), 5 FROM job_opening
    UNION ALL SELECT company_id, btrim(department), 6 FROM employee WHERE status <> 'Active') x
   WHERE name <> '' ORDER BY company_id, lower(name), o, name;
UPDATE employee e SET department = d.name FROM department d WHERE d.company_id = e.company_id AND lower(d.name) = lower(btrim(e.department)) AND e.department <> d.name;
UPDATE app_user e SET department = d.name FROM department d WHERE d.company_id = e.company_id AND lower(d.name) = lower(btrim(e.department)) AND e.department <> d.name;
UPDATE job_opening e SET department = d.name FROM department d WHERE d.company_id = e.company_id AND lower(d.name) = lower(btrim(e.department)) AND e.department <> d.name;

CREATE TRIGGER department_from_master BEFORE INSERT OR UPDATE OF department ON employee FOR EACH ROW EXECUTE FUNCTION department_from_master();
CREATE TRIGGER department_from_master BEFORE INSERT OR UPDATE OF department ON app_user FOR EACH ROW EXECUTE FUNCTION department_from_master();
CREATE TRIGGER department_from_master BEFORE INSERT OR UPDATE OF department ON department_head FOR EACH ROW EXECUTE FUNCTION department_from_master();
CREATE TRIGGER department_from_master BEFORE INSERT OR UPDATE OF department ON process_template FOR EACH ROW EXECUTE FUNCTION department_from_master();
CREATE TRIGGER department_from_master BEFORE INSERT OR UPDATE OF department ON job_opening FOR EACH ROW EXECUTE FUNCTION department_from_master();

-- each project's own cost centre: its number, with its name after it
CREATE FUNCTION project_cost_centre() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    UPDATE list_value SET name = left(NEW.doc_no || ' ' || NEW.name, 80), version = version + 1
     WHERE company_id = NEW.company_id AND list = 'cost_centre' AND code = NEW.cost_centre AND made_for = 'project' AND name = left(OLD.doc_no || ' ' || OLD.name, 80);
    RETURN NEW;
  END IF;
  IF NEW.cost_centre IS NULL THEN
    INSERT INTO list_value (company_id, list, code, name, made_for) VALUES (NEW.company_id, 'cost_centre', upper(NEW.doc_no), left(NEW.doc_no || ' ' || NEW.name, 80), 'project') ON CONFLICT DO NOTHING;
    NEW.cost_centre := upper(NEW.doc_no);
  END IF;
  RETURN NEW;
END $$;
INSERT INTO list_value (company_id, list, code, name, made_for)
  SELECT company_id, 'cost_centre', upper(doc_no), left(doc_no || ' ' || name, 80), 'project' FROM project ON CONFLICT DO NOTHING;
UPDATE project SET cost_centre = upper(doc_no);
CREATE TRIGGER project_cost_centre BEFORE INSERT OR UPDATE OF name ON project FOR EACH ROW EXECUTE FUNCTION project_cost_centre();

-- a project or department deleted: its cost centre goes too, or is switched off where something still names it
CREATE FUNCTION made_cost_centre_gone() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c text := OLD.cost_centre; cid text := OLD.company_id;
BEGIN
  IF c IS NULL THEN RETURN OLD; END IF;
  IF EXISTS (SELECT 1 FROM journal_line WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM item WHERE company_id = cid AND cost_centre = c)
     OR EXISTS (SELECT 1 FROM party WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM bank_account WHERE company_id = cid AND cost_centre = c)
     OR EXISTS (SELECT 1 FROM amortization WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM budget WHERE company_id = cid AND cc = c)
     OR EXISTS (SELECT 1 FROM employee WHERE company_id = cid AND cost_centre = c) OR EXISTS (SELECT 1 FROM department WHERE company_id = cid AND cost_centre = c)
  THEN UPDATE list_value SET active = false, version = version + 1 WHERE company_id = cid AND list = 'cost_centre' AND code = c AND made_for IN ('department','project') AND active;
  ELSE DELETE FROM list_value WHERE company_id = cid AND list = 'cost_centre' AND code = c AND made_for IN ('department','project');
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER made_cost_centre_gone AFTER DELETE ON department FOR EACH ROW EXECUTE FUNCTION made_cost_centre_gone();
CREATE TRIGGER made_cost_centre_gone AFTER DELETE ON project FOR EACH ROW EXECUTE FUNCTION made_cost_centre_gone();

-- the cost centres made with the branches: known as such, and no longer offered where nobody chose one
UPDATE list_value v SET made_for = 'branch' FROM branch b
 WHERE b.company_id = v.company_id AND v.list = 'cost_centre' AND v.code = upper(b.code) AND v.code <> 'HO' AND v.made_for IS NULL;
UPDATE list_value v SET active = false
 WHERE v.list = 'cost_centre' AND v.made_for = 'branch' AND v.active
   AND NOT EXISTS (SELECT 1 FROM item x WHERE x.company_id = v.company_id AND x.cost_centre = v.code)
   AND NOT EXISTS (SELECT 1 FROM party x WHERE x.company_id = v.company_id AND x.cost_centre = v.code)
   AND NOT EXISTS (SELECT 1 FROM bank_account x WHERE x.company_id = v.company_id AND x.cost_centre = v.code)
   AND NOT EXISTS (SELECT 1 FROM amortization x WHERE x.company_id = v.company_id AND x.cost_centre = v.code)
   AND NOT EXISTS (SELECT 1 FROM budget x WHERE x.company_id = v.company_id AND x.cc = v.code);

-- A prepaid cost kept its branch as its cost centre, or nothing for Head Office. It has its branch already; Head Office is a cost centre.
UPDATE amortization a SET cost_centre = CASE WHEN cost_centre IS NULL THEN 'HO' ELSE NULL END
 WHERE cost_centre IS NULL OR EXISTS (SELECT 1 FROM branch b WHERE b.company_id = a.company_id AND b.id = a.cost_centre);

-- A factory reset keeps the users and department heads, so it keeps the departments and their cost centres too.
DO $mig$
DECLARE kept text[] := factory_reset_kept();
BEGIN
  kept := kept || ARRAY(SELECT x FROM unnest(ARRAY['department']::text[]) x WHERE NOT x = ANY(kept));
  EXECUTE format('CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L', format('SELECT %L::text[]', kept));
END
$mig$;
CREATE OR REPLACE FUNCTION factory_reset_list_values(cid text) RETURNS SETOF list_value LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT v.* FROM list_value v
   WHERE v.company_id = cid AND v.list <> 'currency'
     AND NOT (v.list = 'country' AND v.code IN ('AE','SA','OM','QA','KW','BH','IN','PK','CN','TR','EG','GB','DE','IT','US','JP','KR'))
     AND NOT (v.list = 'city' AND v.code IN ('Dubai','Abu Dhabi','Sharjah','Ajman','Umm Al Quwain','Ras Al Khaimah','Fujairah','Al Ain','Jebel Ali'))
     AND NOT (v.list = 'title' AND v.code IN ('Mr','Mrs','Ms','Miss','Dr','Eng'))
     AND NOT (v.list = 'landed_charge' AND v.code IN ('Freight','Customs duty','Clearing and forwarding','Transport','Insurance','Handling'))
     AND NOT (v.list = 'cost_centre' AND (v.code = 'HO' OR EXISTS (SELECT 1 FROM department d WHERE d.company_id = cid AND d.cost_centre = v.code)))
     AND NOT EXISTS (SELECT 1 FROM branch b WHERE b.company_id = cid
                       AND ((v.list = 'cost_centre' AND v.code = upper(b.code)) OR (v.list = 'city' AND lower(b.city) IN (lower(v.code), lower(v.name)))))
$$;
