-- HAFISCO sales, POS, branches, customers, and payments.
-- Idempotent. Safe to run on an existing inventory database.
-- Does not drop or rewrite products, categories, or stock_movements rows.

CREATE TABLE IF NOT EXISTS branches (
  id SERIAL PRIMARY KEY,
  code VARCHAR(20) NOT NULL,
  shop_label VARCHAR(40) NOT NULL,
  shop_name VARCHAR(120) NOT NULL,
  address VARCHAR(300) NOT NULL,
  phone VARCHAR(80) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_branches_code UNIQUE (code)
);

INSERT INTO branches (code, shop_label, shop_name, address, phone, sort_order)
VALUES
  ('SHOP1', 'SHOP 1', 'Shop No. 39 Dansuleka', 'Shop No. 39 Dansuleka Farm Center, Kano - Nigeria.', '08065012829', 1),
  ('SHOP2', 'SHOP 2', 'Shop No. 24A Dansuleka', 'Shop No. 24A Dansuleka Farm Center, Kano - Nigeria.', '08122705404', 2),
  ('SHOP3', 'SHOP 3', 'Shop No. 76 Raudah Plaza', 'Shop No. 76 Raudah Plaza, Farm Center, Kano - Nigeria.', '08065012829', 3)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS company_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1,
  company_name VARCHAR(120) NOT NULL DEFAULT 'HAFISCO CROSSLINK',
  tagline VARCHAR(120) NOT NULL DEFAULT 'PHONE SPARE PARTS',
  phone_primary VARCHAR(120) NOT NULL DEFAULT '08065012829, 08122705404',
  phone_secondary VARCHAR(200) NOT NULL DEFAULT '07026060376, 09134702195, 08063550903, 09045114873',
  CONSTRAINT chk_company_settings_singleton CHECK (id = 1)
);

INSERT INTO company_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS branch_stock (
  product_id INTEGER NOT NULL REFERENCES products (id) ON UPDATE CASCADE ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (product_id, branch_id),
  CONSTRAINT chk_branch_stock_qty CHECK (quantity >= 0)
);

-- The original inventory stored one quantity per product and no shop.
-- Keep that quantity intact by placing it in Shop 1 the first time only.
INSERT INTO branch_stock (product_id, branch_id, quantity)
SELECT p.id, b.id, p.quantity
FROM products p
JOIN branches b ON b.code = 'SHOP1'
WHERE NOT EXISTS (
  SELECT 1 FROM branch_stock bs WHERE bs.product_id = p.id
);

