-- UsahaKu schema v1. Ledger-first: balances are derived, never edited directly.
-- Money = integer rupiah. Qty = integer milli-units (1000 = 1 unit).
PRAGMA foreign_keys = ON;

CREATE TABLE profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner_name TEXT NOT NULL DEFAULT '',
  store_name TEXT NOT NULL DEFAULT '',
  business_type TEXT NOT NULL DEFAULT '',
  logo_path TEXT,
  opening_cash_rupiah INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pin_hash TEXT,               -- hash only; PIN is app lock + backup protection in v1
  recovery_code_hash TEXT,     -- hash only, never readable
  fingerprint_enabled INTEGER NOT NULL DEFAULT 0,
  recovery_help_enabled INTEGER NOT NULL DEFAULT 1,  -- opt-out, default ON
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);
CREATE TABLE recovery_requests (
  id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')), expires_at TEXT
);

CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  sku TEXT UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('bahan','kemasan','menu','produk')),
  unit TEXT NOT NULL DEFAULT 'pcs',          -- usage unit
  sell_price_rupiah INTEGER NOT NULL DEFAULT 0,
  target_margin_bp INTEGER NOT NULL DEFAULT 5500,
  avg_cost_rupiah INTEGER NOT NULL DEFAULT 0, -- moving average per whole usage unit
  min_stock_milli INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (name, kind)
);
CREATE TABLE item_units (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  unit_name TEXT NOT NULL,                    -- purchase unit, e.g. karung/tray
  factor_milli INTEGER NOT NULL,              -- milli usage-units per 1 purchase unit
  UNIQUE (item_id, unit_name)
);
CREATE TABLE item_aliases (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  alias TEXT NOT NULL UNIQUE                  -- receipt name -> item
);
CREATE TABLE menu_variants (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id),
  name TEXT NOT NULL, price_delta_rupiah INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE packages (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, price_rupiah INTEGER NOT NULL
);
CREATE TABLE package_items (
  package_id INTEGER NOT NULL REFERENCES packages(id),
  item_id INTEGER NOT NULL REFERENCES items(id), qty_milli INTEGER NOT NULL,
  PRIMARY KEY (package_id, item_id)
);
CREATE TABLE customers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, whatsapp TEXT,
  bon_limit_rupiah INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE suppliers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, whatsapp TEXT);
CREATE TABLE expense_categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE templates (
  id INTEGER PRIMARY KEY, business_type TEXT NOT NULL, payload_json TEXT NOT NULL
);

CREATE TABLE transactions (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('belanja','produksi','penjualan','biaya',
    'pendapatan','prive','modal','retur','dp','penyesuaian','void','pelunasan')),
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','voided')),
  total_rupiah INTEGER NOT NULL DEFAULT 0,
  cogs_rupiah INTEGER NOT NULL DEFAULT 0,
  customer_id INTEGER REFERENCES customers(id),
  supplier_id INTEGER REFERENCES suppliers(id),
  category_id INTEGER REFERENCES expense_categories(id),
  ref_transaction_id INTEGER REFERENCES transactions(id),  -- void/retur/dp target
  void_reason TEXT,
  note TEXT,
  idempotency_key TEXT UNIQUE,               -- anti double-tap
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX one_retur_per_sale ON transactions(ref_transaction_id)
  WHERE kind = 'retur' AND status = 'posted';
CREATE TABLE transaction_lines (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty_milli INTEGER NOT NULL,
  unit_price_rupiah INTEGER NOT NULL DEFAULT 0,
  discount_rupiah INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  method TEXT NOT NULL CHECK (method IN ('tunai','qris','bon','hutang','dp')),
  amount_rupiah INTEGER NOT NULL CHECK (amount_rupiah >= 0)
);

CREATE TABLE stock_ledger (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  delta_milli INTEGER NOT NULL,
  avg_cost_rupiah INTEGER NOT NULL DEFAULT 0,
  transaction_id INTEGER REFERENCES transactions(id),
  reason TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE cash_ledger (
  id INTEGER PRIMARY KEY,
  delta_rupiah INTEGER NOT NULL,
  wallet TEXT NOT NULL DEFAULT 'laci',
  transaction_id INTEGER REFERENCES transactions(id),
  reason TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE receivables (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER REFERENCES customers(id),
  transaction_id INTEGER REFERENCES transactions(id),
  amount_rupiah INTEGER NOT NULL, remaining_rupiah INTEGER NOT NULL,
  due_date TEXT, status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','paid','voided'))
);
CREATE TABLE payables (
  id INTEGER PRIMARY KEY,
  supplier_id INTEGER REFERENCES suppliers(id),
  transaction_id INTEGER REFERENCES transactions(id),
  amount_rupiah INTEGER NOT NULL, remaining_rupiah INTEGER NOT NULL,
  due_date TEXT, status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','paid','voided'))
);

CREATE TABLE cash_closings (
  id INTEGER PRIMARY KEY, closing_date TEXT NOT NULL,
  expected_rupiah INTEGER NOT NULL, physical_rupiah INTEGER NOT NULL,
  variance_rupiah INTEGER NOT NULL, note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE print_queue (
  id INTEGER PRIMARY KEY, payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE receipt_photos (
  id INTEGER PRIMARY KEY, path TEXT NOT NULL, sha256 TEXT UNIQUE,
  transaction_id INTEGER REFERENCES transactions(id),
  compressed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE backups (
  id INTEGER PRIMARY KEY, path TEXT NOT NULL, schema_version INTEGER NOT NULL,
  encrypted INTEGER NOT NULL DEFAULT 1, restore_tested_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
  read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY, action TEXT NOT NULL, detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO expense_categories(name) VALUES
  ('Gas'),('Listrik'),('Sewa'),('Transport'),('Pulsa & Internet'),('Lainnya');
INSERT INTO settings(key,value) VALUES
  ('theme','sistem'),('show_logo_on_receipt','1'),('qris_dynamic_enabled','1');
