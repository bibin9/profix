-- CRM on the server: contacts (people at customers and suppliers), marketing campaigns, leads (people who may buy, kept
-- apart from customers until converted) and activities (tasks, calls and meetings about a lead, a customer or a deal).
CREATE TABLE crm_contact (
  company_id   text NOT NULL,
  id           text NOT NULL,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  party_id     text NOT NULL,
  role         text NOT NULL DEFAULT '' CHECK (length(role) <= 80),
  email        text NOT NULL DEFAULT '' CHECK (length(email) <= 120),
  phone        text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  is_primary   boolean NOT NULL DEFAULT false,
  opt_in       boolean NOT NULL DEFAULT false,
  last_contact date,
  note         text CHECK (length(note) <= 500),
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  version      int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, party_id) REFERENCES party(company_id, id)
);
CREATE UNIQUE INDEX crm_contact_email ON crm_contact (company_id, lower(email)) WHERE email <> '';
CREATE INDEX crm_contact_party ON crm_contact (company_id, party_id);

CREATE TABLE crm_campaign (
  company_id text NOT NULL,
  id         text NOT NULL,
  doc_no     text NOT NULL,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  channel    text NOT NULL CHECK (channel IN ('Email','WhatsApp','Exhibition','Social media','Event')),
  start_date date NOT NULL,
  end_date   date NOT NULL CHECK (end_date >= start_date),
  budget     numeric(18,2) NOT NULL DEFAULT 0 CHECK (budget >= 0),
  spent      numeric(18,2) NOT NULL DEFAULT 0 CHECK (spent >= 0),
  stages     text[] NOT NULL DEFAULT '{}',
  cities     text[] NOT NULL DEFAULT '{}',
  message    text NOT NULL DEFAULT '' CHECK (length(message) <= 2000),
  sent_on    date,
  reached    int,
  created_by text,
  version    int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);

CREATE TABLE crm_lead (
  company_id   text NOT NULL,
  id           text NOT NULL,
  doc_no       text NOT NULL,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  company      text NOT NULL DEFAULT '' CHECK (length(company) <= 160),
  designation  text NOT NULL DEFAULT '' CHECK (length(designation) <= 80),
  email        text NOT NULL DEFAULT '' CHECK (length(email) <= 120),
  phone        text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  city         text NOT NULL DEFAULT '' CHECK (length(city) <= 60),
  industry     text NOT NULL DEFAULT '' CHECK (length(industry) <= 60),
  source       text NOT NULL CHECK (length(source) BETWEEN 1 AND 60),
  status       text NOT NULL DEFAULT 'New' CHECK (status IN ('New','Contacted','Qualified','Unqualified','Converted')),
  rating       text NOT NULL DEFAULT 'Warm' CHECK (rating IN ('Hot','Warm','Cold')),
  owner        text NOT NULL DEFAULT 'Unassigned' CHECK (length(owner) <= 80),
  assigned_by  text CHECK (length(assigned_by) <= 200),
  est_value    numeric(18,2) NOT NULL DEFAULT 0 CHECK (est_value >= 0),
  campaign_id  text,
  notes        text CHECK (length(notes) <= 2000),
  created      date NOT NULL,
  last_activity date,
  disqualify_reason text CHECK (length(disqualify_reason) <= 300),
  converted_on date,
  customer_id  text,
  contact_id   text,
  deal_id      text,
  created_by   text,
  version      int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, campaign_id) REFERENCES crm_campaign(company_id, id),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id)
);

CREATE TABLE crm_activity (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  type        text NOT NULL CHECK (type IN ('Task','Call','Meeting')),
  subject     text NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
  due         date NOT NULL,
  time        text CHECK (time ~ '^\d{2}:\d{2}$'),
  owner       text NOT NULL DEFAULT 'Unassigned' CHECK (length(owner) <= 80),
  priority    text NOT NULL DEFAULT 'Normal' CHECK (priority IN ('High','Normal','Low')),
  status      text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Done','Cancelled')),
  rel_kind    text NOT NULL CHECK (rel_kind IN ('lead','customer','deal')),
  rel_id      text NOT NULL,
  direction   text CHECK (direction IN ('Outbound','Inbound')),
  minutes     int CHECK (minutes >= 0),
  location    text CHECK (length(location) <= 200),
  notes       text CHECK (length(notes) <= 2000),
  outcome     text CHECK (length(outcome) <= 500),
  done_on     date,
  created     date NOT NULL,
  created_by  text,
  version     int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);
CREATE INDEX crm_activity_rel ON crm_activity (company_id, rel_kind, rel_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['crm_contact','crm_campaign','crm_lead','crm_activity'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
