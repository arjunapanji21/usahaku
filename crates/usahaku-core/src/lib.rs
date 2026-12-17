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

const MIGRATIONS: &[&str] = &[include_str!("../migrations/0001_init.sql")];

pub struct Db(pub Connection);

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Item {
    pub id: i64, pub name: String, pub kind: String, pub unit: String,
    pub sell_price_rupiah: i64, pub avg_cost_rupiah: i64, pub stock_milli: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Dashboard {
    pub saldo_rupiah: i64, pub laba_bersih_rupiah: i64,
    pub piutang_rupiah: i64, pub hutang_rupiah: i64, pub item_count: i64,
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
    pub fn add_item_unit(&self, item: i64, unit_name: &str, factor_milli: i64) -> Result<()> {
        self.0.execute(
            "INSERT INTO item_units(item_id,unit_name,factor_milli) VALUES(?1,?2,?3)",
            params![item, unit_name, factor_milli])?;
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
        Ok(Dashboard {
            saldo_rupiah: self.saldo()?,
            laba_bersih_rupiah: self.laba_bersih()?,
            piutang_rupiah: q("SELECT COALESCE(SUM(remaining_rupiah),0) FROM receivables WHERE status='open'")?,
            hutang_rupiah: q("SELECT COALESCE(SUM(remaining_rupiah),0) FROM payables WHERE status='open'")?,
            item_count: q("SELECT COUNT(*) FROM items WHERE active=1")?,
        })
    }
    pub fn list_items(&self) -> Result<Vec<Item>> {
        let mut stmt = self.0.prepare(
            "SELECT i.id,i.name,i.kind,i.unit,i.sell_price_rupiah,i.avg_cost_rupiah,
                    COALESCE((SELECT SUM(delta_milli) FROM stock_ledger WHERE item_id=i.id),0)
             FROM items i WHERE i.active=1 ORDER BY i.name")?;
        let rows = stmt.query_map([], |r| Ok(Item {
            id: r.get(0)?, name: r.get(1)?, kind: r.get(2)?, unit: r.get(3)?,
            sell_price_rupiah: r.get(4)?, avg_cost_rupiah: r.get(5)?, stock_milli: r.get(6)?,
        }))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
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
        // weighted average in milli-units to avoid float
        let new_avg = if old_qty + qty_milli > 0 {
            (old_qty * old_avg + total_cost * 1000) / (old_qty + qty_milli)
        } else { 0 };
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

    pub fn set_profile(&self, owner: &str, store: &str, business_type: &str, opening_cash: i64) -> Result<()> {
        self.0.execute(
            "INSERT INTO profile(id,owner_name,store_name,business_type,opening_cash_rupiah)
             VALUES(1,?1,?2,?3,?4)
             ON CONFLICT(id) DO UPDATE SET owner_name=?1,store_name=?2,business_type=?3",
            params![owner, store, business_type, opening_cash])?;
        if opening_cash != 0 && self.saldo()? == 0 {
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
}