INSERT INTO branch_stock (product_id, branch_id, quantity)
SELECT p.id, b.id, 0
FROM products p
CROSS JOIN branches b
WHERE NOT EXISTS (
  SELECT 1 FROM branch_stock bs
  WHERE bs.product_id = p.id AND bs.branch_id = b.id
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  username VARCHAR(60) NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_users_username UNIQUE (username),
  CONSTRAINT chk_users_role CHECK (role IN ('admin', 'manager', 'cashier'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_sessions_token UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(200) NOT NULL,
  phone VARCHAR(40) NULL,
  address TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_customers_name ON customers (full_name);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers (phone);

CREATE TABLE IF NOT EXISTS invoice_counters (
  id SMALLINT PRIMARY KEY DEFAULT 1,
  last_number INTEGER NOT NULL DEFAULT 185,
  CONSTRAINT chk_invoice_counter_singleton CHECK (id = 1)
);

-- The blank Hafisco pad in the sample is numbered 0185, so the next sale is 0186.
INSERT INTO invoice_counters (id, last_number)
VALUES (1, 185)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS sales (
  id SERIAL PRIMARY KEY,
  invoice_number VARCHAR(20) NOT NULL,
  idempotency_key VARCHAR(64) NOT NULL,
  branch_id INTEGER NOT NULL REFERENCES branches (id),
  customer_id INTEGER NULL REFERENCES customers (id),
  customer_name VARCHAR(200) NOT NULL DEFAULT 'Walk-in Customer',
  customer_phone VARCHAR(40) NULL,
  customer_address TEXT NULL,
  sale_date TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  subtotal NUMERIC(14, 2) NOT NULL,
  discount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  grand_total NUMERIC(14, 2) NOT NULL,
  amount_paid NUMERIC(14, 2) NOT NULL DEFAULT 0,
  outstanding_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  gross_profit NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payment_status VARCHAR(20) NOT NULL,
  payment_mode VARCHAR(20) NOT NULL,
  record_status VARCHAR(20) NOT NULL DEFAULT 'active',
  header_snapshot JSONB NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reversed_at TIMESTAMPTZ NULL,
  reversed_by INTEGER NULL REFERENCES users (id),
  reversal_reason TEXT NULL,
  CONSTRAINT uq_sales_invoice UNIQUE (invoice_number),
  CONSTRAINT uq_sales_idempotency UNIQUE (idempotency_key),
  CONSTRAINT chk_sales_subtotal CHECK (subtotal >= 0),
  CONSTRAINT chk_sales_discount CHECK (discount >= 0),
  CONSTRAINT chk_sales_grand CHECK (grand_total >= 0),
  CONSTRAINT chk_sales_paid CHECK (amount_paid >= 0),
  CONSTRAINT chk_sales_outstanding CHECK (outstanding_balance >= 0),
  CONSTRAINT chk_sales_payment_status CHECK (payment_status IN ('paid', 'partial', 'unpaid')),
  CONSTRAINT chk_sales_payment_mode CHECK (payment_mode IN ('cash', 'transfer', 'pos', 'credit', 'split')),
  CONSTRAINT chk_sales_record_status CHECK (record_status IN ('active', 'reversed'))
);

CREATE INDEX IF NOT EXISTS idx_sales_date ON sales (sale_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_branch ON sales (branch_id);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales (customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_payment_status ON sales (payment_status);
CREATE INDEX IF NOT EXISTS idx_sales_record_status ON sales (record_status);
CREATE INDEX IF NOT EXISTS idx_sales_customer_name ON sales (customer_name);

CREATE TABLE IF NOT EXISTS sale_items (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  product_name_snapshot VARCHAR(200) NOT NULL,
  product_code_snapshot VARCHAR(100) NULL,
  quantity INTEGER NOT NULL,
  buying_price_snapshot NUMERIC(14, 2) NOT NULL,
  selling_price_snapshot NUMERIC(14, 2) NOT NULL,
  line_amount NUMERIC(14, 2) NOT NULL,
  profit NUMERIC(14, 2) NOT NULL,
  CONSTRAINT chk_sale_items_qty CHECK (quantity > 0),
  CONSTRAINT chk_sale_items_buy CHECK (buying_price_snapshot >= 0),
  CONSTRAINT chk_sale_items_sell CHECK (selling_price_snapshot >= 0)
);

CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items (sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items (product_id);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  payment_method VARCHAR(20) NOT NULL,
  amount NUMERIC(14, 2) NOT NULL,
  tendered NUMERIC(14, 2) NULL,
  change_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payment_reference VARCHAR(120) NULL,
  payment_date TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  received_by INTEGER NULL REFERENCES users (id),
  notes VARCHAR(300) NULL,
  CONSTRAINT chk_payments_method CHECK (payment_method IN ('cash', 'transfer', 'pos')),
  CONSTRAINT chk_payments_amount CHECK (amount > 0),
  CONSTRAINT chk_payments_tendered CHECK (tendered IS NULL OR tendered >= 0),
  CONSTRAINT chk_payments_change CHECK (change_amount >= 0)
);

CREATE INDEX IF NOT EXISTS idx_payments_sale ON payments (sale_id);
CREATE INDEX IF NOT EXISTS idx_payments_method ON payments (payment_method);

CREATE TABLE IF NOT EXISTS sales_returns (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  return_number VARCHAR(30) NOT NULL,
  reason TEXT NOT NULL,
  goods_value NUMERIC(14, 2) NOT NULL,
  profit_reversed NUMERIC(14, 2) NOT NULL,
  refund_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  refund_method VARCHAR(20) NULL,
  processed_by INTEGER NOT NULL REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_sales_returns_number UNIQUE (return_number),
  CONSTRAINT chk_returns_goods CHECK (goods_value >= 0),
  CONSTRAINT chk_returns_refund CHECK (refund_amount >= 0),
  CONSTRAINT chk_returns_method CHECK (
    refund_method IS NULL OR refund_method IN ('cash', 'transfer', 'pos')
  )
);

CREATE INDEX IF NOT EXISTS idx_returns_sale ON sales_returns (sale_id);

CREATE TABLE IF NOT EXISTS sales_return_items (
  id SERIAL PRIMARY KEY,
  return_id INTEGER NOT NULL REFERENCES sales_returns (id) ON UPDATE CASCADE ON DELETE CASCADE,
  sale_item_id INTEGER NOT NULL REFERENCES sale_items (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products (id),
  quantity INTEGER NOT NULL,
  restock BOOLEAN NOT NULL DEFAULT TRUE,
  selling_price_snapshot NUMERIC(14, 2) NOT NULL,
  buying_price_snapshot NUMERIC(14, 2) NOT NULL,
  line_amount NUMERIC(14, 2) NOT NULL,
  profit_reversed NUMERIC(14, 2) NOT NULL DEFAULT 0,
  CONSTRAINT chk_return_items_qty CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS idx_return_items_return ON sales_return_items (return_id);
CREATE INDEX IF NOT EXISTS idx_return_items_sale_item ON sales_return_items (sale_item_id);

CREATE TABLE IF NOT EXISTS sale_audit (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  action VARCHAR(40) NOT NULL,
  reason TEXT NULL,
  details JSONB NULL,
  created_by INTEGER NULL REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sale_audit_sale ON sale_audit (sale_id);

ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS branch_id INTEGER;
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS reference_number VARCHAR(40);
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS sale_id INTEGER;
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS created_by INTEGER;
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS colour VARCHAR(100);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_movements_branch') THEN
    ALTER TABLE stock_movements
      ADD CONSTRAINT fk_movements_branch
      FOREIGN KEY (branch_id) REFERENCES branches (id) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_movements_sale') THEN
    ALTER TABLE stock_movements
      ADD CONSTRAINT fk_movements_sale
      FOREIGN KEY (sale_id) REFERENCES sales (id) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_movements_user') THEN
    ALTER TABLE stock_movements
      ADD CONSTRAINT fk_movements_user
      FOREIGN KEY (created_by) REFERENCES users (id) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END$$;

CREATE INDEX IF NOT EXISTS idx_movements_branch ON stock_movements (branch_id);
CREATE INDEX IF NOT EXISTS idx_movements_sale ON stock_movements (sale_id);
CREATE INDEX IF NOT EXISTS idx_movements_reference ON stock_movements (reference_number);
