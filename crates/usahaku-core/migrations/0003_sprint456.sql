-- UsahaKu schema v3 (Sprint 4+5+6): produksi/HPP, kasir lengkap, kas/piutang/hutang.
-- Forward-only; never edit 0001/0002 after a device has used them.
-- Money = integer rupiah. Qty = integer milli-units (1000 = 1 unit).

-- Item: barcode + harga grosir (ambang per item, default qty >= 10 satuan).
ALTER TABLE items ADD COLUMN barcode TEXT;
CREATE UNIQUE INDEX idx_items_barcode ON items(barcode) WHERE barcode IS NOT NULL;
ALTER TABLE items ADD COLUMN wholesale_price_rupiah INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN wholesale_min_qty_milli INTEGER NOT NULL DEFAULT 10000;

ALTER TABLE packages ADD COLUMN active INTEGER NOT NULL DEFAULT 1;

-- Transaksi: rincian diskon/subtotal/kembalian/override bon tercatat terpisah.
ALTER TABLE transactions ADD COLUMN subtotal_rupiah INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN discount_rupiah INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN cash_received_rupiah INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN change_rupiah INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN bon_override_reason TEXT;

-- Baris transaksi: paket/varian/diskon baris/HPP terpakai/catatan per baris.
ALTER TABLE transaction_lines ADD COLUMN package_id INTEGER REFERENCES packages(id);
ALTER TABLE transaction_lines ADD COLUMN variant_id INTEGER REFERENCES menu_variants(id);
ALTER TABLE transaction_lines ADD COLUMN line_name TEXT;
ALTER TABLE transaction_lines ADD COLUMN cogs_rupiah INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transaction_lines ADD COLUMN note TEXT;
-- Baris paket tidak punya item_id tunggal.
-- (SQLite tidak bisa melonggarkan NOT NULL tanpa rebuild tabel; baris paket
--  memakai item_id komponen pertama? TIDAK — lihat catatan di core:
--  transaction_lines.item_id tetap NOT NULL dari 0001, jadi baris paket
--  dicatat dengan item_id = komponen pertama TIDAK dipakai. Sebagai gantinya
--  core menyimpan baris paket di tabel sale_package_lines di bawah.)

CREATE TABLE sale_package_lines (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  package_id INTEGER NOT NULL REFERENCES packages(id),
  package_name TEXT NOT NULL,
  qty_milli INTEGER NOT NULL,
  unit_price_rupiah INTEGER NOT NULL DEFAULT 0,
  discount_rupiah INTEGER NOT NULL DEFAULT 0,
  cogs_rupiah INTEGER NOT NULL DEFAULT 0,
  note TEXT
);

-- S4: resep/BOM per menu. qty_milli bahan untuk yield_milli hasil.
CREATE TABLE recipes (
  menu_item_id INTEGER PRIMARY KEY REFERENCES items(id),
  yield_milli INTEGER NOT NULL CHECK (yield_milli > 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE recipe_lines (
  menu_item_id INTEGER NOT NULL REFERENCES items(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  PRIMARY KEY (menu_item_id, item_id)
);

-- S4: batch produksi; HPP tersimpan per batch, remaining untuk aturan void.
CREATE TABLE production_batches (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL UNIQUE REFERENCES transactions(id),
  menu_item_id INTEGER NOT NULL REFERENCES items(id),
  output_qty_milli INTEGER NOT NULL,
  remaining_qty_milli INTEGER NOT NULL,
  total_cost_rupiah INTEGER NOT NULL,
  hpp_rupiah INTEGER NOT NULL,               -- per 1 satuan hasil utuh
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','voided')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE production_lines (
  id INTEGER PRIMARY KEY,
  batch_id INTEGER NOT NULL REFERENCES production_batches(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty_milli INTEGER NOT NULL,
  avg_cost_rupiah INTEGER NOT NULL,          -- rata-rata bergerak saat produksi
  cost_rupiah INTEGER NOT NULL
);
-- Konsumsi batch FIFO oleh penjualan (HPP terpakai per penjualan) + retur.
CREATE TABLE sale_batch_allocations (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  batch_id INTEGER NOT NULL REFERENCES production_batches(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty_milli INTEGER NOT NULL,
  hpp_rupiah INTEGER NOT NULL
);
CREATE TABLE retur_batch_allocations (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  batch_id INTEGER NOT NULL REFERENCES production_batches(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty_milli INTEGER NOT NULL,
  hpp_rupiah INTEGER NOT NULL
);

-- S5: tahan pesanan bernama + draf keranjang autosave (payload JSON frontend).
CREATE TABLE held_orders (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  total_rupiah INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE cart_draft (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- S5: DP pesanan; sisa + pelunasan anti-dobel lewat status.
CREATE TABLE dp_orders (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),  -- tx 'dp' awal
  customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT,
  order_name TEXT NOT NULL DEFAULT '',
  total_rupiah INTEGER NOT NULL,
  paid_rupiah INTEGER NOT NULL DEFAULT 0,
  remaining_rupiah INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','settled','voided')),
  sale_transaction_id INTEGER REFERENCES transactions(id),
  due_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- S6: alokasi pembayaran piutang/hutang per transaksi pelunasan (void-able).
CREATE TABLE receivable_payments (
  id INTEGER PRIMARY KEY,
  receivable_id INTEGER NOT NULL REFERENCES receivables(id),
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  amount_rupiah INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT 'tunai'
);
CREATE TABLE payable_payments (
  id INTEGER PRIMARY KEY,
  payable_id INTEGER NOT NULL REFERENCES payables(id),
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  amount_rupiah INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT 'tunai'
);

ALTER TABLE cash_closings ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX idx_cash_closings_idem ON cash_closings(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_production_batches_menu ON production_batches(menu_item_id, id);
CREATE INDEX idx_sale_alloc_tx ON sale_batch_allocations(transaction_id);
CREATE INDEX idx_receivables_customer ON receivables(customer_id, status, id);
CREATE INDEX idx_payables_supplier ON payables(supplier_id, status, id);
CREATE INDEX idx_cash_ledger_created ON cash_ledger(id);
CREATE INDEX idx_dp_orders_status ON dp_orders(status, id);
