-- UsahaKu schema v5 (Sprint 10+11): alias struk, foto struk ter-embed,
-- sidik jari struk dobel, template/import, saran margin, daftar belanja,
-- notifikasi lokal, penyimpanan + diagnostik, retur sebagian berulang.
-- Forward-only; never edit 0001-0004 after a device has used them.
-- Money = integer rupiah. Qty = integer milli-units (1000 = 1 unit).

-- S10 alias: nama di struk supplier -> item. Alias yang sama boleh beda
-- arti per supplier, jadi uniknya (normalized_alias, supplier_key);
-- supplier_key '' = alias umum semua supplier. Rebuild karena 0001
-- membuat alias mentah UNIQUE global.
CREATE TABLE item_aliases_new (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  alias TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  supplier_name TEXT,
  supplier_key TEXT NOT NULL DEFAULT '',
  use_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT,
  UNIQUE (normalized_alias, supplier_key)
);
INSERT OR IGNORE INTO item_aliases_new(id,item_id,alias,normalized_alias)
  SELECT id,item_id,alias,lower(trim(alias)) FROM item_aliases;
DROP TABLE item_aliases;
ALTER TABLE item_aliases_new RENAME TO item_aliases;
CREATE INDEX idx_item_aliases_item ON item_aliases(item_id);
CREATE INDEX idx_item_aliases_norm ON item_aliases(normalized_alias);

-- S10 foto struk: bytes terkompresi (dari frontend) disimpan DI DATABASE
-- (BLOB) sehingga ikut snapshot backup terenkripsi dan pulih saat restore.
-- Celah S8 (hanya path dirujuk, file tidak ikut backup) ditutup di sini.
-- path lama dipertahankan nullable untuk baris pra-S10.
CREATE TABLE receipt_photos_new (
  id INTEGER PRIMARY KEY,
  path TEXT,
  sha256 TEXT UNIQUE,
  transaction_id INTEGER REFERENCES transactions(id),
  compressed INTEGER NOT NULL DEFAULT 1,
  data BLOB,
  mime_type TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  supplier_name TEXT,
  receipt_date TEXT,
  total_rupiah INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO receipt_photos_new(id,path,sha256,transaction_id,compressed)
  SELECT id,path,sha256,transaction_id,compressed FROM receipt_photos;
DROP TABLE receipt_photos;
ALTER TABLE receipt_photos_new RENAME TO receipt_photos;
CREATE INDEX idx_receipt_photos_tx ON receipt_photos(transaction_id);
CREATE INDEX idx_receipt_photos_created ON receipt_photos(created_at, id);

-- S10 sidik jari struk + keputusan pengguna atas peringatan dobel.
-- fingerprint = hash(hash foto + supplier ternormalisasi + tanggal +
-- total + baris ternormalisasi). force_duplicate=1 mencatat pengguna
-- memilih tetap simpan walau mirip struk sebelumnya.
CREATE TABLE receipt_records (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER REFERENCES transactions(id),
  photo_id INTEGER REFERENCES receipt_photos(id),
  fingerprint TEXT NOT NULL,
  photo_hash TEXT,
  supplier_name TEXT,
  supplier_key TEXT NOT NULL DEFAULT '',
  receipt_date TEXT,
  total_rupiah INTEGER NOT NULL DEFAULT 0,
  lines_json TEXT NOT NULL DEFAULT '[]',
  force_duplicate INTEGER NOT NULL DEFAULT 0,
  duplicate_of_transaction_id INTEGER REFERENCES transactions(id),
  duplicate_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_receipt_records_fingerprint ON receipt_records(fingerprint);
CREATE INDEX idx_receipt_records_photo_hash ON receipt_records(photo_hash);
CREATE INDEX idx_receipt_records_supplier_date
  ON receipt_records(supplier_key, receipt_date, total_rupiah);

-- S11 retur sebagian berulang: identitas baris retur (item/paket + rusak)
-- agar kumulatif retur tidak melebihi qty asal. Indeks unik satu-retur
-- dari 0001 dicabut; anti-dobel kini ditegakkan kumulatif di core.
DROP INDEX IF EXISTS one_retur_per_sale;
CREATE TABLE retur_lines (
  id INTEGER PRIMARY KEY,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id),
  item_id INTEGER REFERENCES items(id),
  package_id INTEGER REFERENCES packages(id),
  qty_milli INTEGER NOT NULL,
  damaged INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_retur_lines_tx ON retur_lines(transaction_id);
-- Backfill retur lama dari baris transaksi (paket lama tercatat sebagai
-- komponen item; retur paket lama tidak bisa dibedakan lagi).
INSERT INTO retur_lines(transaction_id,item_id,qty_milli)
  SELECT tl.transaction_id, tl.item_id, tl.qty_milli
  FROM transaction_lines tl
  JOIN transactions t ON t.id = tl.transaction_id
  WHERE t.kind = 'retur';

-- S11 saran harga: snooze/abaikan persisten per menu. Snapshot HPP+harga
-- disimpan; bila HPP/harga berubah, saran muncul lagi (keputusan lama
-- tidak membungkam kondisi baru).
CREATE TABLE margin_snoozes (
  item_id INTEGER PRIMARY KEY REFERENCES items(id),
  action TEXT NOT NULL CHECK (action IN ('snooze','dismiss')),
  until_epoch INTEGER,
  hpp_rupiah INTEGER NOT NULL DEFAULT 0,
  sell_price_rupiah INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- S11 rencana produksi tersimpan untuk daftar belanja otomatis.
CREATE TABLE production_plan_lines (
  id INTEGER PRIMARY KEY,
  menu_item_id INTEGER NOT NULL REFERENCES items(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  planned_date TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Centang daftar belanja persisten.
CREATE TABLE shopping_checks (
  item_id INTEGER PRIMARY KEY REFERENCES items(id),
  checked INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- S11 notifikasi lokal: target layar + dedupe agar generate berulang
-- tidak menumpuk notifikasi yang sama.
ALTER TABLE notifications ADD COLUMN target_screen TEXT;
ALTER TABLE notifications ADD COLUMN target_id INTEGER;
ALTER TABLE notifications ADD COLUMN severity TEXT NOT NULL DEFAULT 'info';
ALTER TABLE notifications ADD COLUMN dedupe_key TEXT;
CREATE UNIQUE INDEX idx_notifications_dedupe
  ON notifications(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX idx_notifications_read ON notifications(read, id);

-- S11/S12 diagnostik: log error lokal TANPA data usaha. Core hanya
-- menyimpan kode klasifikasi + pesan generik; teks error mentah (yang
-- bisa memuat nama item/nominal) tidak pernah masuk tabel ini.
CREATE TABLE diagnostic_logs (
  id INTEGER PRIMARY KEY,
  level TEXT NOT NULL DEFAULT 'error',
  source TEXT NOT NULL,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_diagnostic_logs_created ON diagnostic_logs(id DESC);

INSERT OR IGNORE INTO settings(key,value) VALUES
  ('target_margin_bp','5500'),
  ('margin_snooze_days','7'),
  ('bon_limit_mode','blokir'),
  ('photo_retention_days','365');
