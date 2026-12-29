-- 29 Dec: one Employee master ("we do not need to maintain Employee and Salesman as two separate masters"). An employee's
-- login and sales setup stay on their user row, so invoices, targets and commission keep pointing at the same person; the
-- employee record now sets them up. Additive: nothing is moved or deleted here. Existing salesmen are matched to employees
-- by a person, on the Employees screen.
ALTER TABLE employee
  ADD COLUMN manager_emp_id text,
  ADD COLUMN last_day date,
  ADD FOREIGN KEY (company_id, manager_emp_id) REFERENCES employee (company_id, id),
  ADD CONSTRAINT employee_manager_other CHECK (manager_emp_id IS NULL OR manager_emp_id <> id);
-- the reporting manager already set for approvals, where both people have an employee record
UPDATE employee e SET manager_emp_id = m.id
  FROM app_user u, employee m
 WHERE u.company_id = e.company_id AND u.id = e.user_id AND m.company_id = u.company_id AND m.user_id = u.manager_user_id AND m.id <> e.id;
-- who someone is when no employee record is linked to them. NULL = not decided yet (asked on the Employees screen);
-- staff = an employee whose record HR still has to complete; agent = an outside agent; other = signs in, not an employee.
ALTER TABLE app_user ADD COLUMN person_kind text CHECK (person_kind IN ('staff', 'agent', 'other'));
COMMENT ON COLUMN employee.last_day IS 'The planned last working day: at the end of it their sign-in and sales setup are switched off.';

-- Companies where someone's last working day has passed and their sign-in or sales setup is still on (looked at every minute).
CREATE FUNCTION leavers_companies_due() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT e.company_id FROM employee e JOIN app_user u ON u.company_id = e.company_id AND u.id = e.user_id
   WHERE e.status = 'Active' AND e.last_day < (now() AT TIME ZONE 'Asia/Dubai')::date AND u.active
$$;
