-- Two years of books for speed measurements (performance report, 24 Dec 2026): run after perf/gen-items.sql, on a throwaway
-- database only. Makes 5,000 customers, 1,000 suppliers, 10,000 orders (5,000 drafts), 26,000 invoices with
-- their deliveries (50 of 200 lines), 19,500 receipts, 11,000 purchase orders with receipts and bills, 7,800 supplier payments,
-- their journals and stock moves. The ledger balances, and stock equals its movements (checked at the end).
\set ON_ERROR_STOP 1
SET session_replication_role = replica;  -- the append-only and balance checks run per row; the books are checked at the end instead
SET work_mem = '256MB';
BEGIN;
INSERT INTO party (company_id, id, kind, code, name, city, credit_days, credit_limit)
SELECT 'marwa', 'pc'||g, 'customer', 'PC-'||lpad(g::text,5,'0'), (ARRAY['Al Noor','Emirates','Gulf','Blue Sky','Desert','Marina','Oasis','Falcon','Pearl','Golden'])[1+g%10]||' '||(ARRAY['Trading','Contracting','Stationery','Electrical','Interiors','Services','Supplies'])[1+g%7]||' '||g, 'Dubai', 30, 90000000 FROM generate_series(1,5000) g
UNION ALL SELECT 'marwa', 'ps'||g, 'supplier', 'PS-'||lpad(g::text,5,'0'), 'Supplier '||g||' FZE', 'Sharjah', 45, 0 FROM generate_series(1,1000) g;

CREATE TEMP TABLE pool AS SELECT row_number() OVER (ORDER BY sku) - 1 AS n, sku, std_cost AS cost, sale_price AS price FROM (SELECT * FROM item WHERE company_id='marwa' AND sku LIKE 'SYN-%' AND kind='stock' ORDER BY sku LIMIT 4000) i;
CREATE TEMP TABLE br AS SELECT * FROM (VALUES (0,'BR-DXB','WH-DXB-MAIN'),(1,'BR-SHJ','WH-SHJ'),(2,'BR-AUH','WH-AUH-MUS')) v(n,b,w);
CREATE TEMP TABLE me AS SELECT id FROM app_user WHERE company_id='marwa' AND email LIKE 'layla@%';

-- the orders: 1 to 5,000 have an invoice, 5,001 to 26,000 are invoices without one, 5,000 more are drafts
CREATE TEMP TABLE h AS SELECT g, 'pd'||g AS id, CASE WHEN g % 6 = 0 THEN 'pc1' ELSE 'pc'||(1+(g*7)%5000) END AS cust, br.b, br.w,
  (current_date - 730 + (g::bigint*728/26000)::int) AS d, CASE WHEN g % 520 = 0 THEN 200 WHEN g % 260 = 1 THEN 100 ELSE 1 + g % 4 END AS n FROM generate_series(1,26000) g JOIN br ON br.n = CASE WHEN g%10<6 THEN 0 WHEN g%10<8 THEN 1 ELSE 2 END;
CREATE TEMP TABLE l AS SELECT h.g, h.id, h.b, h.w, h.d, h.cust, k AS line, p.sku, (1+(h.g+k)%9)::numeric AS qty, p.price, p.cost, round((1+(h.g+k)%9)*p.price,2) AS net, round(round((1+(h.g+k)%9)*p.price,2)*0.05,2) AS vat, round((1+(h.g+k)%9)*p.cost,2) AS cogs
  FROM h, generate_series(1,h.n) k JOIN pool p ON true WHERE p.n = (h.g*31+k*17)%4000;
CREATE TEMP TABLE t AS SELECT g, sum(net) AS net, sum(vat) AS vat, sum(net+vat) AS total, sum(cogs) AS cogs FROM l GROUP BY g;
CREATE INDEX ON l(g); CREATE INDEX ON t(g); ANALYZE l; ANALYZE t; ANALYZE h; ANALYZE pool;

