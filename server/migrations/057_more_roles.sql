-- Usability audit UX-020: three more starting roles in every company that does not have them yet.
-- Insert only: existing roles, and any role a company already made under these ids, are left as they are.
INSERT INTO role (company_id, id, name, description, locked, perms)
  SELECT c.id, 'branch_manager', 'Branch Manager', 'Runs the branches assigned: sells, buys, moves stock and follows up customers there. Sees finance figures; does not post accounts or manage users.', false, '{"reports": ["view", "export"], "inventory": ["view", "create", "post", "export"], "procurement": ["view", "create", "post", "export"], "sales": ["view", "create", "post", "export"], "finance": ["view", "export"], "crm": ["view", "create", "post", "export"], "hr": ["view"], "projects": ["view", "create", "post", "export"], "manufacturing": ["view"], "branches": ["view"], "settings": []}'::jsonb FROM company c
  ON CONFLICT (company_id, id) DO NOTHING;
INSERT INTO role (company_id, id, name, description, locked, perms)
  SELECT c.id, 'purchaser', 'Purchaser', 'Suppliers, material requests, supplier quotes and purchase orders. The warehouse receives the goods; Finance pays.', false, '{"reports": ["view"], "inventory": ["view"], "procurement": ["view", "create", "export"], "sales": [], "finance": [], "crm": [], "hr": [], "projects": ["view"], "manufacturing": [], "branches": ["view"], "settings": []}'::jsonb FROM company c
  ON CONFLICT (company_id, id) DO NOTHING;
INSERT INTO role (company_id, id, name, description, locked, perms)
  SELECT c.id, 'user_admin', 'User Administrator', 'Users, roles and settings only. Sees no sales, stock or accounts.', false, '{"reports": [], "inventory": [], "procurement": [], "sales": [], "finance": [], "crm": [], "hr": [], "projects": [], "manufacturing": [], "branches": ["view"], "settings": ["view", "create"]}'::jsonb FROM company c
  ON CONFLICT (company_id, id) DO NOTHING;
