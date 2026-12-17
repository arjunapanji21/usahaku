//! UsahaKu ledger core. Money = integer rupiah, qty = integer milli-units.
//! Balances and stock are always derived from ledger tables.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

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
];

pub struct Db(pub Connection);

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
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Dashboard {
    pub saldo_rupiah: i64, pub laba_bersih_rupiah: i64,
    pub piutang_rupiah: i64, pub hutang_rupiah: i64, pub item_count: i64,
    pub penjualan_hari_ini_rupiah: i64, pub low_stock_count: i64,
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
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PurchaseLine {
    pub item_id: i64, pub qty_milli: i64, pub total_cost_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TxLine {
    pub item_id: i64, pub item_name: String, pub unit: String,
    pub qty_milli: i64, pub unit_price_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TxDetail {
    pub id: i64, pub kind: String, pub total_rupiah: i64, pub status: String,
    pub note: Option<String>, pub void_reason: Option<String>, pub created_at: String,
    pub lines: Vec<TxLine>, pub payments: Vec<Payment>,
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
        Self::init(conn)
    }
    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }
    fn init(mut conn: Connection) -> Result<Self> {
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
        Ok(Db(conn))
    }

    fn tx_id_by_key(&self, key: &str) -> Result<Option<i64>> {
        Ok(self.0.query_row(
            "SELECT id FROM transactions WHERE idempotency_key=?1", [key], |r| r.get(0))
            .optional()?)
    }
    fn new_tx(&self, kind: &str, total: i64, cogs: i64, key: Option<&str>) -> Result<i64> {
        self.0.execute(
            "INSERT INTO transactions(kind,total_rupiah,cogs_rupiah,idempotency_key)
             VALUES(?1,?2,?3,?4)", params![kind, total, cogs, key])?;
        Ok(self.0.last_insert_rowid())
    }
    fn cash(&self, delta: i64, tx: i64, reason: &str) -> Result<()> {
        self.0.execute(
            "INSERT INTO cash_ledger(delta_rupiah,transaction_id,reason) VALUES(?1,?2,?3)",
            params![delta, tx, reason])?;
        Ok(())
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
        let recent = self.tx_summaries("kind <> 'void'", 10)?;
        Ok(Dashboard {
            saldo_rupiah: self.saldo()?,
            laba_bersih_rupiah: self.laba_bersih()?,
            piutang_rupiah: q("SELECT COALESCE(SUM(remaining_rupiah),0) FROM receivables WHERE status='open'")?,
            hutang_rupiah: q("SELECT COALESCE(SUM(remaining_rupiah),0) FROM payables WHERE status='open'")?,
            item_count: q("SELECT COUNT(*) FROM items WHERE active=1")?,
            penjualan_hari_ini_rupiah: penjualan_hari_ini,
            low_stock_count: self.low_stock_count()?,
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

    /// Sale with split payments. Portions must sum to the total exactly.
    /// 'bon' portion becomes a receivable and does not touch saldo.
    pub fn sale(&self, lines: &[SaleLine], payments: &[Payment],
                customer: Option<i64>, key: Option<&str>) -> Result<i64> {
        if let Some(k) = key { if let Some(id) = self.tx_id_by_key(k)? { return Ok(id); } }
        let total: i64 = lines.iter().map(|l| l.qty_milli * l.unit_price_rupiah / 1000).sum();
        let paid: i64 = payments.iter().map(|p| p.amount_rupiah).sum();
        if paid != total { return invalid("jumlah pembayaran harus sama persis dengan total"); }
        let mut cogs = 0i64;
        for l in lines {
            let avg: i64 = self.0.query_row(
                "SELECT avg_cost_rupiah FROM items WHERE id=?1", [l.item_id], |r| r.get(0))?;
            cogs += l.qty_milli * avg / 1000;
        }
        let tx = self.new_tx("penjualan", total, cogs, key)?;
        self.0.execute("UPDATE transactions SET customer_id=?1 WHERE id=?2", params![customer, tx])?;
        for l in lines {
            let avg: i64 = self.0.query_row(
                "SELECT avg_cost_rupiah FROM items WHERE id=?1", [l.item_id], |r| r.get(0))?;
            self.stock_move(l.item_id, -l.qty_milli, avg, tx, "penjualan")?;
            self.0.execute(
                "INSERT INTO transaction_lines(transaction_id,item_id,qty_milli,unit_price_rupiah)
                 VALUES(?1,?2,?3,?4)", params![tx, l.item_id, l.qty_milli, l.unit_price_rupiah])?;
        }
        for p in payments {
            self.0.execute(
                "INSERT INTO payments(transaction_id,method,amount_rupiah) VALUES(?1,?2,?3)",
                params![tx, p.method, p.amount_rupiah])?;
            match p.method.as_str() {
                "tunai" | "qris" => self.cash(p.amount_rupiah, tx, "penjualan")?,
                "bon" => {
                    self.0.execute(
                        "INSERT INTO receivables(customer_id,transaction_id,amount_rupiah,remaining_rupiah)
                         VALUES(?1,?2,?3,?3)", params![customer, tx, p.amount_rupiah])?;
                }
                _ => return invalid("metode pembayaran tidak dikenal"),
            }
        }
        Ok(tx)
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
        let remaining: i64 = self.0.query_row(
            "SELECT remaining_rupiah FROM receivables WHERE id=?1 AND status='open'",
            [receivable], |r| r.get(0)).optional()?
            .ok_or_else(|| Error::Invalid("piutang tidak ditemukan/sudah lunas".into()))?;
        if amount <= 0 || amount > remaining { return invalid("nominal bayar bon tidak valid"); }
        let tx = self.new_tx("pelunasan", amount, 0, None)?;
        self.cash(amount, tx, "bayar bon")?;
        let left = remaining - amount;
        self.0.execute(
            "UPDATE receivables SET remaining_rupiah=?1, status=?2 WHERE id=?3",
            params![left, if left == 0 { "paid" } else { "open" }, receivable])?;
        Ok(())
    }
    pub fn pay_payable(&self, payable: i64, amount: i64) -> Result<()> {
        let remaining: i64 = self.0.query_row(
            "SELECT remaining_rupiah FROM payables WHERE id=?1 AND status='open'",
            [payable], |r| r.get(0)).optional()?
            .ok_or_else(|| Error::Invalid("hutang tidak ditemukan/sudah lunas".into()))?;
        if amount <= 0 || amount > remaining { return invalid("nominal bayar hutang tidak valid"); }
        let tx = self.new_tx("pelunasan", amount, 0, None)?;
        self.cash(-amount, tx, "bayar hutang supplier")?;
        let left = remaining - amount;
        self.0.execute(
            "UPDATE payables SET remaining_rupiah=?1, status=?2 WHERE id=?3",
            params![left, if left == 0 { "paid" } else { "open" }, payable])?;
        Ok(())
    }

    /// Void = reversal entries + status flip. Second void is rejected.
    pub fn void(&self, tx_id: i64, reason: &str) -> Result<i64> {
        if reason.trim().is_empty() { return invalid("void wajib beralasan"); }
        let (kind, status): (String, String) = self.0.query_row(
            "SELECT kind,status FROM transactions WHERE id=?1", [tx_id],
            |r| Ok((r.get(0)?, r.get(1)?))).optional()?
            .ok_or_else(|| Error::Invalid("transaksi tidak ditemukan".into()))?;
        if status == "voided" { return invalid("transaksi sudah di-void"); }
        if kind == "void" { return invalid("entri void tidak bisa di-void"); }
        let reversal = self.new_tx("void", 0, 0, None)?;
        self.0.execute(
            "UPDATE transactions SET ref_transaction_id=?1, void_reason=?2 WHERE id=?3",
            params![tx_id, reason, reversal])?;
        let mut stmt = self.0.prepare(
            "SELECT item_id,delta_milli,avg_cost_rupiah FROM stock_ledger WHERE transaction_id=?1")?;
        let stock_rows: Vec<(i64, i64, i64)> = stmt.query_map([tx_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        for (item, delta, avg) in stock_rows {
            self.stock_move(item, -delta, avg, reversal, "void")?;
        }
        let mut stmt = self.0.prepare(
            "SELECT delta_rupiah FROM cash_ledger WHERE transaction_id=?1")?;
        let cash_rows: Vec<i64> = stmt.query_map([tx_id], |r| r.get(0))?
            .collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        for delta in cash_rows { self.cash(-delta, reversal, "void")?; }
        self.0.execute(
            "UPDATE receivables SET status='voided', remaining_rupiah=0
             WHERE transaction_id=?1 AND status='open'", [tx_id])?;
        self.0.execute(
            "UPDATE payables SET status='voided', remaining_rupiah=0
             WHERE transaction_id=?1 AND status='open'", [tx_id])?;
        self.0.execute("UPDATE transactions SET status='voided' WHERE id=?1", [tx_id])?;
        self.0.execute("INSERT INTO audit_log(action,detail) VALUES('void',?1)",
            [format!("tx {tx_id}: {reason}")])?;
        Ok(reversal)
    }

    /// Return against a sale: stock back, cash out, one retur per sale.
    pub fn retur(&self, sale_tx: i64, lines: &[SaleLine], reason: &str) -> Result<i64> {
        if reason.trim().is_empty() { return invalid("retur wajib beralasan"); }
        let total: i64 = lines.iter().map(|l| l.qty_milli * l.unit_price_rupiah / 1000).sum();
        let mut cogs = 0i64;
        for l in lines {
            let avg: i64 = self.0.query_row(
                "SELECT avg_cost_rupiah FROM items WHERE id=?1", [l.item_id], |r| r.get(0))?;
            cogs += l.qty_milli * avg / 1000;
        }
        // unique partial index enforces anti-double at the database level
        let tx = self.new_tx("retur", total, cogs, None)
            .map_err(|_| Error::Invalid("transaksi ini sudah pernah diretur".into()))?;
        self.0.execute(
            "UPDATE transactions SET ref_transaction_id=?1, note=?2 WHERE id=?3",
            params![sale_tx, reason, tx])?;
        for l in lines {
            let avg: i64 = self.0.query_row(
                "SELECT avg_cost_rupiah FROM items WHERE id=?1", [l.item_id], |r| r.get(0))?;
            self.stock_move(l.item_id, l.qty_milli, avg, tx, "retur")?;
        }
        self.cash(-total, tx, "retur")?;
        Ok(tx)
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
        let expected = self.saldo()?;
        self.0.execute(
            "INSERT INTO cash_closings(closing_date,expected_rupiah,physical_rupiah,variance_rupiah,note)
             VALUES(?1,?2,?3,?4,?5)",
            params![date, expected, physical, physical - expected, note])?;
        Ok(physical - expected)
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
                       AND t.status='posted')
             FROM items i WHERE {where_clause} ORDER BY {order}");
        let mut stmt = self.0.prepare(&sql)?;
        let mut items: Vec<Item> = stmt.query_map([], |r| Ok(Item {
            id: r.get(0)?, name: r.get(1)?, kind: r.get(2)?, unit: r.get(3)?,
            sell_price_rupiah: r.get(4)?, avg_cost_rupiah: r.get(5)?,
            stock_milli: r.get(6)?, min_stock_milli: r.get(7)?,
            active: r.get::<_, i64>(8)? != 0,
            last_buy_price_rupiah: r.get(9)?, usage_count: r.get(10)?,
            units: Vec::new(),
        }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        for item in &mut items {
            let mut stmt = self.0.prepare(
                "SELECT unit_name,factor_milli FROM item_units
                 WHERE item_id=?1 ORDER BY unit_name")?;
            item.units = stmt.query_map([item.id], |r| Ok(ItemUnit {
                unit_name: r.get(0)?, factor_milli: r.get(1)?,
            }))?.collect::<std::result::Result<_, _>>()?;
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
            "SELECT id,kind,total_rupiah,status,note,created_at FROM transactions
             WHERE {where_clause} ORDER BY id DESC LIMIT {limit}"))?;
        let rows = stmt.query_map([], |r| Ok(TxSummary {
            id: r.get(0)?, kind: r.get(1)?, total_rupiah: r.get(2)?,
            status: r.get(3)?, note: r.get(4)?, created_at: r.get(5)?,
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
                self.tx_summaries(&format!("kind='{k}'"), 100)
            }
        }
    }

    pub fn get_transaction(&self, id: i64) -> Result<TxDetail> {
        let mut detail = self.0.query_row(
            "SELECT id,kind,total_rupiah,status,note,void_reason,created_at
             FROM transactions WHERE id=?1", [id],
            |r| Ok(TxDetail {
                id: r.get(0)?, kind: r.get(1)?, total_rupiah: r.get(2)?,
                status: r.get(3)?, note: r.get(4)?, void_reason: r.get(5)?,
                created_at: r.get(6)?, lines: Vec::new(), payments: Vec::new(),
            })).optional()?
            .ok_or_else(|| Error::Invalid("transaksi tidak ditemukan".into()))?;
        // Void entries carry the reason on the reversal row; surface it on
        // the voided original too.
        if detail.void_reason.is_none() && detail.status == "voided" {
            detail.void_reason = self.0.query_row(
                "SELECT void_reason FROM transactions
                 WHERE ref_transaction_id=?1 AND kind='void' ORDER BY id DESC LIMIT 1",
                [id], |r| r.get(0)).optional()?.flatten();
        }
        let mut stmt = self.0.prepare(
            "SELECT tl.item_id,i.name,i.unit,tl.qty_milli,tl.unit_price_rupiah
             FROM transaction_lines tl JOIN items i ON i.id=tl.item_id
             WHERE tl.transaction_id=?1 ORDER BY tl.id")?;
        detail.lines = stmt.query_map([id], |r| Ok(TxLine {
            item_id: r.get(0)?, item_name: r.get(1)?, unit: r.get(2)?,
            qty_milli: r.get(3)?, unit_price_rupiah: r.get(4)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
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
                 DELETE FROM payments;
                 DELETE FROM transaction_lines;
                 DELETE FROM stock_ledger;
                 DELETE FROM cash_ledger;
                 DELETE FROM receivables;
                 DELETE FROM payables;
                 DELETE FROM cash_closings;
                 DELETE FROM print_queue;
                 DELETE FROM receipt_photos;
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
                 DELETE FROM recovery_requests;")?;
            Ok(())
        })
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
}
