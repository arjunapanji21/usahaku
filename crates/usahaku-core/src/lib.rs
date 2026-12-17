//! UsahaKu ledger core. Money = integer rupiah, qty = integer milli-units.
//! Balances and stock are always derived from ledger tables.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Sprint 7 (laporan+CSV), 8 (PIN/recovery/backup), 9 (QRIS/printer/logo).
pub mod s789;
pub use s789::*;
/// Sprint 10 (foto struk/alias/dobel/barcode) + 11 (template/import/
/// saran harga/daftar belanja/notifikasi/penyimpanan/diagnostik).
pub mod s1011;
pub use s1011::*;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug)]
pub enum Error {
    Db(rusqlite::Error),
    Invalid(String),
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Db(e) => write!(f, "database: {e}"),
            Error::Invalid(m) => write!(f, "{m}"),
        }
    }
}
impl std::error::Error for Error {}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self { Error::Db(e) }
}
fn invalid<T>(m: &str) -> Result<T> { Err(Error::Invalid(m.into())) }

const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/0001_init.sql"),
    include_str!("../migrations/0002_indexes.sql"),
    include_str!("../migrations/0003_sprint456.sql"),
    include_str!("../migrations/0004_sprint789.sql"),
    include_str!("../migrations/0005_sprint1011.sql"),
];

/// Koneksi SQLite + path file-nya (None untuk in-memory). Path dibutuhkan
/// restore backup atomik (tulis temp, validasi, ganti file).
pub(crate) const MIGRATIONS_LEN: usize = MIGRATIONS.len();