INSERT INTO sales_order (company_id,id,doc_no,doc_date,customer_id,wh,branch_id,status,subtotal,vat,total,created_by)
SELECT 'marwa','so'||h.g,'SO-P-'||lpad(h.g::text,5,'0'),d,cust,w,b,'invoiced',t.net,t.vat,t.total,me.id FROM h JOIN t USING(g), me WHERE h.g > 21000;
INSERT INTO sales_line (company_id,doc_kind,doc_id,line_no,sku,qty,unit_price,tax_code,vat_rate,net,vat,invoiced_qty,delivered_qty)
SELECT 'marwa','so','so'||g,line,sku,qty,price,'SR',0.05,net,vat,qty,qty FROM l WHERE g > 21000;
INSERT INTO sales_invoice (company_id,id,doc_no,doc_date,due_date,customer_id,so_id,wh,branch_id,subtotal,vat,total,paid,posted_by,posted_at)
SELECT 'marwa',h.id,'INV-P-'||lpad(h.g::text,5,'0'),d,d+30,cust,CASE WHEN h.g>21000 THEN 'so'||h.g END,w,b,t.net,t.vat,t.total,CASE WHEN h.g<=19500 THEN t.total ELSE 0 END,me.id,d+interval '9 hours' FROM h JOIN t USING(g), me;
INSERT INTO sales_invoice_line (company_id,invoice_id,line_no,so_line_no,sku,stock,qty,unit_price,tax_code,vat_rate,net,vat,delivered_qty,delivered_value)
SELECT 'marwa',id,line,CASE WHEN g>21000 THEN line END,sku,true,qty,price,'SR',0.05,net,vat,qty,cogs FROM l;
INSERT INTO delivery_note (company_id,id,doc_no,doc_date,invoice_id,customer_id,wh,posted_by,posted_at)
SELECT 'marwa','dn'||g,'DN-P-'||lpad(g::text,5,'0'),d,h.id,cust,w,me.id,d+interval '10 hours' FROM h, me;
INSERT INTO delivery_note_line (company_id,delivery_id,invoice_line_no,sku,qty,unit_cost,value) SELECT 'marwa','dn'||g,line,sku,qty,cost,cogs FROM l;
INSERT INTO customer_receipt (company_id,id,doc_no,doc_date,customer_id,bank_account,amount,branch_id,posted_by,posted_at)
SELECT 'marwa','rc'||h.g,'RCT-P-'||lpad(h.g::text,5,'0'),LEAST(d+20,current_date),cust,'1110',t.total,b,me.id,LEAST(d+20,current_date)+interval '11 hours' FROM h JOIN t USING(g), me WHERE h.g<=19500;
INSERT INTO customer_receipt_allocation (company_id,receipt_id,invoice_id,amount) SELECT 'marwa','rc'||h.g,h.id,t.total FROM h JOIN t USING(g) WHERE h.g<=19500;

-- purchases: 4,000 items bought over and over, enough for the sales above
CREATE TEMP TABLE ph AS SELECT g, 'ps'||(1+(g*3)%1000) AS sup, br.b, br.w, (current_date - 731 + (g::bigint*728/11000)::int) AS d FROM generate_series(1,11000) g JOIN br ON br.n = g%3;
CREATE TEMP TABLE pl AS SELECT ph.*, k AS line, p.sku, 500::numeric AS qty, p.cost, round(500*p.cost,2) AS net, round(500*p.cost*0.05,2) AS vat FROM ph, generate_series(1,2) k JOIN pool p ON true WHERE p.n=(ph.g*2+k)%4000;
CREATE TEMP TABLE pt AS SELECT g, sum(net) net, sum(vat) vat, sum(net+vat) total FROM pl GROUP BY g;
INSERT INTO purchase_order (company_id,id,doc_no,doc_date,supplier_id,wh,branch_id,status,subtotal,vat,total,created_by,created_at)
SELECT 'marwa','ppo'||ph.g,'PO-P-'||lpad(ph.g::text,5,'0'),d,sup,w,b,'received',net,vat,total,me.id,d+interval '8 hours' FROM ph JOIN pt USING(g), me;
INSERT INTO purchase_order_line (company_id,po_id,line_no,sku,qty,unit_price,tax_code,vat_rate,net,vat,received_qty,billed_qty) SELECT 'marwa','ppo'||g,line,sku,qty,cost,'SR',0.05,net,vat,qty,qty FROM pl;
INSERT INTO goods_receipt (company_id,id,doc_no,doc_date,po_id,supplier_id,wh,posted_by,posted_at,branch_id) SELECT 'marwa','pgr'||g,'GRN-P-'||lpad(g::text,5,'0'),d,'ppo'||g,sup,w,me.id,d+interval '9 hours',b FROM ph, me;
INSERT INTO goods_receipt_line (company_id,receipt_id,po_line_no,sku,qty,unit_cost,value,po_id,line_no) SELECT 'marwa','pgr'||g,line,sku,qty,cost,net,'ppo'||g,line FROM pl;
INSERT INTO purchase_bill (company_id,id,doc_no,doc_date,due_date,supplier_id,supplier_invoice_no,po_id,branch_id,subtotal,vat,total,paid,posted_by,posted_at)
SELECT 'marwa','pbl'||ph.g,'BILL-P-'||lpad(ph.g::text,5,'0'),d,d+45,sup,'S'||ph.g,'ppo'||ph.g,b,net,vat,total,CASE WHEN ph.g<=7800 THEN total ELSE 0 END,me.id,d+interval '12 hours' FROM ph JOIN pt USING(g), me;
INSERT INTO purchase_bill_line (company_id,bill_id,line_no,po_line_no,sku,qty,unit_price,tax_code,net,vat,po_id) SELECT 'marwa','pbl'||g,line,line,sku,qty,cost,'SR',net,vat,'ppo'||g FROM pl;
INSERT INTO supplier_payment (company_id,id,doc_no,doc_date,supplier_id,bank_account,amount,branch_id,posted_by,posted_at)
SELECT 'marwa','psp'||ph.g,'PAY-P-'||lpad(ph.g::text,5,'0'),LEAST(d+40,current_date),sup,'1110',total,b,me.id,LEAST(d+40,current_date)+interval '13 hours' FROM ph JOIN pt USING(g), me WHERE ph.g<=7800;
INSERT INTO supplier_payment_allocation (company_id,payment_id,bill_id,amount) SELECT 'marwa','psp'||g,'pbl'||g,total FROM pt WHERE g<=7800;

