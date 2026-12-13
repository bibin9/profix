-- 50,000 synthetic items for the large-data test (stream J). Fictional brands and products.
WITH b(brand, bi) AS (SELECT * FROM unnest(ARRAY['Lumora','Voltex','Brightline','Cablix','Sparko','Ferrano','Duraflex','Kestrel','Orbis','Nexalite','Ampero','Gridmax','Solano','Tecora','Wirefield','Halcyon','Primeon','Zentro','Aurix','Belmont'])
                WITH ORDINALITY),
     t(ptype, cat, grp, uom, ti) AS (SELECT * FROM (VALUES
   ('LED Panel','Lighting','Indoor Lighting','PCS'),('LED Bulb','Lighting','Indoor Lighting','PCS'),('Flood Light','Lighting','Outdoor Lighting','PCS'),
   ('Downlight','Lighting','Indoor Lighting','PCS'),('Street Light','Lighting','Outdoor Lighting','PCS'),('Cable','Cables','Power Cables','MTR'),
   ('Flexible Cable','Cables','Power Cables','ROLL'),('Circuit Breaker','Switchgear','Protection','PCS'),('RCD','Switchgear','Protection','PCS'),
   ('Switch','Wiring Accessories','Switches','PCS'),('Socket','Wiring Accessories','Sockets','PCS'),('Conduit','Containment','Conduits','LEN'),
   ('Cable Tray','Containment','Trays','LEN'),('Junction Box','Containment','Boxes','PCS'),('Ball Pen','Stationery','Pens','BOX'),
   ('Copy Paper','Stationery','Paper','CTN'),('Extension Lead','Wiring Accessories','Sockets','PCS'),('Distribution Board','Switchgear','Boards','SET'),
   ('Cable Gland','Containment','Glands','PKT'),('Fan','Ventilation','Fans','PCS')) v(a,b2,c,d) , LATERAL (SELECT 1) x(y)
   ),
     t2 AS (SELECT ptype, cat, grp, uom, row_number() OVER () AS ti FROM (SELECT DISTINCT ON (ptype) ptype, cat, grp, uom FROM t ORDER BY ptype) z)
INSERT INTO item (company_id, sku, name, uom, category, item_group, kind, std_cost, sale_price, min_price, reorder_level, tax_code, brand, color, size, barcode)
SELECT 'marwa',
       'SYN-' || lpad(g::text, 5, '0'),
       b.brand || ' ' || t2.ptype || ' ' || (ARRAY['6W','9W','12W','18W','24W','36W','1.5mm','2.5mm','4mm','6mm','10A','16A','20A','32A','63A','A4','A3','25mm','50mm','100mm'])[1 + ((g::bigint * 7919) % 20)]
         || ' ' || (ARRAY['White','Black','Grey','Red','Blue','Green','Silver','Gold','Yellow','Clear'])[1 + ((g::bigint * 104729 / 3) % 10)] || ' Model ' || (g % 997),
       t2.uom, t2.cat, t2.grp, CASE WHEN g % 50 = 0 THEN 'service' WHEN g % 37 = 0 THEN 'nonstock' ELSE 'stock' END,
       round((5 + (g % 400) * 0.75)::numeric, 2), round((8 + (g % 400) * 1.1)::numeric, 2), 0, (g % 30), 'SR',
       b.brand, (ARRAY['White','Black','Grey','Red','Blue','Green','Silver','Gold','Yellow','Clear'])[1 + ((g::bigint * 104729 / 3) % 10)],
       (ARRAY['6W','9W','12W','18W','24W','36W','1.5mm','2.5mm','4mm','6mm','10A','16A','20A','32A','63A','A4','A3','25mm','50mm','100mm'])[1 + ((g::bigint * 7919) % 20)],
       '629' || lpad(g::text, 10, '0')
FROM generate_series(1, 50000) g
JOIN b ON b.bi = 1 + (g * 7 % 20)
JOIN t2 ON t2.ti = 1 + ((g / 20) * 13 % 20);
