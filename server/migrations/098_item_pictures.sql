-- Item pictures (BRD v1.2, BR-59 to BR-61). Additive only.
--
-- 1. A picture the user uploads for an item: a larger preview (at most 1600 px on its longer side) and a small
-- thumbnail (at most 160 px), both made in the browser from the user's own photo and checked again here. Kept in the
-- database like supporting documents, because a container's disk does not survive a deploy. One live picture per
-- item; replacing or removing one marks the old row removed (who and when) and keeps it for the audit trail.
CREATE TABLE item_picture (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  sku         text NOT NULL,
  file_name   text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  mime        text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  width       integer NOT NULL CHECK (width BETWEEN 1 AND 1600),
  height      integer NOT NULL CHECK (height BETWEEN 1 AND 1600),
  size_bytes  integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152),
  content     bytea NOT NULL,
  thumb_mime  text NOT NULL CHECK (thumb_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  thumb       bytea NOT NULL CHECK (length(thumb) <= 102400),
  uploaded_by text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  removed_by  text,
  removed_at  timestamptz,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE UNIQUE INDEX item_picture_live ON item_picture (company_id, sku) WHERE removed_at IS NULL;
ALTER TABLE item_picture ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON item_picture USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- 2. Pictures in item lists and item reports: a company setting, off by default so existing reports stay compact.
-- An administrator (settings) switches it; the pictures themselves stay stored either way.
ALTER TABLE company ADD COLUMN IF NOT EXISTS item_pictures_in_reports boolean NOT NULL DEFAULT false;
