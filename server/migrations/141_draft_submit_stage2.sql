-- BRD 20 Dec (BR-104), stage 2: the enquiry, material request and request for quotation can be saved as a draft and
-- submitted later. Existing documents keep their status; only new ones saved with Save draft start as Draft.
ALTER TABLE enquiry DROP CONSTRAINT IF EXISTS enquiry_status_check;
ALTER TABLE enquiry ADD CONSTRAINT enquiry_status_check CHECK (status IN ('Draft','Open','Quoted','Lost'));
ALTER TABLE material_request DROP CONSTRAINT IF EXISTS material_request_status_check;
ALTER TABLE material_request ADD CONSTRAINT material_request_status_check CHECK (status IN ('Draft','Awaiting approval','Approved','Rejected','Partly fulfilled','Fulfilled'));
ALTER TABLE rfq DROP CONSTRAINT IF EXISTS rfq_status_check;
ALTER TABLE rfq ADD CONSTRAINT rfq_status_check CHECK (status IN ('Draft','Open','Awarded','Cancelled'));

-- PROfix concept (20 Dec): a saved order is a plain draft now. An order is "on credit hold" only when its Submit was
-- refused for the credit limit (or the account is on stop). Every draft before this change was such a hold.
ALTER TABLE sales_order ADD COLUMN IF NOT EXISTS credit_held boolean NOT NULL DEFAULT false;
UPDATE sales_order SET credit_held = true WHERE status = 'draft';