-- journals
CREATE TEMP TABLE j(id text, no text, d date, b text, st text, sid text, party text, lines jsonb);
INSERT INTO j SELECT 'ji'||h.g,'JI-'||h.g,d,b,'sales_invoice',h.id,cust,jsonb_build_array(jsonb_build_array('1200',total,0),jsonb_build_array('4000',0,net),jsonb_build_array('2200',0,vat)) FROM h JOIN t USING(g);
INSERT INTO j SELECT 'jd'||h.g,'JD-'||h.g,d,b,'delivery_note','dn'||h.g,cust,jsonb_build_array(jsonb_build_array('5000',cogs,0),jsonb_build_array('1300',0,cogs)) FROM h JOIN t USING(g);
INSERT INTO j SELECT 'jr'||h.g,'JR-'||h.g,LEAST(d+20,current_date),b,'customer_receipt','rc'||h.g,cust,jsonb_build_array(jsonb_build_array('1110',total,0),jsonb_build_array('1200',0,total)) FROM h JOIN t USING(g) WHERE h.g<=19500;
INSERT INTO j SELECT 'jg'||ph.g,'JG-'||ph.g,d,b,'goods_receipt','pgr'||ph.g,sup,jsonb_build_array(jsonb_build_array('1300',net,0),jsonb_build_array('2150',0,net)) FROM ph JOIN pt USING(g);
INSERT INTO j SELECT 'jb'||ph.g,'JB-'||ph.g,d,b,'purchase_bill','pbl'||ph.g,sup,jsonb_build_array(jsonb_build_array('2150',net,0),jsonb_build_array('1410',vat,0),jsonb_build_array('2100',0,total)) FROM ph JOIN pt USING(g);
INSERT INTO j SELECT 'jp'||ph.g,'JP-'||ph.g,LEAST(d+40,current_date),b,'supplier_payment','psp'||ph.g,sup,jsonb_build_array(jsonb_build_array('2100',total,0),jsonb_build_array('1110',0,total)) FROM ph JOIN pt USING(g) WHERE ph.g<=7800;
INSERT INTO journal (company_id,id,doc_no,journal_date,branch_id,source_type,source_id,narration,posted_by,posted_at) SELECT 'marwa',j.id,no,d,b,st,sid,initcap(replace(st,'_',' '))||' '||no,me.id,d+interval '13 hours' FROM j, me ORDER BY d;
INSERT INTO journal_line (company_id,journal_id,account,branch_id,debit,credit,party_id) SELECT 'marwa',j.id,x->>0,b,(x->>1)::numeric,(x->>2)::numeric,CASE WHEN x->>0 IN ('1200','2100') THEN party END FROM j, jsonb_array_elements(lines) x ORDER BY d;

