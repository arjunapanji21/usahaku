-- UsahaKu schema v4 (Sprint 7+8+9): laporan, auth PIN/recovery/backup,
-- QRIS, antrean cetak, logo struk.
-- Forward-only; never edit 0001-0003 after a device has used them.
-- Money = integer rupiah. Qty = integer milli-units (1000 = 1 unit).

-- S8: auth diperluas. pin_hash/recovery_code_hash hanya hash argon2.
-- locked_until menyimpan epoch detik (TEXT) agar perbandingan persisten
-- lintas restart; lockout_count untuk durasi kunci berjenjang.
ALTER TABLE auth ADD COLUMN auto_lock_minutes INTEGER NOT NULL DEFAULT 5;
ALTER TABLE auth ADD COLUMN lockout_count INTEGER NOT NULL DEFAULT 0;

-- S8: permintaan Bantuan Pemulihan terikat device+nonce; token reset
-- sekali pakai dicatat nonce-nya agar tidak bisa dipakai ulang.
ALTER TABLE recovery_requests ADD COLUMN device_id TEXT;
ALTER TABLE recovery_requests ADD COLUMN nonce TEXT;
ALTER TABLE recovery_requests ADD COLUMN used_at TEXT;
CREATE TABLE used_recovery_tokens (
  nonce TEXT PRIMARY KEY,
  request_id TEXT,
  used_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- S8: riwayat backup terenkripsi (file .usahaku) + ukuran untuk pengingat.
ALTER TABLE backups ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE backups ADD COLUMN note TEXT;

-- S9: antrean cetak. Status lama 'queued' dinormalisasi ke 'pending'.
ALTER TABLE print_queue ADD COLUMN transaction_id INTEGER REFERENCES transactions(id);
ALTER TABLE print_queue ADD COLUMN kind TEXT NOT NULL DEFAULT 'struk';
ALTER TABLE print_queue ADD COLUMN paper_width_mm INTEGER NOT NULL DEFAULT 58;
ALTER TABLE print_queue ADD COLUMN is_reprint INTEGER NOT NULL DEFAULT 0;
ALTER TABLE print_queue ADD COLUMN last_error TEXT;
ALTER TABLE print_queue ADD COLUMN updated_at TEXT;
ALTER TABLE print_queue ADD COLUMN printed_at TEXT;
UPDATE print_queue SET status='pending' WHERE status='queued';

-- S9: logo toko monokrom sumber: grayscale 1 byte/piksel, ikut backup
-- karena tersimpan di database. Raster 1-bit dibuat saat cetak.
CREATE TABLE store_logo (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  gray BLOB NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Setting S8/S9 (opt-out Bantuan Pemulihan default ON; pengingat backup).
INSERT OR IGNORE INTO settings(key,value) VALUES
  ('recovery_help_enabled','1'),
  ('backup_reminder_days','7');

CREATE INDEX idx_transactions_kind_status_created
  ON transactions(kind, status, created_at);
CREATE INDEX idx_cash_ledger_created_id ON cash_ledger(created_at, id);
CREATE INDEX idx_print_queue_status ON print_queue(status, id);
CREATE INDEX idx_print_queue_tx ON print_queue(transaction_id);
