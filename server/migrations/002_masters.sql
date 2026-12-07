-- Masters: units, items, customers and suppliers, chart of accounts, VAT codes.
-- Each master row has a version number: an edit must name the version it read, so two
-- people saving the same record at once cannot overwrite each other.

CREATE TABLE uom (
  company_id text NOT NULL REFERENCES company(id),
  code       text NOT NULL,
  name       text NOT NULL,
  -- Decimal places allowed in quantities: 0 for pieces, 2 for metres, 3 for kilos.
  decimals   smallint NOT NULL DEFAULT 0 CHECK (decimals BETWEEN 0 AND 4),
  active     boolean NOT NULL DEFAULT true,
  PRIMARY KEY (company_id, code)
);

CREATE TABLE tax_code (
  company_id text NOT NULL REFERENCES company(id),
  code       text NOT NULL,
  name       text NOT NULL,
  rate       numeric(6,3) NOT NULL CHECK (rate >= 0 AND rate <= 100),
  -- standard, zero (zero-rated), exempt, reverse (reverse charge), out (out of scope)
  kind       text NOT NULL CHECK (kind IN ('standard','zero','exempt','reverse','out')),
  active     boolean NOT NULL DEFAULT true,
  PRIMARY KEY (company_id, code)
);

CREATE TABLE account (
  company_id text NOT NULL REFERENCES company(id),
  code       text NOT NULL,
  name       text NOT NULL,
  type       text NOT NULL CHECK (type IN ('Asset','Liability','Equity','Income','Expense')),
  -- Bank and cash accounts can receive and pay money.
  bank       boolean NOT NULL DEFAULT false,
  -- System accounts are used by automatic postings and cannot be deactivated or retyped.
  system     boolean NOT NULL DEFAULT false,
  -- A role this account plays in automatic postings (ar, ap, inventory, sales, cogs, vat_in, vat_out...), one per company.
  purpose    text,
  active     boolean NOT NULL DEFAULT true,
  version    integer NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, code)
);
CREATE UNIQUE INDEX account_name ON account (company_id, lower(name));
CREATE UNIQUE INDEX account_purpose ON account (company_id, purpose) WHERE purpose IS NOT NULL;

CREATE TABLE item (
  company_id    text NOT NULL REFERENCES company(id),
  sku           text NOT NULL,
  name          text NOT NULL,
  barcode       text,
  uom           text NOT NULL,
  category      text NOT NULL DEFAULT '',
  item_group    text NOT NULL DEFAULT '',
  -- stock: tracked in warehouses; service and non-stock: bought or sold without stock
  kind          text NOT NULL DEFAULT 'stock' CHECK (kind IN ('stock','service','nonstock')),
  -- Standard cost is only the starting cost; the posting engine keeps a moving average.
  std_cost      numeric(18,4) NOT NULL DEFAULT 0 CHECK (std_cost >= 0),
  sale_price    numeric(18,4) NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
  min_price     numeric(18,4) NOT NULL DEFAULT 0 CHECK (min_price >= 0),
  reorder_level numeric(18,4) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  tax_code      text NOT NULL,
  hs_code       text,
  origin        text,
  active        boolean NOT NULL DEFAULT true,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, sku),
  FOREIGN KEY (company_id, uom) REFERENCES uom(company_id, code),
  FOREIGN KEY (company_id, tax_code) REFERENCES tax_code(company_id, code)
);
CREATE INDEX item_name ON item (company_id, lower(name));

-- Other units an item is bought or sold in: factor = how many stock units one of these holds.
-- Barcodes are unique per company across items and their units (see item_barcode).
CREATE TABLE item_unit (
  company_id text NOT NULL,
  sku        text NOT NULL,
  uom        text NOT NULL,
  factor     numeric(18,6) NOT NULL CHECK (factor > 0),
  barcode    text,
  PRIMARY KEY (company_id, sku, uom),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku) ON DELETE CASCADE,
  FOREIGN KEY (company_id, uom) REFERENCES uom(company_id, code)
);

-- One barcode, one item and unit: the scanner lookup table, kept in step by the API.
CREATE TABLE item_barcode (
  company_id text NOT NULL,
  barcode    text NOT NULL,
  sku        text NOT NULL,
  uom        text NOT NULL,
  PRIMARY KEY (company_id, barcode),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku) ON DELETE CASCADE
);

CREATE TABLE party (
  company_id    text NOT NULL REFERENCES company(id),
  id            text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('customer','supplier')),
  code          text NOT NULL,
  name          text NOT NULL,
  contact       text NOT NULL DEFAULT '',
  phone         text NOT NULL DEFAULT '',
  email         text NOT NULL DEFAULT '',
  address       text NOT NULL DEFAULT '',
  city          text NOT NULL DEFAULT '',
  country       text NOT NULL DEFAULT 'AE',
  trn           text,
  credit_days   integer NOT NULL DEFAULT 0 CHECK (credit_days BETWEEN 0 AND 365),
  credit_limit  numeric(18,2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  -- standard: UAE 5%; zero: export customer; overseas: overseas supplier (reverse charge)
  vat_treatment text NOT NULL DEFAULT 'standard' CHECK (vat_treatment IN ('standard','zero','overseas')),
  currency      text NOT NULL DEFAULT 'AED',
  stage         text CHECK (stage IN ('Lead','Qualified','Customer','Inactive')),
  active        boolean NOT NULL DEFAULT true,
  version       integer NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, kind, code)
);
CREATE INDEX party_name ON party (company_id, kind, lower(name));
