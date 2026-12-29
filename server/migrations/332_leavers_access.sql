-- 29 Dec: a final settlement now switches off the leaver's sign-in and takes them off the active salesmen. The same for
-- people settled before that: their sign-in was left working. Additive: only two flags change, no row is deleted, and an
-- administrator can switch a sign-in on again under Users & Roles. Owners are left for a person to decide, so that no
-- company loses its last one. (A session of a switched-off user is refused by auth_session.)
INSERT INTO audit_log (company_id, user_id, action, entity, entity_id, before, after)
  SELECT u.company_id, NULL, 'update', 'user', u.id, '{"active": true}'::jsonb, jsonb_build_object('active', false, 'employeeLeft', e.emp_no)
    FROM app_user u JOIN employee e ON e.company_id = u.company_id AND e.user_id = u.id
   WHERE e.status = 'Left' AND u.active AND u.role_id <> 'owner';
UPDATE salesman_profile s SET active = false, updated_at = now()
  FROM employee e, app_user u
 WHERE e.company_id = s.company_id AND e.user_id = s.user_id AND e.status = 'Left' AND s.active
   AND u.company_id = s.company_id AND u.id = s.user_id AND u.role_id <> 'owner';
UPDATE app_user u SET active = false
  FROM employee e
 WHERE e.company_id = u.company_id AND e.user_id = u.id AND e.status = 'Left' AND u.active AND u.role_id <> 'owner';
