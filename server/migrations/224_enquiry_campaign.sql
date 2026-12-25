-- Acceptance test 25 Dec (QAF-030, QAF-031): an enquiry keeps the campaign it answers, so the campaign counts it.
ALTER TABLE enquiry ADD COLUMN campaign_id text;
ALTER TABLE enquiry ADD FOREIGN KEY (company_id, campaign_id) REFERENCES crm_campaign (company_id, id);
CREATE INDEX enquiry_campaign ON enquiry (company_id, campaign_id) WHERE campaign_id IS NOT NULL;
