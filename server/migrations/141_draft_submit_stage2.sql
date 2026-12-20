-- BRD 20 Dec (BR-104), stage 2: the enquiry, material request and request for quotation can be saved as a draft and
-- submitted later. Existing documents keep their status; only new ones saved with Save draft start as Draft.
ALTER TABLE enquiry DROP CONSTRAINT IF EXISTS enquiry_status_check;
ALTER TABLE enquiry ADD CONSTRAINT enquiry_status_check CHECK (status IN ('Draft','Open','Quoted','Lost'));
ALTER TABLE material_request DROP CONSTRAINT IF EXISTS material_request_status_check;
ALTER TABLE material_request ADD CONSTRAINT material_request_status_check CHECK (status IN ('Draft','Awaiting approval','Approved','Rejected','Partly fulfilled','Fulfilled'));
ALTER TABLE rfq DROP CONSTRAINT IF EXISTS rfq_status_check;
ALTER TABLE rfq ADD CONSTRAINT rfq_status_check CHECK (status IN ('Draft','Open','Awarded','Cancelled'));
