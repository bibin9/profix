-- Item variants made from a template, or added later to a product family, were saved without the family's brand (and no
-- family had a description), so document lines showed none. Blank ones take the family's; one already filled is kept.
-- A family that varies by Brand: each variant's own value is its brand.
UPDATE item v SET brand = own.value
  FROM (SELECT i.company_id, i.sku, e.value FROM item i
          CROSS JOIN LATERAL jsonb_each_text(CASE WHEN jsonb_typeof(i.variant_values) = 'object' THEN i.variant_values ELSE '{}'::jsonb END) e
         WHERE i.variant_of IS NOT NULL AND lower(e.key) = 'brand' AND e.value <> '') own
 WHERE v.company_id = own.company_id AND v.sku = own.sku AND v.brand = '';
UPDATE item v SET brand = f.brand FROM item f
 WHERE f.company_id = v.company_id AND f.sku = v.variant_of AND f.has_variants AND v.brand = '' AND f.brand <> '';
UPDATE item v SET description = f.description FROM item f
 WHERE f.company_id = v.company_id AND f.sku = v.variant_of AND f.has_variants AND v.description = '' AND f.description <> '';
