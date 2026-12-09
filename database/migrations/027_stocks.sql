-- Stocks: packaging stock ledger (PET / Glass), raw components, stock suppliers, purchase orders,
-- production log with automatic packaging deduction, and the low-stock auto-PO agent.
-- Tables are prefixed stk_ and are self-contained: they do not touch the retail inventory tables.

insert into permissions (code, module, action, description)
select m.module || '.' || a.action, m.module, a.action, initcap(a.action) || ' ' || m.label
from (values ('stocks', 'packaging & raw material stocks')) as m(module, label)
cross join (values ('view'), ('create'), ('update'), ('delete')) as a(action)
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r cross join permissions p
 where r.code in ('super_admin', 'admin', 'stock_manager') and p.module = 'stocks'
on conflict do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r cross join permissions p
 where r.code in ('accountant', 'branch_manager') and p.code = 'stocks.view'
on conflict do nothing;

create table if not exists stk_units (
  id              uuid primary key default gen_random_uuid(),
  branch_code     text not null unique,
  unit_name       text not null,
  sub_lease_name  text not null,
  address         text not null,
  phone           text,
  gstin           text not null,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now()
);

create table if not exists stk_brands (
  id          uuid primary key default gen_random_uuid(),
  brand_code  text not null unique,
  name        text not null,
  category    text not null default 'Whisky',
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists stk_suppliers (
  id             uuid primary key default gen_random_uuid(),
  supplier_code  text not null unique,
  supplier_name  text not null,
  address        text not null,
  gstin          text,
  hsn_code       text,
  payment_terms  text not null default '45days from invoice',
  is_active      boolean not null default true,
  created_at     timestamptz not null default now()
);

create table if not exists stk_packaging (
  id                uuid primary key default gen_random_uuid(),
  unit_id           uuid not null references stk_units(id) on delete cascade,
  brand_id          uuid not null references stk_brands(id) on delete cascade,
  container_type    text not null check (container_type in ('PET', 'GLASS')),
  size_code         text not null check (size_code in ('L', 'Q', 'P', 'N', 'D')),
  size_ml           int not null,
  material_type     text not null,
  opening_balance   numeric(14,2) not null default 0,
  receipts          numeric(14,2) not null default 0,
  utilised          numeric(14,2) not null default 0,
  wastage           numeric(14,2) not null default 0,
  bottles_per_case  int not null default 48 check (bottles_per_case > 0),
  updated_at        timestamptz not null default now(),
  unique (unit_id, brand_id, container_type, size_code, material_type)
);
create index if not exists idx_stk_packaging_unit on stk_packaging (unit_id);
create index if not exists idx_stk_packaging_brand on stk_packaging (brand_id);

create table if not exists stk_raw_components (
  id               uuid primary key default gen_random_uuid(),
  component_code   text not null unique,
  name             text not null,
  component_type   text not null check (component_type in ('Flavour', 'ENA', 'Spirit', 'Additive', 'Consumable')),
  unit_measure     text not null default 'Ltr',
  unit_id          uuid references stk_units(id) on delete set null,
  opening_balance  numeric(14,2) not null default 0,
  receipts         numeric(14,2) not null default 0,
  utilised         numeric(14,2) not null default 0,
  wastage          numeric(14,2) not null default 0,
  reorder_level    numeric(14,2) not null default 50,
  updated_at       timestamptz not null default now()
);

create table if not exists stk_po_sequences (
  fy          text primary key,
  last_value  int not null default 0
);

create table if not exists stk_purchase_orders (
  id                 uuid primary key default gen_random_uuid(),
  po_number          text not null unique,
  po_date            date not null default current_date,
  supplier_id        uuid not null references stk_suppliers(id) on delete restrict,
  unit_id            uuid not null references stk_units(id) on delete restrict,
  subject            text not null default 'Supply of Material - Reg',
  reference_no       text,
  transport          text not null default 'By Road',
  delivery_schedule  text not null default 'Immediate',
  payment_terms      text not null default '45days from invoice',
  freight            text not null default 'Inclusive',
  gst_terms          text not null default 'Extra',
  delivery_at        text not null default 'Door Delivery',
  gst_rate           numeric(5,2) not null default 18 check (gst_rate between 0 and 100),
  subtotal           numeric(14,2) not null default 0,
  gst_amount         numeric(14,2) not null default 0,
  net_amount         numeric(14,2) not null default 0,
  status             text not null default 'Issued' check (status in ('Draft', 'Issued', 'Received', 'Cancelled')),
  auto_generated     boolean not null default false,
  created_by         uuid references users(id) on delete set null,
  created_at         timestamptz not null default now()
);
create index if not exists idx_stk_po_supplier on stk_purchase_orders (supplier_id);
create index if not exists idx_stk_po_unit on stk_purchase_orders (unit_id);
create index if not exists idx_stk_po_status on stk_purchase_orders (status);

create table if not exists stk_purchase_order_items (
  id            uuid primary key default gen_random_uuid(),
  po_id         uuid not null references stk_purchase_orders(id) on delete cascade,
  description   text not null,
  hsn_code      text,
  quantity      numeric(14,2) not null check (quantity > 0),
  rate          numeric(14,3) not null check (rate >= 0),
  total_amount  numeric(14,2) not null,
  -- Packaging line this item replenishes (auto-PO agent); lets the agent avoid duplicate open POs.
  packaging_id  uuid references stk_packaging(id) on delete set null
);
create index if not exists idx_stk_po_items_po on stk_purchase_order_items (po_id);

create table if not exists stk_production_logs (
  id              uuid primary key default gen_random_uuid(),
  unit_id         uuid not null references stk_units(id) on delete cascade,
  brand_id        uuid not null references stk_brands(id) on delete cascade,
  container_type  text not null check (container_type in ('PET', 'GLASS')),
  size_code       text not null check (size_code in ('L', 'Q', 'P', 'N', 'D')),
  cases_produced  int not null check (cases_produced > 0),
  prod_date       date not null default current_date,
  recorded_by     uuid references users(id) on delete set null,
  created_at      timestamptz not null default now()
);
create index if not exists idx_stk_production_date on stk_production_logs (prod_date desc);

-- Seed: units
insert into stk_units (branch_code, unit_name, sub_lease_name, address, phone, gstin) values
  ('AP-S', 'Unit 1 - Eluru (Soaring Spirits)', 'Amber Spirits Pvt Ltd, Sub-lease Soaring Spirits Pvt Ltd', '19/3 Chebrolu(V), Unguturu(M), Eluru Dist.-534406', '9866610567', '37AAQCA0950J1ZF'),
  ('TS', 'Unit 2 - Medchal (Capricorn Blenders)', 'Amber Spirits Pvt Ltd, Sub-lease Capricorn Blenders Pvt Ltd', 'Plot No.19 Industrial Estate, Medchal Dist.-501401, Telangana', '9030134933', '36AAQCA0950J1ZH'),
  ('AP-V', 'Unit 3 - Anakapalli (Visakha Distilleries)', 'Amber Spirits Pvt Ltd, Sub-lease Visakha Distilleries LLP', 'Sy.No74/8, Opp.to Weigh Bridge, Sundarayyapeta, Kannurupalem(P), Kasimkota(M), Anakapalli-531031 A.P', '9866610567', '37AAQCA0950J1ZF'),
  ('AP-VJA', 'Vijayawada Unit', 'Amber Spirits Pvt Ltd', 'Plot No.362, Ground Floor, Road No.6, Srinivasa Nagar Bank Colony, Vijayawada-520008', '9121440286', '37AAQCA0950J1ZF'),
  ('AP-O', 'Ongole Unit', 'Amber Spirits Pvt Ltd - Ongole Unit', 'Ongole Industrial Estate, Prakasam Dist., A.P', '9866610567', '37AAQCA0950J1ZF'),
  ('AP-C', 'Continental Wines Sub-Lease', 'Amber Spirits Pvt Ltd, Sub-lease Continental Wines Pvt Ltd', 'Plot No.8 & 10, Industrial Estate, Vijayawada-520007 A.P', '9493717079', '37AAQCA0950J1ZF'),
  ('AP-P', 'Pearl Distillery Unit', 'Amber Spirits Pvt Ltd, Sub-lease Pearl Distillery Pvt Ltd', 'NH-16, Old Singarayakonda, Prakasam Dist-523101 A.P', '9866610567', '37AAQCA0950J1ZF')
on conflict (branch_code) do nothing;

-- Seed: brands
insert into stk_brands (brand_code, name, category) values
  ('HBRW', 'Hyderabad Blue Reserve Whisky', 'Whisky'),
  ('HHCB', 'Hyderabad House Classic Brandy', 'Brandy'),
  ('AHSW', 'Amber Horse Superior Whisky', 'Whisky'),
  ('GHSB', 'Grape House Supreme Brandy', 'Brandy'),
  ('OBPW', 'Amber Spirits Ocean Blue Premium Whisky', 'Whisky'),
  ('BG', 'Nicol''s Black & Gold Rare Premium Whisky', 'Whisky'),
  ('BGFB', 'Nicol''s Black & Gold French Brandy VSOP', 'Brandy'),
  ('HBSW', 'Hyderabad Blue Superior Whisky', 'Whisky')
on conflict (brand_code) do nothing;

-- Seed: raw components
insert into stk_raw_components (component_code, name, component_type, unit_measure, unit_id, opening_balance, receipts, utilised, wastage, reorder_level)
select c.code, c.name, c.type, c.uom, (select id from stk_units where branch_code = c.unit), c.ob, c.rec, c.ut, c.wa, c.rl
from (values
  ('ENA-001', 'Extra Neutral Alcohol (ENA - Grain)', 'ENA', 'Ltr', 'AP-S', 24000::numeric, 12000::numeric, 8500::numeric, 45::numeric, 5000::numeric),
  ('SPR-001', 'Aged Malt Spirit (Scotch Base)', 'Spirit', 'Ltr', 'AP-S', 4200::numeric, 1000::numeric, 950::numeric, 10::numeric, 800::numeric),
  ('SPR-002', 'Grape Neutral Spirit (Brandy Base)', 'Spirit', 'Ltr', 'AP-S', 3600::numeric, 800::numeric, 620::numeric, 8::numeric, 700::numeric),
  ('FLV-MKVB01', 'Flavour MKVB-001 (MN Enterprises)', 'Flavour', 'Ltr', 'AP-S', 180::numeric, 50::numeric, 42::numeric, 0.5::numeric, 40::numeric),
  ('FLV-MSVB01', 'Flavour MSVB-01 (Symega)', 'Flavour', 'Ltr', 'AP-S', 140::numeric, 40::numeric, 35::numeric, 0.4::numeric, 30::numeric),
  ('FLV-S471', 'Brandy Flavour S471', 'Flavour', 'Ltr', 'AP-S', 95::numeric, 25::numeric, 18::numeric, 0.2::numeric, 25::numeric),
  ('FLV-9552', 'Whisky Flavour 9552 (IFF)', 'Flavour', 'Ltr', 'AP-S', 110::numeric, 30::numeric, 22::numeric, 0.3::numeric, 25::numeric),
  ('ADD-SUGAR', 'Invert Sugar 74 Brix (65kg x 4 Drums)', 'Additive', 'Kg', 'AP-S', 1300::numeric, 520::numeric, 390::numeric, 5::numeric, 300::numeric),
  ('ADD-CARAMEL', 'Caramel - IFF Make', 'Additive', 'Kg', 'AP-S', 420::numeric, 100::numeric, 85::numeric, 1::numeric, 100::numeric),
  ('ADD-GLYC', 'Glycerine IP Food Grade Pure', 'Additive', 'Ltr', 'AP-S', 210::numeric, 50::numeric, 30::numeric, 0.5::numeric, 50::numeric)
) as c(code, name, type, uom, unit, ob, rec, ut, wa, rl)
on conflict (component_code) do nothing;

-- Seed: suppliers
insert into stk_suppliers (supplier_code, supplier_name, address, gstin, hsn_code, payment_terms) values
  ('SV Enterprises', 'SV Enterprises', 'No.1608, 2nd Floor, Block, Sahakari Nagar, Bangalore-560092, Karnataka', '29ADXPV1904E1Z2', '701090', '15days from date of invoice'),
  ('HSIL', 'M/s HSIL', 'Packaging & Product Division, AGI Glasspac, Sanathnagar, Hyderabad - 500018', '36AAACH7564H5ZB', '701090', '100% Advance'),
  ('Garden Poly', 'AGI Greenpac Ltd -- AGI Plastek', 'Plot No. 208 to 218, Isnapur, Sangareddy Dist, Hyderabad, Telangana-500230', '36AAACH7564H5ZB', '39239090', '30days from Invoice'),
  ('HB POLY', 'HB Polymers Pvt Ltd', 'Opp.Subbireddy Godowns, Tetali(V), Tanuku(M), AP-534218', '37AAFCH4284F1ZH', '39239090', '30days from Invoice'),
  ('Chirrapet', 'Chirra Pet Containers', 'Plot No.46, Phase-III, Autonagar, Guntur, AP-522001', '37AAKFC3373J2Z5', '39239090', '30days from Invoice'),
  ('NR ind', 'NR INDUSTRIES', 'Burgulla Village, Mahbubnagar, Telangana', '36BMJPS9994R1ZF', '39239090', '30days from Invoice'),
  ('Alutop', 'Alutop', 'P-26C, 10th Main, 3rd Stage, Peenya Industrial Estate, Bangalore - 560058, Karnataka', '29AABFA8374L1ZZ', '83099010', '45days from invoice'),
  ('Nipra', 'M/s Nipra Industries Pvt Ltd', '35-K, Laxmi Industrial Estate, New Link Road, Andheri (W), Mumbai-400053, Maharashtra', '29AAACN9372K1ZV', '83099010', '45days from invoice'),
  ('Cliffton', 'Cliffton Packagings Private Limited', 'B-20, Sector 83, Noida - 201305', '09AADCB3291Q1Z4', '83099010', '45days from invoice'),
  ('Silver Prints', 'Silver Prints Pvt Ltd', 'Plot No.93 & 94, Apparel Export Park, Gundlapochampally, Medchal Mandal, Hyderabad-500014', '36AANCS3964M1ZK', '48211020', '60days from invoice'),
  ('Zodiac', 'Zodiac Reprographics Pvt. Ltd.', 'IDA Cherlapally, Secunderabad-500018, Telangana', '36AAACZ3459M1ZS', '48211020', '45days from invoice'),
  ('SP Hitech', 'SP HiTech Printers Pvt Ltd.', '1-1-645, Gandhinagar, Near Canara Bank, Hyderabad-500020, Telangana', '36AAXCS0446E1Z4', '48211020', '45days from invoice'),
  ('MN Enterp', 'MN Enterprises', 'Plot No.152B & 153B, IDA Nacharam, Hyderabad, Telangana', '36ADLPJ5528L1Z4', '33021010', '30days from invoice'),
  ('Star-Kerry', 'Star Agencies', 'H.No:5-33-2-246, Kakatiya Colony, Medchal Malkajgiri, Hyderabad - 500092', '36AJPPS4690E1Z0', '33021010', '45days from invoice'),
  ('Invert Sugar', 'INVERT SUGAR INDIA LTD', 'K-18&25, AKVN Industrial Area, Bhind (Dist.) - M.P', '23AAACL1160J1Z0', '17029040', '100% advance'),
  ('Navaneeta', 'M/s Navaneeta', 'Kalyani Gardens, BSK 1st Stage, Bangalore, Karnataka', '29AADFN0482A1ZM', '33021010', '100% advance'),
  ('Symega', 'M/s Symega Food Ingredients Pvt. Ltd', 'Synthite Taste Park, XI 293A, Pancode, Cochin-682310, Kerala', '32AAKCS0062P1Z6', '33021010', '100% advance'),
  ('Drums-pune', 'M/s Prithviraj Plastics Pvt. Ltd', 'E-45/3 MIDC Kurkumbh Tal.Daund, Dist.Pune 413802', '27AAFCP7763B1ZC', '392330', '100% advance'),
  ('Tapes', 'Sri Anjaneya Polymers India Pvt Ltd', 'Plot No.194/10, Phase II, IDA Cherlapally, Hyderabad-500051, Telangana', '36AAFCS0487F1ZB', '39191000', '45days from invoice'),
  ('Drums-Piccadily', 'TPL Plastech Ltd', 'Lane No.5, Phase-II, SIDCO Industrial Complex, Baribrahmana, Jammu-181133', '01AAACT1968P1Z3', '392330', '100% ADVANCE'),
  ('Eswar PrintnPack', 'Sri Lakshmi Prasanna Cartons', 'Kotturu(V), Anaparthi(M), E.G.Dist.-533342', '37ABJFS7976D1ZL', '481910', '45days from invoice'),
  ('Sri Sai Industries', 'Sri Sai Industries', 'Plot No.2, Shop No.3, C.I.E, Gandhinagar, Near IDPL Colony, Balanagar, Hyderabad-500037', '36AIAPV3237G1Z9', '84229090', '30days from Invoice'),
  ('Bhandari', 'CAP Centre', 'Plot No.5, Street No.4, New Rohtak Road, Anand Parbat Industrial Area, New Delhi-110005', '07AFOPB8618N1ZX', '83099010', '45days from invoice'),
  ('Chipko', 'Bhiwadi Polymers Ltd', '101, Transport Centre, Rohtak Road, Punjabi Bagh, New Delhi-110035', '07AAACB3674N1ZE', '35069190', '30days from Invoice'),
  ('Glycerine', 'MAHALAKSHMI ENTERPRISES', 'H.No. 5-5-6, Room No. 14, Raghupathi Complex, Sangeeth Nagar, Kukatpally, Hyderabad-500072', '36AOUPB8016R1Z7', '29054500', '30days from Invoice'),
  ('SNJ', 'SNJ Synthetics Ltd', '149, S.V.C. Industrial Estate, Bollaram(V), Jinnaram(M), Sangareddy-502325', '36AAECS3176L1ZZ', '39239090', '30days from Invoice'),
  ('Filter papers', 'EKS FILTER TECHNIK (INDIA) PVT LTD', '308, 3rd Floor, Manratna Business Park, Tilak Road, Ghatkopar (East), Mumbai-400077', '03AACCP3480C1ZX', '48232000', '30days from Invoice'),
  ('Krishna Caps', 'Krishna Cap Box Pvt Ltd', 'A10 Industrial Estate Partapur, Meerut - 250103', '09AACCK3818R1ZX', '83099010', '45days from invoice'),
  ('Swastik', 'Swastik Plascon Ltd', 'A75 & 76, PIPDIC Electronic Park, Thirubuvanai, Pondicherry - 605107', '34AAPCS7785N1Z9', '39239090', '30days from Invoice'),
  ('Benson & Co', 'Benson & Co', '167, II Cross, Chamrajpet, Karnataka', '29AADFB3825H1ZJ', '33021010', '30days from Invoice'),
  ('PET-Cygnet', 'CYGNET Polymers Pvt Ltd', 'II Floor, H.No:8-3-222/C/1, A-26, Ameerpet, Madhura Nagar, Hyderabad-500038', '36AAKCC9978L1ZN', '39239090', '30days from Invoice')
on conflict (supplier_code) do nothing;

-- Seed: packaging stock (opening position from the daily PET / Glass stock sheets)
insert into stk_packaging (unit_id, brand_id, container_type, size_code, size_ml, material_type, opening_balance, receipts, utilised, wastage, bottles_per_case)
select (select id from stk_units where branch_code = p.unit), (select id from stk_brands where brand_code = p.brand), p.ct, p.sz, p.ml, p.mat, p.ob, p.rec, p.ut, p.wa, p.bpc
from (values
  ('AP-S', 'OBPW', 'PET', 'Q', 750, 'CC Boxes', 4208::numeric, 0::numeric, 0::numeric, 0::numeric, 12),
  ('AP-S', 'OBPW', 'PET', 'N', 180, 'Labels', 262749::numeric, 0::numeric, 0::numeric, 0::numeric, 48),
  ('AP-S', 'OBPW', 'PET', 'N', 180, 'Caps', 1206902::numeric, 0::numeric, 31392::numeric, 1067::numeric, 48),
  ('AP-S', 'OBPW', 'PET', 'N', 180, 'CC Boxes', 3513::numeric, 0::numeric, 0::numeric, 0::numeric, 1),
  ('AP-S', 'AHSW', 'PET', 'Q', 750, 'Bottles', 6179::numeric, 0::numeric, 0::numeric, 0::numeric, 12),
  ('AP-S', 'AHSW', 'PET', 'Q', 750, 'Caps', 42192::numeric, 0::numeric, 0::numeric, 0::numeric, 12),
  ('AP-S', 'AHSW', 'PET', 'Q', 750, 'Labels', 102026::numeric, 0::numeric, 0::numeric, 0::numeric, 12),
  ('AP-S', 'AHSW', 'PET', 'Q', 750, 'CC Boxes', 5115::numeric, 0::numeric, 0::numeric, 0::numeric, 1),
  ('AP-S', 'AHSW', 'PET', 'N', 180, 'Bottles', 18288::numeric, 32000::numeric, 31392::numeric, 659::numeric, 48),
  ('AP-S', 'AHSW', 'PET', 'N', 180, 'Caps', 2240768::numeric, 0::numeric, 27312::numeric, 819::numeric, 48),
  ('AP-S', 'AHSW', 'PET', 'N', 180, 'Labels', 635150::numeric, 0::numeric, 0::numeric, 0::numeric, 48),
  ('AP-S', 'AHSW', 'PET', 'N', 180, 'CC Boxes', 11919::numeric, 0::numeric, 0::numeric, 0::numeric, 1),
  ('AP-S', 'GHSB', 'PET', 'N', 180, 'Bottles', 54021::numeric, 60000::numeric, 27312::numeric, 601::numeric, 48),
  ('AP-S', 'GHSB', 'PET', 'N', 180, 'Labels', 803690::numeric, 0::numeric, 27312::numeric, 410::numeric, 48),
  ('AP-S', 'GHSB', 'PET', 'N', 180, 'CC Boxes', 7167::numeric, 0::numeric, 569::numeric, 2::numeric, 1),
  ('AP-S', 'HBSW', 'PET', 'N', 180, 'Front Labels', 430715::numeric, 0::numeric, 31392::numeric, 502::numeric, 48),
  ('AP-S', 'HBSW', 'PET', 'N', 180, 'Back Labels', 406715::numeric, 0::numeric, 31392::numeric, 502::numeric, 48),
  ('AP-S', 'HBSW', 'PET', 'N', 180, 'CC Boxes', 6895::numeric, 0::numeric, 654::numeric, 3::numeric, 1),
  ('TS', 'BG', 'GLASS', 'Q', 750, 'Bottles', 46471::numeric, 29400::numeric, 21900::numeric, 219::numeric, 12),
  ('TS', 'BG', 'GLASS', 'Q', 750, 'Caps', 26095::numeric, 0::numeric, 21900::numeric, 438::numeric, 12),
  ('TS', 'BG', 'GLASS', 'Q', 750, 'Front Labels', 61075::numeric, 0::numeric, 21900::numeric, 350::numeric, 12),
  ('TS', 'BG', 'GLASS', 'Q', 750, 'Back Labels', 61075::numeric, 0::numeric, 21900::numeric, 350::numeric, 12),
  ('TS', 'BG', 'GLASS', 'Q', 750, 'CC Boxes', 1874::numeric, 0::numeric, 1825::numeric, 9::numeric, 1),
  ('TS', 'BG', 'GLASS', 'P', 375, 'Bottles', 149470::numeric, 0::numeric, 0::numeric, 0::numeric, 24),
  ('TS', 'BG', 'GLASS', 'N', 180, 'Bottles', 268412::numeric, 0::numeric, 52272::numeric, 784::numeric, 48),
  ('TS', 'BG', 'GLASS', 'N', 180, 'Caps', 1150862::numeric, 0::numeric, 52272::numeric, 1150::numeric, 48),
  ('TS', 'BG', 'GLASS', 'D', 90, 'Bottles', 12370::numeric, 0::numeric, 0::numeric, 0::numeric, 96),
  ('TS', 'BGFB', 'GLASS', 'Q', 750, 'Bottles', 15673::numeric, 0::numeric, 0::numeric, 0::numeric, 12),
  ('TS', 'BGFB', 'GLASS', 'Q', 750, 'Monocartons', 23734::numeric, 0::numeric, 0::numeric, 0::numeric, 12)
) as p(unit, brand, ct, sz, ml, mat, ob, rec, ut, wa, bpc)
on conflict do nothing;

-- Seed: purchase order ASPL/PO/2026-27/069 (Amber Horse labels from Silver Prints)
with po as (
  insert into stk_purchase_orders (po_number, po_date, supplier_id, unit_id, subject, transport, delivery_schedule,
                                   payment_terms, freight, gst_terms, delivery_at, gst_rate, subtotal, gst_amount, net_amount, status)
  select 'ASPL/PO/2026-27/069', date '2026-07-29', s.id, u.id, 'Supply of Label - Reg', 'By Road', 'Immediate',
         '60days from invoice', 'Inclusive', 'Inclusive', 'Door Delivery', 18, 134200, 24156, 158356, 'Issued'
    from stk_suppliers s, stk_units u
   where s.supplier_code = 'Silver Prints' and u.branch_code = 'AP-S'
  on conflict (po_number) do nothing
  returning id
)
insert into stk_purchase_order_items (po_id, description, hsn_code, quantity, rate, total_amount)
select po.id, i.d, '48211020', i.q, i.r, i.t
  from po cross join (values
    ('Amber Horse Superior Whisky-750ml-MRP Rs.440/-Pet-Single Sticker Label with Suraksha APP', 60000, 0.570, 34200.00),
    ('Amber Horse Superior Whisky-180ml-MRP Rs.130/-Pet-Single Sticker Label with Suraksha APP', 500000, 0.200, 100000.00)
  ) as i(d, q, r, t);

insert into stk_po_sequences (fy, last_value) values ('2026-27', 69) on conflict (fy) do nothing;
