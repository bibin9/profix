-- Each document's own history (who created, changed, approved, posted or cancelled it): keep the role the user acted
-- in, as it was at that moment, so a later change of role does not rewrite the trail. Older rows keep NULL and show
-- the user's current role. A history is read per document, so the after/before text is searched by document number.
ALTER TABLE audit_log ADD COLUMN role_id text;
CREATE INDEX audit_company_at ON audit_log (company_id, id DESC);
