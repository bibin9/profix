/** Items, customers and suppliers from the PROfixs prototype's sample company (src/lib/seed.ts). */
export const SAMPLE_ITEMS: [string, string, string, string, string, string, string, string, string][] = [
  ['LED-06', 'LED Panel 6W', '100001', 'PCS', 'Lighting', 'Indoor Lighting', '14', '24', '15'],
  ['LED-12', 'LED Panel 12W', '100002', 'PCS', 'Lighting', 'Indoor Lighting', '22', '38', '10'],
  ['LED-18', 'LED Panel 18W', '100003', 'PCS', 'Lighting', 'Indoor Lighting', '29', '49', '10'],
  ['BLB-09', 'LED Bulb 9W E27', '100010', 'PCS', 'Lighting', 'Indoor Lighting', '4.5', '9', '60'],
  ['TUB-T8', 'LED Tube T8 18W 1200mm', '100020', 'PCS', 'Lighting', 'Indoor Lighting', '11', '19', '25'],
  ['FLD-50', 'LED Floodlight 50W IP65', '100030', 'PCS', 'Lighting', 'Outdoor Lighting', '58', '95', '8'],
  ['STL-100', 'LED Street Light 100W', '100031', 'PCS', 'Lighting', 'Outdoor Lighting', '240', '365', '4'],
  ['CBL-25', 'Copper Cable 2.5mm² (100m)', '200010', 'ROLL', 'Cables & Wiring', 'Power Cables', '165', '230', '12'],
  ['CBL-40', 'Copper Cable 4mm² (100m)', '200011', 'ROLL', 'Cables & Wiring', 'Power Cables', '260', '355', '8'],
  ['CND-20', 'PVC Conduit 20mm (3m length)', '200020', 'LEN', 'Cables & Wiring', 'Conduits', '3.2', '6', '150'],
  ['SWT-1G', 'Switch 1 Gang 10A', '300010', 'PCS', 'Switchgear', 'Wiring Devices', '6.5', '12', '50'],
  ['SKT-13A', 'Switched Socket 13A', '300011', 'PCS', 'Switchgear', 'Wiring Devices', '9', '16', '50'],
  ['MCB-32', 'MCB 32A Single Pole', '300020', 'PCS', 'Switchgear', 'Protection', '18', '31', '20'],
  ['DB-12W', 'Distribution Board 12 Way', '300021', 'PCS', 'Switchgear', 'Protection', '145', '210', '5'],
  ['EXT-04', 'Extension Cord 4-Way 3m', '400010', 'PCS', 'Accessories', 'Power Accessories', '21', '35', '20'],
  ['ADP-UK', 'Travel Adapter UK 3-Pin', '400011', 'BOX', 'Accessories', 'Power Accessories', '7', '13', '30'],
]
export const SAMPLE_CUSTOMERS: [string, string, string, string, string, string, number, string][] = [
  ['C-001', 'Gulf Spark Contracting LLC', 'Rashid Al Amiri', '+971 4 555 0141', 'rashid@gulfspark.example', 'Dubai', 30, 'Customer'],
  ['C-002', 'Desert Rose Interiors', 'Mira Kapoor', '+971 4 555 0162', 'mira@desertrose.example', 'Dubai', 45, 'Customer'],
  ['C-003', 'Corniche Facilities Management', 'Omar Haddad', '+971 2 555 0113', 'omar@cornichefm.example', 'Abu Dhabi', 60, 'Customer'],
  ['C-004', 'Al Majaz Electrical Works', 'Faisal Noor', '+971 6 555 0174', 'faisal@majazworks.example', 'Sharjah', 30, 'Customer'],
  ['C-005', 'Blue Dhow Hospitality Group', 'Elena Petrova', '+971 4 555 0185', 'elena@bluedhow.example', 'Dubai', 45, 'Customer'],
  ['C-006', 'Mussafah Industrial Services', 'Ahmed Saleh', '+971 2 555 0196', 'ahmed@mussafahis.example', 'Abu Dhabi', 30, 'Customer'],
  ['C-007', 'Palm Grove Property Maintenance', 'Grace Mensah', '+971 4 555 0127', 'grace@palmgrovepm.example', 'Dubai', 30, 'Customer'],
  ['C-008', 'Qasba Retail Fit-Out', 'Yousef Karim', '+971 6 555 0138', 'yousef@qasbafitout.example', 'Sharjah', 45, 'Customer'],
  ['C-009', 'Seaview Schools Group', 'Hannah Lee', '+971 4 555 0149', 'facilities@seaview.example', 'Dubai', 30, 'Lead'],
  ['C-010', 'Rimal Mall Management', 'Karan Mehta', '+971 2 555 0150', 'karan@rimalmall.example', 'Abu Dhabi', 45, 'Qualified'],
  ['C-011', 'Muscat Lighting Trading SPC', 'Salim Al Habsi', '+968 2455 0161', 'salim@muscatlighting.example', 'Muscat', 30, 'Customer'],
]
/** Address line 1, emirate and TRN of each sample customer, by code: every document to a customer prints them (25 Dec). */
export const SAMPLE_CUSTOMER_DETAILS: Record<string, [string, string, string]> = {
  'C-001': ['Office 1204, Al Khaleej Tower, Business Bay', 'Dubai', '100000148270003'],
  'C-002': ['Shop 7, Jumeirah Beach Road, Umm Suqeim 2', 'Dubai', '100000248270003'],
  'C-003': ['Floor 9, Corniche Street, Al Khalidiyah', 'Abu Dhabi', '100000348270003'],
  'C-004': ['Warehouse 14, Industrial Area 6', 'Sharjah', '100000448270003'],
  'C-005': ['Level 3, Marina Walk, Dubai Marina', 'Dubai', '100000548270003'],
  'C-006': ['Plot 88, Street 12, Mussafah M-17', 'Abu Dhabi', '100000648270003'],
  'C-007': ['Office 402, Oasis Centre, Al Quoz 1', 'Dubai', '100000748270003'],
  'C-008': ['Unit 21, Al Qasba Canal Road', 'Sharjah', '100000848270003'],
  'C-009': ['Seaview Campus, Al Wasl Road, Jumeirah 1', 'Dubai', '100000948270003'],
  'C-010': ['Management Office, Rimal Mall, Al Reem Island', 'Abu Dhabi', '100001048270003'],
  'C-011': ['Building 212, Way 4015, Ruwi', '', ''],
}
export const SAMPLE_SUPPLIERS: [string, string, string, string, string, string, number, string, string][] = [
  ['S-001', 'Brightway Lighting Manufacturing Co.', 'Li Wei', '+86 755 555 0101', 'export@brightway.example', 'Shenzhen', 60, 'overseas', 'CN'],
  ['S-002', 'Coralline Cable Industries FZE', 'Priya Nair', '+971 4 555 0202', 'sales@coralline.example', 'Jebel Ali', 45, 'standard', 'AE'],
  ['S-003', 'Northgate Switchgear Trading LLC', 'Samir Aziz', '+971 6 555 0303', 'orders@northgate.example', 'Sharjah', 30, 'standard', 'AE'],
  ['S-004', 'Lumenbay Accessories FZCO', 'Daniel Ortiz', '+971 4 555 0404', 'hello@lumenbay.example', 'Dubai', 30, 'standard', 'AE'],
]