-- stock moves with their running balance, then the balances and costs
CREATE TEMP TABLE m AS SELECT d, d+interval '9 hours' AS at, sku, w, 'receipt' AS kind, qty AS qin, 0::numeric AS qout, cost, net AS val, 'GRN' AS dt, 'pgr'||g AS did, 'GRN-P-'||lpad(g::text,5,'0') AS dno, sup AS party, 0 AS o FROM pl
UNION ALL SELECT d, d+interval '10 hours', sku, w, 'issue', 0, qty, cost, -cogs, 'DN', 'dn'||g, 'DN-P-'||lpad(g::text,5,'0'), cust, 1 FROM l;
-- what the sales need beyond the purchases is opening stock on the first day
INSERT INTO m SELECT current_date-732, current_date-732+interval '8 hours', sku, w, 'opening', 1000, 0, cost, 1000*cost, 'OPN','popn','OPN-P-00001',NULL,0 FROM (SELECT DISTINCT sku, w, cost FROM m) s;
INSERT INTO stock_move (company_id,at,move_date,sku,wh,kind,qty_in,qty_out,unit_cost,value,balance_qty,doc_type,doc_id,doc_no,party_id)
SELECT 'marwa',at,d,sku,w,kind,qin,qout,cost,abs(val),sum(qin-qout) OVER (PARTITION BY sku,w ORDER BY at,o,did ROWS UNBOUNDED PRECEDING),dt,did,dno,party FROM m ORDER BY at,o;
INSERT INTO stock_balance (company_id,sku,wh,on_hand,last_move_at) SELECT 'marwa',sku,w,sum(qin-qout),max(at) FROM m GROUP BY 2,3;
INSERT INTO item_cost (company_id,sku,qty,avg_cost,book_value) SELECT 'marwa',sku,sum(qin-qout),max(cost),sum(val) FROM m GROUP BY sku;
INSERT INTO journal (company_id,id,doc_no,journal_date,branch_id,source_type,source_id,narration,posted_at) SELECT 'marwa','jopen','JOPEN-1',current_date-732,'BR-DXB','adjustment','popn','Opening stock',current_date-732;
INSERT INTO journal_line (company_id,journal_id,account,branch_id,debit,credit) SELECT 'marwa','jopen',a,'BR-DXB',CASE WHEN a='1300' THEN v ELSE 0 END,CASE WHEN a='1300' THEN 0 ELSE v END FROM (SELECT sum(val) v FROM m WHERE kind='opening') s, (VALUES ('1300'),('3100')) x(a);

-- 5,000 draft orders
INSERT INTO sales_order (company_id,id,doc_no,doc_date,customer_id,wh,branch_id,status,subtotal,vat,total,created_by)
SELECT 'marwa','wo'||g,'SO-W-'||lpad(g::text,5,'0'),current_date-(g%20),'pc'||(1+g%5000),'WH-DXB-MAIN','BR-DXB','draft',1000,50,1050,me.id FROM generate_series(1,5000) g, me;
INSERT INTO sales_line (company_id,doc_kind,doc_id,line_no,sku,qty,unit_price,tax_code,vat_rate,net,vat) SELECT 'marwa','so','wo'||g,1,(SELECT sku FROM pool WHERE n=g%4000),10,100,'SR',0.05,1000,50 FROM generate_series(1,5000) g;
INSERT INTO audit_log (company_id,user_id,at,action,entity,entity_id) SELECT 'marwa',me.id,s.doc_date+interval '7 hours'+(length(s.id)*7||' minutes')::interval,x.a,'sales_order',s.id FROM sales_order s, me, (VALUES ('create'),('confirm')) x(a) WHERE s.company_id='marwa' AND (a='create' OR s.status<>'draft');
INSERT INTO audit_log (company_id,user_id,at,action,entity,entity_id) SELECT 'marwa',me.id,i.posted_at,'post','sales_invoice',i.id FROM sales_invoice i, me WHERE i.company_id='marwa';
COMMIT;
SET session_replication_role = DEFAULT;
ANALYZE;
SELECT (SELECT sum(debit)-sum(credit) FROM journal_line) AS ledger_off,
 (SELECT count(*) FROM (SELECT journal_id FROM journal_line GROUP BY 1 HAVING sum(debit)<>sum(credit)) x) AS journals_off,
 (SELECT count(*) FROM stock_balance b WHERE on_hand <> (SELECT sum(qty_in-qty_out) FROM stock_move m WHERE m.company_id=b.company_id AND m.sku=b.sku AND m.wh=b.wh)) AS stock_off,
 (SELECT count(*) FROM stock_balance WHERE on_hand<0) AS negative,
 (SELECT count(*) FROM journal) AS journals, (SELECT count(*) FROM journal_line) AS journal_lines, (SELECT count(*) FROM stock_move) AS moves, (SELECT count(*) FROM sales_invoice) AS invoices, (SELECT count(*) FROM sales_order) AS orders;