pub struct Db(pub Connection, pub Option<PathBuf>);

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Profile {
    pub owner_name: String, pub store_name: String, pub business_type: String,
    pub opening_cash_rupiah: i64, pub exists: bool,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TrendDay { pub date: String, pub total_rupiah: i64 }
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TxSummary {
    pub id: i64, pub kind: String, pub total_rupiah: i64, pub status: String,
    pub note: Option<String>, pub created_at: String,
    pub customer_name: Option<String>, pub category_name: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Dashboard {
    pub saldo_rupiah: i64, pub laba_bersih_rupiah: i64,
    pub piutang_rupiah: i64, pub hutang_rupiah: i64, pub item_count: i64,
    pub penjualan_hari_ini_rupiah: i64, pub low_stock_count: i64,
    /// Saldo dompet tunai (laci) vs QRIS; saldo_rupiah = jumlah keduanya.
    pub cash_tunai_rupiah: i64, pub cash_qris_rupiah: i64,
    pub trend7: Vec<TrendDay>, pub recent: Vec<TxSummary>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ItemUnit { pub unit_name: String, pub factor_milli: i64 }
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Item {
    pub id: i64, pub name: String, pub kind: String, pub unit: String,
    pub sell_price_rupiah: i64, pub avg_cost_rupiah: i64, pub stock_milli: i64,
    pub min_stock_milli: i64, pub active: bool,
    /// Last purchase price per whole usage unit; 0 if never purchased.
    pub last_buy_price_rupiah: i64,
    /// Purchase/sale line count, for "sering dipakai" ordering in pickers.
    pub usage_count: i64,
    pub units: Vec<ItemUnit>,
    pub barcode: Option<String>,
    /// Harga grosir per satuan utuh; 0 = tidak ada harga grosir.
    pub wholesale_price_rupiah: i64,
    /// Ambang qty grosir (mili-satuan), default 10000 = 10 satuan.
    pub wholesale_min_qty_milli: i64,
    /// HPP batch produksi terakhir per satuan utuh; 0 bila belum pernah produksi.
    pub last_hpp_rupiah: i64,
    pub variants: Vec<MenuVariant>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PurchaseLine {
    pub item_id: i64, pub qty_milli: i64, pub total_cost_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TxLine {
    /// 0 untuk baris paket (lihat package_id).
    pub item_id: i64, pub item_name: String, pub unit: String,
    pub qty_milli: i64, pub unit_price_rupiah: i64,
    pub package_id: Option<i64>, pub variant_id: Option<i64>,
    pub variant_name: Option<String>,
    pub discount_rupiah: i64, pub cogs_rupiah: i64, pub note: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TxDetail {
    pub id: i64, pub kind: String, pub total_rupiah: i64, pub status: String,
    pub note: Option<String>, pub void_reason: Option<String>, pub created_at: String,
    pub lines: Vec<TxLine>, pub payments: Vec<Payment>,
    pub subtotal_rupiah: i64, pub discount_rupiah: i64, pub cogs_rupiah: i64,
    pub customer_id: Option<i64>, pub customer_name: Option<String>,
    pub supplier_name: Option<String>, pub category_name: Option<String>,
    pub ref_transaction_id: Option<i64>,
    pub cash_received_rupiah: i64, pub change_rupiah: i64,
    pub bon_override_reason: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StockMove {
    pub id: i64, pub delta_milli: i64, pub avg_cost_rupiah: i64,
    pub reason: Option<String>, pub transaction_id: Option<i64>,
    pub created_at: String,
    /// Running stock balance (milli-units) after this entry.
    pub balance_milli: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SaleLine { pub item_id: i64, pub qty_milli: i64, pub unit_price_rupiah: i64 }
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Payment { pub method: String, pub amount_rupiah: i64 }

impl Db {
    pub fn open(path: &str) -> Result<Self> {
        let conn = Connection::open(path)?;
        Self::init(conn, Some(PathBuf::from(path)))
    }
    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?, None)
    }
    fn init(mut conn: Connection, path: Option<PathBuf>) -> Result<Self> {
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
             CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY);",
        )?;
        let applied: i64 = conn.query_row(
            "SELECT COALESCE(MAX(version),0) FROM schema_migrations", [], |r| r.get(0))?;
        for (i, sql) in MIGRATIONS.iter().enumerate() {
            let v = (i + 1) as i64;
            if v > applied {
                let tx = conn.transaction()?;
                tx.execute_batch(sql)?;
                tx.execute("INSERT INTO schema_migrations(version) VALUES(?1)", [v])?;
                tx.commit()?;
            }
        }
        Ok(Db(conn, path))
    }

    fn tx_id_by_key(&self, key: &str) -> Result<Option<i64>> {
        Ok(self.0.query_row(
            "SELECT id FROM transactions WHERE idempotency_key=?1", [key], |r| r.get(0))
            .optional()?)
    }
    fn new_tx(&self, kind: &str, total: i64, cogs: i64, key: Option<&str>) -> Result<i64> {
        self.0.execute(
            "INSERT INTO transactions(kind,total_rupiah,subtotal_rupiah,cogs_rupiah,idempotency_key)
             VALUES(?1,?2,?2,?3,?4)", params![kind, total, cogs, key])?;
        Ok(self.0.last_insert_rowid())
    }
    fn cash(&self, delta: i64, tx: i64, reason: &str) -> Result<()> {
        self.0.execute(
            "INSERT INTO cash_ledger(delta_rupiah,transaction_id,reason) VALUES(?1,?2,?3)",
            params![delta, tx, reason])?;
        Ok(())
    }
    fn cash_wallet(&self, delta: i64, tx: i64, reason: &str, wallet: &str) -> Result<()> {
        self.0.execute(
            "INSERT INTO cash_ledger(delta_rupiah,wallet,transaction_id,reason)
             VALUES(?1,?2,?3,?4)", params![delta, wallet, tx, reason])?;
        Ok(())
    }
    pub fn wallet_saldo(&self, wallet: &str) -> Result<i64> {
        Ok(self.0.query_row(
            "SELECT COALESCE(SUM(delta_rupiah),0) FROM cash_ledger WHERE wallet=?1",
            [wallet], |r| r.get(0))?)
    }
    fn stock_move(&self, item: i64, delta_milli: i64, avg: i64, tx: i64, reason: &str) -> Result<()> {
        self.0.execute(
            "INSERT INTO stock_ledger(item_id,delta_milli,avg_cost_rupiah,transaction_id,reason)
             VALUES(?1,?2,?3,?4,?5)", params![item, delta_milli, avg, tx, reason])?;
        Ok(())
    }

    pub fn create_item(&self, name: &str, kind: &str, unit: &str, sell_price: i64) -> Result<i64> {
        self.0.execute(
            "INSERT INTO items(name,kind,unit,sell_price_rupiah) VALUES(?1,?2,?3,?4)",
            params![name, kind, unit, sell_price])?;
        Ok(self.0.last_insert_rowid())
    }
    /// Upsert a purchase-unit conversion (e.g. karung = 25000 milli-kg).
    pub fn add_item_unit(&self, item: i64, unit_name: &str, factor_milli: i64) -> Result<()> {
        if unit_name.trim().is_empty() { return invalid("nama satuan beli wajib diisi"); }
        if factor_milli <= 0 { return invalid("konversi satuan harus lebih dari nol"); }
        if !self.item_exists(item)? { return invalid("item tidak ditemukan"); }
        self.0.execute(
            "INSERT INTO item_units(item_id,unit_name,factor_milli) VALUES(?1,?2,?3)
             ON CONFLICT(item_id,unit_name) DO UPDATE SET factor_milli=?3",
            params![item, unit_name.trim(), factor_milli])?;
        Ok(())
    }
    pub fn stock_milli(&self, item: i64) -> Result<i64> {
        Ok(self.0.query_row(
            "SELECT COALESCE(SUM(delta_milli),0) FROM stock_ledger WHERE item_id=?1",
            [item], |r| r.get(0))?)
    }
    pub fn saldo(&self) -> Result<i64> {
        Ok(self.0.query_row(
            "SELECT COALESCE(SUM(delta_rupiah),0) FROM cash_ledger", [], |r| r.get(0))?)
    }
    /// Net profit: sales margin + other income - operational expense - retur.
    /// Prive/modal/bon/hutang never enter here.
    pub fn laba_bersih(&self) -> Result<i64> {
        Ok(self.0.query_row(
            "SELECT COALESCE(SUM(CASE kind
               WHEN 'penjualan' THEN total_rupiah - cogs_rupiah
               WHEN 'pendapatan' THEN total_rupiah
               WHEN 'biaya' THEN -total_rupiah
               WHEN 'retur' THEN -(total_rupiah - cogs_rupiah)
               ELSE 0 END),0)
             FROM transactions WHERE status='posted'", [], |r| r.get(0))?)
    }
    pub fn dashboard(&self) -> Result<Dashboard> {
        let q = |sql: &str| -> Result<i64> {
            Ok(self.0.query_row(sql, [], |r| r.get(0))?)
        };
        // created_at is UTC (datetime('now')); bucket by local date consistently.
        let penjualan_hari_ini = q(
            "SELECT COALESCE(SUM(total_rupiah),0) FROM transactions
             WHERE kind='penjualan' AND status='posted'
               AND date(created_at,'localtime') = date('now','localtime')")?;
        let mut stmt = self.0.prepare(
            "WITH RECURSIVE days(d) AS (
               SELECT date('now','localtime','-6 days')
               UNION ALL SELECT date(d,'+1 day') FROM days
               WHERE d < date('now','localtime'))
             SELECT d, COALESCE((SELECT SUM(total_rupiah) FROM transactions
               WHERE kind='penjualan' AND status='posted'
                 AND date(created_at,'localtime') = days.d),0)
             FROM days ORDER BY d")?;
        let trend7: Vec<TrendDay> = stmt.query_map([], |r| Ok(TrendDay {
            date: r.get(0)?, total_rupiah: r.get(1)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        // Recent activity: all kinds except internal void-reversal entries;
        // voided originals stay visible with their status.
        let recent = self.tx_summaries("t.kind <> 'void'", 10)?;
        Ok(Dashboard {
            saldo_rupiah: self.saldo()?,
            laba_bersih_rupiah: self.laba_bersih()?,
            piutang_rupiah: q("SELECT COALESCE(SUM(remaining_rupiah),0) FROM receivables WHERE status='open'")?,
            hutang_rupiah: q("SELECT COALESCE(SUM(remaining_rupiah),0) FROM payables WHERE status='open'")?,
            item_count: q("SELECT COUNT(*) FROM items WHERE active=1")?,
            penjualan_hari_ini_rupiah: penjualan_hari_ini,
            low_stock_count: self.low_stock_count()?,
            cash_tunai_rupiah: self.wallet_saldo("laci")?,
            cash_qris_rupiah: self.wallet_saldo("qris")?,
            trend7,
            recent,
        })
    }
    pub fn list_items(&self, include_inactive: bool) -> Result<Vec<Item>> {
        self.query_items(if include_inactive { "1=1" } else { "i.active=1" }, "i.name")
    }

    /// Purchase into stock. `pay_later` creates a payable and leaves saldo untouched.
    /// Updates moving-average cost per whole usage unit.
    pub fn purchase(&self, item: i64, qty_milli: i64, total_cost: i64,
                    pay_later: bool, supplier: Option<i64>, key: Option<&str>) -> Result<i64> {
        if qty_milli <= 0 || total_cost < 0 { return invalid("qty/harga belanja tidak valid"); }
        if let Some(k) = key { if let Some(id) = self.tx_id_by_key(k)? { return Ok(id); } }
        let tx = self.new_tx("belanja", total_cost, 0, key)?;
        self.0.execute("UPDATE transactions SET supplier_id=?1 WHERE id=?2", params![supplier, tx])?;
        let old_qty = self.stock_milli(item)?;
        let old_avg: i64 = self.0.query_row(
            "SELECT avg_cost_rupiah FROM items WHERE id=?1", [item], |r| r.get(0))?;
        let new_avg = moving_avg(old_qty, old_avg, qty_milli, total_cost);
        self.0.execute("UPDATE items SET avg_cost_rupiah=?1 WHERE id=?2", params![new_avg, item])?;
        self.stock_move(item, qty_milli, new_avg, tx, "belanja")?;
        self.0.execute(
            "INSERT INTO transaction_lines(transaction_id,item_id,qty_milli,unit_price_rupiah)
             VALUES(?1,?2,?3,?4)", params![tx, item, qty_milli, total_cost * 1000 / qty_milli])?;
        if pay_later {
            self.0.execute(
                "INSERT INTO payments(transaction_id,method,amount_rupiah) VALUES(?1,'hutang',?2)",
                params![tx, total_cost])?;
            self.0.execute(
                "INSERT INTO payables(supplier_id,transaction_id,amount_rupiah,remaining_rupiah)
                 VALUES(?1,?2,?3,?3)", params![supplier, tx, total_cost])?;
        } else {
            self.0.execute(
                "INSERT INTO payments(transaction_id,method,amount_rupiah) VALUES(?1,'tunai',?2)",
                params![tx, total_cost])?;
            self.cash(-total_cost, tx, "belanja")?;
        }
        Ok(tx)
    }

    /// Purchase expressed in a purchase unit (e.g. 1 karung = 25 kg).
    pub fn purchase_in_unit(&self, item: i64, unit_name: &str, qty_units: i64,
                            total_cost: i64, key: Option<&str>) -> Result<i64> {
        let factor: i64 = self.0.query_row(
            "SELECT factor_milli FROM item_units WHERE item_id=?1 AND unit_name=?2",
            params![item, unit_name], |r| r.get(0))
            .optional()?.ok_or_else(|| Error::Invalid("satuan beli tidak dikenal".into()))?;
        self.purchase(item, qty_units * factor, total_cost, false, None, key)
    }

    /// Legacy sale with explicit unit prices (kept for compatibility).
    /// Split portions must sum to the total exactly; 'bon' becomes a
    /// receivable and does not touch saldo. Stock may not go negative.
    /// New kasir flow should use `checkout` (master pricing rules in core).
    pub fn sale(&self, lines: &[SaleLine], payments: &[Payment],
                customer: Option<i64>, key: Option<&str>) -> Result<i64> {
        if let Some(k) = key { if let Some(id) = self.tx_id_by_key(k)? { return Ok(id); } }
        if lines.is_empty() { return invalid("penjualan harus punya minimal satu baris"); }
        let total: i64 = lines.iter().map(|l| l.qty_milli * l.unit_price_rupiah / 1000).sum();
        let paid: i64 = payments.iter().map(|p| p.amount_rupiah).sum();
        if paid != total { return invalid("jumlah pembayaran harus sama persis dengan total"); }
        for l in lines {
            if l.qty_milli <= 0 || l.unit_price_rupiah < 0 {
                return invalid("qty/harga penjualan tidak valid");
            }
            if !self.item_exists(l.item_id)? { return invalid("item penjualan tidak ditemukan"); }
        }
        self.check_stock_available(
            &lines.iter().map(|l| (l.item_id, l.qty_milli)).collect::<Vec<_>>())?;
        self.atomic(|d| {
            let tx = d.new_tx("penjualan", total, 0, key)?;
            d.0.execute("UPDATE transactions SET customer_id=?1 WHERE id=?2",
                        params![customer, tx])?;
            let mut cogs = 0i64;
            for l in lines {
                let line_cogs = d.consume_stock(tx, l.item_id, l.qty_milli, "penjualan")?;
                cogs += line_cogs;
                d.0.execute(
                    "INSERT INTO transaction_lines(transaction_id,item_id,qty_milli,unit_price_rupiah,cogs_rupiah)
                     VALUES(?1,?2,?3,?4,?5)",
                    params![tx, l.item_id, l.qty_milli, l.unit_price_rupiah, line_cogs])?;
            }
            d.0.execute("UPDATE transactions SET cogs_rupiah=?1 WHERE id=?2",
                        params![cogs, tx])?;
            for p in payments {
                if p.amount_rupiah < 0 { return invalid("nominal pembayaran tidak valid"); }
                d.0.execute(
                    "INSERT INTO payments(transaction_id,method,amount_rupiah) VALUES(?1,?2,?3)",
                    params![tx, p.method, p.amount_rupiah])?;
                match p.method.as_str() {
                    "tunai" => d.cash_wallet(p.amount_rupiah, tx, "penjualan", "laci")?,
                    "qris" => d.cash_wallet(p.amount_rupiah, tx, "penjualan", "qris")?,
                    "bon" => {
                        d.0.execute(
                            "INSERT INTO receivables(customer_id,transaction_id,amount_rupiah,remaining_rupiah)
                             VALUES(?1,?2,?3,?3)", params![customer, tx, p.amount_rupiah])?;
                    }
                    _ => return invalid("metode pembayaran tidak dikenal"),
                }
            }
            Ok(tx)
        })
    }

    fn simple_cash_tx(&self, kind: &str, amount: i64, delta: i64, key: Option<&str>) -> Result<i64> {
        if amount <= 0 { return invalid("nominal harus lebih dari nol"); }
        if let Some(k) = key { if let Some(id) = self.tx_id_by_key(k)? { return Ok(id); } }
        let tx = self.new_tx(kind, amount, 0, key)?;
        self.cash(delta, tx, kind)?;
        Ok(tx)
    }
    pub fn expense(&self, amount: i64, key: Option<&str>) -> Result<i64> {
        self.simple_cash_tx("biaya", amount, -amount, key)
    }
    pub fn income(&self, amount: i64, key: Option<&str>) -> Result<i64> {
        self.simple_cash_tx("pendapatan", amount, amount, key)
    }
    /// Owner drawing: saldo changes, laba does not.
    pub fn prive(&self, amount: i64, key: Option<&str>) -> Result<i64> {
        self.simple_cash_tx("prive", amount, -amount, key)
    }
    /// Owner capital injection: saldo changes, laba does not.
    pub fn modal(&self, amount: i64, key: Option<&str>) -> Result<i64> {
        self.simple_cash_tx("modal", amount, amount, key)
    }
    /// Down payment received; remaining balance is the caller's order total minus DP.
    pub fn dp(&self, amount: i64, key: Option<&str>) -> Result<i64> {
        self.simple_cash_tx("dp", amount, amount, key)
    }

    pub fn pay_receivable(&self, receivable: i64, amount: i64) -> Result<()> {
        self.pay_receivable_full(receivable, amount, "tunai", None).map(|_| ())
    }
    pub fn pay_payable(&self, payable: i64, amount: i64) -> Result<()> {
        self.pay_payable_full(payable, amount, "tunai", None).map(|_| ())
    }

    /// Void = reversal entries + status flip. Second void is rejected.
    /// Explicit guards (never silent): produksi yang hasil batch-nya sudah
    /// terjual sebagian ditolak; penjualan/belanja yang bon/hutangnya sudah
    /// dibayar sebagian ditolak; void yang membuat stok negatif ditolak.
    pub fn void(&self, tx_id: i64, reason: &str) -> Result<i64> {
        if reason.trim().is_empty() { return invalid("void wajib beralasan"); }
        let (kind, status): (String, String) = self.0.query_row(
            "SELECT kind,status FROM transactions WHERE id=?1", [tx_id],
            |r| Ok((r.get(0)?, r.get(1)?))).optional()?
            .ok_or_else(|| Error::Invalid("transaksi tidak ditemukan".into()))?;
        if status == "voided" { return invalid("transaksi sudah di-void"); }
        if kind == "void" { return invalid("entri void tidak bisa di-void"); }
        self.atomic(|d| {
            // --- kind-specific guards + side-effect reversal
            match kind.as_str() {
                "produksi" => {
                    let batch: Option<(i64, i64, i64)> = d.0.query_row(
                        "SELECT id,output_qty_milli,remaining_qty_milli
                         FROM production_batches WHERE transaction_id=?1 AND status='posted'",
                        [tx_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()?;
                    if let Some((batch_id, output, remaining)) = batch {
                        if remaining < output {
                            return invalid("void produksi ditolak: hasil batch ini sudah terjual sebagian");
                        }
                        d.0.execute(
                            "UPDATE production_batches SET status='voided',remaining_qty_milli=0
                             WHERE id=?1", [batch_id])?;
                    }
                }
                "penjualan" => {
                    let has_retur: bool = d.0.query_row(
                        "SELECT 1 FROM transactions WHERE ref_transaction_id=?1
                           AND kind='retur' AND status='posted'", [tx_id], |_| Ok(()))
                        .optional()?.is_some();
                    if has_retur {
                        return invalid("void penjualan ditolak: penjualan ini sudah diretur");
                    }
                    let partial: bool = d.0.query_row(
                        "SELECT 1 FROM receivables WHERE transaction_id=?1
                           AND remaining_rupiah < amount_rupiah AND status <> 'voided'",
                        [tx_id], |_| Ok(())).optional()?.is_some();
                    if partial {
                        return invalid("void penjualan ditolak: bon penjualan ini sudah dibayar sebagian");
                    }
                    // Restore FIFO batch remaining consumed by this sale.
                    let mut stmt = d.0.prepare(
                        "SELECT batch_id,qty_milli FROM sale_batch_allocations
                         WHERE transaction_id=?1")?;
                    let allocs: Vec<(i64, i64)> = stmt.query_map([tx_id],
                        |r| Ok((r.get(0)?, r.get(1)?)))?
                        .collect::<std::result::Result<_, _>>()?;
                    drop(stmt);
                    for (batch_id, qty) in allocs {
                        d.0.execute(
                            "UPDATE production_batches
                             SET remaining_qty_milli=remaining_qty_milli+?1 WHERE id=?2",
                            params![qty, batch_id])?;
                    }
                    // Reopen a DP settled by this sale.
                    d.0.execute(
                        "UPDATE dp_orders SET status='open',sale_transaction_id=NULL
                         WHERE sale_transaction_id=?1 AND status='settled'", [tx_id])?;
                }
                "belanja" => {
                    let partial: bool = d.0.query_row(
                        "SELECT 1 FROM payables WHERE transaction_id=?1
                           AND remaining_rupiah < amount_rupiah AND status <> 'voided'",
                        [tx_id], |_| Ok(())).optional()?.is_some();
                    if partial {
                        return invalid("void belanja ditolak: hutang belanja ini sudah dibayar sebagian");
                    }
                }
                "retur" => {
                    // Re-consume batches the retur restored.
                    let mut stmt = d.0.prepare(
                        "SELECT batch_id,item_id,qty_milli,hpp_rupiah
                         FROM retur_batch_allocations WHERE transaction_id=?1")?;
                    let allocs: Vec<(i64, i64, i64, i64)> = stmt.query_map([tx_id],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
                        .collect::<std::result::Result<_, _>>()?;
                    drop(stmt);
                    let ref_tx: Option<i64> = d.0.query_row(
                        "SELECT ref_transaction_id FROM transactions WHERE id=?1",
                        [tx_id], |r| r.get(0)).optional()?.flatten();
                    for (batch_id, item_id, qty, hpp) in allocs {
                        d.0.execute(
                            "UPDATE production_batches
                             SET remaining_qty_milli=remaining_qty_milli-?1 WHERE id=?2",
                            params![qty, batch_id])?;
                        if let Some(sale_tx) = ref_tx {
                            let n = d.0.execute(
                                "UPDATE sale_batch_allocations SET qty_milli=qty_milli+?1
                                 WHERE transaction_id=?2 AND batch_id=?3",
                                params![qty, sale_tx, batch_id])?;
                            if n == 0 {
                                d.0.execute(
                                    "INSERT INTO sale_batch_allocations
                                       (transaction_id,batch_id,item_id,qty_milli,hpp_rupiah)
                                     VALUES(?1,?2,?3,?4,?5)",
                                    params![sale_tx, batch_id, item_id, qty, hpp])?;
                            }
                        }
                    }
                    // Bon portion of the refund goes back onto the receivable.
                    if let Some(sale_tx) = ref_tx {
                        let bon_refund: i64 = d.0.query_row(
                            "SELECT COALESCE(SUM(amount_rupiah),0) FROM payments
                             WHERE transaction_id=?1 AND method='bon'", [tx_id], |r| r.get(0))?;
                        if bon_refund > 0 {
                            d.0.execute(
                                "UPDATE receivables
                                 SET remaining_rupiah=remaining_rupiah+?1, status='open'
                                 WHERE transaction_id=?2 AND status <> 'voided'",
                                params![bon_refund, sale_tx])?;
                        }
                    }
                }
                "pelunasan" => {
                    // Restore receivable/payable allocations of this payment.
                    let mut stmt = d.0.prepare(
                        "SELECT receivable_id,amount_rupiah FROM receivable_payments
                         WHERE transaction_id=?1")?;
                    let rows: Vec<(i64, i64)> = stmt.query_map([tx_id],
                        |r| Ok((r.get(0)?, r.get(1)?)))?
                        .collect::<std::result::Result<_, _>>()?;
                    drop(stmt);
                    for (recv_id, amount) in &rows {
                        d.0.execute(
                            "UPDATE receivables
                             SET remaining_rupiah=remaining_rupiah+?1, status='open'
                             WHERE id=?2 AND status <> 'voided'",
                            params![amount, recv_id])?;
                    }
                    let mut stmt = d.0.prepare(
                        "SELECT payable_id,amount_rupiah FROM payable_payments
                         WHERE transaction_id=?1")?;
                    let rows: Vec<(i64, i64)> = stmt.query_map([tx_id],
                        |r| Ok((r.get(0)?, r.get(1)?)))?
                        .collect::<std::result::Result<_, _>>()?;
                    drop(stmt);
                    for (pay_id, amount) in &rows {
                        d.0.execute(
                            "UPDATE payables
                             SET remaining_rupiah=remaining_rupiah+?1, status='open'
                             WHERE id=?2 AND status <> 'voided'",
                            params![amount, pay_id])?;
                    }
                    // DP balance payment: ref points at the DP's initial tx.
                    let ref_tx: Option<i64> = d.0.query_row(
                        "SELECT ref_transaction_id FROM transactions WHERE id=?1",
                        [tx_id], |r| r.get(0)).optional()?.flatten();
                    if let Some(dp_tx) = ref_tx {
                        let total: i64 = d.0.query_row(
                            "SELECT total_rupiah FROM transactions WHERE id=?1",
                            [tx_id], |r| r.get(0))?;
                        d.0.execute(
                            "UPDATE dp_orders
                             SET paid_rupiah=paid_rupiah-?1,
                                 remaining_rupiah=remaining_rupiah+?1, status='open'
                             WHERE transaction_id=?2 AND status <> 'voided'",
                            params![total, dp_tx])?;
                    }
                }
                "dp" => {
                    let dp: Option<(i64, i64, String)> = d.0.query_row(
                        "SELECT paid_rupiah,total_rupiah,status FROM dp_orders
                         WHERE transaction_id=?1", [tx_id],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()?;
                    if let Some((paid, _total, dp_status)) = dp {
                        if dp_status == "settled" {
                            return invalid("void DP ditolak: DP sudah dilunasi jadi penjualan");
                        }
                        let initial: i64 = d.0.query_row(
                            "SELECT total_rupiah FROM transactions WHERE id=?1",
                            [tx_id], |r| r.get(0))?;
                        if paid > initial {
                            return invalid("void DP ditolak: sudah ada pelunasan DP, void pelunasannya dulu");
                        }
                        d.0.execute(
                            "UPDATE dp_orders SET status='voided' WHERE transaction_id=?1",
                            [tx_id])?;
                    }
                }
                _ => {}
            }
            // --- stock reversal, never into negative
            let mut stmt = d.0.prepare(
                "SELECT item_id,delta_milli,avg_cost_rupiah FROM stock_ledger
                 WHERE transaction_id=?1")?;
            let stock_rows: Vec<(i64, i64, i64)> = stmt.query_map([tx_id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })?.collect::<std::result::Result<_, _>>()?;
            drop(stmt);
            {
                let mut net: std::collections::HashMap<i64, i64> = Default::default();
                for (item, delta, _) in &stock_rows { *net.entry(*item).or_default() -= delta; }
                for (item, reversal_delta) in &net {
                    if d.stock_milli(*item)? + reversal_delta < 0 {
                        let name: String = d.0.query_row(
                            "SELECT name FROM items WHERE id=?1", [item], |r| r.get(0))
                            .unwrap_or_else(|_| "item".into());
                        return invalid(&format!(
                            "void ditolak: stok {name} sudah terpakai, pembalikan membuat stok minus"));
                    }
                }
            }
            let reversal = d.new_tx("void", 0, 0, None)?;
            d.0.execute(
                "UPDATE transactions SET ref_transaction_id=?1, void_reason=?2 WHERE id=?3",
                params![tx_id, reason, reversal])?;
            for (item, delta, avg) in stock_rows {
                d.stock_move(item, -delta, avg, reversal, "void")?;
            }
            let mut stmt = d.0.prepare(
                "SELECT delta_rupiah,wallet FROM cash_ledger WHERE transaction_id=?1")?;
            let cash_rows: Vec<(i64, String)> = stmt.query_map([tx_id],
                |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<std::result::Result<_, _>>()?;
            drop(stmt);
            for (delta, wallet) in cash_rows {
                d.cash_wallet(-delta, reversal, "void", &wallet)?;
            }
            d.0.execute(
                "UPDATE receivables SET status='voided', remaining_rupiah=0
                 WHERE transaction_id=?1 AND status='open'", [tx_id])?;
            d.0.execute(
                "UPDATE payables SET status='voided', remaining_rupiah=0
                 WHERE transaction_id=?1 AND status='open'", [tx_id])?;
            d.0.execute("UPDATE transactions SET status='voided' WHERE id=?1", [tx_id])?;
            d.0.execute("INSERT INTO audit_log(action,detail) VALUES('void',?1)",
                [format!("tx {tx_id}: {reason}")])?;
            Ok(reversal)
        })
    }

    /// Legacy retur (explicit lines, refund tunai). One retur per sale.
    pub fn retur(&self, sale_tx: i64, lines: &[SaleLine], reason: &str) -> Result<i64> {
        let inputs: Vec<ReturLineInput> = lines.iter().map(|l| ReturLineInput {
            item_id: Some(l.item_id), package_id: None, qty_milli: l.qty_milli, damaged: false,
        }).collect();
        self.retur_sale(sale_tx, &inputs, reason, "tunai", None)
            .map(|r| r.transaction_id)
    }

    /// CSV item import stub: rows of (name, kind, unit, sell_price).
    /// Re-importing the same rows inserts nothing (unique name+kind).
    pub fn import_items(&self, rows: &[(String, String, String, i64)]) -> Result<usize> {
        let mut inserted = 0;
        for (name, kind, unit, price) in rows {
            inserted += self.0.execute(
                "INSERT OR IGNORE INTO items(name,kind,unit,sell_price_rupiah) VALUES(?1,?2,?3,?4)",
                params![name, kind, unit, price])?;
        }
        Ok(inserted)
    }

    /// Backup record stub: a backup PIN is mandatory.
    pub fn register_backup(&self, path: &str, pin: Option<&str>) -> Result<i64> {
        match pin {
            Some(p) if p.len() >= 6 => {}
            _ => return invalid("backup wajib memakai PIN backup minimal 6 digit"),
        }
        self.0.execute(
            "INSERT INTO backups(path,schema_version,encrypted) VALUES(?1,?2,1)",
            params![path, MIGRATIONS.len() as i64])?;
        Ok(self.0.last_insert_rowid())
    }

    pub fn close_cash(&self, date: &str, physical: i64, note: &str) -> Result<i64> {
        Ok(self.close_cash_full(date, physical, note, None)?.variance_rupiah)
    }

    /// Create or edit the store profile. Opening cash is recorded exactly
    /// once (idempotency key "opening-cash") at first creation; later edits
    /// never change saldo, whatever opening_cash they pass.
    pub fn set_profile(&self, owner: &str, store: &str, business_type: &str, opening_cash: i64) -> Result<()> {
        if opening_cash < 0 { return invalid("kas awal tidak boleh negatif"); }
        let existed = self.get_profile()?.exists;
        self.0.execute(
            "INSERT INTO profile(id,owner_name,store_name,business_type,opening_cash_rupiah)
             VALUES(1,?1,?2,?3,?4)
             ON CONFLICT(id) DO UPDATE SET owner_name=?1,store_name=?2,business_type=?3",
            params![owner, store, business_type, opening_cash])?;
        if !existed && opening_cash != 0 && self.tx_id_by_key("opening-cash")?.is_none() {
            let tx = self.new_tx("modal", opening_cash, 0, Some("opening-cash"))?;
            self.cash(opening_cash, tx, "kas awal")?;
        }
        Ok(())
    }
    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.0.execute(
            "INSERT INTO settings(key,value) VALUES(?1,?2)
             ON CONFLICT(key) DO UPDATE SET value=?2", params![key, value])?;
        Ok(())
    }
    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self.0.query_row("SELECT value FROM settings WHERE key=?1", [key], |r| r.get(0))
            .optional()?)
    }
}

/// Moving-average cost per whole usage unit, integer math in milli-units.
/// Stock at/below zero restarts the average from this purchase alone, so a
/// restock after selling out never inherits a stale (or negative) average.
fn moving_avg(old_qty_milli: i64, old_avg: i64, qty_milli: i64, total_cost: i64) -> i64 {
    if qty_milli <= 0 { return old_avg; }
    if old_qty_milli <= 0 { return total_cost * 1000 / qty_milli; }
    (old_qty_milli * old_avg + total_cost * 1000) / (old_qty_milli + qty_milli)
}

/// Satu biaya satu pintu: gas/listrik are operational expenses in Kas,
/// never stock items. Matches "gas" as a word (not inside e.g. "Bagas")
/// and "listrik" anywhere (covers "token listrik").
fn is_operational_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    if lower.contains("listrik") { return true; }
    lower.split(|c: char| !c.is_alphanumeric()).any(|w| w == "gas")
}
const OPERATIONAL_MSG: &str =
    "Gas/listrik adalah biaya operasional, bukan stok — catat lewat Kas (Catat Biaya)";

const STOCK_EXPR: &str =
    "COALESCE((SELECT SUM(delta_milli) FROM stock_ledger WHERE item_id=i.id),0)";
/// Low stock: at/below the per-item threshold (when set), or out of stock.
fn low_stock_where() -> String {
    format!("i.active=1 AND ((i.min_stock_milli > 0 AND {STOCK_EXPR} <= i.min_stock_milli)
                              OR {STOCK_EXPR} <= 0)")
}

impl Db {
    /// Run `f` inside a SAVEPOINT so multi-row writes are atomic even though
    /// methods take &self (rusqlite transaction() needs &mut Connection).
    fn atomic<T>(&self, f: impl FnOnce(&Self) -> Result<T>) -> Result<T> {
        self.0.execute_batch("SAVEPOINT usahaku_sp")?;
        match f(self) {
            Ok(v) => { self.0.execute_batch("RELEASE usahaku_sp")?; Ok(v) }
            Err(e) => {
                let _ = self.0.execute_batch(
                    "ROLLBACK TO usahaku_sp; RELEASE usahaku_sp");
                Err(e)
            }
        }
    }
    fn item_exists(&self, item: i64) -> Result<bool> {
        Ok(self.0.query_row("SELECT 1 FROM items WHERE id=?1", [item], |_| Ok(()))
            .optional()?.is_some())
    }
    fn validate_item_fields(&self, name: &str, kind: &str, unit: &str,
                            sell_price: i64, min_stock_milli: i64) -> Result<()> {
        if name.trim().is_empty() { return invalid("nama item wajib diisi"); }
        if is_operational_name(name) { return invalid(OPERATIONAL_MSG); }
        if !matches!(kind, "bahan" | "kemasan" | "menu" | "produk") {
            return invalid("jenis item tidak dikenal");
        }
        if unit.trim().is_empty() { return invalid("satuan pakai wajib diisi"); }
        if sell_price < 0 { return invalid("harga jual tidak boleh negatif"); }
        if min_stock_milli < 0 { return invalid("stok minimum tidak boleh negatif"); }
        Ok(())
    }
    fn query_items(&self, where_clause: &str, order: &str) -> Result<Vec<Item>> {
        let sql = format!(
            "SELECT i.id,i.name,i.kind,i.unit,i.sell_price_rupiah,i.avg_cost_rupiah,
                    {STOCK_EXPR}, i.min_stock_milli, i.active,
                    COALESCE((SELECT tl.unit_price_rupiah FROM transaction_lines tl
                              JOIN transactions t ON t.id=tl.transaction_id
                              WHERE tl.item_id=i.id AND t.kind='belanja'
                                AND t.status='posted'
                              ORDER BY tl.id DESC LIMIT 1),0),
                    (SELECT COUNT(*) FROM transaction_lines tl
                     JOIN transactions t ON t.id=tl.transaction_id
                     WHERE tl.item_id=i.id AND t.kind IN ('belanja','penjualan')
                       AND t.status='posted'),
                    i.barcode, i.wholesale_price_rupiah, i.wholesale_min_qty_milli,
                    COALESCE((SELECT hpp_rupiah FROM production_batches
                              WHERE menu_item_id=i.id AND status='posted'
                              ORDER BY id DESC LIMIT 1),0)
             FROM items i WHERE {where_clause} ORDER BY {order}");
        let mut stmt = self.0.prepare(&sql)?;
        let mut items: Vec<Item> = stmt.query_map([], |r| Ok(Item {
            id: r.get(0)?, name: r.get(1)?, kind: r.get(2)?, unit: r.get(3)?,
            sell_price_rupiah: r.get(4)?, avg_cost_rupiah: r.get(5)?,
            stock_milli: r.get(6)?, min_stock_milli: r.get(7)?,
            active: r.get::<_, i64>(8)? != 0,
            last_buy_price_rupiah: r.get(9)?, usage_count: r.get(10)?,
            units: Vec::new(),
            barcode: r.get(11)?, wholesale_price_rupiah: r.get(12)?,
            wholesale_min_qty_milli: r.get(13)?, last_hpp_rupiah: r.get(14)?,
            variants: Vec::new(),
        }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        for item in &mut items {
            let mut stmt = self.0.prepare(
                "SELECT unit_name,factor_milli FROM item_units
                 WHERE item_id=?1 ORDER BY unit_name")?;
            item.units = stmt.query_map([item.id], |r| Ok(ItemUnit {
                unit_name: r.get(0)?, factor_milli: r.get(1)?,
            }))?.collect::<std::result::Result<_, _>>()?;
            drop(stmt);
            let mut stmt = self.0.prepare(
                "SELECT id,item_id,name,price_delta_rupiah FROM menu_variants
                 WHERE item_id=?1 ORDER BY id")?;
            let base = item.sell_price_rupiah;
            item.variants = stmt.query_map([item.id], |r| {
                let delta: i64 = r.get(3)?;
                Ok(MenuVariant {
                    id: r.get(0)?, item_id: r.get(1)?, name: r.get(2)?,
                    price_delta_rupiah: delta, price_rupiah: base + delta,
                })
            })?.collect::<std::result::Result<_, _>>()?;
        }
        Ok(items)
    }
    fn low_stock_count(&self) -> Result<i64> {
        Ok(self.0.query_row(
            &format!("SELECT COUNT(*) FROM items i WHERE {}", low_stock_where()),
            [], |r| r.get(0))?)
    }
    fn tx_summaries(&self, where_clause: &str, limit: i64) -> Result<Vec<TxSummary>> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT t.id,t.kind,t.total_rupiah,t.status,t.note,t.created_at,
                    c.name, ec.name
             FROM transactions t
             LEFT JOIN customers c ON c.id=t.customer_id
             LEFT JOIN expense_categories ec ON ec.id=t.category_id
             WHERE {where_clause} ORDER BY t.id DESC LIMIT {limit}"))?;
        let rows = stmt.query_map([], |r| Ok(TxSummary {
            id: r.get(0)?, kind: r.get(1)?, total_rupiah: r.get(2)?,
            status: r.get(3)?, note: r.get(4)?, created_at: r.get(5)?,
            customer_name: r.get(6)?, category_name: r.get(7)?,
        }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn get_profile(&self) -> Result<Profile> {
        let row = self.0.query_row(
            "SELECT owner_name,store_name,business_type,opening_cash_rupiah
             FROM profile WHERE id=1", [],
            |r| Ok(Profile {
                owner_name: r.get(0)?, store_name: r.get(1)?,
                business_type: r.get(2)?, opening_cash_rupiah: r.get(3)?,
                exists: true,
            })).optional()?;
        Ok(row.unwrap_or(Profile {
            owner_name: String::new(), store_name: String::new(),
            business_type: String::new(), opening_cash_rupiah: 0, exists: false,
        }))
    }

    /// Create an item; opening stock is a ledger entry (penyesuaian
    /// "Stok awal"), never a directly edited number, and does not touch kas.
    /// `opening_cost_rupiah` is the total cost of the opening stock.
    pub fn create_item_full(&self, name: &str, kind: &str, unit: &str,
                            sell_price_rupiah: i64, min_stock_milli: i64,
                            opening_stock_milli: i64, opening_cost_rupiah: i64)
        -> Result<i64> {
        self.validate_item_fields(name, kind, unit, sell_price_rupiah, min_stock_milli)?;
        if opening_stock_milli < 0 { return invalid("stok awal tidak boleh negatif"); }
        if opening_cost_rupiah < 0 { return invalid("nilai stok awal tidak boleh negatif"); }
        let dup: bool = self.0.query_row(
            "SELECT 1 FROM items WHERE name=?1 AND kind=?2",
            params![name.trim(), kind], |_| Ok(())).optional()?.is_some();
        if dup { return invalid("item dengan nama dan jenis itu sudah ada"); }
        self.atomic(|d| {
            let avg = if opening_stock_milli > 0 {
                opening_cost_rupiah * 1000 / opening_stock_milli
            } else { 0 };
            d.0.execute(
                "INSERT INTO items(name,kind,unit,sell_price_rupiah,min_stock_milli,avg_cost_rupiah)
                 VALUES(?1,?2,?3,?4,?5,?6)",
                params![name.trim(), kind, unit.trim(), sell_price_rupiah,
                        min_stock_milli, avg])?;
            let id = d.0.last_insert_rowid();
            if opening_stock_milli > 0 {
                let tx = d.new_tx("penyesuaian", opening_cost_rupiah, 0, None)?;
                d.0.execute("UPDATE transactions SET note='Stok awal' WHERE id=?1", [tx])?;
                d.stock_move(id, opening_stock_milli, avg, tx, "Stok awal")?;
                d.0.execute(
                    "INSERT INTO transaction_lines(transaction_id,item_id,qty_milli,unit_price_rupiah)
                     VALUES(?1,?2,?3,?4)", params![tx, id, opening_stock_milli, avg])?;
            }
            Ok(id)
        })
    }

    /// Edit item master data only; stock and average cost are untouched.
    pub fn update_item(&self, id: i64, name: &str, kind: &str, unit: &str,
                       sell_price_rupiah: i64, min_stock_milli: i64) -> Result<()> {
        self.validate_item_fields(name, kind, unit, sell_price_rupiah, min_stock_milli)?;
        let dup: bool = self.0.query_row(
            "SELECT 1 FROM items WHERE name=?1 AND kind=?2 AND id<>?3",
            params![name.trim(), kind, id], |_| Ok(())).optional()?.is_some();
        if dup { return invalid("item dengan nama dan jenis itu sudah ada"); }
        let n = self.0.execute(
            "UPDATE items SET name=?1,kind=?2,unit=?3,sell_price_rupiah=?4,min_stock_milli=?5
             WHERE id=?6",
            params![name.trim(), kind, unit.trim(), sell_price_rupiah, min_stock_milli, id])?;
        if n == 0 { return invalid("item tidak ditemukan"); }
        Ok(())
    }

    pub fn set_item_active(&self, id: i64, active: bool) -> Result<()> {
        let n = self.0.execute(
            "UPDATE items SET active=?1 WHERE id=?2", params![active as i64, id])?;
        if n == 0 { return invalid("item tidak ditemukan"); }
        Ok(())
    }

    /// One atomic multi-line purchase. Every line is validated before any
    /// write; the whole purchase runs in a savepoint. Quantities are already
    /// in usage units (milli) — unit conversion happens before this call.
    /// Cash reduces saldo by the total; pay_later creates one payable for the
    /// total and leaves saldo untouched. Supplier is created/linked by name.
    pub fn purchase_multi(&self, lines: &[PurchaseLine], pay_later: bool,
                          supplier_name: Option<&str>, note: Option<&str>,
                          key: Option<&str>) -> Result<i64> {
        if let Some(k) = key { if let Some(id) = self.tx_id_by_key(k)? { return Ok(id); } }
        if lines.is_empty() { return invalid("belanja harus punya minimal satu baris"); }
        for l in lines {
            if l.qty_milli <= 0 { return invalid("qty belanja harus lebih dari nol"); }
            if l.total_cost_rupiah < 0 { return invalid("harga belanja tidak boleh negatif"); }
            let row = self.0.query_row(
                "SELECT name,active FROM items WHERE id=?1", [l.item_id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))).optional()?;
            let (name, active) = match row {
                Some(v) => v,
                None => return invalid("item belanja tidak ditemukan"),
            };
            if is_operational_name(&name) { return invalid(OPERATIONAL_MSG); }
            if active == 0 { return invalid("item nonaktif tidak bisa dibelanjakan"); }
        }
        let total: i64 = lines.iter().map(|l| l.total_cost_rupiah).sum();
        self.atomic(|d| {
            let supplier = match supplier_name.map(str::trim) {
                Some(name) if !name.is_empty() => {
                    let existing = d.0.query_row(
                        "SELECT id FROM suppliers WHERE name=?1 COLLATE NOCASE",
                        [name], |r| r.get::<_, i64>(0)).optional()?;
                    Some(match existing {
                        Some(id) => id,
                        None => {
                            d.0.execute("INSERT INTO suppliers(name) VALUES(?1)", [name])?;
                            d.0.last_insert_rowid()
                        }
                    })
                }
                _ => None,
            };
            let tx = d.new_tx("belanja", total, 0, key)?;
            d.0.execute(
                "UPDATE transactions SET supplier_id=?1, note=?2 WHERE id=?3",
                params![supplier, note, tx])?;
            for l in lines {
                let old_qty = d.stock_milli(l.item_id)?;
                let old_avg: i64 = d.0.query_row(
                    "SELECT avg_cost_rupiah FROM items WHERE id=?1",
                    [l.item_id], |r| r.get(0))?;
                let new_avg = moving_avg(old_qty, old_avg, l.qty_milli, l.total_cost_rupiah);
                d.0.execute("UPDATE items SET avg_cost_rupiah=?1 WHERE id=?2",
                            params![new_avg, l.item_id])?;
                d.stock_move(l.item_id, l.qty_milli, new_avg, tx, "belanja")?;
                d.0.execute(
                    "INSERT INTO transaction_lines(transaction_id,item_id,qty_milli,unit_price_rupiah)
                     VALUES(?1,?2,?3,?4)",
                    params![tx, l.item_id, l.qty_milli,
                            l.total_cost_rupiah * 1000 / l.qty_milli])?;
            }
            if pay_later {
                d.0.execute(
                    "INSERT INTO payments(transaction_id,method,amount_rupiah)
                     VALUES(?1,'hutang',?2)", params![tx, total])?;
                d.0.execute(
                    "INSERT INTO payables(supplier_id,transaction_id,amount_rupiah,remaining_rupiah)
                     VALUES(?1,?2,?3,?3)", params![supplier, tx, total])?;
            } else {
                d.0.execute(
                    "INSERT INTO payments(transaction_id,method,amount_rupiah)
                     VALUES(?1,'tunai',?2)", params![tx, total])?;
                d.cash(-total, tx, "belanja")?;
            }
            Ok(tx)
        })
    }

    pub fn list_transactions(&self, kind: Option<&str>) -> Result<Vec<TxSummary>> {
        match kind {
            None => self.tx_summaries("1=1", 100),
            Some(k) => {
                if !matches!(k, "belanja" | "produksi" | "penjualan" | "biaya"
                    | "pendapatan" | "prive" | "modal" | "retur" | "dp"
                    | "penyesuaian" | "void" | "pelunasan") {
                    return invalid("jenis transaksi tidak dikenal");
                }
                // k is from the whitelist above, safe to inline.
                self.tx_summaries(&format!("t.kind='{k}'"), 100)
            }
        }
    }

    pub fn get_transaction(&self, id: i64) -> Result<TxDetail> {
        let mut detail = self.0.query_row(
            "SELECT t.id,t.kind,t.total_rupiah,t.status,t.note,t.void_reason,t.created_at,
                    t.subtotal_rupiah,t.discount_rupiah,t.cogs_rupiah,
                    t.customer_id,c.name,sup.name,ec.name,t.ref_transaction_id,
                    t.cash_received_rupiah,t.change_rupiah,t.bon_override_reason
             FROM transactions t
             LEFT JOIN customers c ON c.id=t.customer_id
             LEFT JOIN suppliers sup ON sup.id=t.supplier_id
             LEFT JOIN expense_categories ec ON ec.id=t.category_id
             WHERE t.id=?1", [id],
            |r| Ok(TxDetail {
                id: r.get(0)?, kind: r.get(1)?, total_rupiah: r.get(2)?,
                status: r.get(3)?, note: r.get(4)?, void_reason: r.get(5)?,
                created_at: r.get(6)?, lines: Vec::new(), payments: Vec::new(),
                subtotal_rupiah: r.get(7)?, discount_rupiah: r.get(8)?,
                cogs_rupiah: r.get(9)?, customer_id: r.get(10)?,
                customer_name: r.get(11)?, supplier_name: r.get(12)?,
                category_name: r.get(13)?, ref_transaction_id: r.get(14)?,
                cash_received_rupiah: r.get(15)?, change_rupiah: r.get(16)?,
                bon_override_reason: r.get(17)?,
            })).optional()?
            .ok_or_else(|| Error::Invalid("transaksi tidak ditemukan".into()))?;
        if detail.void_reason.is_none() && detail.status == "voided" {
            detail.void_reason = self.0.query_row(
                "SELECT void_reason FROM transactions
                 WHERE ref_transaction_id=?1 AND kind='void' ORDER BY id DESC LIMIT 1",
                [id], |r| r.get(0)).optional()?.flatten();
        }
        let mut stmt = self.0.prepare(
            "SELECT tl.item_id,i.name,i.unit,tl.qty_milli,tl.unit_price_rupiah,
                    tl.variant_id,mv.name,tl.discount_rupiah,tl.cogs_rupiah,tl.note
             FROM transaction_lines tl JOIN items i ON i.id=tl.item_id
             LEFT JOIN menu_variants mv ON mv.id=tl.variant_id
             WHERE tl.transaction_id=?1 ORDER BY tl.id")?;
        detail.lines = stmt.query_map([id], |r| Ok(TxLine {
            item_id: r.get(0)?, item_name: r.get(1)?, unit: r.get(2)?,
            qty_milli: r.get(3)?, unit_price_rupiah: r.get(4)?,
            package_id: None, variant_id: r.get(5)?, variant_name: r.get(6)?,
            discount_rupiah: r.get(7)?, cogs_rupiah: r.get(8)?, note: r.get(9)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        // Paket lines live in their own table (item_id is NOT NULL in 0001).
        let mut stmt = self.0.prepare(
            "SELECT package_id,package_name,qty_milli,unit_price_rupiah,
                    discount_rupiah,cogs_rupiah,note
             FROM sale_package_lines WHERE transaction_id=?1 ORDER BY id")?;
        let pkg_lines: Vec<TxLine> = stmt.query_map([id], |r| Ok(TxLine {
            item_id: 0, item_name: r.get(1)?, unit: "paket".into(),
            qty_milli: r.get(2)?, unit_price_rupiah: r.get(3)?,
            package_id: r.get(0)?, variant_id: None, variant_name: None,
            discount_rupiah: r.get(4)?, cogs_rupiah: r.get(5)?, note: r.get(6)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        detail.lines.extend(pkg_lines);
        let mut stmt = self.0.prepare(
            "SELECT method,amount_rupiah FROM payments
             WHERE transaction_id=?1 ORDER BY id")?;
        detail.payments = stmt.query_map([id], |r| Ok(Payment {
            method: r.get(0)?, amount_rupiah: r.get(1)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        Ok(detail)
    }

    /// Stock opname: record the physical count as a reasoned adjustment.
    /// Difference = physical - ledger stock; kas and average cost unchanged.
    pub fn opname(&self, item_id: i64, physical_milli: i64, reason: &str) -> Result<i64> {
        if reason.trim().is_empty() { return invalid("opname wajib beralasan"); }
        if physical_milli < 0 { return invalid("stok fisik tidak boleh negatif"); }
        if !self.item_exists(item_id)? { return invalid("item tidak ditemukan"); }
        self.atomic(|d| {
            let delta = physical_milli - d.stock_milli(item_id)?;
            let avg: i64 = d.0.query_row(
                "SELECT avg_cost_rupiah FROM items WHERE id=?1", [item_id], |r| r.get(0))?;
            let tx = d.new_tx("penyesuaian", 0, 0, None)?;
            d.0.execute("UPDATE transactions SET note=?1 WHERE id=?2",
                        params![reason.trim(), tx])?;
            d.stock_move(item_id, delta, avg, tx, reason.trim())?;
            d.0.execute(
                "INSERT INTO transaction_lines(transaction_id,item_id,qty_milli,unit_price_rupiah)
                 VALUES(?1,?2,?3,?4)", params![tx, item_id, delta, avg])?;
            Ok(tx)
        })
    }

    /// Stock ledger for one item, newest first, with running balance.
    pub fn item_history(&self, item_id: i64) -> Result<Vec<StockMove>> {
        if !self.item_exists(item_id)? { return invalid("item tidak ditemukan"); }
        let mut stmt = self.0.prepare(
            "SELECT id,delta_milli,avg_cost_rupiah,reason,transaction_id,created_at
             FROM stock_ledger WHERE item_id=?1 ORDER BY id ASC")?;
        let rows: Vec<StockMove> = stmt.query_map([item_id], |r| Ok(StockMove {
            id: r.get(0)?, delta_milli: r.get(1)?, avg_cost_rupiah: r.get(2)?,
            reason: r.get(3)?, transaction_id: r.get(4)?, created_at: r.get(5)?,
            balance_milli: 0,
        }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        let mut balance = 0i64;
        let mut out: Vec<StockMove> = rows.into_iter().map(|mut m| {
            balance += m.delta_milli;
            m.balance_milli = balance;
            m
        }).collect();
        out.reverse();
        Ok(out)
    }

    /// Active items at/below their minimum (or out of stock), lowest first.
    pub fn shopping_list(&self) -> Result<Vec<Item>> {
        self.query_items(&low_stock_where(), &format!("{STOCK_EXPR} ASC, i.name"))
    }

    /// Wipe all business data (profile, items, transactions, ledgers, auth)
    /// while keeping schema, settings (theme etc.) and seed categories.
    /// For resetting sample data back to onboarding.
    pub fn reset_all_data(&self) -> Result<()> {
        self.atomic(|d| {
            d.0.execute_batch(
                "UPDATE transactions SET ref_transaction_id=NULL, customer_id=NULL,
                        supplier_id=NULL, category_id=NULL;
                 DELETE FROM sale_batch_allocations;
                 DELETE FROM retur_batch_allocations;
                 DELETE FROM production_lines;
                 DELETE FROM production_batches;
                 DELETE FROM recipe_lines;
                 DELETE FROM recipes;
                 DELETE FROM sale_package_lines;
                 DELETE FROM held_orders;
                 DELETE FROM cart_draft;
                 DELETE FROM dp_orders;
                 DELETE FROM receivable_payments;
                 DELETE FROM payable_payments;
                 DELETE FROM payments;
                 DELETE FROM transaction_lines;
                 DELETE FROM stock_ledger;
                 DELETE FROM cash_ledger;
                 DELETE FROM receivables;
                 DELETE FROM payables;
                 DELETE FROM cash_closings;
                 DELETE FROM print_queue;
                 DELETE FROM receipt_records;
                 DELETE FROM receipt_photos;
                 DELETE FROM retur_lines;
                 DELETE FROM margin_snoozes;
                 DELETE FROM production_plan_lines;
                 DELETE FROM shopping_checks;
                 DELETE FROM diagnostic_logs;
                 DELETE FROM backups;
                 DELETE FROM notifications;
                 DELETE FROM audit_log;
                 DELETE FROM transactions;
                 DELETE FROM item_units;
                 DELETE FROM item_aliases;
                 DELETE FROM menu_variants;
                 DELETE FROM package_items;
                 DELETE FROM packages;
                 DELETE FROM items;
                 DELETE FROM customers;
                 DELETE FROM suppliers;
                 DELETE FROM profile;
                 DELETE FROM auth;
                 DELETE FROM recovery_requests;
                 DELETE FROM used_recovery_tokens;
                 DELETE FROM store_logo;
                 DELETE FROM settings WHERE key NOT IN
                   ('theme','show_logo_on_receipt','qris_dynamic_enabled',
                    'recovery_help_enabled','backup_reminder_days',
                    'target_margin_bp','margin_snooze_days',
                    'bon_limit_mode','photo_retention_days');")?;
            Ok(())
        })
    }
}


/* ================================================================== */
/* Sprint 4+5+6 DTOs. Money = integer rupiah, qty = milli-units.       */
/* Pricing order (explicit): varian > grosir (qty >= ambang) > harga   */
/* dasar; paket = harga paket; lalu diskon baris, lalu diskon total.   */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MenuVariant {
    pub id: i64, pub item_id: i64, pub name: String,
    pub price_delta_rupiah: i64,
    /// Harga jual efektif varian = harga dasar + delta.
    pub price_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct RecipeLineInput { pub item_id: i64, pub qty_milli: i64 }
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct RecipeLine {
    pub item_id: i64, pub item_name: String, pub unit: String, pub kind: String,
    pub qty_milli: i64, pub avg_cost_rupiah: i64, pub stock_milli: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Recipe {
    pub menu_item_id: i64, pub menu_name: String,
    /// Hasil resep dalam mili-satuan (10000 = 10 pcs); qty bahan per hasil ini.
    pub yield_milli: i64, pub lines: Vec<RecipeLine>,
    /// Estimasi biaya bahan+kemasan per yield pada rata-rata bergerak kini.
    pub est_cost_rupiah: i64, pub est_hpp_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProductionLine {
    pub item_id: i64, pub item_name: String, pub unit: String,
    pub qty_milli: i64, pub avg_cost_rupiah: i64, pub cost_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProductionResult {
    pub transaction_id: i64, pub batch_id: i64,
    pub menu_item_id: i64, pub menu_name: String,
    pub output_qty_milli: i64, pub total_cost_rupiah: i64,
    /// HPP per 1 satuan hasil utuh, tersimpan pada batch.
    pub hpp_rupiah: i64, pub lines: Vec<ProductionLine>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProductionSummary {
    pub transaction_id: i64, pub batch_id: i64,
    pub menu_item_id: i64, pub menu_name: String, pub unit: String,
    pub output_qty_milli: i64, pub remaining_qty_milli: i64,
    pub total_cost_rupiah: i64, pub hpp_rupiah: i64,
    pub status: String, pub note: Option<String>, pub created_at: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProductionDetail {
    pub transaction_id: i64, pub batch_id: i64,
    pub menu_item_id: i64, pub menu_name: String, pub unit: String,
    pub output_qty_milli: i64, pub remaining_qty_milli: i64,
    pub total_cost_rupiah: i64, pub hpp_rupiah: i64,
    pub status: String, pub note: Option<String>,
    pub void_reason: Option<String>, pub created_at: String,
    pub lines: Vec<ProductionLine>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PackageComponentInput { pub item_id: i64, pub qty_milli: i64 }
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PackageComponent {
    pub item_id: i64, pub item_name: String, pub unit: String,
    pub qty_milli: i64, pub stock_milli: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Package {
    pub id: i64, pub name: String, pub price_rupiah: i64, pub active: bool,
    pub components: Vec<PackageComponent>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Customer {
    pub id: i64, pub name: String, pub whatsapp: Option<String>,
    /// 0 = tanpa batas bon.
    pub bon_limit_rupiah: i64, pub outstanding_rupiah: i64,
    pub open_count: i64, pub nearest_due_date: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Supplier {
    pub id: i64, pub name: String, pub whatsapp: Option<String>,
    pub outstanding_rupiah: i64, pub open_count: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct CheckoutLine {
    #[serde(default)] pub item_id: Option<i64>,
    #[serde(default)] pub package_id: Option<i64>,
    #[serde(default)] pub variant_id: Option<i64>,
    pub qty_milli: i64,
    #[serde(default)] pub discount_rupiah: i64,
    #[serde(default)] pub note: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct SaleInput {
    pub lines: Vec<CheckoutLine>,
    #[serde(default)] pub payments: Vec<Payment>,
    #[serde(default)] pub customer_id: Option<i64>,
    #[serde(default)] pub customer_name: Option<String>,
    #[serde(default)] pub customer_whatsapp: Option<String>,
    /// Diskon total (rupiah), tercatat terpisah dari diskon baris.
    #[serde(default)] pub discount_rupiah: i64,
    #[serde(default)] pub note: Option<String>,
    /// Uang tunai diterima; kembalian = ini - porsi tunai.
    #[serde(default)] pub cash_received_rupiah: Option<i64>,
    #[serde(default)] pub bon_due_date: Option<String>,
    /// Wajib bila bon melewati batas pelanggan; tercatat di transaksi.
    #[serde(default)] pub bon_override_reason: Option<String>,
    #[serde(default)] pub idempotency_key: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SaleResult {
    pub transaction_id: i64, pub subtotal_rupiah: i64,
    pub discount_rupiah: i64, pub total_rupiah: i64, pub cogs_rupiah: i64,
    pub change_rupiah: i64, pub payments: Vec<Payment>,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ReturLineInput {
    #[serde(default)] pub item_id: Option<i64>,
    #[serde(default)] pub package_id: Option<i64>,
    pub qty_milli: i64,
    /// Barang rusak: refund tetap, stok TIDAK kembali ke stok jual dan
    /// HPP tidak dibalik (biaya hangus). Default false = kembali normal.
    #[serde(default)] pub damaged: bool,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ReturResult {
    pub transaction_id: i64, pub refund_rupiah: i64, pub cogs_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct HeldOrder {
    pub id: i64, pub name: String, pub payload_json: String,
    pub total_rupiah: i64, pub created_at: String, pub updated_at: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct CreateDpInput {
    #[serde(default)] pub customer_id: Option<i64>,
    #[serde(default)] pub customer_name: Option<String>,
    #[serde(default)] pub customer_whatsapp: Option<String>,
    #[serde(default)] pub order_name: String,
    pub total_rupiah: i64, pub dp_rupiah: i64,
    /// "tunai" | "qris"
    pub method: String,
    #[serde(default)] pub due_date: Option<String>,
    #[serde(default)] pub idempotency_key: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DpOrder {
    pub id: i64, pub transaction_id: i64,
    pub customer_id: Option<i64>, pub customer_name: Option<String>,
    pub order_name: String, pub total_rupiah: i64, pub paid_rupiah: i64,
    pub remaining_rupiah: i64, pub status: String,
    pub sale_transaction_id: Option<i64>, pub due_date: Option<String>,
    pub created_at: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CashCategory { pub id: i64, pub name: String }
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CashEntry {
    pub id: i64, pub delta_rupiah: i64, pub wallet: String,
    pub reason: Option<String>, pub transaction_id: Option<i64>,
    pub kind: Option<String>, pub note: Option<String>,
    pub category_name: Option<String>, pub created_at: String,
    /// Saldo berjalan (semua dompet) setelah entri ini.
    pub balance_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CashClosing {
    pub id: i64, pub closing_date: String,
    /// Saldo tunai (laci) menurut ledger; QRIS tidak ikut dihitung fisik.
    pub expected_rupiah: i64, pub physical_rupiah: i64,
    pub variance_rupiah: i64, pub note: Option<String>, pub created_at: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Receivable {
    pub id: i64, pub customer_id: Option<i64>, pub customer_name: Option<String>,
    pub transaction_id: Option<i64>, pub amount_rupiah: i64,
    pub remaining_rupiah: i64, pub due_date: Option<String>,
    pub status: String, pub created_at: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Payable {
    pub id: i64, pub supplier_id: Option<i64>, pub supplier_name: Option<String>,
    pub transaction_id: Option<i64>, pub amount_rupiah: i64,
    pub remaining_rupiah: i64, pub due_date: Option<String>,
    pub status: String, pub created_at: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PayAllocation { pub id: i64, pub amount_rupiah: i64 }
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PaymentResult {
    pub transaction_id: i64, pub total_rupiah: i64,
    /// Alokasi ke bon/hutang tertua dulu; id = receivable/payable id.
    pub allocations: Vec<PayAllocation>,
}

fn fmt_qty(milli: i64) -> String {
    let sign = if milli < 0 { "-" } else { "" };
    let a = milli.abs();
    let frac = a % 1000;
    if frac == 0 { format!("{sign}{}", a / 1000) }
    else {
        let f = format!("{frac:03}");
        format!("{sign}{}.{}", a / 1000, f.trim_end_matches('0'))
    }
}
fn wallet_for_method(method: &str) -> Option<&'static str> {
    match method { "tunai" => Some("laci"), "qris" => Some("qris"), _ => None }
}

impl Db {
    fn item_row(&self, item: i64) -> Result<Option<(String, String, String, i64, i64, bool)>> {
        // (name, kind, unit, sell_price, avg_cost, active)
        Ok(self.0.query_row(
            "SELECT name,kind,unit,sell_price_rupiah,avg_cost_rupiah,active
             FROM items WHERE id=?1", [item],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?,
                    r.get::<_, i64>(5)? != 0))).optional()?)
    }
    /// Aggregate stock check; rejects (never silently negative) naming the item.
    fn check_stock_available(&self, needs: &[(i64, i64)]) -> Result<()> {
        let mut agg: std::collections::HashMap<i64, i64> = Default::default();
        for (item, qty) in needs { *agg.entry(*item).or_default() += qty; }
        for (item, qty) in agg {
            let have = self.stock_milli(item)?;
            if have < qty {
                let (name, _, unit, ..) = self.item_row(item)?
                    .ok_or_else(|| Error::Invalid("item tidak ditemukan".into()))?;
                return invalid(&format!(
                    "stok {name} tidak cukup: tersedia {} {unit}, dibutuhkan {} {unit}",
                    fmt_qty(have), fmt_qty(qty)));
            }
        }
        Ok(())
    }
    /// Consume stock for a sale: FIFO production batches first (HPP batch
    /// terpakai tercatat), remainder at moving-average cost. Returns COGS.
    fn consume_stock(&self, tx: i64, item: i64, qty_milli: i64, reason: &str) -> Result<i64> {
        let (_, _, _, _, avg, _) = self.item_row(item)?
            .ok_or_else(|| Error::Invalid("item tidak ditemukan".into()))?;
        let mut stmt = self.0.prepare(
            "SELECT id,remaining_qty_milli,hpp_rupiah FROM production_batches
             WHERE menu_item_id=?1 AND status='posted' AND remaining_qty_milli>0
             ORDER BY id ASC")?;
        let batches: Vec<(i64, i64, i64)> = stmt.query_map([item],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        let mut left = qty_milli;
        let mut cogs = 0i64;
        for (batch_id, remaining, hpp) in batches {
            if left <= 0 { break; }
            let take = left.min(remaining);
            self.0.execute(
                "UPDATE production_batches SET remaining_qty_milli=remaining_qty_milli-?1
                 WHERE id=?2", params![take, batch_id])?;
            self.0.execute(
                "INSERT INTO sale_batch_allocations
                   (transaction_id,batch_id,item_id,qty_milli,hpp_rupiah)
                 VALUES(?1,?2,?3,?4,?5)", params![tx, batch_id, item, take, hpp])?;
            cogs += take * hpp / 1000;
            left -= take;
        }
        if left > 0 { cogs += left * avg / 1000; }
        self.stock_move(item, -qty_milli, avg, tx, reason)?;
        Ok(cogs)
    }
    /// Return stock from a retur: restore FIFO batches consumed by the sale.
    fn restore_stock(&self, retur_tx: i64, sale_tx: i64, item: i64, qty_milli: i64)
        -> Result<i64> {
        let (_, _, _, _, avg, _) = self.item_row(item)?
            .ok_or_else(|| Error::Invalid("item tidak ditemukan".into()))?;
        let mut stmt = self.0.prepare(
            "SELECT id,batch_id,qty_milli,hpp_rupiah FROM sale_batch_allocations
             WHERE transaction_id=?1 AND item_id=?2 AND qty_milli>0 ORDER BY id ASC")?;
        let allocs: Vec<(i64, i64, i64, i64)> = stmt.query_map(params![sale_tx, item],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        let mut left = qty_milli;
        let mut cogs = 0i64;
        for (alloc_id, batch_id, alloc_qty, hpp) in allocs {
            if left <= 0 { break; }
            let take = left.min(alloc_qty);
            self.0.execute(
                "UPDATE production_batches SET remaining_qty_milli=remaining_qty_milli+?1
                 WHERE id=?2", params![take, batch_id])?;
            self.0.execute(
                "UPDATE sale_batch_allocations SET qty_milli=qty_milli-?1 WHERE id=?2",
                params![take, alloc_id])?;
            self.0.execute(
                "INSERT INTO retur_batch_allocations
                   (transaction_id,batch_id,item_id,qty_milli,hpp_rupiah)
                 VALUES(?1,?2,?3,?4,?5)", params![retur_tx, batch_id, item, take, hpp])?;
            cogs += take * hpp / 1000;
            left -= take;
        }
        if left > 0 { cogs += left * avg / 1000; }
        self.stock_move(item, qty_milli, avg, retur_tx, "retur")?;
        Ok(cogs)
    }
    fn resolve_customer(&self, id: Option<i64>, name: Option<&str>,
                        whatsapp: Option<&str>) -> Result<Option<i64>> {
        if let Some(cid) = id {
            let exists: bool = self.0.query_row(
                "SELECT 1 FROM customers WHERE id=?1", [cid], |_| Ok(()))
                .optional()?.is_some();
            if !exists { return invalid("pelanggan tidak ditemukan"); }
            return Ok(Some(cid));
        }
        match name.map(str::trim) {
            Some(n) if !n.is_empty() => {
                let existing = self.0.query_row(
                    "SELECT id FROM customers WHERE name=?1 COLLATE NOCASE", [n],
                    |r| r.get::<_, i64>(0)).optional()?;
                Ok(Some(match existing {
                    Some(cid) => cid,
                    None => {
                        self.0.execute(
                            "INSERT INTO customers(name,whatsapp) VALUES(?1,?2)",
                            params![n, whatsapp])?;
                        self.0.last_insert_rowid()
                    }
                }))
            }
            _ => Ok(None),
        }
    }
    fn upsert_category(&self, name: &str) -> Result<i64> {
        let n = name.trim();
        if n.is_empty() { return invalid("kategori wajib diisi"); }
        if let Some(id) = self.0.query_row(
            "SELECT id FROM expense_categories WHERE name=?1 COLLATE NOCASE", [n],
            |r| r.get::<_, i64>(0)).optional()? {
            return Ok(id);
        }
        self.0.execute("INSERT INTO expense_categories(name) VALUES(?1)", [n])?;
        Ok(self.0.last_insert_rowid())
    }

    /* ---------------- S4: pricing / barcode / varian ---------------- */

    /// Harga jual menu editable + grosir + barcode. Margin dihitung frontend
    /// dari last_hpp_rupiah / avg_cost_rupiah pada Item.
    pub fn update_item_pricing(&self, id: i64, sell_price_rupiah: i64,
                               wholesale_price_rupiah: i64,
                               wholesale_min_qty_milli: i64,
                               barcode: Option<&str>) -> Result<()> {
        if sell_price_rupiah < 0 || wholesale_price_rupiah < 0 {
            return invalid("harga tidak boleh negatif");
        }
        if wholesale_price_rupiah > 0 && wholesale_min_qty_milli <= 0 {
            return invalid("ambang grosir harus lebih dari nol");
        }
        if !self.item_exists(id)? { return invalid("item tidak ditemukan"); }
        let barcode = barcode.map(str::trim).filter(|b| !b.is_empty());
        if let Some(b) = barcode {
            let dup: bool = self.0.query_row(
                "SELECT 1 FROM items WHERE barcode=?1 AND id<>?2",
                params![b, id], |_| Ok(())).optional()?.is_some();
            if dup { return invalid("barcode sudah dipakai item lain"); }
        }
        self.0.execute(
            "UPDATE items SET sell_price_rupiah=?1, wholesale_price_rupiah=?2,
                    wholesale_min_qty_milli=?3, barcode=?4 WHERE id=?5",
            params![sell_price_rupiah, wholesale_price_rupiah,
                    wholesale_min_qty_milli, barcode, id])?;
        Ok(())
    }
    pub fn find_item_by_barcode(&self, barcode: &str) -> Result<Option<Item>> {
        let code = barcode.trim();
        if code.is_empty() { return Ok(None); }
        Ok(self.list_items(true)?.into_iter()
            .find(|i| i.barcode.as_deref() == Some(code)))
    }
    /// create_item_full + barcode/grosir sekaligus (satu simpan).
    #[allow(clippy::too_many_arguments)]
    pub fn create_item_full2(&self, name: &str, kind: &str, unit: &str,
                             sell_price_rupiah: i64, min_stock_milli: i64,
                             opening_stock_milli: i64, opening_cost_rupiah: i64,
                             barcode: Option<&str>, wholesale_price_rupiah: i64,
                             wholesale_min_qty_milli: i64) -> Result<i64> {
        self.atomic(|d| {
            let id = d.create_item_full(name, kind, unit, sell_price_rupiah,
                                        min_stock_milli, opening_stock_milli,
                                        opening_cost_rupiah)?;
            d.update_item_pricing(id, sell_price_rupiah, wholesale_price_rupiah,
                                  wholesale_min_qty_milli, barcode)?;
            Ok(id)
        })
    }
    pub fn add_variant(&self, item_id: i64, name: &str, price_delta_rupiah: i64)
        -> Result<i64> {
        if name.trim().is_empty() { return invalid("nama varian wajib diisi"); }
        let (_, _, _, base, _, _) = self.item_row(item_id)?
            .ok_or_else(|| Error::Invalid("item tidak ditemukan".into()))?;
        if base + price_delta_rupiah < 0 {
            return invalid("harga varian tidak boleh negatif");
        }
        self.0.execute(
            "INSERT INTO menu_variants(item_id,name,price_delta_rupiah) VALUES(?1,?2,?3)",
            params![item_id, name.trim(), price_delta_rupiah])?;
        Ok(self.0.last_insert_rowid())
    }
    pub fn update_variant(&self, variant_id: i64, name: &str, price_delta_rupiah: i64)
        -> Result<()> {
        if name.trim().is_empty() { return invalid("nama varian wajib diisi"); }
        let base: i64 = self.0.query_row(
            "SELECT i.sell_price_rupiah FROM menu_variants mv
             JOIN items i ON i.id=mv.item_id WHERE mv.id=?1", [variant_id], |r| r.get(0))
            .optional()?.ok_or_else(|| Error::Invalid("varian tidak ditemukan".into()))?;
        if base + price_delta_rupiah < 0 {
            return invalid("harga varian tidak boleh negatif");
        }
        self.0.execute(
            "UPDATE menu_variants SET name=?1,price_delta_rupiah=?2 WHERE id=?3",
            params![name.trim(), price_delta_rupiah, variant_id])?;
        Ok(())
    }
    pub fn delete_variant(&self, variant_id: i64) -> Result<()> {
        self.0.execute("DELETE FROM menu_variants WHERE id=?1", [variant_id])
            .map_err(|_| Error::Invalid(
                "varian sudah dipakai transaksi; ubah namanya saja".into()))?;
        Ok(())
    }

    /* ---------------- S4: resep + produksi ---------------- */

    /// Simpan/ganti resep menu. Mengubah resep tidak mengubah batch lama
    /// (production_lines adalah snapshot saat produksi).
    pub fn set_recipe(&self, menu_item_id: i64, yield_milli: i64,
                      lines: &[RecipeLineInput]) -> Result<()> {
        if yield_milli <= 0 { return invalid("hasil resep harus lebih dari nol"); }
        if lines.is_empty() { return invalid("resep harus punya minimal satu bahan"); }
        let (_, kind, _, _, _, _) = self.item_row(menu_item_id)?
            .ok_or_else(|| Error::Invalid("menu tidak ditemukan".into()))?;
        if !matches!(kind.as_str(), "menu" | "produk") {
            return invalid("resep hanya untuk menu/produk jadi");
        }
        let mut seen = std::collections::HashSet::new();
        for l in lines {
            if l.qty_milli <= 0 { return invalid("qty bahan resep harus lebih dari nol"); }
            if l.item_id == menu_item_id {
                return invalid("menu tidak bisa jadi bahan resepnya sendiri");
            }
            if !seen.insert(l.item_id) {
                return invalid("bahan yang sama tidak boleh dobel di resep");
            }
            let (name, ikind, ..) = self.item_row(l.item_id)?
                .ok_or_else(|| Error::Invalid("bahan resep tidak ditemukan".into()))?;
            if is_operational_name(&name) { return invalid(OPERATIONAL_MSG); }
            if !matches!(ikind.as_str(), "bahan" | "kemasan" | "menu" | "produk") {
                return invalid("jenis bahan resep tidak dikenal");
            }
        }
        self.atomic(|d| {
            d.0.execute(
                "INSERT INTO recipes(menu_item_id,yield_milli) VALUES(?1,?2)
                 ON CONFLICT(menu_item_id) DO UPDATE SET yield_milli=?2,
                   updated_at=datetime('now')",
                params![menu_item_id, yield_milli])?;
            d.0.execute("DELETE FROM recipe_lines WHERE menu_item_id=?1", [menu_item_id])?;
            for l in lines {
                d.0.execute(
                    "INSERT INTO recipe_lines(menu_item_id,item_id,qty_milli)
                     VALUES(?1,?2,?3)", params![menu_item_id, l.item_id, l.qty_milli])?;
            }
            Ok(())
        })
    }
    pub fn get_recipe(&self, menu_item_id: i64) -> Result<Option<Recipe>> {
        let row = self.0.query_row(
            "SELECT r.yield_milli,i.name FROM recipes r
             JOIN items i ON i.id=r.menu_item_id WHERE r.menu_item_id=?1",
            [menu_item_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .optional()?;
        let Some((yield_milli, menu_name)) = row else { return Ok(None) };
        let mut stmt = self.0.prepare(
            "SELECT rl.item_id,i.name,i.unit,i.kind,rl.qty_milli,i.avg_cost_rupiah
             FROM recipe_lines rl JOIN items i ON i.id=rl.item_id
             WHERE rl.menu_item_id=?1 ORDER BY rl.item_id")?;
        let mut lines: Vec<RecipeLine> = stmt.query_map([menu_item_id], |r| Ok(RecipeLine {
            item_id: r.get(0)?, item_name: r.get(1)?, unit: r.get(2)?,
            kind: r.get(3)?, qty_milli: r.get(4)?, avg_cost_rupiah: r.get(5)?,
            stock_milli: 0,
        }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        let mut est = 0i64;
        for l in &mut lines {
            l.stock_milli = self.stock_milli(l.item_id)?;
            est += l.qty_milli * l.avg_cost_rupiah / 1000;
        }
        Ok(Some(Recipe {
            menu_item_id, menu_name, yield_milli, lines,
            est_cost_rupiah: est, est_hpp_rupiah: est * 1000 / yield_milli,
        }))
    }
    pub fn list_recipes(&self) -> Result<Vec<Recipe>> {
        let mut stmt = self.0.prepare(
            "SELECT menu_item_id FROM recipes ORDER BY menu_item_id")?;
        let ids: Vec<i64> = stmt.query_map([], |r| r.get(0))?
            .collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        let mut out = Vec::new();
        for id in ids { if let Some(r) = self.get_recipe(id)? { out.push(r); } }
        Ok(out)
    }

    /// Produksi atomik: bahan+kemasan terpotong (rata-rata bergerak saat
    /// produksi), stok menu bertambah, HPP/pcs tersimpan per batch.
    /// Bahan kurang = ditolak sebelum simpan; stok tidak minus diam-diam.
    /// Gas/listrik bukan item produksi (biaya operasional di Kas).
    pub fn produce(&self, menu_item_id: i64, output_qty_milli: i64,
                   note: Option<&str>, key: Option<&str>) -> Result<ProductionResult> {
        if let Some(k) = key {
            if let Some(tx) = self.tx_id_by_key(k)? {
                return self.production_result(tx);
            }
        }
        if output_qty_milli <= 0 { return invalid("jumlah hasil produksi harus lebih dari nol"); }
        let recipe = self.get_recipe(menu_item_id)?
            .ok_or_else(|| Error::Invalid(
                "menu ini belum punya resep; buat resep dulu".into()))?;
        let mut needs: Vec<(i64, i64)> = Vec::new();
        for l in &recipe.lines {
            let num = l.qty_milli.checked_mul(output_qty_milli)
                .ok_or_else(|| Error::Invalid("jumlah produksi terlalu besar".into()))?;
            if num % recipe.yield_milli != 0 {
                return invalid(&format!(
                    "jumlah hasil tidak sebanding resep untuk bahan {} (resep per {} hasil)",
                    l.item_name, fmt_qty(recipe.yield_milli)));
            }
            needs.push((l.item_id, num / recipe.yield_milli));
        }
        self.check_stock_available(&needs)?;
        self.atomic(|d| {
            // Re-check inside the savepoint (stock may have moved).
            d.check_stock_available(&needs)?;
            let mut lines: Vec<ProductionLine> = Vec::new();
            let mut total_cost = 0i64;
            for (item_id, qty) in &needs {
                let (name, _, unit, _, avg, _) = d.item_row(*item_id)?.unwrap();
                let cost = qty * avg / 1000;
                total_cost += cost;
                lines.push(ProductionLine {
                    item_id: *item_id, item_name: name, unit,
                    qty_milli: *qty, avg_cost_rupiah: avg, cost_rupiah: cost,
                });
            }
            let hpp = total_cost * 1000 / output_qty_milli;
            let tx = d.new_tx("produksi", total_cost, total_cost, key)?;
            d.0.execute("UPDATE transactions SET note=?1 WHERE id=?2",
                        params![note, tx])?;
            d.0.execute(
                "INSERT INTO production_batches
                   (transaction_id,menu_item_id,output_qty_milli,remaining_qty_milli,
                    total_cost_rupiah,hpp_rupiah)
                 VALUES(?1,?2,?3,?3,?4,?5)",
                params![tx, menu_item_id, output_qty_milli, total_cost, hpp])?;
            let batch_id = d.0.last_insert_rowid();
            for l in &lines {
                d.stock_move(l.item_id, -l.qty_milli, l.avg_cost_rupiah, tx, "produksi")?;
                d.0.execute(
                    "INSERT INTO production_lines
                       (batch_id,item_id,qty_milli,avg_cost_rupiah,cost_rupiah)
                     VALUES(?1,?2,?3,?4,?5)",
                    params![batch_id, l.item_id, l.qty_milli, l.avg_cost_rupiah,
                            l.cost_rupiah])?;
                d.0.execute(
                    "INSERT INTO transaction_lines
                       (transaction_id,item_id,qty_milli,unit_price_rupiah,cogs_rupiah)
                     VALUES(?1,?2,?3,?4,?5)",
                    params![tx, l.item_id, l.qty_milli, l.avg_cost_rupiah, l.cost_rupiah])?;
            }
            // Menu stock in; moving average absorbs this batch's HPP.
            let old_qty = d.stock_milli(menu_item_id)?;
            let (_, _, _, _, old_avg, _) = d.item_row(menu_item_id)?.unwrap();
            let new_avg = moving_avg(old_qty, old_avg, output_qty_milli, total_cost);
            d.0.execute("UPDATE items SET avg_cost_rupiah=?1 WHERE id=?2",
                        params![new_avg, menu_item_id])?;
            d.stock_move(menu_item_id, output_qty_milli, hpp, tx, "produksi")?;
            let menu_name = d.item_row(menu_item_id)?.unwrap().0;
            Ok(ProductionResult {
                transaction_id: tx, batch_id, menu_item_id, menu_name,
                output_qty_milli, total_cost_rupiah: total_cost,
                hpp_rupiah: hpp, lines,
            })
        })
    }
    fn production_result(&self, tx: i64) -> Result<ProductionResult> {
        let d = self.get_production(tx)?;
        Ok(ProductionResult {
            transaction_id: d.transaction_id, batch_id: d.batch_id,
            menu_item_id: d.menu_item_id, menu_name: d.menu_name,
            output_qty_milli: d.output_qty_milli,
            total_cost_rupiah: d.total_cost_rupiah, hpp_rupiah: d.hpp_rupiah,
            lines: d.lines,
        })
    }
    pub fn list_productions(&self) -> Result<Vec<ProductionSummary>> {
        let mut stmt = self.0.prepare(
            "SELECT b.transaction_id,b.id,b.menu_item_id,i.name,i.unit,
                    b.output_qty_milli,b.remaining_qty_milli,b.total_cost_rupiah,
                    b.hpp_rupiah,b.status,t.note,b.created_at
             FROM production_batches b
             JOIN items i ON i.id=b.menu_item_id
             JOIN transactions t ON t.id=b.transaction_id
             ORDER BY b.id DESC LIMIT 100")?;
        let rows = stmt.query_map([], |r| Ok(ProductionSummary {
            transaction_id: r.get(0)?, batch_id: r.get(1)?,
            menu_item_id: r.get(2)?, menu_name: r.get(3)?, unit: r.get(4)?,
            output_qty_milli: r.get(5)?, remaining_qty_milli: r.get(6)?,
            total_cost_rupiah: r.get(7)?, hpp_rupiah: r.get(8)?,
            status: r.get(9)?, note: r.get(10)?, created_at: r.get(11)?,
        }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
    pub fn get_production(&self, transaction_id: i64) -> Result<ProductionDetail> {
        let mut detail = self.0.query_row(
            "SELECT b.transaction_id,b.id,b.menu_item_id,i.name,i.unit,
                    b.output_qty_milli,b.remaining_qty_milli,b.total_cost_rupiah,
                    b.hpp_rupiah,b.status,t.note,t.void_reason,b.created_at
             FROM production_batches b
             JOIN items i ON i.id=b.menu_item_id
             JOIN transactions t ON t.id=b.transaction_id
             WHERE b.transaction_id=?1", [transaction_id],
            |r| Ok(ProductionDetail {
                transaction_id: r.get(0)?, batch_id: r.get(1)?,
                menu_item_id: r.get(2)?, menu_name: r.get(3)?, unit: r.get(4)?,
                output_qty_milli: r.get(5)?, remaining_qty_milli: r.get(6)?,
                total_cost_rupiah: r.get(7)?, hpp_rupiah: r.get(8)?,
                status: r.get(9)?, note: r.get(10)?, void_reason: r.get(11)?,
                created_at: r.get(12)?, lines: Vec::new(),
            })).optional()?
            .ok_or_else(|| Error::Invalid("produksi tidak ditemukan".into()))?;
        if detail.void_reason.is_none() && detail.status == "voided" {
            detail.void_reason = self.0.query_row(
                "SELECT void_reason FROM transactions
                 WHERE ref_transaction_id=?1 AND kind='void' ORDER BY id DESC LIMIT 1",
                [transaction_id], |r| r.get(0)).optional()?.flatten();
        }
        let mut stmt = self.0.prepare(
            "SELECT pl.item_id,i.name,i.unit,pl.qty_milli,pl.avg_cost_rupiah,pl.cost_rupiah
             FROM production_lines pl JOIN items i ON i.id=pl.item_id
             WHERE pl.batch_id=?1 ORDER BY pl.id")?;
        detail.lines = stmt.query_map([detail.batch_id], |r| Ok(ProductionLine {
            item_id: r.get(0)?, item_name: r.get(1)?, unit: r.get(2)?,
            qty_milli: r.get(3)?, avg_cost_rupiah: r.get(4)?, cost_rupiah: r.get(5)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        Ok(detail)
    }
    /// Void produksi beralasan: bahan+kemasan kembali, menu berkurang.
    /// Ditolak bila hasil batch sudah terjual sebagian; void kedua ditolak.
    pub fn void_production(&self, transaction_id: i64, reason: &str) -> Result<i64> {
        let kind: String = self.0.query_row(
            "SELECT kind FROM transactions WHERE id=?1", [transaction_id], |r| r.get(0))
            .optional()?.ok_or_else(|| Error::Invalid("produksi tidak ditemukan".into()))?;
        if kind != "produksi" { return invalid("transaksi ini bukan produksi"); }
        self.void(transaction_id, reason)
    }

    /* ---------------- S5: paket ---------------- */

    pub fn save_package(&self, id: Option<i64>, name: &str, price_rupiah: i64,
                        components: &[PackageComponentInput]) -> Result<i64> {
        if name.trim().is_empty() { return invalid("nama paket wajib diisi"); }
        if price_rupiah < 0 { return invalid("harga paket tidak boleh negatif"); }
        if components.is_empty() { return invalid("paket harus punya minimal satu komponen"); }
        let mut seen = std::collections::HashSet::new();
        for c in components {
            if c.qty_milli <= 0 { return invalid("qty komponen paket harus lebih dari nol"); }
            if !seen.insert(c.item_id) {
                return invalid("komponen yang sama tidak boleh dobel di paket");
            }
            if !self.item_exists(c.item_id)? {
                return invalid("komponen paket tidak ditemukan");
            }
        }
        self.atomic(|d| {
            let pkg_id = match id {
                Some(pid) => {
                    let n = d.0.execute(
                        "UPDATE packages SET name=?1,price_rupiah=?2 WHERE id=?3",
                        params![name.trim(), price_rupiah, pid])?;
                    if n == 0 { return invalid("paket tidak ditemukan"); }
                    pid
                }
                None => {
                    d.0.execute(
                        "INSERT INTO packages(name,price_rupiah) VALUES(?1,?2)",
                        params![name.trim(), price_rupiah])?;
                    d.0.last_insert_rowid()
                }
            };
            d.0.execute("DELETE FROM package_items WHERE package_id=?1", [pkg_id])?;
            for c in components {
                d.0.execute(
                    "INSERT INTO package_items(package_id,item_id,qty_milli)
                     VALUES(?1,?2,?3)", params![pkg_id, c.item_id, c.qty_milli])?;
            }
            Ok(pkg_id)
        })
    }
    pub fn list_packages(&self, include_inactive: bool) -> Result<Vec<Package>> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT id,name,price_rupiah,active FROM packages
             WHERE {} ORDER BY name", if include_inactive { "1=1" } else { "active=1" }))?;
        let mut pkgs: Vec<Package> = stmt.query_map([], |r| Ok(Package {
            id: r.get(0)?, name: r.get(1)?, price_rupiah: r.get(2)?,
            active: r.get::<_, i64>(3)? != 0, components: Vec::new(),
        }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        for pkg in &mut pkgs {
            let mut stmt = self.0.prepare(
                "SELECT pi.item_id,i.name,i.unit,pi.qty_milli
                 FROM package_items pi JOIN items i ON i.id=pi.item_id
                 WHERE pi.package_id=?1 ORDER BY pi.item_id")?;
            pkg.components = stmt.query_map([pkg.id], |r| Ok(PackageComponent {
                item_id: r.get(0)?, item_name: r.get(1)?, unit: r.get(2)?,
                qty_milli: r.get(3)?, stock_milli: 0,
            }))?.collect::<std::result::Result<_, _>>()?;
            drop(stmt);
            for c in &mut pkg.components { c.stock_milli = self.stock_milli(c.item_id)?; }
        }
        Ok(pkgs)
    }
    pub fn set_package_active(&self, id: i64, active: bool) -> Result<()> {
        let n = self.0.execute(
            "UPDATE packages SET active=?1 WHERE id=?2", params![active as i64, id])?;
        if n == 0 { return invalid("paket tidak ditemukan"); }
        Ok(())
    }

    /* ---------------- pelanggan / supplier ---------------- */

    pub fn list_customers(&self) -> Result<Vec<Customer>> {
        let mut stmt = self.0.prepare(
            "SELECT c.id,c.name,c.whatsapp,c.bon_limit_rupiah,
                    COALESCE((SELECT SUM(remaining_rupiah) FROM receivables
                              WHERE customer_id=c.id AND status='open'),0),
                    (SELECT COUNT(*) FROM receivables
                     WHERE customer_id=c.id AND status='open'),
                    (SELECT MIN(due_date) FROM receivables
                     WHERE customer_id=c.id AND status='open' AND due_date IS NOT NULL)
             FROM customers c ORDER BY c.name")?;
        let rows = stmt.query_map([], |r| Ok(Customer {
            id: r.get(0)?, name: r.get(1)?, whatsapp: r.get(2)?,
            bon_limit_rupiah: r.get(3)?, outstanding_rupiah: r.get(4)?,
            open_count: r.get(5)?, nearest_due_date: r.get(6)?,
        }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
    pub fn save_customer(&self, id: Option<i64>, name: &str,
                         whatsapp: Option<&str>, bon_limit_rupiah: i64) -> Result<i64> {
        if name.trim().is_empty() { return invalid("nama pelanggan wajib diisi"); }
        if bon_limit_rupiah < 0 { return invalid("batas bon tidak boleh negatif"); }
        let dup: bool = self.0.query_row(
            "SELECT 1 FROM customers WHERE name=?1 COLLATE NOCASE AND id<>?2",
            params![name.trim(), id.unwrap_or(0)], |_| Ok(())).optional()?.is_some();
        if dup { return invalid("pelanggan dengan nama itu sudah ada"); }
        match id {
            Some(cid) => {
                let n = self.0.execute(
                    "UPDATE customers SET name=?1,whatsapp=?2,bon_limit_rupiah=?3 WHERE id=?4",
                    params![name.trim(), whatsapp, bon_limit_rupiah, cid])?;
                if n == 0 { return invalid("pelanggan tidak ditemukan"); }
                Ok(cid)
            }
            None => {
                self.0.execute(
                    "INSERT INTO customers(name,whatsapp,bon_limit_rupiah) VALUES(?1,?2,?3)",
                    params![name.trim(), whatsapp, bon_limit_rupiah])?;
                Ok(self.0.last_insert_rowid())
            }
        }
    }
    pub fn list_suppliers(&self) -> Result<Vec<Supplier>> {
        let mut stmt = self.0.prepare(
            "SELECT s.id,s.name,s.whatsapp,
                    COALESCE((SELECT SUM(remaining_rupiah) FROM payables
                              WHERE supplier_id=s.id AND status='open'),0),
                    (SELECT COUNT(*) FROM payables
                     WHERE supplier_id=s.id AND status='open')
             FROM suppliers s ORDER BY s.name")?;
        let rows = stmt.query_map([], |r| Ok(Supplier {
            id: r.get(0)?, name: r.get(1)?, whatsapp: r.get(2)?,
            outstanding_rupiah: r.get(3)?, open_count: r.get(4)?,
        }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
    pub fn save_supplier(&self, id: Option<i64>, name: &str,
                         whatsapp: Option<&str>) -> Result<i64> {
        if name.trim().is_empty() { return invalid("nama supplier wajib diisi"); }
        match id {
            Some(sid) => {
                let n = self.0.execute(
                    "UPDATE suppliers SET name=?1,whatsapp=?2 WHERE id=?3",
                    params![name.trim(), whatsapp, sid])?;
                if n == 0 { return invalid("supplier tidak ditemukan"); }
                Ok(sid)
            }
            None => {
                let existing = self.0.query_row(
                    "SELECT id FROM suppliers WHERE name=?1 COLLATE NOCASE",
                    [name.trim()], |r| r.get::<_, i64>(0)).optional()?;
                if let Some(sid) = existing { return Ok(sid); }
                self.0.execute(
                    "INSERT INTO suppliers(name,whatsapp) VALUES(?1,?2)",
                    params![name.trim(), whatsapp])?;
                Ok(self.0.last_insert_rowid())
            }
        }
    }
}


impl Db {
    /* ---------------- S5: checkout kasir ---------------- */

    /// Penjualan atomik dengan aturan harga di core (varian > grosir >
    /// dasar; paket mengurangi komponen; diskon baris+total terpisah).
    /// Pembayaran: tunai (+kembalian), QRIS manual, bon (piutang, saldo
    /// tidak berubah, batas bon ditegakkan), split harus exact.
    pub fn checkout(&self, input: &SaleInput) -> Result<SaleResult> {
        self.checkout_inner(input, None)
    }
    fn sale_result_of(&self, tx: i64) -> Result<SaleResult> {
        let d = self.get_transaction(tx)?;
        Ok(SaleResult {
            transaction_id: tx, subtotal_rupiah: d.subtotal_rupiah,
            discount_rupiah: d.discount_rupiah, total_rupiah: d.total_rupiah,
            cogs_rupiah: d.cogs_rupiah, change_rupiah: d.change_rupiah,
            payments: d.payments,
        })
    }
    fn checkout_inner(&self, input: &SaleInput, dp_order_id: Option<i64>)
        -> Result<SaleResult> {
        if let Some(k) = &input.idempotency_key {
            if let Some(tx) = self.tx_id_by_key(k)? {
                return self.sale_result_of(tx);
            }
        }
        if input.lines.is_empty() {
            return invalid("keranjang kosong, tidak ada yang dijual");
        }
        if input.discount_rupiah < 0 { return invalid("diskon total tidak boleh negatif"); }

        struct Priced {
            item_id: Option<i64>, package_id: Option<i64>, variant_id: Option<i64>,
            name: String, qty_milli: i64, unit_price: i64, discount: i64,
            note: Option<String>, components: Vec<(i64, i64)>,
        }
        let mut priced: Vec<Priced> = Vec::new();
        let mut needs: Vec<(i64, i64)> = Vec::new();
        let mut subtotal = 0i64;
        let mut line_discounts = 0i64;
        for l in &input.lines {
            if l.qty_milli <= 0 { return invalid("qty penjualan harus lebih dari nol"); }
            if l.discount_rupiah < 0 { return invalid("diskon baris tidak boleh negatif"); }
            let (name, unit_price, components) = match (l.item_id, l.package_id) {
                (Some(item_id), None) => {
                    let (name, _, _, base, _, active) = self.item_row(item_id)?
                        .ok_or_else(|| Error::Invalid("item penjualan tidak ditemukan".into()))?;
                    if !active { return invalid(&format!("item {name} nonaktif")); }
                    let price = if let Some(variant_id) = l.variant_id {
                        let (vitem, delta): (i64, i64) = self.0.query_row(
                            "SELECT item_id,price_delta_rupiah FROM menu_variants
                             WHERE id=?1", [variant_id],
                            |r| Ok((r.get(0)?, r.get(1)?))).optional()?
                            .ok_or_else(|| Error::Invalid("varian tidak ditemukan".into()))?;
                        if vitem != item_id {
                            return invalid("varian bukan milik item ini");
                        }
                        base + delta
                    } else {
                        let (wholesale, threshold): (i64, i64) = self.0.query_row(
                            "SELECT wholesale_price_rupiah,wholesale_min_qty_milli
                             FROM items WHERE id=?1", [item_id],
                            |r| Ok((r.get(0)?, r.get(1)?)))?;
                        if wholesale > 0 && l.qty_milli >= threshold {
                            wholesale
                        } else { base }
                    };
                    if price < 0 { return invalid("harga jual tidak boleh negatif"); }
                    needs.push((item_id, l.qty_milli));
                    (name, price, vec![(item_id, l.qty_milli)])
                }
                (None, Some(package_id)) => {
                    if l.variant_id.is_some() {
                        return invalid("paket tidak punya varian");
                    }
                    let pkg = self.list_packages(true)?.into_iter()
                        .find(|p| p.id == package_id)
                        .ok_or_else(|| Error::Invalid("paket tidak ditemukan".into()))?;
                    if !pkg.active { return invalid(&format!("paket {} nonaktif", pkg.name)); }
                    let mut comps = Vec::new();
                    for c in &pkg.components {
                        let num = c.qty_milli * l.qty_milli;
                        if num % 1000 != 0 {
                            return invalid("qty paket tidak sebanding komponennya");
                        }
                        comps.push((c.item_id, num / 1000));
                        needs.push((c.item_id, num / 1000));
                    }
                    (pkg.name, pkg.price_rupiah, comps)
                }
                _ => return invalid("setiap baris harus tepat satu item atau paket"),
            };
            let gross = l.qty_milli * unit_price / 1000;
            if l.discount_rupiah > gross {
                return invalid(&format!("diskon baris {name} melebihi harga baris"));
            }
            subtotal += gross;
            line_discounts += l.discount_rupiah;
            priced.push(Priced {
                item_id: l.item_id, package_id: l.package_id,
                variant_id: l.variant_id, name, qty_milli: l.qty_milli,
                unit_price, discount: l.discount_rupiah,
                note: l.note.clone(), components,
            });
        }
        if input.discount_rupiah > subtotal - line_discounts {
            return invalid("diskon total melebihi subtotal setelah diskon baris");
        }
        let total = subtotal - line_discounts - input.discount_rupiah;
        let discount_total = line_discounts + input.discount_rupiah;

        // Payments: split exact, methods known, DP only via settle_dp.
        let mut paid = 0i64;
        let mut bon_amount = 0i64;
        let mut dp_amount = 0i64;
        let mut tunai_amount = 0i64;
        for p in &input.payments {
            if p.amount_rupiah <= 0 {
                return invalid("nominal pembayaran harus lebih dari nol");
            }
            match p.method.as_str() {
                "tunai" => tunai_amount += p.amount_rupiah,
                "qris" => {}
                "bon" => bon_amount += p.amount_rupiah,
                "dp" => dp_amount += p.amount_rupiah,
                _ => return invalid("metode pembayaran tidak dikenal"),
            }
            paid += p.amount_rupiah;
        }
        if paid != total {
            return invalid(&format!(
                "jumlah pembayaran harus sama persis dengan total (total Rp{total}, dibayar Rp{paid})"));
        }
        let change = match input.cash_received_rupiah {
            Some(received) => {
                if received < tunai_amount {
                    return invalid("uang tunai diterima kurang dari porsi tunai");
                }
                received - tunai_amount
            }
            None => 0,
        };
        self.check_stock_available(&needs)?;

        self.atomic(|d| {
            // DP validation inside savepoint.
            let dp_paid = match dp_order_id {
                Some(dp_id) => {
                    let (status, paid_dp): (String, i64) = d.0.query_row(
                        "SELECT status,paid_rupiah FROM dp_orders WHERE id=?1", [dp_id],
                        |r| Ok((r.get(0)?, r.get(1)?))).optional()?
                        .ok_or_else(|| Error::Invalid("DP tidak ditemukan".into()))?;
                    if status != "open" {
                        return invalid("DP ini sudah dilunasi/dibatalkan");
                    }
                    if dp_amount != paid_dp {
                        return invalid(&format!(
                            "porsi DP harus sama dengan DP terbayar Rp{paid_dp}"));
                    }
                    paid_dp
                }
                None => {
                    if dp_amount > 0 {
                        return invalid("pembayaran DP hanya lewat pelunasan DP");
                    }
                    0
                }
            };
            let _ = dp_paid;
            // Customer + bon limit.
            let mut bon_limit_warning: Option<(i64, i64)> = None;
            let customer = d.resolve_customer(
                input.customer_id, input.customer_name.as_deref(),
                input.customer_whatsapp.as_deref())?;
            if bon_amount > 0 {
                let Some(cid) = customer else {
                    return invalid("bon wajib atas nama pelanggan");
                };
                let limit: i64 = d.0.query_row(
                    "SELECT bon_limit_rupiah FROM customers WHERE id=?1", [cid],
                    |r| r.get(0))?;
                if limit > 0 {
                    let outstanding: i64 = d.0.query_row(
                        "SELECT COALESCE(SUM(remaining_rupiah),0) FROM receivables
                         WHERE customer_id=?1 AND status='open'", [cid], |r| r.get(0))?;
                    let override_ok = input.bon_override_reason.as_deref()
                        .map(str::trim).is_some_and(|r| !r.is_empty());
                    // Mode batas bon (S11): 'blokir' menolak tanpa alasan
                    // override; 'peringatan' mengizinkan dan mencatat
                    // audit bon_limit_warning sesudah transaksi dibuat.
                    let warn_mode = d.bon_limit_mode()
                        .map(|m| m == "peringatan").unwrap_or(false);
                    if outstanding + bon_amount > limit && !override_ok
                        && !warn_mode {
                        return invalid(&format!(
                            "bon melewati batas pelanggan (batas Rp{limit}, bon berjalan Rp{outstanding}, bon baru Rp{bon_amount}); isi alasan override untuk melanjutkan"));
                    }
                    if outstanding + bon_amount > limit && warn_mode
                        && !override_ok {
                        bon_limit_warning = Some((limit, outstanding));
                    }
                }
            }
            d.check_stock_available(&needs)?;
            let tx = d.new_tx("penjualan", total, 0, input.idempotency_key.as_deref())?;
            d.0.execute(
                "UPDATE transactions SET subtotal_rupiah=?1, discount_rupiah=?2,
                        customer_id=?3, note=?4, cash_received_rupiah=?5,
                        change_rupiah=?6, bon_override_reason=?7 WHERE id=?8",
                params![subtotal, discount_total, customer, input.note,
                        input.cash_received_rupiah.unwrap_or(tunai_amount), change,
                        input.bon_override_reason, tx])?;
            let mut cogs = 0i64;
            for line in &priced {
                let mut line_cogs = 0i64;
                for (item_id, qty) in &line.components {
                    line_cogs += d.consume_stock(tx, *item_id, *qty, "penjualan")?;
                }
                cogs += line_cogs;
                if let Some(item_id) = line.item_id {
                    d.0.execute(
                        "INSERT INTO transaction_lines
                           (transaction_id,item_id,qty_milli,unit_price_rupiah,
                            discount_rupiah,cogs_rupiah,variant_id,line_name,note)
                         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                        params![tx, item_id, line.qty_milli, line.unit_price,
                                line.discount, line_cogs, line.variant_id,
                                line.name, line.note])?;
                } else if let Some(package_id) = line.package_id {
                    d.0.execute(
                        "INSERT INTO sale_package_lines
                           (transaction_id,package_id,package_name,qty_milli,
                            unit_price_rupiah,discount_rupiah,cogs_rupiah,note)
                         VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                        params![tx, package_id, line.name, line.qty_milli,
                                line.unit_price, line.discount, line_cogs, line.note])?;
                }
            }
            d.0.execute("UPDATE transactions SET cogs_rupiah=?1 WHERE id=?2",
                        params![cogs, tx])?;
            for p in &input.payments {
                d.0.execute(
                    "INSERT INTO payments(transaction_id,method,amount_rupiah)
                     VALUES(?1,?2,?3)", params![tx, p.method, p.amount_rupiah])?;
                match p.method.as_str() {
                    "tunai" => d.cash_wallet(p.amount_rupiah, tx, "penjualan", "laci")?,
                    "qris" => d.cash_wallet(p.amount_rupiah, tx, "penjualan", "qris")?,
                    "bon" => {
                        d.0.execute(
                            "INSERT INTO receivables
                               (customer_id,transaction_id,amount_rupiah,remaining_rupiah,due_date)
                             VALUES(?1,?2,?3,?3,?4)",
                            params![customer, tx, p.amount_rupiah, input.bon_due_date])?;
                    }
                    "dp" => {} // uang sudah masuk saat DP dicatat
                    _ => unreachable!(),
                }
            }
            if let Some(dp_id) = dp_order_id {
                d.0.execute(
                    "UPDATE dp_orders SET status='settled', remaining_rupiah=0,
                            sale_transaction_id=?1 WHERE id=?2",
                    params![tx, dp_id])?;
            }
            if let Some((limit, outstanding)) = bon_limit_warning {
                d.0.execute(
                    "INSERT INTO audit_log(action,detail)
                     VALUES('bon_limit_warning',?1)",
                    [format!("tx {tx}: bon Rp{bon_amount} melewati batas Rp{limit} (berjalan Rp{outstanding}), mode peringatan")])?;
            }
            if bon_amount > 0 {
                if let Some(reason) = &input.bon_override_reason {
                    if !reason.trim().is_empty() {
                        d.0.execute(
                            "INSERT INTO audit_log(action,detail) VALUES('bon_override',?1)",
                            [format!("tx {tx}: {reason}")])?;
                    }
                }
            }
            Ok(SaleResult {
                transaction_id: tx, subtotal_rupiah: subtotal,
                discount_rupiah: discount_total, total_rupiah: total,
                cogs_rupiah: cogs, change_rupiah: change,
                payments: input.payments.clone(),
            })
        })
    }

    /* ---------------- S5: tahan pesanan + draf keranjang ---------------- */

    pub fn hold_order(&self, name: &str, payload_json: &str, total_rupiah: i64,
                      key: Option<&str>) -> Result<i64> {
        if name.trim().is_empty() { return invalid("pesanan tertahan wajib bernama/nomor"); }
        if payload_json.trim().is_empty() { return invalid("isi pesanan tertahan kosong"); }
        if let Some(k) = key {
            if let Some(id) = self.0.query_row(
                "SELECT id FROM held_orders WHERE idempotency_key=?1", [k],
                |r| r.get::<_, i64>(0)).optional()? {
                return Ok(id);
            }
        }
        self.0.execute(
            "INSERT INTO held_orders(name,payload_json,total_rupiah,idempotency_key)
             VALUES(?1,?2,?3,?4)",
            params![name.trim(), payload_json, total_rupiah, key])?;
        Ok(self.0.last_insert_rowid())
    }
    pub fn update_held_order(&self, id: i64, name: &str, payload_json: &str,
                             total_rupiah: i64) -> Result<()> {
        if name.trim().is_empty() { return invalid("pesanan tertahan wajib bernama/nomor"); }
        if payload_json.trim().is_empty() { return invalid("isi pesanan tertahan kosong"); }
        let n = self.0.execute(
            "UPDATE held_orders SET name=?1,payload_json=?2,total_rupiah=?3,
                    updated_at=datetime('now') WHERE id=?4",
            params![name.trim(), payload_json, total_rupiah, id])?;
        if n == 0 { return invalid("pesanan tertahan tidak ditemukan"); }
        Ok(())
    }
    pub fn list_held_orders(&self) -> Result<Vec<HeldOrder>> {
        let mut stmt = self.0.prepare(
            "SELECT id,name,payload_json,total_rupiah,created_at,updated_at
             FROM held_orders ORDER BY id DESC")?;
        let rows = stmt.query_map([], |r| Ok(HeldOrder {
            id: r.get(0)?, name: r.get(1)?, payload_json: r.get(2)?,
            total_rupiah: r.get(3)?, created_at: r.get(4)?, updated_at: r.get(5)?,
        }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
    pub fn get_held_order(&self, id: i64) -> Result<HeldOrder> {
        self.0.query_row(
            "SELECT id,name,payload_json,total_rupiah,created_at,updated_at
             FROM held_orders WHERE id=?1", [id], |r| Ok(HeldOrder {
                id: r.get(0)?, name: r.get(1)?, payload_json: r.get(2)?,
                total_rupiah: r.get(3)?, created_at: r.get(4)?, updated_at: r.get(5)?,
            })).optional()?
            .ok_or_else(|| Error::Invalid("pesanan tertahan tidak ditemukan".into()))
    }
    pub fn delete_held_order(&self, id: i64) -> Result<()> {
        let n = self.0.execute("DELETE FROM held_orders WHERE id=?1", [id])?;
        if n == 0 { return invalid("pesanan tertahan tidak ditemukan"); }
        Ok(())
    }
    /// Draf keranjang aktif (autosave): satu baris, pulih setelah crash.
    pub fn save_cart_draft(&self, payload_json: &str) -> Result<()> {
        if payload_json.trim().is_empty() { return invalid("draf keranjang kosong"); }
        self.0.execute(
            "INSERT INTO cart_draft(id,payload_json) VALUES(1,?1)
             ON CONFLICT(id) DO UPDATE SET payload_json=?1,
               updated_at=datetime('now')", [payload_json])?;
        Ok(())
    }
    pub fn get_cart_draft(&self) -> Result<Option<String>> {
        Ok(self.0.query_row(
            "SELECT payload_json FROM cart_draft WHERE id=1", [], |r| r.get(0))
            .optional()?)
    }
    pub fn clear_cart_draft(&self) -> Result<()> {
        self.0.execute("DELETE FROM cart_draft WHERE id=1", [])?;
        Ok(())
    }

    /* ---------------- S5: DP + pelunasan ---------------- */

    pub fn create_dp(&self, input: &CreateDpInput) -> Result<DpOrder> {
        if let Some(k) = &input.idempotency_key {
            if let Some(tx) = self.tx_id_by_key(k)? {
                let id: i64 = self.0.query_row(
                    "SELECT id FROM dp_orders WHERE transaction_id=?1", [tx], |r| r.get(0))?;
                return self.get_dp(id);
            }
        }
        if input.total_rupiah <= 0 { return invalid("total pesanan DP harus lebih dari nol"); }
        if input.dp_rupiah <= 0 || input.dp_rupiah >= input.total_rupiah {
            return invalid("DP harus lebih dari nol dan kurang dari total pesanan");
        }
        let wallet = wallet_for_method(&input.method)
            .ok_or_else(|| Error::Invalid("metode DP harus tunai atau QRIS".into()))?;
        self.atomic(|d| {
            let customer = d.resolve_customer(
                input.customer_id, input.customer_name.as_deref(),
                input.customer_whatsapp.as_deref())?;
            if customer.is_none() { return invalid("DP wajib atas nama pelanggan"); }
            let tx = d.new_tx("dp", input.dp_rupiah, 0,
                              input.idempotency_key.as_deref())?;
            d.0.execute(
                "UPDATE transactions SET customer_id=?1, note=?2 WHERE id=?3",
                params![customer, input.order_name, tx])?;
            d.0.execute(
                "INSERT INTO payments(transaction_id,method,amount_rupiah)
                 VALUES(?1,?2,?3)", params![tx, input.method, input.dp_rupiah])?;
            d.cash_wallet(input.dp_rupiah, tx, "dp", wallet)?;
            let customer_name = d.0.query_row(
                "SELECT name FROM customers WHERE id=?1", [customer],
                |r| r.get::<_, String>(0)).optional()?;
            d.0.execute(
                "INSERT INTO dp_orders
                   (transaction_id,customer_id,customer_name,order_name,total_rupiah,
                    paid_rupiah,remaining_rupiah,due_date)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                params![tx, customer, customer_name, input.order_name,
                        input.total_rupiah, input.dp_rupiah,
                        input.total_rupiah - input.dp_rupiah, input.due_date])?;
            d.get_dp(d.0.last_insert_rowid())
        })
    }
    pub fn get_dp(&self, id: i64) -> Result<DpOrder> {
        self.0.query_row(
            "SELECT id,transaction_id,customer_id,customer_name,order_name,
                    total_rupiah,paid_rupiah,remaining_rupiah,status,
                    sale_transaction_id,due_date,created_at
             FROM dp_orders WHERE id=?1", [id], |r| Ok(DpOrder {
                id: r.get(0)?, transaction_id: r.get(1)?, customer_id: r.get(2)?,
                customer_name: r.get(3)?, order_name: r.get(4)?,
                total_rupiah: r.get(5)?, paid_rupiah: r.get(6)?,
                remaining_rupiah: r.get(7)?, status: r.get(8)?,
                sale_transaction_id: r.get(9)?, due_date: r.get(10)?,
                created_at: r.get(11)?,
            })).optional()?
            .ok_or_else(|| Error::Invalid("DP tidak ditemukan".into()))
    }
    pub fn list_dps(&self, include_settled: bool) -> Result<Vec<DpOrder>> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT id FROM dp_orders WHERE {} ORDER BY id DESC",
            if include_settled { "1=1" } else { "status='open'" }))?;
        let ids: Vec<i64> = stmt.query_map([], |r| r.get(0))?
            .collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        ids.into_iter().map(|id| self.get_dp(id)).collect()
    }
    /// Bayar sisa DP sebagian/penuh tanpa penjualan (uang masuk kas).
    /// Anti-dobel: nominal melebihi sisa ditolak + idempotency key.
    pub fn pay_dp(&self, dp_id: i64, amount: i64, method: &str,
                  key: Option<&str>) -> Result<DpOrder> {
        if let Some(k) = key {
            if self.tx_id_by_key(k)?.is_some() { return self.get_dp(dp_id); }
        }
        if amount <= 0 { return invalid("nominal pelunasan DP harus lebih dari nol"); }
        let wallet = wallet_for_method(method)
            .ok_or_else(|| Error::Invalid("metode pelunasan harus tunai atau QRIS".into()))?;
        self.atomic(|d| {
            let dp = d.get_dp(dp_id)?;
            if dp.status != "open" {
                return invalid("DP ini sudah dilunasi/dibatalkan");
            }
            if amount > dp.remaining_rupiah {
                return invalid(&format!(
                    "pelunasan melebihi sisa DP Rp{}", dp.remaining_rupiah));
            }
            let tx = d.new_tx("pelunasan", amount, 0, key)?;
            d.0.execute(
                "UPDATE transactions SET ref_transaction_id=?1, customer_id=?2,
                        note='Pelunasan DP' WHERE id=?3",
                params![dp.transaction_id, dp.customer_id, tx])?;
            d.0.execute(
                "INSERT INTO payments(transaction_id,method,amount_rupiah)
                 VALUES(?1,?2,?3)", params![tx, method, amount])?;
            d.cash_wallet(amount, tx, "pelunasan dp", wallet)?;
            d.0.execute(
                "UPDATE dp_orders SET paid_rupiah=paid_rupiah+?1,
                        remaining_rupiah=remaining_rupiah-?1 WHERE id=?2",
                params![amount, dp_id])?;
            d.get_dp(dp_id)
        })
    }
    /// Pelunasan DP jadi penjualan: payments wajib memuat porsi
    /// {method:'dp', amount: paid_rupiah} + sisa exact. Anti-dobel status.
    pub fn settle_dp(&self, dp_id: i64, input: &SaleInput) -> Result<SaleResult> {
        // Idempotent replay first (same key returns the settled sale).
        if let Some(k) = &input.idempotency_key {
            if let Some(tx) = self.tx_id_by_key(k)? {
                return self.sale_result_of(tx);
            }
        }
        let dp = self.get_dp(dp_id)?;
        if dp.status != "open" {
            return invalid("DP ini sudah dilunasi/dibatalkan");
        }
        let mut input = input.clone();
        if input.customer_id.is_none() && input.customer_name.is_none() {
            input.customer_id = dp.customer_id;
        }
        self.checkout_inner(&input, Some(dp_id))
    }

    /* ---------------- S5: retur/refund ---------------- */

    /// Retur beralasan terhadap penjualan: stok kembali (komponen paket
    /// ikut; baris rusak tidak kembali dan HPP-nya hangus), refund kas
    /// keluar (bon belum dibayar mengurangi piutang dulu). Retur
    /// sebagian boleh berulang; kumulatif qty per item/paket tidak
    /// boleh melebihi qty asal dan kumulatif refund tidak melebihi
    /// total penjualan (anti-dobel S11) + idempotency key.
    pub fn retur_sale(&self, sale_tx: i64, lines: &[ReturLineInput],
                      reason: &str, refund_method: &str,
                      key: Option<&str>) -> Result<ReturResult> {
        if reason.trim().is_empty() { return invalid("retur wajib beralasan"); }
        if lines.is_empty() { return invalid("retur harus punya minimal satu baris"); }
        let wallet = wallet_for_method(refund_method)
            .ok_or_else(|| Error::Invalid("metode refund harus tunai atau QRIS".into()))?;
        if let Some(k) = key {
            if let Some(tx) = self.tx_id_by_key(k)? {
                let d = self.get_transaction(tx)?;
                return Ok(ReturResult {
                    transaction_id: tx, refund_rupiah: d.total_rupiah,
                    cogs_rupiah: d.cogs_rupiah,
                });
            }
        }
        let sale = self.get_transaction(sale_tx)?;
        if sale.kind != "penjualan" || sale.status != "posted" {
            return invalid("retur hanya untuk penjualan yang masih berlaku");
        }
        // Retur sebelumnya (posted) untuk batas kumulatif.
        let (already_items, already_pkgs, already_refunded) = {
            let mut items: std::collections::HashMap<i64, i64> = Default::default();
            let mut pkgs: std::collections::HashMap<i64, i64> = Default::default();
            let mut stmt = self.0.prepare(
                "SELECT rl.item_id, rl.package_id, rl.qty_milli
                 FROM retur_lines rl
                 JOIN transactions t ON t.id=rl.transaction_id
                 WHERE t.kind='retur' AND t.status='posted'
                   AND t.ref_transaction_id=?1")?;
            let rows = stmt.query_map([sale_tx], |r| Ok((
                r.get::<_, Option<i64>>(0)?, r.get::<_, Option<i64>>(1)?,
                r.get::<_, i64>(2)?)))?
                .collect::<std::result::Result<Vec<_>, _>>()?;
            drop(stmt);
            for (item, pkg, qty) in rows {
                if let Some(pkg) = pkg { *pkgs.entry(pkg).or_default() += qty; }
                else if let Some(item) = item { *items.entry(item).or_default() += qty; }
            }
            let refunded: i64 = self.0.query_row(
                "SELECT COALESCE(SUM(total_rupiah),0) FROM transactions
                 WHERE kind='retur' AND status='posted' AND ref_transaction_id=?1",
                [sale_tx], |r| r.get(0))?;
            (items, pkgs, refunded)
        };

        // Sold quantities + net line values from the original sale.
        struct Sold { qty: i64, net: i64, components: Vec<(i64, i64)> }
        let mut sold_items: std::collections::HashMap<i64, Sold> = Default::default();
        let mut sold_pkgs: std::collections::HashMap<i64, Sold> = Default::default();
        let mut sold_net_total = 0i64;
        for l in &sale.lines {
            let net = l.qty_milli * l.unit_price_rupiah / 1000 - l.discount_rupiah;
            sold_net_total += net;
            if let Some(pkg_id) = l.package_id {
                let pkg = self.list_packages(true)?.into_iter()
                    .find(|p| p.id == pkg_id)
                    .ok_or_else(|| Error::Invalid("paket penjualan tidak ditemukan".into()))?;
                let comps = pkg.components.iter()
                    .map(|c| (c.item_id, c.qty_milli)).collect();
                let e = sold_pkgs.entry(pkg_id)
                    .or_insert(Sold { qty: 0, net: 0, components: comps });
                e.qty += l.qty_milli; e.net += net;
            } else {
                let e = sold_items.entry(l.item_id)
                    .or_insert(Sold { qty: 0, net: 0, components: vec![(l.item_id, 1000)] });
                e.qty += l.qty_milli; e.net += net;
            }
        }
        // Validate retur lines + compute refund proportionally.
        let mut refund_net = 0i64;
        let mut restore: Vec<(i64, i64)> = Vec::new(); // (item, qty kembali)
        let mut damaged_restore: Vec<(i64, i64)> = Vec::new(); // (item, qty rusak)
        let mut all_returned = true;
        {
            // (total qty, qty yang kembali ke stok)
            let mut want_items: std::collections::HashMap<i64, (i64, i64)> = Default::default();
            let mut want_pkgs: std::collections::HashMap<i64, (i64, i64)> = Default::default();
            for l in lines {
                if l.qty_milli <= 0 { return invalid("qty retur harus lebih dari nol"); }
                let back = if l.damaged { 0 } else { l.qty_milli };
                match (l.item_id, l.package_id) {
                    (Some(i), None) => {
                        let e = want_items.entry(i).or_default();
                        e.0 += l.qty_milli; e.1 += back;
                    }
                    (None, Some(p)) => {
                        let e = want_pkgs.entry(p).or_default();
                        e.0 += l.qty_milli; e.1 += back;
                    }
                    _ => return invalid("setiap baris retur tepat satu item atau paket"),
                }
            }
            for (item, (qty, back)) in &want_items {
                let sold = sold_items.get(item)
                    .ok_or_else(|| Error::Invalid("item ini tidak ada di penjualan".into()))?;
                if already_items.get(item).copied().unwrap_or(0) + qty > sold.qty {
                    return invalid("qty retur kumulatif melebihi qty terjual");
                }
                refund_net += sold.net * qty / sold.qty;
                if *back > 0 { restore.push((*item, *back)); }
                if qty > back { damaged_restore.push((*item, qty - back)); }
            }
            for (pkg, (qty, back)) in &want_pkgs {
                let sold = sold_pkgs.get(pkg)
                    .ok_or_else(|| Error::Invalid("paket ini tidak ada di penjualan".into()))?;
                if already_pkgs.get(pkg).copied().unwrap_or(0) + qty > sold.qty {
                    return invalid("qty retur kumulatif melebihi qty terjual");
                }
                refund_net += sold.net * qty / sold.qty;
                for (item, per_pkg) in &sold.components {
                    let num = per_pkg * back;
                    let dnum = per_pkg * (qty - back);
                    if num % 1000 != 0 || dnum % 1000 != 0 {
                        return invalid("qty retur paket tidak sebanding komponennya");
                    }
                    if num > 0 { restore.push((*item, num / 1000)); }
                    if dnum > 0 { damaged_restore.push((*item, dnum / 1000)); }
                }
            }
            for (item, sold) in &sold_items {
                let done = already_items.get(item).copied().unwrap_or(0)
                    + want_items.get(item).map(|w| w.0).unwrap_or(0);
                if done != sold.qty { all_returned = false; }
            }
            for (pkg, sold) in &sold_pkgs {
                let done = already_pkgs.get(pkg).copied().unwrap_or(0)
                    + want_pkgs.get(pkg).map(|w| w.0).unwrap_or(0);
                if done != sold.qty { all_returned = false; }
            }
        }
        // Total discount was already excluded from `total`; allocate it
        // proportionally unless everything comes back (then refund exact).
        // tx.discount_rupiah = diskon baris + diskon total. Diskon baris
        // sudah di dalam sold.net; yang dialokasikan proporsional hanya
        // porsi diskon total = discount - (subtotal - sold_net_total).
        let total_discount = (sale.discount_rupiah
            - (sale.subtotal_rupiah - sold_net_total)).max(0);
        let refund = if all_returned {
            // Retur terakhir yang menggenapkan: sisa persis total asal.
            sale.total_rupiah - already_refunded
        } else if sold_net_total > 0 {
            refund_net - total_discount * refund_net / sold_net_total
        } else { refund_net };
        let refund = refund.max(0)
            .min((sale.total_rupiah - already_refunded).max(0));

        self.atomic(|d| {
            let tx = d.new_tx("retur", refund, 0, key)?;
            d.0.execute(
                "UPDATE transactions SET ref_transaction_id=?1, note=?2,
                        customer_id=?3 WHERE id=?4",
                params![sale_tx, reason.trim(), sale.customer_id, tx])?;
            for l in lines {
                d.0.execute(
                    "INSERT INTO retur_lines(transaction_id,item_id,package_id,qty_milli,damaged)
                     VALUES(?1,?2,?3,?4,?5)",
                    params![tx, l.item_id, l.package_id, l.qty_milli,
                            l.damaged as i64])?;
            }
            let mut cogs = 0i64;
            // Aggregate restore per item.
            let mut agg: std::collections::HashMap<i64, i64> = Default::default();
            for (item, qty) in &restore { *agg.entry(*item).or_default() += qty; }
            for (item, qty) in agg {
                let line_cogs = d.restore_stock(tx, sale_tx, item, qty)?;
                cogs += line_cogs;
                let avg = d.item_row(item)?.map(|r| r.4).unwrap_or(0);
                d.0.execute(
                    "INSERT INTO transaction_lines
                       (transaction_id,item_id,qty_milli,unit_price_rupiah,cogs_rupiah)
                     VALUES(?1,?2,?3,?4,?5)",
                    params![tx, item, qty, avg, line_cogs])?;
            }
            // Baris rusak tampil di detail, tanpa stok kembali/HPP balik.
            let mut dagg: std::collections::HashMap<i64, i64> = Default::default();
            for (item, qty) in &damaged_restore { *dagg.entry(*item).or_default() += qty; }
            for (item, qty) in dagg {
                let avg = d.item_row(item)?.map(|r| r.4).unwrap_or(0);
                d.0.execute(
                    "INSERT INTO transaction_lines
                       (transaction_id,item_id,qty_milli,unit_price_rupiah,cogs_rupiah,note)
                     VALUES(?1,?2,?3,?4,0,'rusak — tidak kembali ke stok')",
                    params![tx, item, qty, avg])?;
            }
            d.0.execute("UPDATE transactions SET cogs_rupiah=?1 WHERE id=?2",
                        params![cogs, tx])?;
            // Unpaid bon absorbs the refund first; rest is cash out.
            let mut cash_refund = refund;
            let recv: Option<(i64, i64)> = d.0.query_row(
                "SELECT id,remaining_rupiah FROM receivables
                 WHERE transaction_id=?1 AND status='open'", [sale_tx],
                |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
            if let Some((recv_id, remaining)) = recv {
                let absorbed = remaining.min(refund);
                if absorbed > 0 {
                    let left = remaining - absorbed;
                    d.0.execute(
                        "UPDATE receivables SET remaining_rupiah=?1, status=?2 WHERE id=?3",
                        params![left, if left == 0 { "paid" } else { "open" }, recv_id])?;
                    d.0.execute(
                        "INSERT INTO payments(transaction_id,method,amount_rupiah)
                         VALUES(?1,'bon',?2)", params![tx, absorbed])?;
                    cash_refund -= absorbed;
                }
            }
            if cash_refund > 0 {
                d.0.execute(
                    "INSERT INTO payments(transaction_id,method,amount_rupiah)
                     VALUES(?1,?2,?3)", params![tx, refund_method, cash_refund])?;
                d.cash_wallet(-cash_refund, tx, "retur", wallet)?;
            }
            Ok(ReturResult { transaction_id: tx, refund_rupiah: refund, cogs_rupiah: cogs })
        })
    }

    /* ---------------- S6: kas ---------------- */

    /// Catat biaya operasional (gas/listrik di sini) / pendapatan lain /
    /// prive / modal. Prive+modal mengubah saldo, tidak mengubah laba.
    pub fn record_cash(&self, kind: &str, amount: i64,
                       category_name: Option<&str>, note: Option<&str>,
                       key: Option<&str>) -> Result<i64> {
        if amount <= 0 { return invalid("nominal harus lebih dari nol"); }
        let delta = match kind {
            "biaya" | "prive" => -amount,
            "pendapatan" | "modal" => amount,
            _ => return invalid("jenis kas tidak dikenal"),
        };
        if let Some(k) = key {
            if let Some(id) = self.tx_id_by_key(k)? { return Ok(id); }
        }
        self.atomic(|d| {
            let category = match category_name.map(str::trim) {
                Some(name) if !name.is_empty() && matches!(kind, "biaya" | "pendapatan") =>
                    Some(d.upsert_category(name)?),
                _ => None,
            };
            let tx = d.new_tx(kind, amount, 0, key)?;
            d.0.execute(
                "UPDATE transactions SET category_id=?1, note=?2 WHERE id=?3",
                params![category, note, tx])?;
            d.cash(delta, tx, kind)?;
            Ok(tx)
        })
    }
    pub fn list_categories(&self) -> Result<Vec<CashCategory>> {
        let mut stmt = self.0.prepare(
            "SELECT id,name FROM expense_categories ORDER BY name")?;
        let rows = stmt.query_map([], |r| Ok(CashCategory {
            id: r.get(0)?, name: r.get(1)?,
        }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
    pub fn add_category(&self, name: &str) -> Result<i64> {
        self.upsert_category(name)
    }
    /// Riwayat kas dari ledger (saldo selalu hasil ledger), terbaru dulu.
    pub fn cash_ledger_list(&self, limit: i64) -> Result<Vec<CashEntry>> {
        let mut stmt = self.0.prepare(
            "SELECT cl.id,cl.delta_rupiah,cl.wallet,cl.reason,cl.transaction_id,
                    t.kind,t.note,ec.name,cl.created_at
             FROM cash_ledger cl
             LEFT JOIN transactions t ON t.id=cl.transaction_id
             LEFT JOIN expense_categories ec ON ec.id=t.category_id
             ORDER BY cl.id ASC")?;
        let mut balance = 0i64;
        let mut out: Vec<CashEntry> = stmt.query_map([], |r| Ok(CashEntry {
            id: r.get(0)?, delta_rupiah: r.get(1)?, wallet: r.get(2)?,
            reason: r.get(3)?, transaction_id: r.get(4)?, kind: r.get(5)?,
            note: r.get(6)?, category_name: r.get(7)?, created_at: r.get(8)?,
            balance_rupiah: 0,
        }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        for e in &mut out { balance += e.delta_rupiah; e.balance_rupiah = balance; }
        out.reverse();
        out.truncate(limit.max(0) as usize);
        Ok(out)
    }
    /// Tutup kas: expected = saldo tunai laci menurut ledger vs fisik.
    /// Selisih tercatat beralasan (wajib catatan bila selisih), riwayat
    /// tersimpan, anti-dobel tanggal yang sama + idempotency key.
    /// Selisih TIDAK mengubah saldo ledger (dicatat, bukan dipaksa nol).
    pub fn close_cash_full(&self, date: &str, physical: i64, note: &str,
                           key: Option<&str>) -> Result<CashClosing> {
        if date.len() != 10 || !date.chars().enumerate().all(|(i, c)|
            if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() }) {
            return invalid("tanggal tutup kas harus YYYY-MM-DD");
        }
        if physical < 0 { return invalid("uang fisik tidak boleh negatif"); }
        if let Some(k) = key {
            if let Some(id) = self.0.query_row(
                "SELECT id FROM cash_closings WHERE idempotency_key=?1", [k],
                |r| r.get::<_, i64>(0)).optional()? {
                return self.get_closing(id);
            }
        }
        let dup: bool = self.0.query_row(
            "SELECT 1 FROM cash_closings WHERE closing_date=?1", [date], |_| Ok(()))
            .optional()?.is_some();
        if dup {
            return invalid("kas tanggal ini sudah ditutup; tutup kas tidak bisa dobel di hari yang sama");
        }
        let expected = self.wallet_saldo("laci")?;
        let variance = physical - expected;
        if variance != 0 && note.trim().is_empty() {
            return invalid("selisih tutup kas wajib dicatat alasannya");
        }
        self.0.execute(
            "INSERT INTO cash_closings
               (closing_date,expected_rupiah,physical_rupiah,variance_rupiah,note,idempotency_key)
             VALUES(?1,?2,?3,?4,?5,?6)",
            params![date, expected, physical, variance,
                    if note.trim().is_empty() { None } else { Some(note.trim()) }, key])?;
        self.get_closing(self.0.last_insert_rowid())
    }
    fn get_closing(&self, id: i64) -> Result<CashClosing> {
        self.0.query_row(
            "SELECT id,closing_date,expected_rupiah,physical_rupiah,
                    variance_rupiah,note,created_at
             FROM cash_closings WHERE id=?1", [id], |r| Ok(CashClosing {
                id: r.get(0)?, closing_date: r.get(1)?, expected_rupiah: r.get(2)?,
                physical_rupiah: r.get(3)?, variance_rupiah: r.get(4)?,
                note: r.get(5)?, created_at: r.get(6)?,
            })).optional()?
            .ok_or_else(|| Error::Invalid("tutup kas tidak ditemukan".into()))
    }
    pub fn list_cash_closings(&self) -> Result<Vec<CashClosing>> {
        let mut stmt = self.0.prepare(
            "SELECT id FROM cash_closings ORDER BY closing_date DESC, id DESC")?;
        let ids: Vec<i64> = stmt.query_map([], |r| r.get(0))?
            .collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        ids.into_iter().map(|id| self.get_closing(id)).collect()
    }

    /* ---------------- S6: piutang / hutang ---------------- */

    pub fn list_receivables(&self, include_paid: bool) -> Result<Vec<Receivable>> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT r.id,r.customer_id,c.name,r.transaction_id,r.amount_rupiah,
                    r.remaining_rupiah,r.due_date,r.status,
                    COALESCE(t.created_at,'')
             FROM receivables r
             LEFT JOIN customers c ON c.id=r.customer_id
             LEFT JOIN transactions t ON t.id=r.transaction_id
             WHERE {} ORDER BY r.id ASC",
            if include_paid { "r.status <> 'voided'" } else { "r.status='open'" }))?;
        let rows = stmt.query_map([], |r| Ok(Receivable {
            id: r.get(0)?, customer_id: r.get(1)?, customer_name: r.get(2)?,
            transaction_id: r.get(3)?, amount_rupiah: r.get(4)?,
            remaining_rupiah: r.get(5)?, due_date: r.get(6)?,
            status: r.get(7)?, created_at: r.get(8)?,
        }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
    pub fn list_payables(&self, include_paid: bool) -> Result<Vec<Payable>> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT p.id,p.supplier_id,s.name,p.transaction_id,p.amount_rupiah,
                    p.remaining_rupiah,p.due_date,p.status,
                    COALESCE(t.created_at,'')
             FROM payables p
             LEFT JOIN suppliers s ON s.id=p.supplier_id
             LEFT JOIN transactions t ON t.id=p.transaction_id
             WHERE {} ORDER BY p.id ASC",
            if include_paid { "p.status <> 'voided'" } else { "p.status='open'" }))?;
        let rows = stmt.query_map([], |r| Ok(Payable {
            id: r.get(0)?, supplier_id: r.get(1)?, supplier_name: r.get(2)?,
            transaction_id: r.get(3)?, amount_rupiah: r.get(4)?,
            remaining_rupiah: r.get(5)?, due_date: r.get(6)?,
            status: r.get(7)?, created_at: r.get(8)?,
        }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
    fn pay_allocations(&self, is_receivable: bool, owner_id: Option<i64>,
                       single_id: Option<i64>, amount: i64, method: &str,
                       key: Option<&str>) -> Result<PaymentResult> {
        if amount <= 0 { return invalid("nominal pembayaran harus lebih dari nol"); }
        let wallet = wallet_for_method(method)
            .ok_or_else(|| Error::Invalid("metode pembayaran harus tunai atau QRIS".into()))?;
        if let Some(k) = key {
            if let Some(tx) = self.tx_id_by_key(k)? {
                let table = if is_receivable { "receivable_payments" } else { "payable_payments" };
                let idcol = if is_receivable { "receivable_id" } else { "payable_id" };
                let mut stmt = self.0.prepare(&format!(
                    "SELECT {idcol},amount_rupiah FROM {table} WHERE transaction_id=?1"))?;
                let allocations: Vec<PayAllocation> = stmt.query_map([tx], |r| Ok(PayAllocation {
                    id: r.get(0)?, amount_rupiah: r.get(1)?,
                }))?.collect::<std::result::Result<_, _>>()?;
                return Ok(PaymentResult {
                    transaction_id: tx,
                    total_rupiah: allocations.iter().map(|a| a.amount_rupiah).sum(),
                    allocations,
                });
            }
        }
        self.atomic(|d| {
            // Open rows oldest first (alokasi tertua).
            let (table, owner_col) = if is_receivable {
                ("receivables", "customer_id")
            } else { ("payables", "supplier_id") };
            let rows: Vec<(i64, i64, Option<i64>)> = {
                let sql = match (single_id, owner_id) {
                    (Some(_), _) => format!(
                        "SELECT id,remaining_rupiah,{owner_col} FROM {table}
                         WHERE id=?1 AND status='open'"),
                    (None, Some(_)) => format!(
                        "SELECT id,remaining_rupiah,{owner_col} FROM {table}
                         WHERE {owner_col}=?1 AND status='open' ORDER BY id ASC"),
                    _ => return invalid("target pembayaran tidak jelas"),
                };
                let arg = single_id.or(owner_id).unwrap();
                let mut stmt = d.0.prepare(&sql)?;
                let rows = stmt.query_map([arg], |r| Ok((
                    r.get::<_, i64>(0)?, r.get::<_, i64>(1)?,
                    r.get::<_, Option<i64>>(2)?)))?
                    .collect::<std::result::Result<_, _>>()?;
                rows
            };
            if rows.is_empty() {
                return invalid(if is_receivable {
                    "piutang tidak ditemukan/sudah lunas"
                } else { "hutang tidak ditemukan/sudah lunas" });
            }
            let outstanding: i64 = rows.iter().map(|r| r.1).sum();
            if amount > outstanding {
                return invalid(&format!(
                    "nominal melebihi sisa {} Rp{outstanding}",
                    if is_receivable { "bon" } else { "hutang" }));
            }
            let tx = d.new_tx("pelunasan", amount, 0, key)?;
            let owner = rows[0].2;
            if is_receivable {
                d.0.execute(
                    "UPDATE transactions SET customer_id=?1, note='Bayar bon' WHERE id=?2",
                    params![owner, tx])?;
            } else {
                d.0.execute(
                    "UPDATE transactions SET supplier_id=?1, note='Bayar hutang supplier'
                     WHERE id=?2", params![owner, tx])?;
            }
            d.0.execute(
                "INSERT INTO payments(transaction_id,method,amount_rupiah)
                 VALUES(?1,?2,?3)", params![tx, method, amount])?;
            let delta = if is_receivable { amount } else { -amount };
            d.cash_wallet(delta, tx,
                          if is_receivable { "bayar bon" } else { "bayar hutang supplier" },
                          wallet)?;
            let mut left = amount;
            let mut allocations = Vec::new();
            for (row_id, remaining, _) in rows {
                if left <= 0 { break; }
                let take = left.min(remaining);
                let new_remaining = remaining - take;
                d.0.execute(&format!(
                    "UPDATE {table} SET remaining_rupiah=?1, status=?2 WHERE id=?3"),
                    params![new_remaining,
                            if new_remaining == 0 { "paid" } else { "open" }, row_id])?;
                let pay_table = if is_receivable {
                    "receivable_payments"
                } else { "payable_payments" };
                let idcol = if is_receivable { "receivable_id" } else { "payable_id" };
                d.0.execute(&format!(
                    "INSERT INTO {pay_table}({idcol},transaction_id,amount_rupiah,method)
                     VALUES(?1,?2,?3,?4)"), params![row_id, tx, take, method])?;
                allocations.push(PayAllocation { id: row_id, amount_rupiah: take });
                left -= take;
            }
            Ok(PaymentResult { transaction_id: tx, total_rupiah: amount, allocations })
        })
    }
    pub fn pay_receivable_full(&self, receivable: i64, amount: i64, method: &str,
                               key: Option<&str>) -> Result<PaymentResult> {
        self.pay_allocations(true, None, Some(receivable), amount, method, key)
    }
    /// Bayar bon per pelanggan, alokasi ke bon tertua dulu.
    pub fn pay_customer_bon(&self, customer_id: i64, amount: i64, method: &str,
                            key: Option<&str>) -> Result<PaymentResult> {
        self.pay_allocations(true, Some(customer_id), None, amount, method, key)
    }
    pub fn pay_payable_full(&self, payable: i64, amount: i64, method: &str,
                            key: Option<&str>) -> Result<PaymentResult> {
        self.pay_allocations(false, None, Some(payable), amount, method, key)
    }
    /// Bayar hutang per supplier, alokasi ke hutang tertua dulu.
    pub fn pay_supplier_hutang(&self, supplier_id: i64, amount: i64, method: &str,
                               key: Option<&str>) -> Result<PaymentResult> {
        self.pay_allocations(false, Some(supplier_id), None, amount, method, key)
    }

    /// Opname with idempotency key (semua simpan anti dobel-ketuk).
    pub fn opname_with_key(&self, item_id: i64, physical_milli: i64,
                           reason: &str, key: Option<&str>) -> Result<i64> {
        if let Some(k) = key {
            if let Some(id) = self.tx_id_by_key(k)? { return Ok(id); }
        }
        // opname() creates its tx without a key; stamp it after.
        let tx = self.opname(item_id, physical_milli, reason)?;
        if let Some(k) = key {
            self.0.execute(
                "UPDATE transactions SET idempotency_key=?1 WHERE id=?2",
                params![k, tx])?;
        }
        Ok(tx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn db() -> Db { Db::open_in_memory().unwrap() }
    fn pay(method: &str, amount: i64) -> Payment {
        Payment { method: method.into(), amount_rupiah: amount }
    }

    #[test]
    fn void_reverses_stock_and_cash_and_second_void_rejected() {
        let d = db();
        let beras = d.create_item("Beras", "bahan", "kg", 0).unwrap();
        d.modal(1_000_000, None).unwrap();
        d.purchase(beras, 10_000, 140_000, false, None, None).unwrap();
        let geprek = d.create_item("Geprek", "menu", "pcs", 15_000).unwrap();
        d.purchase(geprek, 20_000, 148_000, false, None, None).unwrap();
        let saldo_before = d.saldo().unwrap();
        let sale = d.sale(&[SaleLine { item_id: geprek, qty_milli: 2_000, unit_price_rupiah: 15_000 }],
                          &[pay("tunai", 30_000)], None, None).unwrap();
        assert_eq!(d.stock_milli(geprek).unwrap(), 18_000);
        d.void(sale, "salah input").unwrap();
        assert_eq!(d.stock_milli(geprek).unwrap(), 20_000);
        assert_eq!(d.saldo().unwrap(), saldo_before);
        assert!(d.void(sale, "lagi").is_err(), "void kedua harus ditolak");
        assert!(d.void(sale, "").is_err());
    }

    #[test]
    fn bon_does_not_change_saldo_until_paid() {
        let d = db();
        let menu = d.create_item("Geprek", "menu", "pcs", 15_000).unwrap();
        d.purchase(menu, 10_000, 74_000, false, None, None).unwrap();
        let saldo = d.saldo().unwrap();
        d.sale(&[SaleLine { item_id: menu, qty_milli: 2_000, unit_price_rupiah: 15_000 }],
               &[pay("bon", 30_000)], None, None).unwrap();
        assert_eq!(d.saldo().unwrap(), saldo, "bon tidak mengubah saldo");
        assert_eq!(d.dashboard().unwrap().piutang_rupiah, 30_000);
        let recv: i64 = d.0.query_row("SELECT id FROM receivables", [], |r| r.get(0)).unwrap();
        d.pay_receivable(recv, 10_000).unwrap();
        assert_eq!(d.saldo().unwrap(), saldo + 10_000);
        assert_eq!(d.dashboard().unwrap().piutang_rupiah, 20_000);
    }

    #[test]
    fn hutang_supplier_does_not_change_saldo_until_paid() {
        let d = db();
        d.modal(500_000, None).unwrap();
        let ayam = d.create_item("Ayam", "bahan", "kg", 0).unwrap();
        d.purchase(ayam, 10_000, 350_000, true, None, None).unwrap();
        assert_eq!(d.saldo().unwrap(), 500_000);
        assert_eq!(d.dashboard().unwrap().hutang_rupiah, 350_000);
        let pay_id: i64 = d.0.query_row("SELECT id FROM payables", [], |r| r.get(0)).unwrap();
        d.pay_payable(pay_id, 100_000).unwrap();
        assert_eq!(d.saldo().unwrap(), 400_000);
        assert_eq!(d.dashboard().unwrap().hutang_rupiah, 250_000);
    }

    #[test]
    fn prive_and_modal_change_saldo_not_laba() {
        let d = db();
        d.modal(1_000_000, None).unwrap();
        d.expense(50_000, None).unwrap(); // gas
        let laba = d.laba_bersih().unwrap();
        assert_eq!(laba, -50_000);
        d.prive(200_000, None).unwrap();
        d.modal(300_000, None).unwrap();
        assert_eq!(d.laba_bersih().unwrap(), laba, "prive/modal tidak mengubah laba");
        assert_eq!(d.saldo().unwrap(), 1_000_000 - 50_000 - 200_000 + 300_000);
    }

    #[test]
    fn split_payment_must_sum_exactly() {
        let d = db();
        let teh = d.create_item("Es Teh", "menu", "pcs", 5_000).unwrap();
        d.purchase(teh, 10_000, 14_000, false, None, None).unwrap();
        let lines = [SaleLine { item_id: teh, qty_milli: 4_000, unit_price_rupiah: 5_000 }];
        assert!(d.sale(&lines, &[pay("tunai", 10_000), pay("qris", 9_000)], None, None).is_err());
        let saldo = d.saldo().unwrap();
        d.sale(&lines, &[pay("tunai", 10_000), pay("qris", 10_000)], None, None).unwrap();
        assert_eq!(d.saldo().unwrap(), saldo + 20_000);
    }

    #[test]
    fn retur_restores_stock_and_double_retur_rejected() {
        let d = db();
        let menu = d.create_item("Mie Goreng", "menu", "pcs", 12_000).unwrap();
        d.purchase(menu, 10_000, 59_500, false, None, None).unwrap();
        let lines = [SaleLine { item_id: menu, qty_milli: 1_000, unit_price_rupiah: 12_000 }];
        let sale = d.sale(&lines, &[pay("tunai", 12_000)], None, None).unwrap();
        let saldo = d.saldo().unwrap();
        d.retur(sale, &lines, "pelanggan batal").unwrap();
        assert_eq!(d.stock_milli(menu).unwrap(), 10_000);
        assert_eq!(d.saldo().unwrap(), saldo - 12_000);
        assert!(d.retur(sale, &lines, "lagi").is_err(), "retur kedua harus ditolak");
    }

    #[test]
    fn unit_conversion_and_moving_average_moves_hpp() {
        let d = db();
        let beras = d.create_item("Beras Premium", "bahan", "kg", 0).unwrap();
        d.add_item_unit(beras, "karung", 25_000).unwrap(); // 1 karung = 25 kg
        d.purchase(beras, 25_000, 350_000, false, None, None).unwrap(); // Rp14.000/kg
        d.purchase_in_unit(beras, "karung", 1, 400_000, None).unwrap(); // Rp16.000/kg
        assert_eq!(d.stock_milli(beras).unwrap(), 50_000);
        let avg: i64 = d.0.query_row(
            "SELECT avg_cost_rupiah FROM items WHERE id=?1", [beras], |r| r.get(0)).unwrap();
        assert_eq!(avg, 15_000, "rata-rata bergerak (14.000+16.000)/2");
    }

    #[test]
    fn csv_reimport_does_not_duplicate() {
        let d = db();
        let rows = vec![
            ("Jeruk Peras".into(), "menu".into(), "pcs".into(), 8_000),
            ("Gula".into(), "bahan".into(), "kg".into(), 16_000),
        ];
        assert_eq!(d.import_items(&rows).unwrap(), 2);
        assert_eq!(d.import_items(&rows).unwrap(), 0, "import ulang tidak menggandakan");
    }

    #[test]
    fn backup_without_pin_rejected() {
        let d = db();
        assert!(d.register_backup("b.usahaku", None).is_err());
        assert!(d.register_backup("b.usahaku", Some("123")).is_err());
        assert!(d.register_backup("b.usahaku", Some("246810")).is_ok());
    }

    #[test]
    fn idempotency_key_prevents_double_tap() {
        let d = db();
        let a = d.expense(50_000, Some("tap-1")).unwrap();
        let b = d.expense(50_000, Some("tap-1")).unwrap();
        assert_eq!(a, b);
        assert_eq!(d.saldo().unwrap(), -50_000);
    }

    #[test]
    fn cash_closing_records_variance() {
        let d = db();
        d.modal(791_000, None).unwrap();
        assert_eq!(d.close_cash("2026-12-17", 786_000, "selisih").unwrap(), -5_000);
    }

    fn pline(item_id: i64, qty_milli: i64, total_cost_rupiah: i64) -> PurchaseLine {
        PurchaseLine { item_id, qty_milli, total_cost_rupiah }
    }

    #[test]
    fn profile_exists_and_edit_never_changes_kas() {
        let d = db();
        assert!(!d.get_profile().unwrap().exists);
        d.set_profile("Arjuna", "Warung Berkah", "kuliner", 500_000).unwrap();
        let p = d.get_profile().unwrap();
        assert!(p.exists && p.store_name == "Warung Berkah");
        assert_eq!(p.opening_cash_rupiah, 500_000);
        assert_eq!(d.saldo().unwrap(), 500_000);
        // Edit with a different opening cash: saldo and stored opening stay.
        d.set_profile("Arjuna", "Warung Berkah 2", "kuliner", 999_000).unwrap();
        assert_eq!(d.saldo().unwrap(), 500_000, "edit profil tidak mengubah kas");
        assert_eq!(d.get_profile().unwrap().opening_cash_rupiah, 500_000);
        assert_eq!(d.get_profile().unwrap().store_name, "Warung Berkah 2");
        assert!(d.set_profile("A", "B", "kuliner", -1).is_err());
    }

    #[test]
    fn opening_stock_is_ledger_entry_and_edit_keeps_stock() {
        let d = db();
        let beras = d.create_item_full("Beras", "bahan", "kg", 0, 2_000, 10_000, 140_000).unwrap();
        assert_eq!(d.stock_milli(beras).unwrap(), 10_000);
        assert_eq!(d.saldo().unwrap(), 0, "stok awal tidak mengubah kas");
        let item = &d.list_items(false).unwrap()[0];
        assert_eq!(item.avg_cost_rupiah, 14_000);
        assert_eq!(item.min_stock_milli, 2_000);
        let hist = d.item_history(beras).unwrap();
        assert_eq!(hist.len(), 1);
        assert_eq!(hist[0].delta_milli, 10_000);
        assert_eq!(hist[0].balance_milli, 10_000);
        assert_eq!(hist[0].reason.as_deref(), Some("Stok awal"));
        let tx = d.get_transaction(hist[0].transaction_id.unwrap()).unwrap();
        assert_eq!(tx.kind, "penyesuaian");
        assert_eq!(tx.note.as_deref(), Some("Stok awal"));
        // Editing master data must not move stock or average.
        d.update_item(beras, "Beras Premium", "bahan", "kg", 16_000, 3_000).unwrap();
        assert_eq!(d.stock_milli(beras).unwrap(), 10_000);
        assert_eq!(d.list_items(false).unwrap()[0].avg_cost_rupiah, 14_000);
        assert_eq!(d.item_history(beras).unwrap().len(), 1);
    }

    #[test]
    fn inactive_item_hidden_from_active_list_but_history_readable() {
        let d = db();
        let gula = d.create_item_full("Gula", "bahan", "kg", 0, 0, 5_000, 80_000).unwrap();
        d.set_item_active(gula, false).unwrap();
        assert!(d.list_items(false).unwrap().is_empty());
        let all = d.list_items(true).unwrap();
        assert_eq!(all.len(), 1);
        assert!(!all[0].active);
        assert_eq!(d.item_history(gula).unwrap().len(), 1, "riwayat tetap terbaca");
        assert!(d.purchase_multi(&[pline(gula, 1_000, 16_000)], false, None, None, None).is_err(),
                "item nonaktif tidak bisa dibelanjakan");
        assert!(d.set_item_active(999, true).is_err());
    }

    #[test]
    fn s3_acceptance_moving_average_karung() {
        let d = db();
        d.set_profile("A", "Warung", "kuliner", 1_000_000).unwrap();
        // 10 kg @ avg Rp14.000, then 1 karung (25 kg) for Rp400.000.
        let beras = d.create_item_full("Beras", "bahan", "kg", 0, 0, 10_000, 140_000).unwrap();
        d.add_item_unit(beras, "karung", 25_000).unwrap();
        let tx = d.purchase_multi(&[pline(beras, 25_000, 400_000)], false, None, None, None).unwrap();
        assert_eq!(d.stock_milli(beras).unwrap(), 35_000);
        let item = &d.list_items(false).unwrap()[0];
        // (10*14.000 + 400.000) / 35 = 15.428,57 -> 15.428 integer
        assert_eq!(item.avg_cost_rupiah, 15_428);
        assert_eq!(item.last_buy_price_rupiah, 16_000);
        assert_eq!(item.usage_count, 1);
        assert_eq!(item.units.len(), 1);
        assert_eq!(item.units[0].unit_name, "karung");
        assert_eq!(item.units[0].factor_milli, 25_000);
        assert_eq!(d.saldo().unwrap(), 600_000);
        let detail = d.get_transaction(tx).unwrap();
        assert_eq!(detail.kind, "belanja");
        assert_eq!(detail.total_rupiah, 400_000);
        assert_eq!(detail.lines[0].qty_milli, 25_000);
        assert_eq!(detail.lines[0].unit_price_rupiah, 16_000);
        assert_eq!(detail.payments[0].method, "tunai");
    }

    #[test]
    fn tray_conversion_30_pcs_and_unit_upsert() {
        let d = db();
        let telur = d.create_item_full("Telur", "bahan", "pcs", 0, 0, 0, 0).unwrap();
        d.add_item_unit(telur, "tray", 30_000).unwrap(); // 1 tray = 30 pcs
        // Frontend converts 2 tray -> 60_000 milli-pcs before purchase_multi.
        d.purchase_multi(&[pline(telur, 60_000, 54_000)], false, None, None, None).unwrap();
        assert_eq!(d.stock_milli(telur).unwrap(), 60_000);
        assert_eq!(d.list_items(false).unwrap()[0].avg_cost_rupiah, 900);
        // Upsert: same unit name updates the factor, no duplicate row.
        d.add_item_unit(telur, "tray", 30_000).unwrap();
        assert_eq!(d.list_items(false).unwrap()[0].units.len(), 1);
        assert!(d.add_item_unit(telur, "dus", 0).is_err());
    }

    #[test]
    fn opname_minus_2kg_rusak_without_touching_kas() {
        let d = db();
        d.set_profile("A", "Warung", "kuliner", 200_000).unwrap();
        let beras = d.create_item_full("Beras", "bahan", "kg", 0, 0, 10_000, 140_000).unwrap();
        let tx = d.opname(beras, 8_000, "rusak").unwrap();
        assert_eq!(d.stock_milli(beras).unwrap(), 8_000);
        assert_eq!(d.saldo().unwrap(), 200_000, "opname tidak mengubah kas");
        assert_eq!(d.list_items(false).unwrap()[0].avg_cost_rupiah, 14_000, "avg tetap");
        let hist = d.item_history(beras).unwrap();
        assert_eq!(hist[0].delta_milli, -2_000);
        assert_eq!(hist[0].balance_milli, 8_000);
        assert_eq!(hist[0].reason.as_deref(), Some("rusak"));
        assert_eq!(hist[1].balance_milli, 10_000);
        assert_eq!(d.get_transaction(tx).unwrap().kind, "penyesuaian");
        assert!(d.opname(beras, 8_000, "  ").is_err(), "alasan wajib");
        assert!(d.opname(beras, -1, "rusak").is_err());
    }

    #[test]
    fn void_hutang_purchase_reverses_payable_and_stock() {
        let d = db();
        d.set_profile("A", "Warung", "kuliner", 500_000).unwrap();
        let ayam = d.create_item_full("Ayam", "bahan", "kg", 0, 0, 0, 0).unwrap();
        let tx = d.purchase_multi(&[pline(ayam, 10_000, 350_000)], true,
                                  Some("Toko Berkah"), Some("belanja pagi"), None).unwrap();
        assert_eq!(d.saldo().unwrap(), 500_000, "hutang tidak mengubah saldo");
        assert_eq!(d.dashboard().unwrap().hutang_rupiah, 350_000);
        assert_eq!(d.stock_milli(ayam).unwrap(), 10_000);
        let suppliers: i64 = d.0.query_row("SELECT COUNT(*) FROM suppliers", [], |r| r.get(0)).unwrap();
        assert_eq!(suppliers, 1, "supplier dibuat dari nama");
        d.void(tx, "salah catat").unwrap();
        assert_eq!(d.stock_milli(ayam).unwrap(), 0);
        assert_eq!(d.dashboard().unwrap().hutang_rupiah, 0);
        assert_eq!(d.saldo().unwrap(), 500_000);
        let detail = d.get_transaction(tx).unwrap();
        assert_eq!(detail.status, "voided");
        assert_eq!(detail.void_reason.as_deref(), Some("salah catat"));
        assert_eq!(detail.payments[0].method, "hutang");
        assert!(d.void(tx, "lagi").is_err(), "void kedua ditolak");
    }

    #[test]
    fn purchase_multi_idempotent_and_atomic_validation() {
        let d = db();
        d.set_profile("A", "Warung", "kuliner", 1_000_000).unwrap();
        let beras = d.create_item_full("Beras", "bahan", "kg", 0, 0, 0, 0).unwrap();
        let gula = d.create_item_full("Gula", "bahan", "kg", 0, 0, 0, 0).unwrap();
        let lines = [pline(beras, 25_000, 400_000), pline(gula, 5_000, 80_000)];
        let a = d.purchase_multi(&lines, false, None, None, Some("tap-9")).unwrap();
        let b = d.purchase_multi(&lines, false, None, None, Some("tap-9")).unwrap();
        assert_eq!(a, b, "dobel-ketuk menghasilkan satu transaksi");
        assert_eq!(d.stock_milli(beras).unwrap(), 25_000);
        assert_eq!(d.saldo().unwrap(), 520_000);
        // One bad line rejects the whole purchase; nothing is written.
        let bad = [pline(beras, 1_000, 16_000), pline(gula, 0, 0)];
        assert!(d.purchase_multi(&bad, false, None, None, None).is_err());
        assert_eq!(d.stock_milli(beras).unwrap(), 25_000);
        assert_eq!(d.saldo().unwrap(), 520_000);
        assert!(d.purchase_multi(&[pline(999, 1_000, 1_000)], false, None, None, None).is_err());
        assert!(d.purchase_multi(&[], false, None, None, None).is_err());
        assert_eq!(d.list_transactions(Some("belanja")).unwrap().len(), 1);
    }

    #[test]
    fn gas_and_listrik_rejected_as_stock_items() {
        let d = db();
        let e = d.create_item_full("Gas LPG 3kg", "bahan", "tabung", 0, 0, 0, 0).unwrap_err();
        assert!(e.to_string().contains("Kas"), "pesan mengarahkan ke Kas: {e}");
        assert!(d.create_item_full("Token Listrik", "bahan", "pcs", 0, 0, 0, 0).is_err());
        assert!(d.create_item_full("listrik prabayar", "bahan", "pcs", 0, 0, 0, 0).is_err());
        // Legacy/imported gas item still cannot be purchased into stock.
        let gas = d.create_item("Gas", "bahan", "tabung", 0).unwrap();
        assert!(d.purchase_multi(&[pline(gas, 1_000, 20_000)], false, None, None, None).is_err());
        // "gas" inside another word is fine.
        assert!(d.create_item_full("Bagas Snack", "menu", "pcs", 5_000, 0, 0, 0).is_ok());
    }

    #[test]
    fn dashboard_trend_recent_and_low_stock() {
        let d = db();
        d.set_profile("A", "Warung", "kuliner", 100_000).unwrap();
        let menu = d.create_item_full("Geprek", "menu", "pcs", 15_000, 5_000, 3_000, 22_200).unwrap();
        let _habis = d.create_item_full("Es Teh", "menu", "pcs", 5_000, 0, 0, 0).unwrap();
        let sale = d.sale(&[SaleLine { item_id: menu, qty_milli: 2_000, unit_price_rupiah: 15_000 }],
                          &[pay("tunai", 30_000)], None, None).unwrap();
        let dash = d.dashboard().unwrap();
        assert_eq!(dash.penjualan_hari_ini_rupiah, 30_000);
        assert_eq!(dash.trend7.len(), 7);
        assert_eq!(dash.trend7[6].total_rupiah, 30_000, "hari ini di ujung tren");
        assert_eq!(dash.trend7.iter().map(|t| t.total_rupiah).sum::<i64>(), 30_000);
        assert_eq!(dash.recent[0].id, sale);
        assert_eq!(dash.recent[0].kind, "penjualan");
        assert_eq!(dash.recent[0].status, "posted");
        // Geprek: stok 1 <= min 5; Es Teh: stok 0. Both low.
        assert_eq!(dash.low_stock_count, 2);
        let list = d.shopping_list().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "Es Teh", "stok terendah dulu");
        assert_eq!(list[1].name, "Geprek");
        // list_transactions filter + newest first.
        assert_eq!(d.list_transactions(Some("penjualan")).unwrap()[0].id, sale);
        assert!(d.list_transactions(Some("ngawur")).is_err());
        assert!(d.get_transaction(999).is_err());
    }

    #[test]
    fn reset_all_data_keeps_settings_and_schema() {
        let d = db();
        d.set_setting("theme", "gelap").unwrap();
        d.set_profile("A", "Warung", "kuliner", 500_000).unwrap();
        let beras = d.create_item_full("Beras", "bahan", "kg", 0, 0, 10_000, 140_000).unwrap();
        d.purchase_multi(&[pline(beras, 25_000, 400_000)], true, Some("Toko X"), None, None).unwrap();
        d.reset_all_data().unwrap();
        assert!(!d.get_profile().unwrap().exists);
        assert!(d.list_items(true).unwrap().is_empty());
        assert!(d.list_transactions(None).unwrap().is_empty());
        let dash = d.dashboard().unwrap();
        assert_eq!(dash.saldo_rupiah, 0);
        assert_eq!(dash.hutang_rupiah, 0);
        assert_eq!(dash.item_count, 0);
        assert_eq!(d.get_setting("theme").unwrap().as_deref(), Some("gelap"),
                   "settings tema dipertahankan");
        // Fresh onboarding works again, including opening cash.
        d.set_profile("B", "Toko Baru", "retail", 250_000).unwrap();
        assert_eq!(d.saldo().unwrap(), 250_000);
        assert!(d.create_item_full("Beras", "bahan", "kg", 0, 0, 0, 0).is_ok());
    }

    /* ---------- Sprint 4+5+6 ---------- */

    fn cline(item_id: i64, qty_milli: i64) -> CheckoutLine {
        CheckoutLine { item_id: Some(item_id), qty_milli, ..Default::default() }
    }
    fn sinput(lines: Vec<CheckoutLine>, payments: Vec<Payment>) -> SaleInput {
        SaleInput { lines, payments, ..Default::default() }
    }
    /// Menu 10 pcs: bahan A 2 kg @ avg Rp15.000 + kemasan 10 @ Rp500.
    fn setup_production(d: &Db) -> (i64, i64, i64) {
        d.modal(1_000_000, None).unwrap();
        let bahan = d.create_item_full("Ayam", "bahan", "kg", 0, 0, 0, 0).unwrap();
        d.purchase_multi(&[pline(bahan, 5_000, 75_000)], false, None, None, None).unwrap();
        let kemasan = d.create_item_full("Kotak", "kemasan", "pcs", 0, 0, 0, 0).unwrap();
        d.purchase_multi(&[pline(kemasan, 20_000, 10_000)], false, None, None, None).unwrap();
        let menu = d.create_item_full("Ayam Geprek", "menu", "pcs", 10_000, 0, 0, 0).unwrap();
        d.set_recipe(menu, 10_000, &[
            RecipeLineInput { item_id: bahan, qty_milli: 2_000 },
            RecipeLineInput { item_id: kemasan, qty_milli: 10_000 },
        ]).unwrap();
        (bahan, kemasan, menu)
    }

    #[test]
    fn s4_hpp_3500_acceptance_and_recipe_change_keeps_old_batch() {
        let d = db();
        let (bahan, kemasan, menu) = setup_production(&d);
        let r = d.produce(menu, 10_000, None, Some("prod-1")).unwrap();
        // (2 kg x 15.000 + 10 x 500) / 10 pcs = Rp3.500/pcs
        assert_eq!(r.total_cost_rupiah, 35_000);
        assert_eq!(r.hpp_rupiah, 3_500);
        assert_eq!(d.stock_milli(bahan).unwrap(), 3_000);
        assert_eq!(d.stock_milli(kemasan).unwrap(), 10_000, "kemasan terpotong satu pintu");
        assert_eq!(d.stock_milli(menu).unwrap(), 10_000);
        let item = d.list_items(false).unwrap().into_iter().find(|i| i.id == menu).unwrap();
        assert_eq!(item.last_hpp_rupiah, 3_500);
        assert_eq!(item.avg_cost_rupiah, 3_500);
        let detail = d.get_production(r.transaction_id).unwrap();
        assert_eq!(detail.lines.len(), 2);
        assert_eq!(detail.remaining_qty_milli, 10_000);
        // Idempotent: dobel-ketuk tidak produksi dua kali.
        let r2 = d.produce(menu, 10_000, None, Some("prod-1")).unwrap();
        assert_eq!(r2.transaction_id, r.transaction_id);
        assert_eq!(d.stock_milli(menu).unwrap(), 10_000);
        // Ubah resep + harga bahan naik: HPP batch lama tidak berubah.
        d.set_recipe(menu, 10_000, &[
            RecipeLineInput { item_id: bahan, qty_milli: 3_000 },
            RecipeLineInput { item_id: kemasan, qty_milli: 10_000 },
        ]).unwrap();
        d.purchase_multi(&[pline(bahan, 5_000, 150_000)], false, None, None, None).unwrap();
        assert_eq!(d.get_production(r.transaction_id).unwrap().hpp_rupiah, 3_500);
        // Harga jual editable; margin dari HPP terakhir di frontend.
        d.update_item_pricing(menu, 12_000, 0, 10_000, Some("8991234")).unwrap();
        let found = d.find_item_by_barcode("8991234").unwrap().unwrap();
        assert_eq!(found.sell_price_rupiah, 12_000);
        assert_eq!(found.last_hpp_rupiah, 3_500);
    }

    #[test]
    fn s4_produce_insufficient_rejected_and_void_rules() {
        let d = db();
        let (bahan, kemasan, menu) = setup_production(&d);
        // 30 pcs butuh 6 kg bahan, stok 5 kg -> ditolak, tidak minus.
        let e = d.produce(menu, 30_000, None, None).unwrap_err();
        assert!(e.to_string().contains("tidak cukup"), "{e}");
        assert_eq!(d.stock_milli(bahan).unwrap(), 5_000);
        assert_eq!(d.stock_milli(menu).unwrap(), 0);
        // Void produksi utuh: bahan+kemasan kembali, menu berkurang.
        let r = d.produce(menu, 10_000, None, None).unwrap();
        d.void_production(r.transaction_id, "salah buat").unwrap();
        assert_eq!(d.stock_milli(bahan).unwrap(), 5_000);
        assert_eq!(d.stock_milli(kemasan).unwrap(), 20_000);
        assert_eq!(d.stock_milli(menu).unwrap(), 0);
        assert!(d.void_production(r.transaction_id, "lagi").is_err(), "void kedua ditolak");
        // Void ditolak bila hasil batch sudah terjual sebagian.
        let r = d.produce(menu, 10_000, None, None).unwrap();
        d.checkout(&sinput(vec![cline(menu, 1_000)], vec![pay("tunai", 10_000)])).unwrap();
        let e = d.void_production(r.transaction_id, "batal").unwrap_err();
        assert!(e.to_string().contains("sudah terjual sebagian"), "{e}");
        assert!(d.void(r.transaction_id, "batal").is_err(), "void generik juga ditolak");
        assert_eq!(d.stock_milli(menu).unwrap(), 9_000);
    }

    #[test]
    fn s5_variant_wholesale_package_discount() {
        let d = db();
        d.modal(1_000_000, None).unwrap();
        let a = d.create_item_full("Geprek", "menu", "pcs", 10_000, 0, 30_000, 105_000).unwrap();
        d.update_item_pricing(a, 10_000, 8_000, 10_000, None).unwrap(); // grosir >=10
        let jumbo = d.add_variant(a, "Jumbo", 5_000).unwrap();
        let b = d.create_item_full("Es Teh", "menu", "pcs", 5_000, 0, 10_000, 10_000).unwrap();
        let pkg = d.save_package(None, "Paket Hemat", 13_000, &[
            PackageComponentInput { item_id: a, qty_milli: 1_000 },
            PackageComponentInput { item_id: b, qty_milli: 1_000 },
        ]).unwrap();
        // Varian pada harga variannya + kembalian.
        let mut input = sinput(
            vec![CheckoutLine { item_id: Some(a), variant_id: Some(jumbo),
                                qty_milli: 1_000, ..Default::default() }],
            vec![pay("tunai", 15_000)]);
        input.cash_received_rupiah = Some(20_000);
        let r = d.checkout(&input).unwrap();
        assert_eq!(r.total_rupiah, 15_000);
        assert_eq!(r.change_rupiah, 5_000);
        // Grosir tepat di ambang 10, normal di bawahnya (9).
        let r = d.checkout(&sinput(vec![cline(a, 10_000)], vec![pay("tunai", 80_000)])).unwrap();
        assert_eq!(r.total_rupiah, 80_000, "10 pcs x grosir 8.000");
        let r = d.checkout(&sinput(vec![cline(a, 9_000)], vec![pay("tunai", 90_000)])).unwrap();
        assert_eq!(r.total_rupiah, 90_000, "9 pcs harga normal");
        assert_eq!(d.stock_milli(a).unwrap(), 10_000);
        // Paket mengurangi semua komponen.
        let r = d.checkout(&sinput(
            vec![CheckoutLine { package_id: Some(pkg), qty_milli: 2_000, ..Default::default() }],
            vec![pay("tunai", 26_000)])).unwrap();
        assert_eq!(r.total_rupiah, 26_000);
        assert_eq!(d.stock_milli(a).unwrap(), 8_000);
        assert_eq!(d.stock_milli(b).unwrap(), 8_000);
        let detail = d.get_transaction(r.transaction_id).unwrap();
        assert_eq!(detail.lines[0].package_id, Some(pkg));
        // Diskon baris + total tercatat terpisah dari harga master.
        let mut input = sinput(
            vec![CheckoutLine { item_id: Some(b), qty_milli: 2_000,
                                discount_rupiah: 1_000, ..Default::default() }],
            vec![pay("tunai", 8_500)]);
        input.discount_rupiah = 500;
        let r = d.checkout(&input).unwrap();
        assert_eq!(r.subtotal_rupiah, 10_000);
        assert_eq!(r.discount_rupiah, 1_500);
        assert_eq!(r.total_rupiah, 8_500);
        let detail = d.get_transaction(r.transaction_id).unwrap();
        assert_eq!(detail.lines[0].unit_price_rupiah, 5_000, "harga master utuh");
        assert_eq!(detail.lines[0].discount_rupiah, 1_000);
        assert_eq!(detail.discount_rupiah, 1_500);
        // Stok kurang ditolak, tidak minus diam-diam.
        assert!(d.checkout(&sinput(vec![cline(b, 99_000)], vec![pay("tunai", 495_000)])).is_err());
        assert_eq!(d.stock_milli(b).unwrap(), 6_000);
    }

    #[test]
    fn s5_split_exact_bon_limit_override_and_bon_50k_pay_20k() {
        let d = db();
        d.modal(100_000, None).unwrap();
        let menu = d.create_item_full("Nasi Box", "menu", "pcs", 25_000, 0, 10_000, 100_000).unwrap();
        // Split tidak exact ditolak; exact diterima, QRIS masuk dompet qris.
        assert!(d.checkout(&sinput(vec![cline(menu, 2_000)],
            vec![pay("tunai", 30_000), pay("qris", 19_000)])).is_err());
        let saldo = d.saldo().unwrap();
        d.checkout(&sinput(vec![cline(menu, 2_000)],
            vec![pay("tunai", 30_000), pay("qris", 20_000)])).unwrap();
        assert_eq!(d.saldo().unwrap(), saldo + 50_000);
        assert_eq!(d.wallet_saldo("qris").unwrap(), 20_000);
        assert_eq!(d.dashboard().unwrap().cash_qris_rupiah, 20_000);
        // Bon 50rb melewati batas 40rb: ditolak tanpa override.
        let cust = d.save_customer(None, "Bu Ani", None, 40_000).unwrap();
        let mut input = sinput(vec![cline(menu, 2_000)], vec![pay("bon", 50_000)]);
        input.customer_id = Some(cust);
        input.bon_due_date = Some("2026-12-24".into());
        assert!(d.checkout(&input).is_err(), "batas bon ditegakkan");
        input.bon_override_reason = Some("pelanggan tetap".into());
        let saldo = d.saldo().unwrap();
        let r = d.checkout(&input).unwrap();
        assert_eq!(d.saldo().unwrap(), saldo, "bon tidak mengubah saldo");
        assert_eq!(d.dashboard().unwrap().piutang_rupiah, 50_000);
        assert_eq!(d.get_transaction(r.transaction_id).unwrap()
            .bon_override_reason.as_deref(), Some("pelanggan tetap"));
        // Acceptance: bon 50rb dibayar 20rb -> saldo +20rb, sisa 30rb.
        let recv = d.list_receivables(false).unwrap()[0].clone();
        assert_eq!(recv.due_date.as_deref(), Some("2026-12-24"));
        d.pay_receivable_full(recv.id, 20_000, "tunai", Some("bayar-1")).unwrap();
        assert_eq!(d.saldo().unwrap(), saldo + 20_000);
        assert_eq!(d.list_receivables(false).unwrap()[0].remaining_rupiah, 30_000);
        // Idempotent replay pembayaran yang sama tidak dobel.
        d.pay_receivable_full(recv.id, 20_000, "tunai", Some("bayar-1")).unwrap();
        assert_eq!(d.saldo().unwrap(), saldo + 20_000);
        // Bon tanpa nama pelanggan ditolak.
        assert!(d.checkout(&sinput(vec![cline(menu, 1_000)], vec![pay("bon", 25_000)])).is_err());
    }

    #[test]
    fn s5_held_draft_and_dp_settle_anti_double() {
        let d = db();
        d.modal(500_000, None).unwrap();
        let menu = d.create_item_full("Katering", "menu", "pcs", 100_000, 0, 5_000, 200_000).unwrap();
        // Tahan pesanan bernama + draf autosave persisten.
        let held = d.hold_order("Meja 3", "{\"lines\":[]}", 100_000, Some("hold-1")).unwrap();
        assert_eq!(d.hold_order("Meja 3", "{\"lines\":[]}", 100_000, Some("hold-1")).unwrap(), held);
        assert_eq!(d.list_held_orders().unwrap().len(), 1);
        assert_eq!(d.get_held_order(held).unwrap().name, "Meja 3");
        d.delete_held_order(held).unwrap();
        assert!(d.list_held_orders().unwrap().is_empty());
        d.save_cart_draft("{\"lines\":[1]}").unwrap();
        assert_eq!(d.get_cart_draft().unwrap().as_deref(), Some("{\"lines\":[1]}"));
        d.clear_cart_draft().unwrap();
        assert!(d.get_cart_draft().unwrap().is_none());
        // DP 30rb dari total 100rb, bayar sisa sebagian 20rb, lalu settle.
        let dp = d.create_dp(&CreateDpInput {
            customer_name: Some("Pak Budi".into()), order_name: "Katering Jumat".into(),
            total_rupiah: 100_000, dp_rupiah: 30_000, method: "tunai".into(),
            idempotency_key: Some("dp-1".into()), ..Default::default()
        }).unwrap();
        assert_eq!(dp.remaining_rupiah, 70_000);
        assert_eq!(d.saldo().unwrap(), 530_000);
        let dp2 = d.create_dp(&CreateDpInput {
            customer_name: Some("Pak Budi".into()), total_rupiah: 100_000,
            dp_rupiah: 30_000, method: "tunai".into(),
            idempotency_key: Some("dp-1".into()), ..Default::default()
        }).unwrap();
        assert_eq!(dp2.id, dp.id, "DP dobel-ketuk satu catatan");
        let dp = d.pay_dp(dp.id, 20_000, "qris", Some("dp-pay-1")).unwrap();
        assert_eq!(dp.paid_rupiah, 50_000);
        assert_eq!(dp.remaining_rupiah, 50_000);
        assert!(d.pay_dp(dp.id, 60_000, "tunai", None).is_err(), "melebihi sisa ditolak");
        let saldo = d.saldo().unwrap();
        let mut input = sinput(vec![cline(menu, 1_000)],
                               vec![pay("dp", 50_000), pay("tunai", 50_000)]);
        input.idempotency_key = Some("settle-1".into());
        let r = d.settle_dp(dp.id, &input).unwrap();
        assert_eq!(r.total_rupiah, 100_000);
        assert_eq!(d.saldo().unwrap(), saldo + 50_000, "porsi DP tidak masuk kas dua kali");
        assert_eq!(d.stock_milli(menu).unwrap(), 4_000);
        assert_eq!(d.get_dp(dp.id).unwrap().status, "settled");
        // Anti-dobel: settle kedua (kunci baru) dan pay_dp setelah lunas ditolak.
        let input2 = sinput(vec![cline(menu, 1_000)],
                            vec![pay("dp", 50_000), pay("tunai", 50_000)]);
        assert!(d.settle_dp(dp.id, &input2).is_err());
        assert!(d.pay_dp(dp.id, 1_000, "tunai", None).is_err());
        // Replay kunci yang sama mengembalikan penjualan yang sama.
        assert_eq!(d.settle_dp(dp.id, &input).unwrap().transaction_id, r.transaction_id);
    }

    #[test]
    fn s5_retur_anti_double_package_and_bon_absorb() {
        let d = db();
        d.modal(200_000, None).unwrap();
        let a = d.create_item_full("Geprek", "menu", "pcs", 10_000, 0, 5_000, 17_500).unwrap();
        let b = d.create_item_full("Es Teh", "menu", "pcs", 5_000, 0, 5_000, 5_000).unwrap();
        let pkg = d.save_package(None, "Paket", 13_000, &[
            PackageComponentInput { item_id: a, qty_milli: 1_000 },
            PackageComponentInput { item_id: b, qty_milli: 1_000 },
        ]).unwrap();
        let sale = d.checkout(&sinput(
            vec![CheckoutLine { package_id: Some(pkg), qty_milli: 1_000, ..Default::default() }],
            vec![pay("tunai", 13_000)])).unwrap();
        let saldo = d.saldo().unwrap();
        let r = d.retur_sale(sale.transaction_id,
            &[ReturLineInput { item_id: None, package_id: Some(pkg), qty_milli: 1_000, damaged: false }],
            "salah paket", "tunai", Some("retur-1")).unwrap();
        assert_eq!(r.refund_rupiah, 13_000);
        assert_eq!(d.stock_milli(a).unwrap(), 5_000, "komponen paket kembali");
        assert_eq!(d.stock_milli(b).unwrap(), 5_000);
        assert_eq!(d.saldo().unwrap(), saldo - 13_000, "kas keluar refund");
        // Anti-dobel: retur kedua ditolak, replay kunci sama = hasil sama.
        assert!(d.retur_sale(sale.transaction_id,
            &[ReturLineInput { item_id: None, package_id: Some(pkg), qty_milli: 1_000, damaged: false }],
            "lagi", "tunai", None).is_err());
        assert_eq!(d.retur_sale(sale.transaction_id,
            &[ReturLineInput { item_id: None, package_id: Some(pkg), qty_milli: 1_000, damaged: false }],
            "salah paket", "tunai", Some("retur-1")).unwrap().transaction_id,
            r.transaction_id);
        // Retur penjualan bon: piutang berkurang, saldo tidak berubah.
        let mut input = sinput(vec![cline(a, 2_000)], vec![pay("bon", 20_000)]);
        input.customer_name = Some("Bu Ani".into());
        let sale = d.checkout(&input).unwrap();
        let saldo = d.saldo().unwrap();
        let r = d.retur_sale(sale.transaction_id,
            &[ReturLineInput { item_id: Some(a), package_id: None, qty_milli: 2_000, damaged: false }],
            "batal", "tunai", None).unwrap();
        assert_eq!(r.refund_rupiah, 20_000);
        assert_eq!(d.saldo().unwrap(), saldo, "refund bon tidak mengeluarkan kas");
        assert_eq!(d.dashboard().unwrap().piutang_rupiah, 0);
        assert_eq!(d.stock_milli(a).unwrap(), 5_000);
    }

    #[test]
    fn s5_cogs_fifo_from_production_batches() {
        let d = db();
        let (bahan, _kemasan, menu) = setup_production(&d);
        d.produce(menu, 10_000, None, None).unwrap(); // HPP 3.500
        // Bahan naik: beli 5 kg @ 25.000/kg; avg bergerak (3x15 + 5x25)/8 = 21.250
        d.purchase_multi(&[pline(bahan, 5_000, 125_000)], false, None, None, None).unwrap();
        let r2 = d.produce(menu, 10_000, None, None).unwrap();
        // (2 x 21.250 + 10 x 500)/10 = 4.750
        assert_eq!(r2.hpp_rupiah, 4_750);
        // Jual 12: HPP terpakai = 10x3.500 + 2x4.750 = 44.500 (FIFO batch)
        let sale = d.checkout(&sinput(vec![cline(menu, 12_000)],
                                      vec![pay("tunai", 120_000)])).unwrap();
        assert_eq!(sale.cogs_rupiah, 44_500);
        assert_eq!(d.get_transaction(sale.transaction_id).unwrap().cogs_rupiah, 44_500);
        let prods = d.list_productions().unwrap();
        assert_eq!(prods[0].remaining_qty_milli, 8_000);
        assert_eq!(prods[1].remaining_qty_milli, 0);
        assert_eq!(d.laba_bersih().unwrap(), 120_000 - 44_500);
    }

    #[test]
    fn s6_kas_categories_prive_modal_laba_and_void_pembalik() {
        let d = db();
        // Acceptance: modal 500rb menaikkan saldo tanpa mengubah laba.
        d.record_cash("modal", 500_000, None, Some("modal awal"), Some("kas-1")).unwrap();
        assert_eq!(d.saldo().unwrap(), 500_000);
        assert_eq!(d.laba_bersih().unwrap(), 0);
        // Gas/listrik = biaya operasional kategori di Kas.
        let gas = d.record_cash("biaya", 50_000, Some("Gas"), Some("isi ulang"), None).unwrap();
        d.record_cash("biaya", 30_000, Some("Listrik"), None, None).unwrap();
        d.record_cash("pendapatan", 20_000, Some("Lainnya"), None, None).unwrap();
        assert_eq!(d.laba_bersih().unwrap(), -60_000);
        assert!(d.list_categories().unwrap().iter().any(|c| c.name == "Gas"));
        // Acceptance: prive 100rb menurunkan saldo, laba tetap.
        let laba = d.laba_bersih().unwrap();
        d.record_cash("prive", 100_000, None, Some("ambil pemilik"), None).unwrap();
        assert_eq!(d.laba_bersih().unwrap(), laba);
        assert_eq!(d.saldo().unwrap(), 500_000 - 50_000 - 30_000 + 20_000 - 100_000);
        // Saldo = ledger; riwayat kas saldo berjalan ujungnya = saldo.
        let ledger = d.cash_ledger_list(100).unwrap();
        assert_eq!(ledger[0].balance_rupiah, d.saldo().unwrap());
        assert!(ledger.iter().any(|e| e.category_name.as_deref() == Some("Gas")));
        // Void biaya = entri pembalik terlihat, void kedua ditolak.
        d.void(gas, "salah catat").unwrap();
        assert_eq!(d.laba_bersih().unwrap(), laba + 50_000);
        assert!(d.cash_ledger_list(100).unwrap().iter()
            .any(|e| e.kind.as_deref() == Some("void") && e.delta_rupiah == 50_000));
        assert!(d.void(gas, "lagi").is_err());
        // Idempotent record_cash.
        let a = d.record_cash("biaya", 10_000, Some("Transport"), None, Some("kas-2")).unwrap();
        let b = d.record_cash("biaya", 10_000, Some("Transport"), None, Some("kas-2")).unwrap();
        assert_eq!(a, b);
    }

    #[test]
    fn s6_close_cash_variance_minus_5000_anti_double_qris_excluded() {
        let d = db();
        d.modal(791_000, None).unwrap();
        let menu = d.create_item_full("Teh", "menu", "pcs", 10_000, 0, 5_000, 5_000).unwrap();
        d.checkout(&sinput(vec![cline(menu, 1_000)], vec![pay("qris", 10_000)])).unwrap();
        assert_eq!(d.saldo().unwrap(), 801_000, "saldo total termasuk QRIS");
        // Acceptance: selisih -5rb tercatat beralasan; expected hanya tunai laci.
        let c = d.close_cash_full("2026-12-17", 786_000, "selisih belum ketemu",
                                  Some("close-1")).unwrap();
        assert_eq!(c.expected_rupiah, 791_000);
        assert_eq!(c.variance_rupiah, -5_000);
        assert_eq!(d.saldo().unwrap(), 801_000, "selisih dicatat, saldo ledger utuh");
        // Anti-dobel hari sama; replay kunci sama = catatan yang sama.
        assert!(d.close_cash_full("2026-12-17", 786_000, "lagi", None).is_err());
        assert_eq!(d.close_cash_full("2026-12-17", 786_000, "selisih belum ketemu",
                                     Some("close-1")).unwrap().id, c.id);
        // Selisih tanpa catatan ditolak; tanpa selisih tercatat bersih.
        assert!(d.close_cash_full("2026-12-18", 1, "", None).is_err());
        let c2 = d.close_cash_full("2026-12-18", 791_000, "", None).unwrap();
        assert_eq!(c2.variance_rupiah, 0);
        assert_eq!(d.list_cash_closings().unwrap().len(), 2);
    }

    #[test]
    fn s6_piutang_hutang_alokasi_tertua_and_void_pelunasan() {
        let d = db();
        d.modal(1_000_000, None).unwrap();
        let menu = d.create_item_full("Nasi", "menu", "pcs", 10_000, 0, 20_000, 70_000).unwrap();
        let cust = d.save_customer(None, "Bu Ani", None, 0).unwrap();
        for qty in [3_000, 2_000] {
            let mut input = sinput(vec![cline(menu, qty)],
                                   vec![pay("bon", qty * 10)]);
            input.customer_id = Some(cust);
            d.checkout(&input).unwrap();
        }
        assert_eq!(d.dashboard().unwrap().piutang_rupiah, 50_000);
        // Bayar 40rb per pelanggan: alokasi bon tertua 30rb + 10rb.
        let saldo = d.saldo().unwrap();
        let r = d.pay_customer_bon(cust, 40_000, "tunai", Some("bon-pay")).unwrap();
        assert_eq!(r.allocations.len(), 2);
        assert_eq!(r.allocations[0].amount_rupiah, 30_000);
        assert_eq!(r.allocations[1].amount_rupiah, 10_000);
        assert_eq!(d.saldo().unwrap(), saldo + 40_000);
        assert_eq!(d.dashboard().unwrap().piutang_rupiah, 10_000);
        assert!(d.pay_customer_bon(cust, 20_000, "tunai", None).is_err(),
                "melebihi sisa bon ditolak");
        // Void pelunasan mengembalikan piutang + kas.
        d.void(r.transaction_id, "salah bayar").unwrap();
        assert_eq!(d.dashboard().unwrap().piutang_rupiah, 50_000);
        assert_eq!(d.saldo().unwrap(), saldo);
        // Hutang supplier: dua belanja hutang, bayar alokasi tertua.
        let bahan = d.create_item_full("Beras", "bahan", "kg", 0, 0, 0, 0).unwrap();
        d.purchase_multi(&[pline(bahan, 10_000, 100_000)], true,
                         Some("Toko Berkah"), None, None).unwrap();
        d.purchase_multi(&[pline(bahan, 5_000, 50_000)], true,
                         Some("Toko Berkah"), None, None).unwrap();
        assert_eq!(d.dashboard().unwrap().hutang_rupiah, 150_000);
        let sup = d.list_suppliers().unwrap()[0].clone();
        assert_eq!(sup.outstanding_rupiah, 150_000);
        let saldo = d.saldo().unwrap();
        let r = d.pay_supplier_hutang(sup.id, 120_000, "tunai", None).unwrap();
        assert_eq!(r.allocations[0].amount_rupiah, 100_000);
        assert_eq!(r.allocations[1].amount_rupiah, 20_000);
        assert_eq!(d.saldo().unwrap(), saldo - 120_000);
        assert_eq!(d.dashboard().unwrap().hutang_rupiah, 30_000);
        d.void(r.transaction_id, "salah").unwrap();
        assert_eq!(d.dashboard().unwrap().hutang_rupiah, 150_000);
        assert_eq!(d.saldo().unwrap(), saldo);
    }

    #[test]
    fn s456_reset_clears_new_tables() {
        let d = db();
        let (_b, _k, menu) = setup_production(&d);
        d.produce(menu, 10_000, None, None).unwrap();
        d.hold_order("Meja 1", "{}", 0, None).unwrap();
        d.save_cart_draft("{}").unwrap();
        d.save_package(None, "Paket", 1_000, &[
            PackageComponentInput { item_id: menu, qty_milli: 1_000 }]).unwrap();
        d.reset_all_data().unwrap();
        assert!(d.list_productions().unwrap().is_empty());
        assert!(d.list_recipes().unwrap().is_empty());
        assert!(d.list_packages(true).unwrap().is_empty());
        assert!(d.list_held_orders().unwrap().is_empty());
        assert!(d.get_cart_draft().unwrap().is_none());
        assert!(d.list_customers().unwrap().is_empty());
        assert_eq!(d.saldo().unwrap(), 0);
    }

    #[test]
    fn s456_idempotency_checkout_opname_and_void_dp_payment() {
        let d = db();
        d.modal(500_000, None).unwrap();
        let menu = d.create_item_full2("Teh", "menu", "pcs", 10_000, 0, 10_000,
                                       30_000, Some("8999"), 8_000, 10_000).unwrap();
        assert_eq!(d.find_item_by_barcode("8999").unwrap().unwrap().id, menu);
        let mut input = sinput(vec![cline(menu, 1_000)], vec![pay("tunai", 10_000)]);
        input.idempotency_key = Some("co-1".into());
        let a = d.checkout(&input).unwrap();
        let b = d.checkout(&input).unwrap();
        assert_eq!(a.transaction_id, b.transaction_id, "checkout dobel-ketuk satu tx");
        assert_eq!(d.stock_milli(menu).unwrap(), 9_000);
        let o1 = d.opname_with_key(menu, 8_000, "rusak", Some("op-1")).unwrap();
        let o2 = d.opname_with_key(menu, 8_000, "rusak", Some("op-1")).unwrap();
        assert_eq!(o1, o2);
        assert_eq!(d.stock_milli(menu).unwrap(), 8_000);
        // Void pelunasan DP mengembalikan sisa DP + kas.
        let dp = d.create_dp(&CreateDpInput {
            customer_name: Some("Pak Budi".into()), total_rupiah: 100_000,
            dp_rupiah: 30_000, method: "tunai".into(), ..Default::default()
        }).unwrap();
        let dp = d.pay_dp(dp.id, 20_000, "tunai", None).unwrap();
        assert_eq!(dp.remaining_rupiah, 50_000);
        let pelunasan = d.list_transactions(Some("pelunasan")).unwrap()[0].id;
        let saldo = d.saldo().unwrap();
        d.void(pelunasan, "salah bayar").unwrap();
        assert_eq!(d.get_dp(dp.id).unwrap().remaining_rupiah, 70_000);
        assert_eq!(d.saldo().unwrap(), saldo - 20_000);
    }

    // --- Sprint 12: migrasi DB lama (0001) -> skema penuh + DB kosong ---
    fn temp_db_path(tag: &str) -> PathBuf {
        use std::sync::atomic::{AtomicU64, Ordering};
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let n = SEQ.fetch_add(1, Ordering::SeqCst);
        std::env::temp_dir().join(format!(
            "usahaku-migrasi-{tag}-{}-{n}.db", std::process::id()))
    }
    fn cleanup_db(path: &PathBuf) {
        for suffix in ["", "-wal", "-shm", "-journal"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", path.display()));
        }
    }
    fn q1(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn migrasi_db_0001_ke_penuh_data_dan_invariant_utuh() {
        let path = temp_db_path("lama");
        cleanup_db(&path);
        // Bangun DB persis seperti perangkat lama: hanya 0001 + versi 1
        // tercatat, lalu isi data usaha lewat kolom-kolom skema 0001 saja.
        let (saldo_lama, stok_beras_lama, stok_geprek_lama, laba_lama) = {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
                 CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY);")
                .unwrap();
            conn.execute_batch(MIGRATIONS[0]).unwrap();
            conn.execute("INSERT INTO schema_migrations(version) VALUES(1)", []).unwrap();
            conn.execute_batch(
                "INSERT INTO profile(id,owner_name,store_name,business_type,opening_cash_rupiah)
                   VALUES(1,'Arjuna','Warung Lama','kuliner',500000);
                 INSERT INTO auth(id,pin_hash,recovery_code_hash,recovery_help_enabled)
                   VALUES(1,'hash-lama-bukan-pin','hash-pemulihan-lama',1);
                 INSERT INTO items(id,sku,name,kind,unit,sell_price_rupiah,avg_cost_rupiah,min_stock_milli)
                   VALUES(1,'BRS','Beras','bahan','kg',0,14000,5000),
                         (2,'GPR','Ayam Geprek','menu','pcs',15000,7400,2000);
                 INSERT INTO item_units(item_id,unit_name,factor_milli) VALUES(1,'karung',25000);
                 INSERT INTO item_aliases(item_id,alias) VALUES(1,'BRS 25KG');
                 INSERT INTO customers(id,name,whatsapp,bon_limit_rupiah)
                   VALUES(1,'Pak Budi','081200000000',100000);
                 INSERT INTO suppliers(id,name) VALUES(1,'Toko Beras Jaya');
                 INSERT INTO transactions(id,kind,total_rupiah,cogs_rupiah,idempotency_key,note)
                   VALUES(1,'modal',500000,0,'opening-cash','kas awal');
                 INSERT INTO transactions(id,kind,total_rupiah,supplier_id)
                   VALUES(2,'belanja',140000,1);
                 INSERT INTO transactions(id,kind,total_rupiah,cogs_rupiah,customer_id)
                   VALUES(3,'penjualan',30000,14800,1);
                 INSERT INTO transactions(id,kind,total_rupiah,category_id)
                   VALUES(4,'biaya',50000,1);
                 INSERT INTO transactions(id,kind,total_rupiah,cogs_rupiah,customer_id)
                   VALUES(5,'penjualan',15000,7400,1);
                 INSERT INTO transactions(id,kind,total_rupiah,cogs_rupiah,ref_transaction_id)
                   VALUES(6,'retur',15000,7400,3);
                 INSERT INTO transaction_lines(transaction_id,item_id,qty_milli,unit_price_rupiah) VALUES
                   (2,1,10000,14000),(3,2,2000,15000),(5,2,1000,15000),(6,2,1000,15000);
                 INSERT INTO payments(transaction_id,method,amount_rupiah) VALUES
                   (3,'tunai',30000),(5,'bon',15000);
                 INSERT INTO stock_ledger(item_id,delta_milli,avg_cost_rupiah,transaction_id,reason) VALUES
                   (1,10000,14000,2,'belanja'),(2,20000,7400,NULL,'stok awal'),
                   (2,-2000,7400,3,'penjualan'),(2,-1000,7400,5,'penjualan bon'),
                   (2,1000,7400,6,'retur');
                 INSERT INTO cash_ledger(delta_rupiah,transaction_id,reason) VALUES
                   (500000,1,'kas awal'),(-140000,2,'belanja'),(30000,3,'penjualan'),
                   (-50000,4,'gas'),(-15000,6,'retur');
                 INSERT INTO receivables(customer_id,transaction_id,amount_rupiah,remaining_rupiah)
                   VALUES(1,5,15000,15000);
                 INSERT INTO receipt_photos(path,sha256,transaction_id,compressed)
                   VALUES('/lama/struk.jpg','sha-lama-001',2,1);
                 INSERT INTO print_queue(payload,status) VALUES('struk lama','queued');
                 INSERT INTO notifications(kind,title,body) VALUES('info','Halo','dari skema lama');
                 UPDATE settings SET value='gelap' WHERE key='theme';")
                .unwrap();
            (q1(&conn, "SELECT COALESCE(SUM(delta_rupiah),0) FROM cash_ledger"),
             q1(&conn, "SELECT COALESCE(SUM(delta_milli),0) FROM stock_ledger WHERE item_id=1"),
             q1(&conn, "SELECT COALESCE(SUM(delta_milli),0) FROM stock_ledger WHERE item_id=2"),
             q1(&conn, "SELECT COALESCE(SUM(CASE kind
                   WHEN 'penjualan' THEN total_rupiah-cogs_rupiah
                   WHEN 'pendapatan' THEN total_rupiah
                   WHEN 'biaya' THEN -total_rupiah
                   WHEN 'retur' THEN -(total_rupiah-cogs_rupiah) ELSE 0 END),0)
                 FROM transactions WHERE status='posted'"))
        };
        assert_eq!((saldo_lama, stok_beras_lama, stok_geprek_lama, laba_lama),
                   (325_000, 10_000, 18_000, -34_800));

        // Buka dengan core sekarang: 0002..0005 harus jalan di atas data lama.
        let d = Db::open(path.to_str().unwrap()).unwrap();
        let versions: Vec<i64> = {
            let mut st = d.0.prepare(
                "SELECT version FROM schema_migrations ORDER BY version").unwrap();
            st.query_map([], |r| r.get(0)).unwrap()
                .collect::<std::result::Result<_, _>>().unwrap()
        };
        assert_eq!(versions, vec![1, 2, 3, 4, 5]);
        assert_eq!(versions.len(), MIGRATIONS_LEN);

        // Invariant saldo/stok/laba/piutang sama persis dengan sebelum migrasi.
        assert_eq!(d.saldo().unwrap(), saldo_lama);
        assert_eq!(d.stock_milli(1).unwrap(), stok_beras_lama);
        assert_eq!(d.stock_milli(2).unwrap(), stok_geprek_lama);
        assert_eq!(d.laba_bersih().unwrap(), laba_lama);
        assert_eq!(d.dashboard().unwrap().piutang_rupiah, 15_000);

        // Profil/item/transaksi/ledger lama utuh; kolom baru berdefault aman.
        let p = d.get_profile().unwrap();
        assert!(p.exists && p.owner_name == "Arjuna" && p.store_name == "Warung Lama"
                && p.opening_cash_rupiah == 500_000);
        let items = d.list_items(true).unwrap();
        assert_eq!(items.len(), 2);
        let beras = items.iter().find(|i| i.id == 1).unwrap();
        assert_eq!((beras.avg_cost_rupiah, beras.min_stock_milli, beras.stock_milli),
                   (14_000, 5_000, 10_000));
        assert!(beras.barcode.is_none() && beras.wholesale_price_rupiah == 0
                && beras.wholesale_min_qty_milli == 10_000);
        assert_eq!(beras.units.len(), 1);
        assert_eq!(beras.units[0].factor_milli, 25_000);
        assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM transactions"), 6);
        assert_eq!(q1(&d.0, "SELECT SUM(total_rupiah) FROM transactions"), 750_000);
        assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM transaction_lines"), 4);
        assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM payments"), 2);
        assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM stock_ledger"), 5);
        assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM cash_ledger"), 5);
        // Auth lama tidak hilang; kolom S8 berdefault.
        assert_eq!(d.0.query_row(
            "SELECT pin_hash || '|' || auto_lock_minutes || '|' || lockout_count FROM auth",
            [], |r| r.get::<_, String>(0)).unwrap(), "hash-lama-bukan-pin|5|0");
        // Rebuild 0005: alias ternormalisasi, foto lama path/sha utuh.
        assert_eq!(d.0.query_row(
            "SELECT alias || '|' || normalized_alias || '|' || supplier_key FROM item_aliases",
            [], |r| r.get::<_, String>(0)).unwrap(), "BRS 25KG|brs 25kg|");
        assert_eq!(d.0.query_row(
            "SELECT path || '|' || sha256 || '|' || COALESCE(data,'-') FROM receipt_photos",
            [], |r| r.get::<_, String>(0)).unwrap(), "/lama/struk.jpg|sha-lama-001|-");
        // 0004 menormalisasi antrean cetak lama; 0005 backfill retur lama.
        assert_eq!(d.0.query_row("SELECT status FROM print_queue", [],
            |r| r.get::<_, String>(0)).unwrap(), "pending");
        assert_eq!(q1(&d.0,
            "SELECT COALESCE(SUM(qty_milli),0) FROM retur_lines WHERE transaction_id=6"), 1_000);
        // Setting lama menang atas default baru; setting baru ikut terpasang.
        assert_eq!(d.0.query_row("SELECT value FROM settings WHERE key='theme'", [],
            |r| r.get::<_, String>(0)).unwrap(), "gelap");
        assert_eq!(d.0.query_row("SELECT value FROM settings WHERE key='target_margin_bp'", [],
            |r| r.get::<_, String>(0)).unwrap(), "5500");
        assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM notifications"), 1);
        assert_eq!(d.0.query_row("PRAGMA integrity_check", [],
            |r| r.get::<_, String>(0)).unwrap(), "ok");
        assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM pragma_foreign_key_check"), 0);

        // Aplikasi tetap bisa transaksi di atas DB hasil migrasi.
        d.sale(&[SaleLine { item_id: 2, qty_milli: 1_000, unit_price_rupiah: 15_000 }],
               &[pay("tunai", 15_000)], None, None).unwrap();
        assert_eq!(d.stock_milli(2).unwrap(), 17_000);
        assert_eq!(d.saldo().unwrap(), saldo_lama + 15_000);
        drop(d);

        // Buka ulang: migrasi idempoten, tidak ada versi/data dobel.
        let d = Db::open(path.to_str().unwrap()).unwrap();
        assert_eq!(q1(&d.0, "SELECT MAX(version) FROM schema_migrations"), 5);
        assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM schema_migrations"), 5);
        assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM items"), 2);
        assert_eq!(d.saldo().unwrap(), saldo_lama + 15_000);
        drop(d);
        cleanup_db(&path);
    }

    #[test]
    fn migrasi_db_kosong_fresh_dan_file_nol_byte() {
        for (tag, buat_file_kosong) in [("fresh", false), ("nolbyte", true)] {
            let path = temp_db_path(tag);
            cleanup_db(&path);
            if buat_file_kosong { std::fs::write(&path, b"").unwrap(); }
            let d = Db::open(path.to_str().unwrap()).unwrap();
            assert_eq!(q1(&d.0, "SELECT MAX(version) FROM schema_migrations"),
                       MIGRATIONS_LEN as i64);
            assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM schema_migrations"),
                       MIGRATIONS_LEN as i64);
            assert!(!d.get_profile().unwrap().exists);
            assert_eq!(d.saldo().unwrap(), 0);
            assert_eq!(d.laba_bersih().unwrap(), 0);
            assert!(d.list_items(true).unwrap().is_empty());
            // Seed 0001 tetap ada di DB fresh.
            assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM expense_categories"), 6);
            assert_eq!(d.0.query_row("PRAGMA integrity_check", [],
                |r| r.get::<_, String>(0)).unwrap(), "ok");
            assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM pragma_foreign_key_check"), 0);
            drop(d);
            // Reopen fresh DB juga idempoten.
            let d = Db::open(path.to_str().unwrap()).unwrap();
            assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM schema_migrations"),
                       MIGRATIONS_LEN as i64);
            assert_eq!(q1(&d.0, "SELECT COUNT(*) FROM expense_categories"), 6);
            drop(d);
            cleanup_db(&path);
        }
    }
}
