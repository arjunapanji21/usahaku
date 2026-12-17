//! Sprint 7+8+9 core UsahaKu.
//!
//! S7 Laporan keuangan + export CSV dari ledger yang sama dengan dashboard
//!    (satu sumber hitung). Penjualan − HPP tercatat saat jual = Untung
//!    Kotor; + pendapatan lain − biaya operasional (gas/listrik di sini,
//!    kemasan sudah di HPP lewat produksi) = Untung Bersih. Prive/modal
//!    terpisah, bon/hutang posisi — tidak menggeser laba.
//! S8 PIN 6 digit (hash argon2, PIN lemah ditolak, lockout persisten),
//!    kode pemulihan sekali tampil (hash argon2 saja), Bantuan Pemulihan
//!    (file permintaan tanpa data usaha -> token Ed25519 admin sekali
//!    pakai, terikat device+request, kedaluwarsa 24 jam), backup
//!    terenkripsi PIN wajib (.usahaku: argon2id + AES-256-GCM, snapshot
//!    SQLite konsisten), uji restore + restore penuh atomik.
//!    Keputusan v1 (DESIGN.md §4): PIN = kunci aplikasi + proteksi file
//!    backup, BUKAN enkripsi database penuh.
//! S9 QRIS EMVCo (parse/validasi TLV+CRC16, dinamis 11->12 + tag 54),
//!    antrean cetak + builder ESC/POS + logo raster 1-bit di balik
//!    `PrinterPort`. Bridge Bluetooth nyata ada di lapisan native
//!    (belum diklaim di core).
//!
//! Uang = integer rupiah, qty = integer mili-satuan, tanggal periode =
//! tanggal lokal `YYYY-MM-DD` inklusif (created_at UTC dibucket
//! `date(created_at,'localtime')`, sama seperti dashboard).

use super::{invalid, Db, Error, Result};
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use rand::rngs::OsRng;
use rand::RngCore;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

/* ================================================================== */
/* Helper umum                                                         */
/* ================================================================== */

pub(crate) fn now_epoch() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64).unwrap_or(0)
}
fn rand_bytes(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    OsRng.fill_bytes(&mut b);
    b
}
fn hex(bytes: &[u8]) -> String { bytes.iter().map(|b| format!("{b:02x}")).collect() }
fn unhex(s: &str) -> Result<Vec<u8>> {
    if s.len() % 2 != 0 { return invalid("hex tidak valid"); }
    (0..s.len()).step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16)
            .map_err(|_| Error::Invalid("hex tidak valid".into())))
        .collect()
}
/// Epoch -> "YYYY-MM-DD HH:MM:SS" UTC (tanpa crate tanggal).
fn epoch_to_iso(epoch: i64) -> String {
    let days = epoch.div_euclid(86400);
    let secs = epoch.rem_euclid(86400);
    // Algoritma civil-from-days (Howard Hinnant).
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02} UTC",
            secs / 3600, (secs % 3600) / 60, secs % 60)
}
fn validate_date(s: &str) -> Result<()> {
    let ok = s.len() == 10 && s.chars().enumerate().all(|(i, c)|
        if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() });
    if !ok { return invalid("tanggal harus format YYYY-MM-DD"); }
    Ok(())
}
fn validate_period(start: &str, end: &str) -> Result<()> {
    validate_date(start)?;
    validate_date(end)?;
    if start > end { return invalid("tanggal mulai tidak boleh setelah tanggal selesai"); }
    Ok(())
}

/// File teks yang dikembalikan ke frontend untuk dibagikan/disimpan
/// (CSV, .usahaku-recovery). Isi persis yang ditulis ke file.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TextFile { pub filename: String, pub content: String }

/* ================================================================== */
/* S7 — Laporan keuangan                                               */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CategoryAmount { pub category_name: String, pub total_rupiah: i64 }
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProductSales {
    /// None untuk baris paket.
    pub item_id: Option<i64>, pub name: String,
    /// Qty bersih terjual (penjualan − retur), mili-satuan.
    pub qty_milli: i64,
    /// Omzet baris bersih retur, sebelum diskon total transaksi
    /// (diskon total tidak dialokasikan per produk).
    pub omzet_rupiah: i64,
    /// HPP bersih tercatat saat jual (penjualan − retur).
    pub hpp_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct InsightBiayaPerPcs {
    pub window_start: String, pub window_end: String,
    pub biaya_operasional_rupiah: i64,
    pub pcs_terjual_milli: i64,
    /// None bila belum ada pcs terjual dalam 30 hari.
    pub biaya_per_pcs_rupiah: Option<i64>,
    pub catatan: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Report {
    pub start_date: String, pub end_date: String,
    /// False = periode kosong; frontend menampilkan empty state jujur,
    /// bukan angka nol yang menyamar sebagai hasil usaha.
    pub has_data: bool,
    pub penjualan_rupiah: i64,
    pub retur_rupiah: i64,
    pub penjualan_bersih_rupiah: i64,
    /// HPP bersih dari cogs yang tercatat saat penjualan (bukan harga
    /// sekarang): cogs penjualan − cogs retur.
    pub hpp_rupiah: i64,
    pub untung_kotor_rupiah: i64,
    pub pendapatan_lain_rupiah: i64,
    pub biaya_operasional_rupiah: i64,
    pub biaya_per_kategori: Vec<CategoryAmount>,
    pub untung_bersih_rupiah: i64,
    /// Terpisah dari laba.
    pub prive_rupiah: i64, pub modal_rupiah: i64,
    /// Posisi saat ini (bukan periode): sisa bon/hutang terbuka.
    pub piutang_rupiah: i64, pub hutang_rupiah: i64,
    /// Saldo saat ini dari cash ledger.
    pub saldo_rupiah: i64, pub saldo_tunai_rupiah: i64, pub saldo_qris_rupiah: i64,
    /// Penjualan bersih (penjualan − retur) per hari, semua hari dalam
    /// periode terisi (nol bila tidak ada penjualan).
    pub tren_harian: Vec<super::TrendDay>,
    pub produk_terlaris: Vec<ProductSales>,
    pub insight_biaya_per_pcs: InsightBiayaPerPcs,
    pub jumlah_transaksi: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ReportTx {
    pub id: i64, pub kind: String, pub total_rupiah: i64, pub cogs_rupiah: i64,
    pub category_name: Option<String>, pub customer_name: Option<String>,
    pub supplier_name: Option<String>, pub note: Option<String>,
    pub created_at: String,
}

const PERIOD_WHERE: &str =
    "t.status='posted' AND date(t.created_at,'localtime') BETWEEN ?1 AND ?2";

impl Db {
    fn sum_kind(&self, kind: &str, start: &str, end: &str, col: &str) -> Result<i64> {
        Ok(self.0.query_row(
            &format!("SELECT COALESCE(SUM({col}),0) FROM transactions t
                      WHERE {PERIOD_WHERE} AND t.kind=?3"),
            params![start, end, kind], |r| r.get(0))?)
    }

    /// Laporan keuangan periode inklusif. Rumus sama persis dengan
    /// `laba_bersih()` dashboard, dibatasi periode.
    pub fn report(&self, start: &str, end: &str) -> Result<Report> {
        validate_period(start, end)?;
        let penjualan = self.sum_kind("penjualan", start, end, "total_rupiah")?;
        let retur = self.sum_kind("retur", start, end, "total_rupiah")?;
        let penjualan_bersih = penjualan - retur;
        let hpp = self.sum_kind("penjualan", start, end, "cogs_rupiah")?
            - self.sum_kind("retur", start, end, "cogs_rupiah")?;
        let untung_kotor = penjualan_bersih - hpp;
        let pendapatan_lain = self.sum_kind("pendapatan", start, end, "total_rupiah")?;
        let biaya = self.sum_kind("biaya", start, end, "total_rupiah")?;
        let untung_bersih = untung_kotor + pendapatan_lain - biaya;
        let prive = self.sum_kind("prive", start, end, "total_rupiah")?;
        let modal = self.sum_kind("modal", start, end, "total_rupiah")?;

        let mut stmt = self.0.prepare(&format!(
            "SELECT COALESCE(ec.name,'Lainnya'), SUM(t.total_rupiah)
             FROM transactions t LEFT JOIN expense_categories ec ON ec.id=t.category_id
             WHERE {PERIOD_WHERE} AND t.kind='biaya'
             GROUP BY COALESCE(ec.name,'Lainnya') ORDER BY 2 DESC, 1"))?;
        let biaya_per_kategori: Vec<CategoryAmount> = stmt.query_map(
            params![start, end], |r| Ok(CategoryAmount {
                category_name: r.get(0)?, total_rupiah: r.get(1)?,
            }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);

        let q = |sql: &str| -> Result<i64> {
            Ok(self.0.query_row(sql, [], |r| r.get(0))?)
        };
        let piutang = q("SELECT COALESCE(SUM(remaining_rupiah),0) FROM receivables WHERE status='open'")?;
        let hutang = q("SELECT COALESCE(SUM(remaining_rupiah),0) FROM payables WHERE status='open'")?;
        let jumlah_transaksi: i64 = self.0.query_row(
            &format!("SELECT COUNT(*) FROM transactions t WHERE {PERIOD_WHERE}
                      AND t.kind <> 'void'"),
            params![start, end], |r| r.get(0))?;

        // Tren harian: semua hari dalam periode, penjualan bersih per hari.
        let mut stmt = self.0.prepare(
            "WITH RECURSIVE days(d) AS (
               SELECT ?1 UNION ALL SELECT date(d,'+1 day') FROM days WHERE d < ?2)
             SELECT d, COALESCE((SELECT SUM(CASE kind WHEN 'penjualan'
                        THEN total_rupiah WHEN 'retur' THEN -total_rupiah ELSE 0 END)
                      FROM transactions WHERE status='posted'
                        AND kind IN ('penjualan','retur')
                        AND date(created_at,'localtime') = days.d),0)
             FROM days ORDER BY d")?;
        let tren_harian: Vec<super::TrendDay> = stmt.query_map(
            params![start, end], |r| Ok(super::TrendDay {
                date: r.get(0)?, total_rupiah: r.get(1)?,
            }))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);

        let produk_terlaris = self.top_products(start, end, 10)?;
        let insight = self.insight_biaya_per_pcs(end)?;

        Ok(Report {
            start_date: start.into(), end_date: end.into(),
            has_data: jumlah_transaksi > 0,
            penjualan_rupiah: penjualan, retur_rupiah: retur,
            penjualan_bersih_rupiah: penjualan_bersih,
            hpp_rupiah: hpp, untung_kotor_rupiah: untung_kotor,
            pendapatan_lain_rupiah: pendapatan_lain,
            biaya_operasional_rupiah: biaya, biaya_per_kategori,
            untung_bersih_rupiah: untung_bersih,
            prive_rupiah: prive, modal_rupiah: modal,
            piutang_rupiah: piutang, hutang_rupiah: hutang,
            saldo_rupiah: self.saldo()?,
            saldo_tunai_rupiah: self.wallet_saldo("laci")?,
            saldo_qris_rupiah: self.wallet_saldo("qris")?,
            tren_harian, produk_terlaris,
            insight_biaya_per_pcs: insight,
            jumlah_transaksi,
        })
    }

    fn top_products(&self, start: &str, end: &str, limit: i64) -> Result<Vec<ProductSales>> {
        // Item: penjualan dikurangi retur (qty, HPP, dan omzet retur dinilai
        // dengan harga baris penjualan asal). Paket: penjualan saja
        // (retur paket tercatat sebagai komponen item di transaction_lines).
        let mut stmt = self.0.prepare(&format!(
            "SELECT item_id, name, SUM(qty), SUM(omzet), SUM(hpp) FROM (
               SELECT tl.item_id AS item_id, i.name AS name, tl.qty_milli AS qty,
                      tl.qty_milli*tl.unit_price_rupiah/1000 - tl.discount_rupiah AS omzet,
                      tl.cogs_rupiah AS hpp
               FROM transaction_lines tl
               JOIN transactions t ON t.id=tl.transaction_id
               JOIN items i ON i.id=tl.item_id
               WHERE {PERIOD_WHERE} AND t.kind='penjualan'
               UNION ALL
               SELECT tl.item_id, i.name, -tl.qty_milli,
                      -tl.qty_milli*COALESCE((SELECT ol.unit_price_rupiah
                          FROM transaction_lines ol
                          WHERE ol.transaction_id=t.ref_transaction_id
                            AND ol.item_id=tl.item_id ORDER BY ol.id LIMIT 1),0)/1000,
                      -tl.cogs_rupiah
               FROM transaction_lines tl
               JOIN transactions t ON t.id=tl.transaction_id
               JOIN items i ON i.id=tl.item_id
               WHERE {PERIOD_WHERE} AND t.kind='retur'
               UNION ALL
               SELECT NULL, spl.package_name, spl.qty_milli,
                      spl.qty_milli*spl.unit_price_rupiah/1000 - spl.discount_rupiah,
                      spl.cogs_rupiah
               FROM sale_package_lines spl
               JOIN transactions t ON t.id=spl.transaction_id
               WHERE {PERIOD_WHERE} AND t.kind='penjualan'
             ) GROUP BY item_id, name
             ORDER BY SUM(qty) DESC, SUM(omzet) DESC LIMIT ?3"))?;
        let rows = stmt.query_map(params![start, end, limit], |r| Ok(ProductSales {
            item_id: r.get(0)?, name: r.get(1)?, qty_milli: r.get(2)?,
            omzet_rupiah: r.get(3)?, hpp_rupiah: r.get(4)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        Ok(rows)
    }

    /// Insight biaya jalan usaha per pcs terjual, 30 hari berakhir di
    /// `end`. Sudah termasuk di laporan — tidak boleh ditambah dua kali.
    fn insight_biaya_per_pcs(&self, end: &str) -> Result<InsightBiayaPerPcs> {
        let window_start: String = self.0.query_row(
            "SELECT date(?1,'-29 days')", [end], |r| r.get(0))?;
        let biaya = self.sum_kind("biaya", &window_start, end, "total_rupiah")?;
        let pcs: i64 = self.0.query_row(&format!(
            "SELECT COALESCE(SUM(qty),0) FROM (
               SELECT tl.qty_milli AS qty FROM transaction_lines tl
               JOIN transactions t ON t.id=tl.transaction_id
               WHERE {PERIOD_WHERE} AND t.kind='penjualan'
               UNION ALL
               SELECT spl.qty_milli FROM sale_package_lines spl
               JOIN transactions t ON t.id=spl.transaction_id
               WHERE {PERIOD_WHERE} AND t.kind='penjualan'
               UNION ALL
               SELECT -tl.qty_milli FROM transaction_lines tl
               JOIN transactions t ON t.id=tl.transaction_id
               WHERE {PERIOD_WHERE} AND t.kind='retur'
             )"), params![window_start, end], |r| r.get(0))?;
        Ok(InsightBiayaPerPcs {
            window_start, window_end: end.into(),
            biaya_operasional_rupiah: biaya,
            pcs_terjual_milli: pcs,
            biaya_per_pcs_rupiah: if pcs > 0 { Some(biaya * 1000 / pcs) } else { None },
            catatan: "Biaya jalan usaha per pcs ini sudah termasuk di Biaya \
                      Operasional laporan — jangan ditambah lagi ke HPP/harga."
                .into(),
        })
    }

    /// Drilldown "kenapa angka ini?": daftar transaksi penyusun komponen.
    /// component: penjualan | retur | hpp | biaya | pendapatan | prive |
    /// modal | piutang | hutang. Piutang/hutang = posisi terbuka saat ini
    /// (periode diabaikan, total = angka posisi di laporan).
    pub fn report_drilldown(&self, component: &str, start: &str, end: &str)
        -> Result<Vec<ReportTx>> {
        validate_period(start, end)?;
        let kinds: &[&str] = match component {
            "penjualan" => &["penjualan"],
            "retur" => &["retur"],
            "hpp" => &["penjualan", "retur"],
            "biaya" => &["biaya"],
            "pendapatan" => &["pendapatan"],
            "prive" => &["prive"],
            "modal" => &["modal"],
            "piutang" | "hutang" => {
                let (table, join, name_col) = if component == "piutang" {
                    ("receivables", "LEFT JOIN customers c ON c.id=r.customer_id", "c.name")
                } else {
                    ("payables", "LEFT JOIN suppliers c ON c.id=r.supplier_id", "c.name")
                };
                let mut stmt = self.0.prepare(&format!(
                    "SELECT r.id, r.remaining_rupiah, {name_col},
                            COALESCE(t.created_at,''), r.transaction_id
                     FROM {table} r {join}
                     LEFT JOIN transactions t ON t.id=r.transaction_id
                     WHERE r.status='open' ORDER BY r.id"))?;
                let rows = stmt.query_map([], |r| Ok(ReportTx {
                    id: r.get(0)?, kind: component.into(),
                    total_rupiah: r.get(1)?, cogs_rupiah: 0,
                    category_name: None,
                    customer_name: if component == "piutang" { r.get(2)? } else { None },
                    supplier_name: if component == "hutang" { r.get(2)? } else { None },
                    note: r.get::<_, Option<i64>>(4)?
                        .map(|tx| format!("transaksi #{tx}")),
                    created_at: r.get(3)?,
                }))?.collect::<std::result::Result<_, _>>()?;
                return Ok(rows);
            }
            _ => return invalid("komponen laporan tidak dikenal"),
        };
        let placeholders = kinds.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        let mut stmt = self.0.prepare(&format!(
            "SELECT t.id,t.kind,t.total_rupiah,t.cogs_rupiah,ec.name,c.name,
                    sup.name,t.note,t.created_at
             FROM transactions t
             LEFT JOIN expense_categories ec ON ec.id=t.category_id
             LEFT JOIN customers c ON c.id=t.customer_id
             LEFT JOIN suppliers sup ON sup.id=t.supplier_id
             WHERE {PERIOD_WHERE} AND t.kind IN ({placeholders})
             ORDER BY t.id"))?;
        let mut args: Vec<rusqlite::types::Value> = vec![
            start.to_string().into(), end.to_string().into()];
        args.extend(kinds.iter().map(|k| rusqlite::types::Value::Text(k.to_string())));
        let rows = stmt.query_map(rusqlite::params_from_iter(args), |r| Ok(ReportTx {
            id: r.get(0)?, kind: r.get(1)?, total_rupiah: r.get(2)?,
            cogs_rupiah: r.get(3)?, category_name: r.get(4)?,
            customer_name: r.get(5)?, supplier_name: r.get(6)?,
            note: r.get(7)?, created_at: r.get(8)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        Ok(rows)
    }
}

/* ================================================================== */
/* S7 — Export CSV                                                     */
/* ================================================================== */

fn csv_field(s: &str) -> String {
    if s.contains([';', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else { s.to_string() }
}
fn csv_row(fields: &[String]) -> String {
    fields.iter().map(|f| csv_field(f)).collect::<Vec<_>>().join(";")
}
/// CSV aman Excel locale Indonesia: pemisah `;`, BOM UTF-8, CRLF,
/// uang integer rupiah, tanggal ISO lokal.
fn csv_document(header: &[&str], rows: Vec<Vec<String>>) -> String {
    let mut out = String::from("\u{feff}");
    out.push_str(&csv_row(&header.iter().map(|h| h.to_string()).collect::<Vec<_>>()));
    out.push_str("\r\n");
    for r in rows { out.push_str(&csv_row(&r)); out.push_str("\r\n"); }
    out
}

impl Db {
    /// Export CSV. kind: sales|purchases|cash|stock|receivables_payables
    /// (alias Indonesia diterima). sales/purchases/cash = periode;
    /// stock & receivables_payables = posisi saat ini (periode diabaikan
    /// agar totalnya cocok dengan posisi di laporan).
    /// Total kolom uang cocok dengan laporan periode yang sama:
    /// sales SUM(total)=penjualan bersih, SUM(hpp)=HPP bersih;
    /// cash SUM(delta)=perubahan saldo periode.
    pub fn export_csv(&self, kind: &str, start: &str, end: &str) -> Result<TextFile> {
        validate_period(start, end)?;
        let kind = match kind {
            "sales" | "penjualan" => "sales",
            "purchases" | "belanja" => "purchases",
            "cash" | "kas" => "cash",
            "stock" | "stok" => "stock",
            "receivables_payables" | "piutang_hutang" => "receivables_payables",
            _ => return invalid("jenis export CSV tidak dikenal"),
        };
        let content = match kind {
            "sales" => self.csv_sales(start, end)?,
            "purchases" => self.csv_purchases(start, end)?,
            "cash" => self.csv_cash(start, end)?,
            "stock" => self.csv_stock()?,
            _ => self.csv_receivables_payables()?,
        };
        let filename = match kind {
            "stock" | "receivables_payables" => format!("usahaku-{kind}.csv"),
            _ => format!("usahaku-{kind}_{start}_{end}.csv"),
        };
        Ok(TextFile { filename, content })
    }

    fn csv_sales(&self, start: &str, end: &str) -> Result<String> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT datetime(t.created_at,'localtime'), t.id, t.kind,
                    COALESCE(c.name,''), t.subtotal_rupiah, t.discount_rupiah,
                    t.total_rupiah, t.cogs_rupiah,
                    COALESCE((SELECT GROUP_CONCAT(method||':'||amount_rupiah,'+')
                              FROM payments WHERE transaction_id=t.id),'')
             FROM transactions t LEFT JOIN customers c ON c.id=t.customer_id
             WHERE {PERIOD_WHERE} AND t.kind IN ('penjualan','retur')
             ORDER BY t.id"))?;
        let rows: Vec<Vec<String>> = stmt.query_map(params![start, end], |r| {
            let kind: String = r.get(2)?;
            let sign = if kind == "retur" { -1 } else { 1 };
            Ok(vec![
                r.get::<_, String>(0)?, r.get::<_, i64>(1)?.to_string(), kind,
                r.get::<_, String>(3)?,
                (sign * r.get::<_, i64>(4)?).to_string(),
                (sign * r.get::<_, i64>(5)?).to_string(),
                (sign * r.get::<_, i64>(6)?).to_string(),
                (sign * r.get::<_, i64>(7)?).to_string(),
                r.get::<_, String>(8)?,
            ])
        })?.collect::<std::result::Result<_, _>>()?;
        Ok(csv_document(
            &["tanggal", "id", "jenis", "pelanggan", "subtotal_rupiah",
              "diskon_rupiah", "total_rupiah", "hpp_rupiah", "pembayaran"], rows))
    }

    fn csv_purchases(&self, start: &str, end: &str) -> Result<String> {
        let mut stmt = self.0.prepare(&format!(
            "SELECT datetime(t.created_at,'localtime'), t.id,
                    COALESCE(sup.name,''), t.total_rupiah,
                    COALESCE((SELECT GROUP_CONCAT(method||':'||amount_rupiah,'+')
                              FROM payments WHERE transaction_id=t.id),''),
                    COALESCE(t.note,'')
             FROM transactions t LEFT JOIN suppliers sup ON sup.id=t.supplier_id
             WHERE {PERIOD_WHERE} AND t.kind='belanja' ORDER BY t.id"))?;
        let rows: Vec<Vec<String>> = stmt.query_map(params![start, end], |r| Ok(vec![
            r.get::<_, String>(0)?, r.get::<_, i64>(1)?.to_string(),
            r.get::<_, String>(2)?, r.get::<_, i64>(3)?.to_string(),
            r.get::<_, String>(4)?, r.get::<_, String>(5)?,
        ]))?.collect::<std::result::Result<_, _>>()?;
        Ok(csv_document(
            &["tanggal", "id", "supplier", "total_rupiah", "pembayaran", "catatan"], rows))
    }

    fn csv_cash(&self, start: &str, end: &str) -> Result<String> {
        // Saldo berjalan dihitung dari awal ledger agar saldo_setelah benar.
        let mut stmt = self.0.prepare(
            "SELECT datetime(cl.created_at,'localtime'), cl.id,
                    COALESCE(t.kind,''), COALESCE(ec.name,''),
                    COALESCE(t.note, cl.reason, ''), cl.wallet, cl.delta_rupiah,
                    date(cl.created_at,'localtime')
             FROM cash_ledger cl
             LEFT JOIN transactions t ON t.id=cl.transaction_id
             LEFT JOIN expense_categories ec ON ec.id=t.category_id
             ORDER BY cl.id")?;
        let all: Vec<(String, i64, String, String, String, String, i64, String)> =
            stmt.query_map([], |r| Ok((
                r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?,
                r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?,
            )))?.collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        let mut balance = 0i64;
        let mut rows = Vec::new();
        for (tgl, id, kind, cat, note, wallet, delta, day) in all {
            balance += delta;
            if day.as_str() < start || day.as_str() > end { continue; }
            rows.push(vec![
                tgl, id.to_string(), kind, cat, note, wallet,
                if delta > 0 { delta.to_string() } else { "0".into() },
                if delta < 0 { (-delta).to_string() } else { "0".into() },
                delta.to_string(), balance.to_string(),
            ]);
        }
        Ok(csv_document(
            &["tanggal", "id", "jenis", "kategori", "keterangan", "dompet",
              "masuk_rupiah", "keluar_rupiah", "delta_rupiah", "saldo_setelah_rupiah"],
            rows))
    }

    fn csv_stock(&self) -> Result<String> {
        let mut stmt = self.0.prepare(
            "SELECT i.name, i.kind, i.unit,
                    COALESCE((SELECT SUM(delta_milli) FROM stock_ledger
                              WHERE item_id=i.id),0),
                    i.avg_cost_rupiah, i.sell_price_rupiah, i.active
             FROM items i ORDER BY i.kind, i.name")?;
        let rows: Vec<Vec<String>> = stmt.query_map([], |r| {
            let stock: i64 = r.get(3)?;
            let avg: i64 = r.get(4)?;
            Ok(vec![
                r.get::<_, String>(0)?, r.get::<_, String>(1)?,
                r.get::<_, String>(2)?, stock.to_string(), avg.to_string(),
                (stock * avg / 1000).to_string(),
                r.get::<_, i64>(5)?.to_string(),
                if r.get::<_, i64>(6)? != 0 { "aktif".into() } else { "nonaktif".into() },
            ])
        })?.collect::<std::result::Result<_, _>>()?;
        Ok(csv_document(
            &["item", "jenis", "satuan", "stok_milli", "harga_rata_rata_rupiah",
              "nilai_stok_rupiah", "harga_jual_rupiah", "status"], rows))
    }

    fn csv_receivables_payables(&self) -> Result<String> {
        let mut rows: Vec<Vec<String>> = Vec::new();
        let mut stmt = self.0.prepare(
            "SELECT r.id, COALESCE(c.name,''), r.amount_rupiah,
                    r.remaining_rupiah, COALESCE(r.due_date,''), r.status,
                    COALESCE(datetime(t.created_at,'localtime'),'')
             FROM receivables r
             LEFT JOIN customers c ON c.id=r.customer_id
             LEFT JOIN transactions t ON t.id=r.transaction_id
             WHERE r.status <> 'voided' ORDER BY r.id")?;
        for r in stmt.query_map([], |r| Ok(vec![
            "piutang".to_string(), r.get::<_, i64>(0)?.to_string(),
            r.get::<_, String>(1)?, r.get::<_, i64>(2)?.to_string(),
            r.get::<_, i64>(3)?.to_string(), r.get::<_, String>(4)?,
            r.get::<_, String>(5)?, r.get::<_, String>(6)?,
        ]))? { rows.push(r?); }
        drop(stmt);
        let mut stmt = self.0.prepare(
            "SELECT p.id, COALESCE(s.name,''), p.amount_rupiah,
                    p.remaining_rupiah, COALESCE(p.due_date,''), p.status,
                    COALESCE(datetime(t.created_at,'localtime'),'')
             FROM payables p
             LEFT JOIN suppliers s ON s.id=p.supplier_id
             LEFT JOIN transactions t ON t.id=p.transaction_id
             WHERE p.status <> 'voided' ORDER BY p.id")?;
        for r in stmt.query_map([], |r| Ok(vec![
            "hutang".to_string(), r.get::<_, i64>(0)?.to_string(),
            r.get::<_, String>(1)?, r.get::<_, i64>(2)?.to_string(),
            r.get::<_, i64>(3)?.to_string(), r.get::<_, String>(4)?,
            r.get::<_, String>(5)?, r.get::<_, String>(6)?,
        ]))? { rows.push(r?); }
        Ok(csv_document(
            &["jenis", "id", "nama", "jumlah_rupiah", "sisa_rupiah",
              "jatuh_tempo", "status", "tanggal"], rows))
    }
}

/* ================================================================== */
/* S8 — PIN, kode pemulihan, Bantuan Pemulihan                         */
/* ================================================================== */

/// Kunci publik Ed25519 Admin Pemulihan (pasangan privat terenkripsi
/// passphrase hanya ada di folder admin Arjuna di luar repo/aplikasi).
pub const ADMIN_PUBLIC_KEY_HEX: &str =
    "34c0022b8866becbb0d774db8e7105b43b075db35d176201924ae0a32b80bdf5";

const MAX_PIN_ATTEMPTS: i64 = 5;
const BASE_LOCKOUT_SECS: i64 = 30;
const RESET_TOKEN_TTL_SECS: i64 = 24 * 3600;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AuthStatus {
    pub pin_set: bool,
    pub recovery_code_set: bool,
    pub fingerprint_enabled: bool,
    pub recovery_help_enabled: bool,
    pub auto_lock_minutes: i64,
    pub failed_attempts: i64,
    pub attempts_remaining: i64,
    /// Epoch detik sampai kapan kunci; None bila tidak terkunci.
    pub locked_until_epoch: Option<i64>,
    pub lockout_seconds_remaining: i64,
    pub device_id: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PinVerifyResult {
    pub ok: bool,
    pub attempts_remaining: i64,
    pub locked_until_epoch: Option<i64>,
    pub lockout_seconds_remaining: i64,
}
/// Hasil pembuatan/reset PIN: kode pemulihan tampil SEKALI ini saja,
/// yang disimpan hanya hash argon2-nya.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PinSetupResult { pub recovery_code: String }

/// PIN lemah ditolak: bukan 6 digit, berulang, berurutan (naik/turun
/// 4+ berturut), pola berulang (ABABAB/ABCABC/AABBCC), <=2 digit
/// berbeda, atau pola umum yang dikenal.
pub fn validate_pin_strength(pin: &str) -> Result<()> {
    let digits: Vec<i64> = pin.chars().map(|c| c.to_digit(10).map(|d| d as i64))
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| Error::Invalid("PIN harus 6 digit angka".into()))?;
    if digits.len() != 6 { return invalid("PIN harus 6 digit angka"); }
    let weak = |m: &str| -> Result<()> { invalid(m) };
    if digits.iter().all(|d| *d == digits[0]) {
        return weak("PIN terlalu mudah: angka berulang semua");
    }
    let distinct: std::collections::HashSet<i64> = digits.iter().copied().collect();
    if distinct.len() <= 2 {
        return weak("PIN terlalu mudah: hanya memakai 1-2 angka berbeda");
    }
    // Berurutan naik/turun 4 digit atau lebih berturut-turut.
    let mut run_up = 1; let mut run_down = 1;
    for w in digits.windows(2) {
        run_up = if w[1] == w[0] + 1 { run_up + 1 } else { 1 };
        run_down = if w[1] == w[0] - 1 { run_down + 1 } else { 1 };
        if run_up >= 4 || run_down >= 4 {
            return weak("PIN terlalu mudah: angka berurutan");
        }
    }
    // Angka sama 4x berturut-turut.
    let mut run_same = 1;
    for w in digits.windows(2) {
        run_same = if w[1] == w[0] { run_same + 1 } else { 1 };
        if run_same >= 4 { return weak("PIN terlalu mudah: angka berulang"); }
    }
    // Pola berulang ABABAB / ABCABC / AABBCC.
    if (0..6).all(|i| digits[i] == digits[i % 2])
        || (0..6).all(|i| digits[i] == digits[i % 3])
        || (digits[0] == digits[1] && digits[2] == digits[3] && digits[4] == digits[5]) {
        return weak("PIN terlalu mudah: pola berulang");
    }
    const COMMON: &[&str] = &[
        "123456", "654321", "012345", "543210", "123123", "112233",
        "121212", "111222", "123321", "135790", "024680", "246810",
        "102030", "112211", "123654", "159753", "147258", "258369",
        "000000", "999999", "696969", "101010", "202020", "112233",
    ];
    if COMMON.contains(&pin) { return weak("PIN terlalu umum, pilih PIN lain"); }
    Ok(())
}

fn argon2_hash(secret: &str) -> Result<String> {
    let salt = SaltString::encode_b64(&rand_bytes(16))
        .map_err(|e| Error::Invalid(format!("salt: {e}")))?;
    Argon2::default().hash_password(secret.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| Error::Invalid(format!("hash: {e}")))
}
fn argon2_verify(secret: &str, hash: &str) -> bool {
    match PasswordHash::new(hash) {
        Ok(parsed) => Argon2::default()
            .verify_password(secret.as_bytes(), &parsed).is_ok(),
        Err(_) => false,
    }
}

/// Kode pemulihan mudah dibaca: 4 grup x 4 karakter dari alfabet tanpa
/// karakter membingungkan (tanpa I, L, O, U, 0, 1) = 80 bit entropi.
fn generate_recovery_code() -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTVWXYZ23456789";
    let bytes = rand_bytes(16);
    let chars: Vec<char> = bytes.iter()
        .map(|b| ALPHABET[(*b as usize) % ALPHABET.len()] as char).collect();
    chars.chunks(4).map(|c| c.iter().collect::<String>())
        .collect::<Vec<_>>().join("-")
}
fn normalize_recovery_code(code: &str) -> String {
    code.chars().filter(|c| c.is_alphanumeric())
        .map(|c| c.to_ascii_uppercase()).collect()
}

struct AuthRow {
    pin_hash: Option<String>, recovery_code_hash: Option<String>,
    fingerprint_enabled: bool, recovery_help_enabled: bool,
    auto_lock_minutes: i64, failed_attempts: i64,
    locked_until_epoch: Option<i64>, lockout_count: i64,
}

impl Db {
    fn ensure_auth(&self) -> Result<()> {
        self.0.execute("INSERT OR IGNORE INTO auth(id) VALUES(1)", [])?;
        Ok(())
    }
    fn auth_row(&self) -> Result<AuthRow> {
        self.ensure_auth()?;
        Ok(self.0.query_row(
            "SELECT pin_hash, recovery_code_hash, fingerprint_enabled,
                    recovery_help_enabled, auto_lock_minutes, failed_attempts,
                    locked_until, lockout_count FROM auth WHERE id=1", [],
            |r| Ok(AuthRow {
                pin_hash: r.get(0)?, recovery_code_hash: r.get(1)?,
                fingerprint_enabled: r.get::<_, i64>(2)? != 0,
                recovery_help_enabled: r.get::<_, i64>(3)? != 0,
                auto_lock_minutes: r.get(4)?, failed_attempts: r.get(5)?,
                locked_until_epoch: r.get::<_, Option<String>>(6)?
                    .and_then(|s| s.parse::<i64>().ok()),
                lockout_count: r.get(7)?,
            }))?)
    }
    /// Device ID acak persisten (dibuat sekali, disimpan di settings).
    pub fn device_id(&self) -> Result<String> {
        if let Some(id) = self.get_setting("device_id")? {
            if !id.is_empty() { return Ok(id); }
        }
        let id = format!("dev-{}", hex(&rand_bytes(16)));
        self.set_setting("device_id", &id)?;
        Ok(id)
    }
    pub fn auth_status(&self) -> Result<AuthStatus> {
        self.auth_status_at(now_epoch())
    }
    fn auth_status_at(&self, now: i64) -> Result<AuthStatus> {
        let a = self.auth_row()?;
        let locked = a.locked_until_epoch.filter(|until| *until > now);
        Ok(AuthStatus {
            pin_set: a.pin_hash.is_some(),
            recovery_code_set: a.recovery_code_hash.is_some(),
            fingerprint_enabled: a.fingerprint_enabled,
            recovery_help_enabled: a.recovery_help_enabled,
            auto_lock_minutes: a.auto_lock_minutes,
            failed_attempts: a.failed_attempts,
            attempts_remaining: (MAX_PIN_ATTEMPTS - a.failed_attempts).max(0),
            locked_until_epoch: locked,
            lockout_seconds_remaining: locked.map(|u| u - now).unwrap_or(0),
            device_id: self.device_id()?,
        })
    }

    /// Pasang PIN pertama kali + terbitkan kode pemulihan (sekali tampil).
    /// Konfirmasi PIN dicek frontend dan di sini (confirm wajib sama).
    pub fn set_pin(&self, pin: &str, confirm_pin: &str) -> Result<PinSetupResult> {
        if pin != confirm_pin { return invalid("konfirmasi PIN tidak sama"); }
        validate_pin_strength(pin)?;
        let a = self.auth_row()?;
        if a.pin_hash.is_some() {
            return invalid("PIN sudah terpasang; gunakan ubah PIN atau reset PIN");
        }
        let code = generate_recovery_code();
        self.0.execute(
            "UPDATE auth SET pin_hash=?1, recovery_code_hash=?2,
                    failed_attempts=0, locked_until=NULL, lockout_count=0
             WHERE id=1",
            params![argon2_hash(pin)?, argon2_hash(&normalize_recovery_code(&code))?])?;
        self.0.execute("INSERT INTO audit_log(action,detail) VALUES('set_pin','PIN dipasang')", [])?;
        Ok(PinSetupResult { recovery_code: code })
    }

    /// Catat satu kegagalan verifikasi (PIN/kode): 5x salah -> kunci
    /// 30 detik, berikutnya berjenjang 60/120/... maks 15 menit.
    /// Persisten di tabel auth (bertahan restart aplikasi).
    fn record_auth_failure(&self, now: i64) -> Result<PinVerifyResult> {
        let a = self.auth_row()?;
        let failed = a.failed_attempts + 1;
        if failed >= MAX_PIN_ATTEMPTS {
            let secs = (BASE_LOCKOUT_SECS << a.lockout_count.min(5)).min(900);
            let until = now + secs;
            self.0.execute(
                "UPDATE auth SET failed_attempts=0, locked_until=?1,
                        lockout_count=lockout_count+1 WHERE id=1",
                [until.to_string()])?;
            Ok(PinVerifyResult { ok: false, attempts_remaining: 0,
                locked_until_epoch: Some(until), lockout_seconds_remaining: secs })
        } else {
            self.0.execute("UPDATE auth SET failed_attempts=?1 WHERE id=1", [failed])?;
            Ok(PinVerifyResult { ok: false,
                attempts_remaining: MAX_PIN_ATTEMPTS - failed,
                locked_until_epoch: None, lockout_seconds_remaining: 0 })
        }
    }
    fn clear_auth_failures(&self) -> Result<()> {
        self.0.execute(
            "UPDATE auth SET failed_attempts=0, locked_until=NULL, lockout_count=0
             WHERE id=1", [])?;
        Ok(())
    }
    /// Gerbang lockout bersama untuk semua jalur verifikasi rahasia.
    /// Mengembalikan Some(result) bila sedang terkunci (tanpa memeriksa
    /// rahasia, tanpa memperpanjang kunci).
    fn lockout_gate(&self, now: i64) -> Result<Option<PinVerifyResult>> {
        let a = self.auth_row()?;
        if let Some(until) = a.locked_until_epoch {
            if until > now {
                return Ok(Some(PinVerifyResult { ok: false, attempts_remaining: 0,
                    locked_until_epoch: Some(until),
                    lockout_seconds_remaining: until - now }));
            }
            // Kunci kedaluwarsa: bersihkan agar percobaan baru dihitung segar.
            self.0.execute("UPDATE auth SET locked_until=NULL WHERE id=1", [])?;
        }
        Ok(None)
    }

    pub fn verify_pin(&self, pin: &str) -> Result<PinVerifyResult> {
        self.verify_pin_at(pin, now_epoch())
    }
    fn verify_pin_at(&self, pin: &str, now: i64) -> Result<PinVerifyResult> {
        let a = self.auth_row()?;
        let hash = match &a.pin_hash {
            Some(h) => h.clone(),
            None => return invalid("PIN belum dipasang"),
        };
        if let Some(locked) = self.lockout_gate(now)? { return Ok(locked); }
        if argon2_verify(pin, &hash) {
            self.clear_auth_failures()?;
            Ok(PinVerifyResult { ok: true,
                attempts_remaining: MAX_PIN_ATTEMPTS,
                locked_until_epoch: None, lockout_seconds_remaining: 0 })
        } else {
            self.record_auth_failure(now)
        }
    }
    /// Verifikasi PIN untuk aksi sensitif; error jelas bila salah/terkunci.
    fn require_pin(&self, pin: &str, now: i64) -> Result<()> {
        let r = self.verify_pin_at(pin, now)?;
        if r.ok { return Ok(()); }
        if r.lockout_seconds_remaining > 0 {
            return invalid(&format!(
                "terlalu banyak percobaan salah; coba lagi dalam {} detik",
                r.lockout_seconds_remaining));
        }
        invalid(&format!("PIN salah; sisa percobaan {}", r.attempts_remaining))
    }

    pub fn change_pin(&self, old_pin: &str, new_pin: &str, confirm_pin: &str)
        -> Result<()> {
        if new_pin != confirm_pin { return invalid("konfirmasi PIN baru tidak sama"); }
        validate_pin_strength(new_pin)?;
        if old_pin == new_pin { return invalid("PIN baru harus berbeda dari PIN lama"); }
        self.require_pin(old_pin, now_epoch())?;
        self.0.execute("UPDATE auth SET pin_hash=?1 WHERE id=1",
                       [argon2_hash(new_pin)?])?;
        self.0.execute("INSERT INTO audit_log(action,detail) VALUES('change_pin','PIN diubah')", [])?;
        Ok(())
    }

    /// Buat ulang kode pemulihan (kode lama langsung tidak berlaku).
    /// Wajib PIN benar; kode baru sekali tampil.
    pub fn regenerate_recovery_code(&self, pin: &str) -> Result<PinSetupResult> {
        self.require_pin(pin, now_epoch())?;
        let code = generate_recovery_code();
        self.0.execute("UPDATE auth SET recovery_code_hash=?1 WHERE id=1",
                       [argon2_hash(&normalize_recovery_code(&code))?])?;
        self.0.execute("INSERT INTO audit_log(action,detail) VALUES('regen_recovery_code','kode pemulihan dibuat ulang')", [])?;
        Ok(PinSetupResult { recovery_code: code })
    }

    fn install_new_pin(&self, new_pin: &str, confirm_pin: &str, action: &str)
        -> Result<PinSetupResult> {
        if new_pin != confirm_pin { return invalid("konfirmasi PIN baru tidak sama"); }
        validate_pin_strength(new_pin)?;
        let code = generate_recovery_code();
        self.0.execute(
            "UPDATE auth SET pin_hash=?1, recovery_code_hash=?2,
                    failed_attempts=0, locked_until=NULL, lockout_count=0
             WHERE id=1",
            params![argon2_hash(new_pin)?,
                    argon2_hash(&normalize_recovery_code(&code))?])?;
        self.0.execute("INSERT INTO audit_log(action,detail) VALUES(?1,'PIN direset, kode pemulihan baru diterbitkan')",
                       [action])?;
        Ok(PinSetupResult { recovery_code: code })
    }

    /// Lupa PIN + kode pemulihan -> PIN baru + kode pemulihan baru
    /// (kode lama sekali pakai secara efektif: langsung diganti).
    /// Percobaan kode salah ikut lockout yang sama dengan PIN.
    pub fn reset_pin_with_recovery_code(&self, code: &str, new_pin: &str,
                                        confirm_pin: &str) -> Result<PinSetupResult> {
        self.reset_pin_with_recovery_code_at(code, new_pin, confirm_pin, now_epoch())
    }
    fn reset_pin_with_recovery_code_at(&self, code: &str, new_pin: &str,
                                       confirm_pin: &str, now: i64)
        -> Result<PinSetupResult> {
        if new_pin != confirm_pin { return invalid("konfirmasi PIN baru tidak sama"); }
        validate_pin_strength(new_pin)?;
        let a = self.auth_row()?;
        let hash = match &a.recovery_code_hash {
            Some(h) => h.clone(),
            None => return invalid("kode pemulihan belum diterbitkan"),
        };
        if let Some(locked) = self.lockout_gate(now)? {
            return invalid(&format!(
                "terlalu banyak percobaan salah; coba lagi dalam {} detik",
                locked.lockout_seconds_remaining));
        }
        if !argon2_verify(&normalize_recovery_code(code), &hash) {
            let r = self.record_auth_failure(now)?;
            if r.lockout_seconds_remaining > 0 {
                return invalid(&format!(
                    "kode pemulihan salah; terkunci {} detik",
                    r.lockout_seconds_remaining));
            }
            return invalid(&format!(
                "kode pemulihan salah; sisa percobaan {}", r.attempts_remaining));
        }
        self.install_new_pin(new_pin, confirm_pin, "reset_pin_recovery_code")
    }

    pub fn set_auto_lock_minutes(&self, minutes: i64) -> Result<()> {
        if !(0..=1440).contains(&minutes) {
            return invalid("auto-lock harus 0 (nonaktif) sampai 1440 menit");
        }
        self.ensure_auth()?;
        self.0.execute("UPDATE auth SET auto_lock_minutes=?1 WHERE id=1", [minutes])?;
        Ok(())
    }
    /// Sidik jari adalah pembuka alternatif di lapisan native
    /// (BiometricPort); core hanya menyimpan toggle-nya. Fallback PIN
    /// selalu tersedia.
    pub fn set_fingerprint_enabled(&self, enabled: bool) -> Result<()> {
        self.ensure_auth()?;
        self.0.execute("UPDATE auth SET fingerprint_enabled=?1 WHERE id=1",
                       [enabled as i64])?;
        Ok(())
    }
    /// Bantuan Pemulihan default ON (opt-out).
    pub fn set_recovery_help_enabled(&self, enabled: bool) -> Result<()> {
        self.ensure_auth()?;
        self.0.execute("UPDATE auth SET recovery_help_enabled=?1 WHERE id=1",
                       [enabled as i64])?;
        self.set_setting("recovery_help_enabled", if enabled { "1" } else { "0" })?;
        Ok(())
    }

    /// Buat file permintaan `.usahaku-recovery`: device+request+nonce+
    /// identitas toko untuk verifikasi manual admin. TANPA data usaha.
    pub fn create_recovery_request(&self) -> Result<TextFile> {
        self.create_recovery_request_at(now_epoch())
    }
    fn create_recovery_request_at(&self, now: i64) -> Result<TextFile> {
        let a = self.auth_row()?;
        if !a.recovery_help_enabled {
            return invalid("Bantuan Pemulihan dimatikan di Pengaturan Keamanan");
        }
        let profile = self.get_profile()?;
        let device_id = self.device_id()?;
        let request_id = hex(&rand_bytes(16));
        let nonce = hex(&rand_bytes(16));
        self.0.execute(
            "INSERT INTO recovery_requests(id,status,device_id,nonce,expires_at)
             VALUES(?1,'pending',?2,?3,?4)",
            params![request_id, device_id, nonce,
                    (now + 7 * 24 * 3600).to_string()])?;
        let body = serde_json::json!({
            "format": "usahaku-recovery", "version": 1,
            "device_id": device_id, "request_id": request_id, "nonce": nonce,
            "store_name": profile.store_name, "owner_name": profile.owner_name,
            "created_at_epoch": now, "created_at": epoch_to_iso(now),
        });
        Ok(TextFile {
            filename: format!("permintaan-pemulihan-{}.usahaku-recovery",
                              &request_id[..8]),
            content: serde_json::to_string_pretty(&body).unwrap(),
        })
    }

    /// Reset PIN dengan token `.usahaku-reset` dari Admin Pemulihan.
    /// Token terikat device+request+nonce, kedaluwarsa 24 jam, sekali
    /// pakai; berhasil -> PIN baru + kode pemulihan baru sekali tampil.
    pub fn reset_pin_with_reset_token(&self, token_content: &str, new_pin: &str,
                                      confirm_pin: &str) -> Result<PinSetupResult> {
        let pubkey = unhex(ADMIN_PUBLIC_KEY_HEX)?;
        self.reset_pin_with_reset_token_at(token_content, new_pin, confirm_pin,
                                           &pubkey, now_epoch())
    }
    fn reset_pin_with_reset_token_at(&self, token_content: &str, new_pin: &str,
                                     confirm_pin: &str, pubkey: &[u8], now: i64)
        -> Result<PinSetupResult> {
        if new_pin != confirm_pin { return invalid("konfirmasi PIN baru tidak sama"); }
        validate_pin_strength(new_pin)?;
        let v: serde_json::Value = serde_json::from_str(token_content)
            .map_err(|_| Error::Invalid("file token reset tidak valid".into()))?;
        let get_s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
        let get_i = |k: &str| v.get(k).and_then(|x| x.as_i64()).unwrap_or(0);
        if get_s("format") != "usahaku-reset" || get_i("version") != 1 {
            return invalid("bukan token .usahaku-reset versi 1");
        }
        let (device_id, request_id, nonce) =
            (get_s("device_id"), get_s("request_id"), get_s("nonce"));
        let (issued, expires) = (get_i("issued_at_epoch"), get_i("expires_at_epoch"));
        if device_id.is_empty() || request_id.is_empty() || nonce.is_empty()
            || issued <= 0 || expires <= issued {
            return invalid("token reset tidak lengkap");
        }
        // 1) Signature Ed25519 admin atas payload kanonik.
        let canonical = format!("USHAKU-RESET-v1\n{device_id}\n{request_id}\n{nonce}\n{issued}\n{expires}");
        let pk: [u8; 32] = pubkey.try_into()
            .map_err(|_| Error::Invalid("kunci publik admin tidak valid".into()))?;
        let vk = VerifyingKey::from_bytes(&pk)
            .map_err(|_| Error::Invalid("kunci publik admin tidak valid".into()))?;
        let sig_bytes = B64.decode(get_s("signature"))
            .map_err(|_| Error::Invalid("signature token tidak valid".into()))?;
        let sig = Signature::from_slice(&sig_bytes)
            .map_err(|_| Error::Invalid("signature token tidak valid".into()))?;
        vk.verify(canonical.as_bytes(), &sig)
            .map_err(|_| Error::Invalid(
                "signature token tidak valid — token bukan dari Admin Pemulihan".into()))?;
        // 2) Kedaluwarsa 24 jam (dan tidak dari masa depan yang jauh).
        if now > expires || expires - issued > RESET_TOKEN_TTL_SECS {
            return invalid("token reset sudah kedaluwarsa (berlaku 24 jam); minta token baru");
        }
        if issued > now + 3600 {
            return invalid("token reset bertanggal masa depan; periksa jam perangkat");
        }
        // 3) Terikat device ini + request yang pernah dibuat device ini.
        if device_id != self.device_id()? {
            return invalid("token reset ini untuk perangkat lain");
        }
        let req: Option<(String, String, Option<String>)> = self.0.query_row(
            "SELECT status, COALESCE(nonce,''), device_id
             FROM recovery_requests WHERE id=?1", [&request_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()?;
        let (status, req_nonce, req_device) = match req {
            Some(r) => r,
            None => return invalid("token reset tidak cocok dengan permintaan di perangkat ini"),
        };
        if req_nonce != nonce || req_device.as_deref() != Some(device_id.as_str()) {
            return invalid("token reset tidak cocok dengan permintaan di perangkat ini");
        }
        if status != "pending" {
            return invalid("token reset sudah pernah dipakai");
        }
        // 4) Sekali pakai: nonce dicatat permanen.
        let used: bool = self.0.query_row(
            "SELECT 1 FROM used_recovery_tokens WHERE nonce=?1", [&nonce], |_| Ok(()))
            .optional()?.is_some();
        if used { return invalid("token reset sudah pernah dipakai"); }
        // Semua lolos: tandai terpakai + pasang PIN baru secara atomik.
        self.atomic(|d| {
            d.0.execute(
                "INSERT INTO used_recovery_tokens(nonce,request_id) VALUES(?1,?2)",
                params![nonce, request_id])?;
            d.0.execute(
                "UPDATE recovery_requests SET status='used', used_at=datetime('now')
                 WHERE id=?1", [&request_id])?;
            d.install_new_pin(new_pin, confirm_pin, "reset_pin_admin_token")
        })
    }
}

/* ================================================================== */
/* S8 — Backup terenkripsi PIN wajib (.usahaku)                        */
/* ================================================================== */
//
// Format file v1:
//   magic "USHAKU-BACKUP" | versi u8=1 | header_len u32 LE | header JSON
//   | ciphertext AES-256-GCM
// Header JSON: {version, created_at_epoch, schema_version,
//   kdf:{algo:"argon2id", m_kib, t, p, salt_b64},
//   cipher:"aes-256-gcm", nonce_b64, manifest:{...}}
// Plaintext: manifest_len u32 LE | manifest JSON | snapshot SQLite
// (VACUUM INTO = konsisten; berisi settings, logo blob, hash PIN/kode
// pemulihan — bukan PIN/kode terbaca). Foto struk hanya path-nya di
// database; file foto tidak ikut ter-embed (dicatat di manifest).

const BACKUP_MAGIC: &[u8] = b"USHAKU-BACKUP";
const KDF_M_KIB: u32 = 19456;
const KDF_T: u32 = 2;
const KDF_P: u32 = 1;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BackupInfo {
    pub id: i64, pub path: String, pub schema_version: i64,
    pub size_bytes: i64, pub restore_tested_at: Option<String>,
    pub created_at: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BackupStatus {
    pub last_backup_at: Option<String>,
    pub reminder_days: i64,
    /// True bila belum pernah backup atau sudah lewat pengingat.
    pub due: bool,
    pub backups: Vec<BackupInfo>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct RestoreInfo {
    pub schema_version: i64, pub created_at_epoch: i64,
    pub store_name: String, pub owner_name: String,
    pub item_count: i64, pub transaction_count: i64,
    pub integrity_ok: bool,
}

fn validate_backup_pin(pin: &str) -> Result<()> {
    if pin.chars().count() < 6 {
        return invalid("backup wajib memakai PIN minimal 6 digit");
    }
    // PIN backup 6 digit mengikuti aturan PIN lemah yang sama.
    if pin.len() == 6 && pin.chars().all(|c| c.is_ascii_digit()) {
        validate_pin_strength(pin)
            .map_err(|_| Error::Invalid("PIN backup terlalu mudah ditebak".into()))?;
    }
    Ok(())
}
fn derive_backup_key(pin: &str, salt: &[u8], m: u32, t: u32, p: u32)
    -> Result<[u8; 32]> {
    // Batas parameter dari header agar file jahat tidak memaksa KDF raksasa.
    if !(8..=262144).contains(&m) || !(1..=10).contains(&t) || !(1..=16).contains(&p) {
        return invalid("parameter KDF backup tidak wajar; file ditolak");
    }
    let params = Params::new(m, t, p, Some(32))
        .map_err(|e| Error::Invalid(format!("parameter KDF: {e}")))?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; 32];
    argon.hash_password_into(pin.as_bytes(), salt, &mut key)
        .map_err(|e| Error::Invalid(format!("KDF backup: {e}")))?;
    Ok(key)
}
fn temp_path(tag: &str) -> PathBuf {
    std::env::temp_dir().join(format!(
        "usahaku-{tag}-{}-{}.db", std::process::id(), hex(&rand_bytes(6))))
}
fn schema_version_of(conn: &Connection) -> i64 {
    conn.query_row("SELECT COALESCE(MAX(version),0) FROM schema_migrations",
                   [], |r| r.get::<_, i64>(0)).unwrap_or(0)
}
fn current_schema_version() -> i64 { super::MIGRATIONS_LEN as i64 }

impl Db {
    fn backup_manifest(&self, now: i64) -> Result<serde_json::Value> {
        let profile = self.get_profile()?;
        let count = |table: &str| -> i64 {
            self.0.query_row(&format!("SELECT COUNT(*) FROM {table}"), [],
                             |r| r.get::<_, i64>(0)).unwrap_or(0)
        };
        Ok(serde_json::json!({
            "app": "usahaku", "format_version": 1,
            "created_at_epoch": now, "created_at": epoch_to_iso(now),
            "schema_version": schema_version_of(&self.0),
            "store_name": profile.store_name, "owner_name": profile.owner_name,
            "item_count": count("items"),
            "transaction_count": count("transactions"),
            "settings_count": count("settings"),
            "has_logo": count("store_logo") > 0,
            "receipt_photo_refs": count("receipt_photos"),
            "receipt_photo_bytes": self.0.query_row(
                "SELECT COALESCE(SUM(size_bytes),0) FROM receipt_photos",
                [], |r| r.get::<_, i64>(0)).unwrap_or(0),
            "note": "Snapshot SQLite utuh (settings+logo+foto struk ter-embed \
                     sebagai BLOB ikut; foto lama pra-S10 yang hanya path \
                     tidak ikut).",
        }))
    }

    /// Export backup terenkripsi. PIN wajib (>=6, PIN 6 digit lemah
    /// ditolak). Mengembalikan bytes file `.usahaku`; frontend/Tauri
    /// yang menulis/membagikannya. Riwayat backup tercatat.
    pub fn export_backup(&self, pin: &str) -> Result<Vec<u8>> {
        validate_backup_pin(pin)?;
        let now = now_epoch();
        let manifest = self.backup_manifest(now)?;
        // Snapshot konsisten via VACUUM INTO ke file temp unik.
        let snap = temp_path("snapshot");
        let snap_str = snap.to_string_lossy().replace('\'', "''");
        self.0.execute_batch(&format!("VACUUM INTO '{snap_str}'"))?;
        let sqlite_bytes = std::fs::read(&snap)
            .map_err(|e| Error::Invalid(format!("membaca snapshot: {e}")))?;
        let _ = std::fs::remove_file(&snap);
        // Plaintext: manifest_len | manifest | sqlite.
        let manifest_bytes = serde_json::to_vec(&manifest).unwrap();
        let mut plaintext = Vec::with_capacity(4 + manifest_bytes.len() + sqlite_bytes.len());
        plaintext.extend_from_slice(&(manifest_bytes.len() as u32).to_le_bytes());
        plaintext.extend_from_slice(&manifest_bytes);
        plaintext.extend_from_slice(&sqlite_bytes);
        // Enkripsi argon2id(PIN) -> AES-256-GCM.
        let salt = rand_bytes(16);
        let nonce = rand_bytes(12);
        let key = derive_backup_key(pin, &salt, KDF_M_KIB, KDF_T, KDF_P)?;
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
        let ciphertext = cipher.encrypt(Nonce::from_slice(&nonce), plaintext.as_slice())
            .map_err(|_| Error::Invalid("enkripsi backup gagal".into()))?;
        let header = serde_json::json!({
            "version": 1, "created_at_epoch": now,
            "schema_version": manifest["schema_version"],
            "kdf": {"algo": "argon2id", "m_kib": KDF_M_KIB, "t": KDF_T,
                    "p": KDF_P, "salt_b64": B64.encode(&salt)},
            "cipher": "aes-256-gcm", "nonce_b64": B64.encode(&nonce),
            "manifest": manifest,
        });
        let header_bytes = serde_json::to_vec(&header).unwrap();
        let mut out = Vec::new();
        out.extend_from_slice(BACKUP_MAGIC);
        out.push(1u8);
        out.extend_from_slice(&(header_bytes.len() as u32).to_le_bytes());
        out.extend_from_slice(&header_bytes);
        out.extend_from_slice(&ciphertext);
        self.0.execute(
            "INSERT INTO backups(path,schema_version,encrypted,size_bytes,note)
             VALUES(?1,?2,1,?3,'export')",
            params![format!("usahaku-backup-{now}.usahaku"),
                    schema_version_of(&self.0), out.len() as i64])?;
        Ok(out)
    }

    /// Dekripsi + validasi backup tanpa menyentuh data aktif.
    /// Mengembalikan (manifest, bytes SQLite).
    fn decrypt_backup(bytes: &[u8], pin: &str)
        -> Result<(serde_json::Value, Vec<u8>)> {
        validate_backup_pin(pin)?;
        let head = BACKUP_MAGIC.len() + 1 + 4;
        if bytes.len() <= head || &bytes[..BACKUP_MAGIC.len()] != BACKUP_MAGIC {
            return invalid("bukan file backup .usahaku");
        }
        if bytes[BACKUP_MAGIC.len()] != 1 {
            return invalid("versi format backup tidak didukung aplikasi ini");
        }
        let header_len = u32::from_le_bytes(
            bytes[BACKUP_MAGIC.len() + 1..head].try_into().unwrap()) as usize;
        if header_len > 1_000_000 || head + header_len >= bytes.len() {
            return invalid("file backup rusak (header tidak wajar)");
        }
        let header: serde_json::Value =
            serde_json::from_slice(&bytes[head..head + header_len])
                .map_err(|_| Error::Invalid("file backup rusak (header)".into()))?;
        let kdf = &header["kdf"];
        if kdf["algo"] != "argon2id" || header["cipher"] != "aes-256-gcm" {
            return invalid("algoritma backup tidak didukung");
        }
        let salt = B64.decode(kdf["salt_b64"].as_str().unwrap_or(""))
            .map_err(|_| Error::Invalid("file backup rusak (salt)".into()))?;
        let nonce = B64.decode(header["nonce_b64"].as_str().unwrap_or(""))
            .map_err(|_| Error::Invalid("file backup rusak (nonce)".into()))?;
        if salt.len() < 8 || nonce.len() != 12 {
            return invalid("file backup rusak (parameter enkripsi)");
        }
        let key = derive_backup_key(pin, &salt,
            kdf["m_kib"].as_u64().unwrap_or(0) as u32,
            kdf["t"].as_u64().unwrap_or(0) as u32,
            kdf["p"].as_u64().unwrap_or(0) as u32)?;
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
        let plaintext = cipher.decrypt(
            Nonce::from_slice(&nonce), &bytes[head + header_len..])
            .map_err(|_| Error::Invalid(
                "PIN backup salah atau file backup rusak".into()))?;
        if plaintext.len() < 4 { return invalid("file backup rusak (isi)"); }
        let mlen = u32::from_le_bytes(plaintext[..4].try_into().unwrap()) as usize;
        if 4 + mlen >= plaintext.len() { return invalid("file backup rusak (manifest)"); }
        let manifest: serde_json::Value =
            serde_json::from_slice(&plaintext[4..4 + mlen])
                .map_err(|_| Error::Invalid("file backup rusak (manifest)".into()))?;
        Ok((manifest, plaintext[4 + mlen..].to_vec()))
    }

    /// Validasi snapshot SQLite: integrity_check + tabel wajib + versi
    /// skema tidak lebih baru dari aplikasi. Menulis ke file temp.
    fn validate_snapshot(sqlite_bytes: &[u8], manifest: &serde_json::Value)
        -> Result<RestoreInfo> {
        if !sqlite_bytes.starts_with(b"SQLite format 3\0") {
            return invalid("isi backup bukan database SQLite");
        }
        let tmp = temp_path("restore-check");
        std::fs::write(&tmp, sqlite_bytes)
            .map_err(|e| Error::Invalid(format!("menulis temp restore: {e}")))?;
        let result = (|| -> Result<RestoreInfo> {
            let conn = Connection::open(&tmp)?;
            let integrity: String = conn.query_row(
                "PRAGMA integrity_check", [], |r| r.get(0))?;
            if integrity != "ok" {
                return invalid("backup rusak: integrity_check gagal");
            }
            for table in ["profile", "items", "transactions", "cash_ledger",
                          "stock_ledger", "settings", "schema_migrations"] {
                let exists: bool = conn.query_row(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1",
                    [table], |_| Ok(())).optional()?.is_some();
                if !exists {
                    return invalid("backup rusak: tabel wajib tidak ada");
                }
            }
            let schema = schema_version_of(&conn);
            if schema > current_schema_version() {
                return invalid("backup dari versi aplikasi lebih baru; perbarui aplikasi dulu");
            }
            let count = |table: &str| -> i64 {
                conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [],
                               |r| r.get::<_, i64>(0)).unwrap_or(0)
            };
            Ok(RestoreInfo {
                schema_version: schema,
                created_at_epoch: manifest["created_at_epoch"].as_i64().unwrap_or(0),
                store_name: manifest["store_name"].as_str().unwrap_or("").into(),
                owner_name: manifest["owner_name"].as_str().unwrap_or("").into(),
                item_count: count("items"),
                transaction_count: count("transactions"),
                integrity_ok: true,
            })
        })();
        let _ = std::fs::remove_file(&tmp);
        let _ = std::fs::remove_file(tmp.with_extension("db-wal"));
        let _ = std::fs::remove_file(tmp.with_extension("db-shm"));
        result
    }

    /// Uji restore: buktikan backup bisa dibuka PIN ini dan sehat,
    /// TANPA mengubah data aktif.
    pub fn test_restore_backup(&self, bytes: &[u8], pin: &str) -> Result<RestoreInfo> {
        let (manifest, sqlite) = Self::decrypt_backup(bytes, pin)?;
        Self::validate_snapshot(&sqlite, &manifest)
    }

    /// Restore penuh atomik: dekripsi+validasi dulu (PIN salah/file
    /// rusak tidak menyentuh data), tulis snapshot ke temp di folder
    /// database, simpan salinan pra-restore, ganti file (rename atomik
    /// satu filesystem), buka ulang (migrasi jalan bila skema lama).
    /// Bila buka ulang gagal, file lama dikembalikan.
    pub fn restore_backup(&mut self, bytes: &[u8], pin: &str) -> Result<RestoreInfo> {
        let (manifest, sqlite) = Self::decrypt_backup(bytes, pin)?;
        let info = Self::validate_snapshot(&sqlite, &manifest)?;
        let db_path = match &self.1 {
            Some(p) => p.clone(),
            None => temp_path("restored"), // in-memory: jadi file temp
        };
        let dir = db_path.parent().map(|p| p.to_path_buf())
            .unwrap_or_else(|| PathBuf::from("."));
        std::fs::create_dir_all(&dir)
            .map_err(|e| Error::Invalid(format!("folder database: {e}")))?;
        let staged = dir.join(format!(
            ".usahaku-restore-{}-{}.tmp", std::process::id(), hex(&rand_bytes(6))));
        std::fs::write(&staged, &sqlite)
            .map_err(|e| Error::Invalid(format!("menulis staging restore: {e}")))?;
        {
            let f = std::fs::File::open(&staged)
                .map_err(|e| Error::Invalid(format!("staging restore: {e}")))?;
            f.sync_all().ok();
        }
        // Tutup koneksi aktif sebelum mengganti file (WAL di-checkpoint
        // oleh SQLite saat koneksi ditutup normal).
        let old_path = self.1.clone();
        let placeholder = Connection::open_in_memory()?;
        let old_conn = std::mem::replace(&mut self.0, placeholder);
        drop(old_conn);
        let pre_restore = dir.join(format!(
            "usahaku-pre-restore-{}.db", now_epoch()));
        let had_old = db_path.exists();
        if had_old {
            std::fs::copy(&db_path, &pre_restore).ok();
        }
        // Buang WAL/SHM lama agar tidak menimpa snapshot baru.
        for suffix in ["-wal", "-shm"] {
            let p = PathBuf::from(format!("{}{suffix}", db_path.display()));
            let _ = std::fs::remove_file(p);
        }
        let renamed = std::fs::rename(&staged, &db_path);
        let reopened = renamed.as_ref().map_err(|e| e.to_string())
            .and_then(|_| Db::open(db_path.to_str().unwrap_or(""))
                .map_err(|e| e.to_string()));
        match reopened {
            Ok(new_db) => {
                *self = new_db;
                // Riwayat di snapshot adalah titik waktu backup; catat
                // peristiwa restore ini agar pengingat backup masuk akal.
                self.0.execute(
                    "INSERT INTO backups(path,schema_version,encrypted,
                                         size_bytes,note,restore_tested_at)
                     VALUES(?1,?2,1,?3,'restore',datetime('now'))",
                    params![format!("restore-epoch-{}.usahaku",
                                    info.created_at_epoch),
                            info.schema_version, bytes.len() as i64]).ok();
                self.0.execute(
                    "INSERT INTO audit_log(action,detail)
                     VALUES('restore_backup',?1)",
                    [format!("restore dari backup epoch {}; salinan pra-restore: {}",
                             info.created_at_epoch,
                             if had_old { pre_restore.display().to_string() }
                             else { "-".into() })]).ok();
                Ok(info)
            }
            Err(e) => {
                // Kembalikan file lama bila ada.
                if had_old && pre_restore.exists() {
                    let _ = std::fs::copy(&pre_restore, &db_path);
                }
                let _ = std::fs::remove_file(&staged);
                match old_path.as_ref().and_then(|p| p.to_str())
                    .map(Db::open) {
                    Some(Ok(db)) => { *self = db; }
                    _ => { self.1 = old_path; }
                }
                invalid(&format!("restore gagal dan data lama dikembalikan: {e}"))
            }
        }
    }

    pub fn list_backups(&self) -> Result<Vec<BackupInfo>> {
        let mut stmt = self.0.prepare(
            "SELECT id,path,schema_version,size_bytes,restore_tested_at,created_at
             FROM backups ORDER BY id DESC LIMIT 50")?;
        let rows = stmt.query_map([], |r| Ok(BackupInfo {
            id: r.get(0)?, path: r.get(1)?, schema_version: r.get(2)?,
            size_bytes: r.get(3)?, restore_tested_at: r.get(4)?,
            created_at: r.get(5)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        Ok(rows)
    }
    pub fn mark_backup_restore_tested(&self, backup_id: i64) -> Result<()> {
        let n = self.0.execute(
            "UPDATE backups SET restore_tested_at=datetime('now') WHERE id=?1",
            [backup_id])?;
        if n == 0 { return invalid("riwayat backup tidak ditemukan"); }
        Ok(())
    }
    pub fn set_backup_reminder_days(&self, days: i64) -> Result<()> {
        if !(0..=365).contains(&days) {
            return invalid("pengingat backup harus 0 (nonaktif) sampai 365 hari");
        }
        self.set_setting("backup_reminder_days", &days.to_string())
    }
    pub fn backup_status(&self) -> Result<BackupStatus> {
        let reminder_days: i64 = self.get_setting("backup_reminder_days")?
            .and_then(|v| v.parse().ok()).unwrap_or(7);
        let backups = self.list_backups()?;
        let last = backups.first().map(|b| b.created_at.clone());
        let due = if reminder_days == 0 {
            false
        } else {
            match &last {
                None => true,
                Some(created) => {
                    let age_days: f64 = self.0.query_row(
                        "SELECT julianday('now') - julianday(?1)", [created],
                        |r| r.get(0)).unwrap_or(0.0);
                    age_days >= reminder_days as f64
                }
            }
        };
        Ok(BackupStatus { last_backup_at: last, reminder_days, due, backups })
    }
}

/* ================================================================== */
/* S9 — QRIS EMVCo                                                     */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct QrisInfo {
    pub payload: String,
    pub merchant_name: Option<String>,
    pub merchant_city: Option<String>,
    pub country: Option<String>,
    pub currency: Option<String>,
    /// "11" statis / "12" dinamis (tag 01).
    pub initiation: String,
    pub is_dynamic: bool,
    pub amount_rupiah: Option<i64>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct QrisSettings {
    pub payload: Option<String>,
    pub merchant_name: Option<String>,
    pub merchant_city: Option<String>,
    pub enabled: bool,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct QrisDynamic {
    pub payload: String,
    pub merchant_name: Option<String>,
    pub amount_rupiah: i64,
}

/// CRC16-CCITT (poly 0x1021, init 0xFFFF) ala EMVCo tag 63.
pub fn crc16_ccitt(data: &str) -> u16 {
    let mut crc: u16 = 0xFFFF;
    for b in data.bytes() {
        crc ^= (b as u16) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 { (crc << 1) ^ 0x1021 } else { crc << 1 };
        }
    }
    crc
}

struct Tlv { tag: String, value: String }
fn parse_tlv(payload: &str) -> Result<Vec<Tlv>> {
    let bytes = payload.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if i + 4 > bytes.len() { return invalid("QR tidak valid: TLV terpotong"); }
        let tag = &payload[i..i + 2];
        let len_s = &payload[i + 2..i + 4];
        if !tag.chars().all(|c| c.is_ascii_digit())
            || !len_s.chars().all(|c| c.is_ascii_digit()) {
            return invalid("QR tidak valid: tag/panjang TLV bukan angka");
        }
        let len: usize = len_s.parse().map_err(|_| Error::Invalid("TLV".into()))?;
        if i + 4 + len > bytes.len() {
            return invalid("QR tidak valid: nilai TLV melebihi panjang payload");
        }
        out.push(Tlv { tag: tag.into(), value: payload[i + 4..i + 4 + len].into() });
        i += 4 + len;
    }
    Ok(out)
}
fn tlv_get<'a>(tlvs: &'a [Tlv], tag: &str) -> Option<&'a str> {
    tlvs.iter().find(|t| t.tag == tag).map(|t| t.value.as_str())
}

/// Parse + validasi QRIS: struktur EMVCo TLV, tag wajib, merchant
/// account QRIS (subtag 00 mengandung ID.CO.QRIS), mata uang IDR (360),
/// negara ID, CRC16 tag 63 di akhir. Bukan QRIS/CRC salah ditolak.
pub fn parse_qris(payload: &str) -> Result<QrisInfo> {
    let payload = payload.trim();
    if payload.len() < 20 { return invalid("bukan QRIS: payload terlalu pendek"); }
    let tlvs = parse_tlv(payload)?;
    if tlv_get(&tlvs, "00") != Some("01") {
        return invalid("bukan QRIS: format EMVCo (tag 00) tidak cocok");
    }
    let initiation = tlv_get(&tlvs, "01")
        .ok_or_else(|| Error::Invalid("bukan QRIS: tag 01 tidak ada".into()))?
        .to_string();
    if initiation != "11" && initiation != "12" {
        return invalid("bukan QRIS: initiation method harus 11 (statis) atau 12 (dinamis)");
    }
    // Merchant account information: salah satu tag 26-51 dengan
    // globally unique identifier ID.CO.QRIS.
    let mut is_qris = false;
    for t in &tlvs {
        if let Ok(n) = t.tag.parse::<i64>() {
            if (26..=51).contains(&n) {
                if let Ok(sub) = parse_tlv(&t.value) {
                    if let Some(gui) = tlv_get(&sub, "00") {
                        if gui.to_ascii_uppercase().contains("ID.CO.QRIS") {
                            is_qris = true;
                        }
                    }
                }
            }
        }
    }
    if !is_qris {
        return invalid("bukan QRIS: merchant account ID.CO.QRIS tidak ditemukan");
    }
    if tlv_get(&tlvs, "53") != Some("360") {
        return invalid("bukan QRIS IDR: mata uang (tag 53) harus 360");
    }
    if tlv_get(&tlvs, "58") != Some("ID") {
        return invalid("bukan QRIS: negara (tag 58) harus ID");
    }
    // CRC tag 63 wajib paling akhir, nilai 4 hex.
    let last = tlvs.last().unwrap();
    if last.tag != "63" || last.value.len() != 4 {
        return invalid("QRIS rusak: CRC (tag 63) harus di akhir");
    }
    let body = &payload[..payload.len() - 4];
    let expected = format!("{:04X}", crc16_ccitt(body));
    if !last.value.eq_ignore_ascii_case(&expected) {
        return invalid("QRIS rusak: CRC tidak cocok, QR mungkin salah salin/rusak");
    }
    let amount = match tlv_get(&tlvs, "54") {
        Some(v) => Some(v.parse::<i64>()
            .map_err(|_| Error::Invalid("nominal QRIS (tag 54) tidak valid".into()))?),
        None => None,
    };
    Ok(QrisInfo {
        payload: payload.into(),
        merchant_name: tlv_get(&tlvs, "59").map(|s| s.to_string()),
        merchant_city: tlv_get(&tlvs, "60").map(|s| s.to_string()),
        country: tlv_get(&tlvs, "58").map(|s| s.to_string()),
        currency: tlv_get(&tlvs, "53").map(|s| s.to_string()),
        is_dynamic: initiation == "12",
        initiation,
        amount_rupiah: amount,
    })
}

/// QRIS dinamis dari statis: initiation 11->12, tag 54 nominal persis,
/// identitas merchant tidak berubah, CRC dihitung ulang.
pub fn qris_dynamic_from(static_payload: &str, amount_rupiah: i64)
    -> Result<QrisDynamic> {
    if amount_rupiah <= 0 { return invalid("nominal QRIS harus lebih dari nol"); }
    let info = parse_qris(static_payload)?;
    let tlvs = parse_tlv(static_payload.trim())?;
    let amount_s = amount_rupiah.to_string();
    if amount_s.len() > 99 { return invalid("nominal QRIS terlalu besar"); }
    let mut parts: Vec<String> = Vec::new();
    let mut inserted = false;
    for t in &tlvs {
        match t.tag.as_str() {
            "63" | "54" => continue, // CRC dihitung ulang, nominal diganti
            "01" => parts.push("010212".into()),
            tag => {
                if !inserted && tag > "54" {
                    parts.push(format!("54{:02}{}", amount_s.len(), amount_s));
                    inserted = true;
                }
                parts.push(format!("{}{:02}{}", t.tag, t.value.len(), t.value));
            }
        }
    }
    if !inserted {
        parts.push(format!("54{:02}{}", amount_s.len(), amount_s));
    }
    let body = format!("{}6304", parts.join(""));
    let payload = format!("{}{:04X}", body, crc16_ccitt(&body));
    // Validasi hasil sendiri sebelum dikembalikan.
    let check = parse_qris(&payload)?;
    debug_assert_eq!(check.amount_rupiah, Some(amount_rupiah));
    Ok(QrisDynamic { payload, merchant_name: info.merchant_name, amount_rupiah })
}

impl Db {
    /// Simpan QRIS statis merchant (divalidasi dulu; QR salah ditolak
    /// saat pengaturan, bukan saat pelanggan menunggu bayar).
    pub fn save_qris_static(&self, payload: &str) -> Result<QrisInfo> {
        let info = parse_qris(payload)?;
        self.set_setting("qris_static_payload", &info.payload)?;
        self.set_setting("qris_merchant_name",
                         info.merchant_name.as_deref().unwrap_or(""))?;
        self.set_setting("qris_merchant_city",
                         info.merchant_city.as_deref().unwrap_or(""))?;
        Ok(info)
    }
    pub fn qris_settings(&self) -> Result<QrisSettings> {
        Ok(QrisSettings {
            payload: self.get_setting("qris_static_payload")?
                .filter(|s| !s.is_empty()),
            merchant_name: self.get_setting("qris_merchant_name")?
                .filter(|s| !s.is_empty()),
            merchant_city: self.get_setting("qris_merchant_city")?
                .filter(|s| !s.is_empty()),
            enabled: self.get_setting("qris_dynamic_enabled")?
                .map(|v| v != "0").unwrap_or(true),
        })
    }
    pub fn set_qris_enabled(&self, enabled: bool) -> Result<()> {
        self.set_setting("qris_dynamic_enabled", if enabled { "1" } else { "0" })
    }
    /// QRIS dinamis nominal persis dari QRIS statis tersimpan, untuk
    /// layar QR fullscreen (konfirmasi settlement tetap manual kasir).
    pub fn generate_qris_dynamic(&self, amount_rupiah: i64) -> Result<QrisDynamic> {
        let settings = self.qris_settings()?;
        if !settings.enabled { return invalid("pembayaran QRIS dinamis dimatikan"); }
        let payload = settings.payload
            .ok_or_else(|| Error::Invalid(
                "QRIS statis belum diatur di Pengaturan > Pembayaran QRIS".into()))?;
        qris_dynamic_from(&payload, amount_rupiah)
    }
}

/* ================================================================== */
/* S9 — Logo toko + struk ESC/POS + antrean cetak                      */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StoreLogo {
    pub width: i64, pub height: i64,
    /// Grayscale 1 byte/piksel, base64.
    pub gray_base64: String,
    pub show_on_receipt: bool,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ReceiptLine {
    pub name: String, pub qty_milli: i64,
    pub unit_price_rupiah: i64, pub amount_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Receipt {
    pub transaction_id: Option<i64>,
    pub store_name: String, pub owner_name: String,
    pub created_at: String,
    pub lines: Vec<ReceiptLine>,
    pub subtotal_rupiah: i64, pub discount_rupiah: i64, pub total_rupiah: i64,
    pub payments: Vec<super::Payment>,
    pub cash_received_rupiah: i64, pub change_rupiah: i64,
    pub customer_name: Option<String>,
    pub paper_width_mm: i64,
    pub is_reprint: bool,
    pub show_logo: bool,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PrintJob {
    pub id: i64, pub transaction_id: Option<i64>, pub kind: String,
    /// pending | printed | failed
    pub status: String, pub attempts: i64,
    pub paper_width_mm: i64, pub is_reprint: bool,
    pub last_error: Option<String>,
    pub receipt: Receipt,
    pub created_at: String, pub printed_at: Option<String>,
}

/// Port printer: bridge Bluetooth ESC/POS nyata di lapisan native
/// mengimplementasikan trait ini; core hanya mengelola antrean dan
/// tidak pernah membatalkan/menggandakan penjualan karena cetak gagal.
pub trait PrinterPort {
    fn print(&self, job: &PrintJob, escpos_bytes: &[u8]) -> Result<()>;
}

fn validate_paper(mm: i64) -> Result<()> {
    if mm != 58 && mm != 80 {
        return invalid("lebar kertas printer harus 58 atau 80 mm");
    }
    Ok(())
}
fn paper_chars(mm: i64) -> usize { if mm == 80 { 48 } else { 32 } }
fn paper_dots(mm: i64) -> usize { if mm == 80 { 576 } else { 384 } }
fn format_rupiah(n: i64) -> String {
    let sign = if n < 0 { "-" } else { "" };
    let digits = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 { out.push('.'); }
        out.push(c);
    }
    format!("{sign}{out}")
}
fn format_qty(qty_milli: i64) -> String {
    if qty_milli % 1000 == 0 { return (qty_milli / 1000).to_string(); }
    let whole = qty_milli / 1000;
    let frac = (qty_milli % 1000).abs();
    let frac_s = format!("{frac:03}").trim_end_matches('0').to_string();
    format!("{whole},{frac_s}")
}
fn escpos_text(s: &str) -> Vec<u8> {
    // Printer thermal umumnya codepage ASCII; karakter lain jadi '?'
    // agar tidak mencetak byte acak.
    s.chars().map(|c| if c.is_ascii() && !c.is_control() { c as u8 } else { b'?' })
        .collect()
}
fn pad_line(left: &str, right: &str, width: usize) -> String {
    let left: String = left.chars().take(width.saturating_sub(right.len() + 1)).collect();
    let spaces = width.saturating_sub(left.chars().count() + right.chars().count());
    format!("{left}{}{right}", " ".repeat(spaces.max(1)))
}

/// Raster 1-bit ESC/POS (GS v 0) dari grayscale, diskalakan
/// nearest-neighbor ke lebar titik kertas bila lebih lebar.
fn logo_raster_escpos(width: usize, height: usize, gray: &[u8], paper_mm: i64)
    -> Vec<u8> {
    let max_dots = paper_dots(paper_mm);
    let (w, h, scaled): (usize, usize, Vec<u8>) = if width > max_dots {
        let h2 = (height * max_dots / width).max(1);
        let mut px = vec![255u8; max_dots * h2];
        for y in 0..h2 {
            for x in 0..max_dots {
                px[y * max_dots + x] =
                    gray[(y * height / h2) * width + (x * width / max_dots)];
            }
        }
        (max_dots, h2, px)
    } else {
        (width, height, gray.to_vec())
    };
    let bytes_per_row = w.div_ceil(8);
    let mut out = vec![0x1D, 0x76, 0x30, 0x00,
                       (bytes_per_row & 0xFF) as u8, (bytes_per_row >> 8) as u8,
                       (h & 0xFF) as u8, (h >> 8) as u8];
    for y in 0..h {
        for bx in 0..bytes_per_row {
            let mut byte = 0u8;
            for bit in 0..8 {
                let x = bx * 8 + bit;
                if x < w && scaled[y * w + x] < 128 {
                    byte |= 0x80 >> bit;
                }
            }
            out.push(byte);
        }
    }
    out
}

impl Db {
    pub fn set_store_logo(&self, width: i64, height: i64, gray_base64: &str)
        -> Result<()> {
        if !(1..=1152).contains(&width) || !(1..=1024).contains(&height) {
            return invalid("ukuran logo tidak wajar (maks 1152x1024)");
        }
        let gray = B64.decode(gray_base64)
            .map_err(|_| Error::Invalid("data logo bukan base64 valid".into()))?;
        if gray.len() != (width * height) as usize {
            return invalid("data logo tidak cocok dengan lebar x tinggi");
        }
        self.0.execute(
            "INSERT INTO store_logo(id,width,height,gray,updated_at)
             VALUES(1,?1,?2,?3,datetime('now'))
             ON CONFLICT(id) DO UPDATE SET width=?1,height=?2,gray=?3,
                                           updated_at=datetime('now')",
            params![width, height, gray])?;
        Ok(())
    }
    pub fn get_store_logo(&self) -> Result<Option<StoreLogo>> {
        let row = self.0.query_row(
            "SELECT width,height,gray FROM store_logo WHERE id=1", [],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?,
                    r.get::<_, Vec<u8>>(2)?))).optional()?;
        Ok(match row {
            None => None,
            Some((width, height, gray)) => Some(StoreLogo {
                width, height, gray_base64: B64.encode(gray),
                show_on_receipt: self.logo_toggle()?,
            }),
        })
    }
    pub fn clear_store_logo(&self) -> Result<()> {
        self.0.execute("DELETE FROM store_logo WHERE id=1", [])?;
        Ok(())
    }
    fn logo_toggle(&self) -> Result<bool> {
        Ok(self.get_setting("show_logo_on_receipt")?
            .map(|v| v != "0").unwrap_or(true))
    }
    pub fn set_logo_toggle(&self, enabled: bool) -> Result<()> {
        self.set_setting("show_logo_on_receipt", if enabled { "1" } else { "0" })
    }
    fn logo_gray(&self) -> Result<Option<(usize, usize, Vec<u8>)>> {
        Ok(self.0.query_row(
            "SELECT width,height,gray FROM store_logo WHERE id=1", [],
            |r| Ok((r.get::<_, i64>(0)? as usize, r.get::<_, i64>(1)? as usize,
                    r.get::<_, Vec<u8>>(2)?))).optional()?)
    }

    /// Susun struk dari transaksi penjualan (riwayat lama tidak berubah
    /// bila QRIS/logo/printer diganti: payload dibekukan saat enqueue).
    pub fn build_receipt(&self, transaction_id: i64, paper_width_mm: i64,
                         is_reprint: bool) -> Result<Receipt> {
        validate_paper(paper_width_mm)?;
        let tx = self.get_transaction(transaction_id)?;
        if tx.kind != "penjualan" {
            return invalid("struk hanya untuk transaksi penjualan");
        }
        let profile = self.get_profile()?;
        Ok(Receipt {
            transaction_id: Some(transaction_id),
            store_name: if profile.store_name.is_empty() {
                "UsahaKu".into()
            } else { profile.store_name },
            owner_name: profile.owner_name,
            created_at: tx.created_at,
            lines: tx.lines.iter().map(|l| ReceiptLine {
                name: l.item_name.clone(), qty_milli: l.qty_milli,
                unit_price_rupiah: l.unit_price_rupiah,
                amount_rupiah: l.qty_milli * l.unit_price_rupiah / 1000
                    - l.discount_rupiah,
            }).collect(),
            subtotal_rupiah: tx.subtotal_rupiah,
            discount_rupiah: tx.discount_rupiah,
            total_rupiah: tx.total_rupiah,
            payments: tx.payments,
            cash_received_rupiah: tx.cash_received_rupiah,
            change_rupiah: tx.change_rupiah,
            customer_name: tx.customer_name,
            paper_width_mm, is_reprint,
            show_logo: self.logo_toggle()?,
        })
    }

    /// Bytes ESC/POS struk: logo raster 1-bit (bila toggle aktif dan
    /// logo tersimpan), item, total, pembayaran, kembalian, potong.
    pub fn receipt_escpos(&self, receipt: &Receipt) -> Result<Vec<u8>> {
        let width = paper_chars(receipt.paper_width_mm);
        let mut out: Vec<u8> = Vec::new();
        out.extend_from_slice(&[0x1B, 0x40]);       // init
        out.extend_from_slice(&[0x1B, 0x61, 0x01]); // center
        if receipt.show_logo {
            if let Some((w, h, gray)) = self.logo_gray()? {
                out.extend_from_slice(&logo_raster_escpos(
                    w, h, &gray, receipt.paper_width_mm));
                out.push(b'\n');
            }
        }
        out.extend_from_slice(&[0x1B, 0x45, 0x01]); // bold on
        out.extend_from_slice(&escpos_text(&receipt.store_name));
        out.push(b'\n');
        out.extend_from_slice(&[0x1B, 0x45, 0x00]); // bold off
        if receipt.is_reprint {
            out.extend_from_slice(b"** CETAK ULANG **\n");
        }
        out.extend_from_slice(&escpos_text(&receipt.created_at));
        out.push(b'\n');
        if let Some(id) = receipt.transaction_id {
            out.extend_from_slice(format!("No. transaksi: {id}\n").as_bytes());
        }
        if let Some(name) = &receipt.customer_name {
            out.extend_from_slice(&escpos_text(&format!("Pelanggan: {name}")));
            out.push(b'\n');
        }
        out.extend_from_slice(&[0x1B, 0x61, 0x00]); // left
        out.extend_from_slice("-".repeat(width).as_bytes());
        out.push(b'\n');
        for line in &receipt.lines {
            out.extend_from_slice(&escpos_text(&line.name));
            out.push(b'\n');
            let left = format!("  {} x {}", format_qty(line.qty_milli),
                               format_rupiah(line.unit_price_rupiah));
            let right = format_rupiah(line.amount_rupiah);
            out.extend_from_slice(pad_line(&left, &right, width).as_bytes());
            out.push(b'\n');
        }
        out.extend_from_slice("-".repeat(width).as_bytes());
        out.push(b'\n');
        let mut row = |label: &str, amount: i64, bold: bool| {
            if bold { out.extend_from_slice(&[0x1B, 0x45, 0x01]); }
            out.extend_from_slice(pad_line(label, &format_rupiah(amount), width).as_bytes());
            out.push(b'\n');
            if bold { out.extend_from_slice(&[0x1B, 0x45, 0x00]); }
        };
        if receipt.discount_rupiah > 0 {
            row("Subtotal", receipt.subtotal_rupiah, false);
            row("Diskon", -receipt.discount_rupiah, false);
        }
        row("TOTAL", receipt.total_rupiah, true);
        for p in &receipt.payments {
            let label = match p.method.as_str() {
                "tunai" => "Tunai", "qris" => "QRIS", "bon" => "Bon",
                "hutang" => "Hutang", "dp" => "DP", other => other,
            };
            row(label, p.amount_rupiah, false);
        }
        if receipt.cash_received_rupiah > 0 {
            row("Uang diterima", receipt.cash_received_rupiah, false);
        }
        if receipt.change_rupiah > 0 {
            row("Kembalian", receipt.change_rupiah, false);
        }
        out.extend_from_slice("-".repeat(width).as_bytes());
        out.push(b'\n');
        out.extend_from_slice(&[0x1B, 0x61, 0x01]); // center
        out.extend_from_slice(b"Terima kasih\n");
        out.extend_from_slice(&[0x1B, 0x64, 0x03]); // feed 3
        out.extend_from_slice(&[0x1D, 0x56, 0x00]); // cut
        Ok(out)
    }

    /// Masukkan struk penjualan ke antrean. Cetak ulang (sudah pernah
    /// tercetak) ditandai is_reprint. Penjualan tidak pernah dibatalkan
    /// atau digandakan oleh antrean cetak.
    pub fn enqueue_print(&self, transaction_id: i64, paper_width_mm: i64)
        -> Result<PrintJob> {
        validate_paper(paper_width_mm)?;
        let already_printed: bool = self.0.query_row(
            "SELECT 1 FROM print_queue WHERE transaction_id=?1 AND status='printed'",
            [transaction_id], |_| Ok(())).optional()?.is_some();
        let receipt = self.build_receipt(transaction_id, paper_width_mm,
                                         already_printed)?;
        self.insert_print_job("struk", Some(transaction_id), &receipt)
    }
    pub fn enqueue_test_print(&self, paper_width_mm: i64) -> Result<PrintJob> {
        validate_paper(paper_width_mm)?;
        let profile = self.get_profile()?;
        let receipt = Receipt {
            transaction_id: None,
            store_name: if profile.store_name.is_empty() {
                "UsahaKu".into()
            } else { profile.store_name },
            owner_name: profile.owner_name,
            created_at: epoch_to_iso(now_epoch()),
            lines: vec![ReceiptLine {
                name: "TES CETAK PRINTER".into(), qty_milli: 1000,
                unit_price_rupiah: 0, amount_rupiah: 0,
            }],
            subtotal_rupiah: 0, discount_rupiah: 0, total_rupiah: 0,
            payments: Vec::new(), cash_received_rupiah: 0, change_rupiah: 0,
            customer_name: None, paper_width_mm, is_reprint: false,
            show_logo: self.logo_toggle()?,
        };
        self.insert_print_job("tes", None, &receipt)
    }
    fn insert_print_job(&self, kind: &str, transaction_id: Option<i64>,
                        receipt: &Receipt) -> Result<PrintJob> {
        let payload = serde_json::to_string(receipt).unwrap();
        self.0.execute(
            "INSERT INTO print_queue(payload,status,attempts,transaction_id,kind,
                                     paper_width_mm,is_reprint,updated_at)
             VALUES(?1,'pending',0,?2,?3,?4,?5,datetime('now'))",
            params![payload, transaction_id, kind, receipt.paper_width_mm,
                    receipt.is_reprint as i64])?;
        self.get_print_job(self.0.last_insert_rowid())
    }
    pub fn get_print_job(&self, id: i64) -> Result<PrintJob> {
        self.0.query_row(
            "SELECT id,transaction_id,kind,status,attempts,paper_width_mm,
                    is_reprint,last_error,payload,created_at,printed_at
             FROM print_queue WHERE id=?1", [id], |r| {
                let payload: String = r.get(8)?;
                Ok(PrintJob {
                    id: r.get(0)?, transaction_id: r.get(1)?, kind: r.get(2)?,
                    status: r.get(3)?, attempts: r.get(4)?,
                    paper_width_mm: r.get(5)?,
                    is_reprint: r.get::<_, i64>(6)? != 0,
                    last_error: r.get(7)?,
                    receipt: serde_json::from_str(&payload).unwrap_or(Receipt {
                        transaction_id: None, store_name: String::new(),
                        owner_name: String::new(), created_at: String::new(),
                        lines: Vec::new(), subtotal_rupiah: 0,
                        discount_rupiah: 0, total_rupiah: 0, payments: Vec::new(),
                        cash_received_rupiah: 0, change_rupiah: 0,
                        customer_name: None, paper_width_mm: 58,
                        is_reprint: false, show_logo: false,
                    }),
                    created_at: r.get(9)?, printed_at: r.get(10)?,
                })
            }).optional()?
            .ok_or_else(|| Error::Invalid("antrean cetak tidak ditemukan".into()))
    }
    pub fn list_print_queue(&self, status: Option<&str>) -> Result<Vec<PrintJob>> {
        let ids: Vec<i64> = match status {
            None => {
                let mut stmt = self.0.prepare(
                    "SELECT id FROM print_queue ORDER BY id DESC LIMIT 100")?;
                let v = stmt.query_map([], |r| r.get::<_, i64>(0))?
                    .collect::<std::result::Result<_, _>>()?;
                v
            }
            Some(s) => {
                if !matches!(s, "pending" | "printed" | "failed") {
                    return invalid("status antrean cetak tidak dikenal");
                }
                let mut stmt = self.0.prepare(
                    "SELECT id FROM print_queue WHERE status=?1
                     ORDER BY id DESC LIMIT 100")?;
                let v = stmt.query_map([s], |r| r.get::<_, i64>(0))?
                    .collect::<std::result::Result<_, _>>()?;
                v
            }
        };
        ids.into_iter().map(|id| self.get_print_job(id)).collect()
    }
    /// Bytes ESC/POS job untuk bridge Bluetooth frontend/native.
    pub fn print_job_escpos(&self, id: i64) -> Result<Vec<u8>> {
        let job = self.get_print_job(id)?;
        self.receipt_escpos(&job.receipt)
    }
    pub fn mark_print_printed(&self, id: i64) -> Result<PrintJob> {
        let job = self.get_print_job(id)?;
        if job.status == "printed" { return Ok(job); }
        self.0.execute(
            "UPDATE print_queue SET status='printed', attempts=attempts+1,
                    last_error=NULL, printed_at=datetime('now'),
                    updated_at=datetime('now') WHERE id=?1", [id])?;
        self.get_print_job(id)
    }
    pub fn mark_print_failed(&self, id: i64, error: &str) -> Result<PrintJob> {
        self.get_print_job(id)?;
        self.0.execute(
            "UPDATE print_queue SET status='failed', attempts=attempts+1,
                    last_error=?1, updated_at=datetime('now') WHERE id=?2",
            params![error, id])?;
        self.get_print_job(id)
    }
    /// Cetak ulang job gagal: kembali pending untuk dicoba lagi.
    pub fn retry_print(&self, id: i64) -> Result<PrintJob> {
        let job = self.get_print_job(id)?;
        if job.status == "printed" {
            return invalid("struk sudah tercetak; buat cetak ulang dari riwayat transaksi");
        }
        self.0.execute(
            "UPDATE print_queue SET status='pending', updated_at=datetime('now')
             WHERE id=?1", [id])?;
        self.get_print_job(id)
    }
    /// Proses satu job lewat PrinterPort (mock di test, Bluetooth di
    /// native). Gagal cetak -> status failed + antrean retry; transaksi
    /// penjualan tidak disentuh.
    pub fn process_print_job(&self, id: i64, printer: &dyn PrinterPort)
        -> Result<PrintJob> {
        let job = self.get_print_job(id)?;
        if job.status == "printed" { return Ok(job); }
        let bytes = self.receipt_escpos(&job.receipt)?;
        match printer.print(&job, &bytes) {
            Ok(()) => self.mark_print_printed(id),
            Err(e) => self.mark_print_failed(id, &e.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CheckoutLine, Payment, RecipeLineInput, ReturLineInput, SaleInput};
    use ed25519_dalek::{Signer, SigningKey};

    fn db() -> Db { Db::open_in_memory().unwrap() }
    fn today(d: &Db) -> String {
        d.0.query_row("SELECT date('now','localtime')", [], |r| r.get(0)).unwrap()
    }
    fn pay(method: &str, amount: i64) -> Payment {
        Payment { method: method.into(), amount_rupiah: amount }
    }
    fn csv_col_sum(content: &str, col: usize) -> i64 {
        content.trim_start_matches('\u{feff}').lines().skip(1)
            .filter(|l| !l.trim().is_empty())
            .map(|l| l.split(';').nth(col).unwrap().trim()
                .parse::<i64>().unwrap())
            .sum()
    }
    fn csv_rows(content: &str) -> usize {
        content.trim_start_matches('\u{feff}').lines().skip(1)
            .filter(|l| !l.trim().is_empty()).count()
    }

    /* ---------------- S7 ---------------- */

    #[test]
    fn s7_report_manual_scenario_exact() {
        let d = db();
        d.set_profile("Arjuna", "Warung Makmur", "kuliner", 0).unwrap();
        d.modal(500_000, None).unwrap();
        let ayam = d.create_item("Ayam", "bahan", "kg", 0).unwrap();
        let kemasan = d.create_item("Box Kemasan", "kemasan", "pcs", 0).unwrap();
        let geprek = d.create_item("Ayam Geprek", "menu", "pcs", 15_000).unwrap();
        d.purchase(ayam, 10_000, 350_000, false, None, None).unwrap();
        // Kemasan hutang supplier: hutang posisi, saldo tidak berubah.
        d.purchase(kemasan, 100_000, 50_000, true, None, None).unwrap();
        // Resep per 10 pcs: ayam 1kg (35rb) + kemasan 10 (5rb) = HPP 4rb/pcs.
        d.set_recipe(geprek, 10_000, &[
            RecipeLineInput { item_id: ayam, qty_milli: 1_000 },
            RecipeLineInput { item_id: kemasan, qty_milli: 10_000 },
        ]).unwrap();
        let prod = d.produce(geprek, 20_000, None, None).unwrap();
        assert_eq!(prod.hpp_rupiah, 4_000);
        let sale1 = d.checkout(&SaleInput {
            lines: vec![CheckoutLine { item_id: Some(geprek), qty_milli: 10_000,
                                       ..Default::default() }],
            payments: vec![pay("tunai", 150_000)],
            cash_received_rupiah: Some(150_000),
            ..Default::default()
        }).unwrap();
        assert_eq!(sale1.cogs_rupiah, 40_000);
        // Bon 2 pcs: piutang posisi, bukan pendapatan tunai.
        d.checkout(&SaleInput {
            lines: vec![CheckoutLine { item_id: Some(geprek), qty_milli: 2_000,
                                       ..Default::default() }],
            payments: vec![pay("bon", 30_000)],
            customer_name: Some("Budi".into()),
            ..Default::default()
        }).unwrap();
        d.retur_sale(sale1.transaction_id,
                     &[ReturLineInput { item_id: Some(geprek), package_id: None,
                                        qty_milli: 1_000, damaged: false }],
                     "salah menu", "tunai", None).unwrap();
        // Gas/listrik operasional di Kas, BUKAN HPP.
        d.record_cash("biaya", 20_000, Some("Gas"), None, None).unwrap();
        d.record_cash("biaya", 30_000, Some("Listrik"), None, None).unwrap();
        d.record_cash("pendapatan", 10_000, Some("Lainnya"), None, None).unwrap();
        d.prive(25_000, None).unwrap();

        let t = today(&d);
        let r = d.report(&t, &t).unwrap();
        assert!(r.has_data);
        assert_eq!(r.penjualan_rupiah, 180_000);
        assert_eq!(r.retur_rupiah, 15_000);
        assert_eq!(r.penjualan_bersih_rupiah, 165_000);
        // HPP bersih 11 pcs x 4.000 (termasuk kemasan 500/pcs di dalamnya).
        assert_eq!(r.hpp_rupiah, 44_000);
        assert_eq!(r.untung_kotor_rupiah, 121_000);
        assert_eq!(r.pendapatan_lain_rupiah, 10_000);
        assert_eq!(r.biaya_operasional_rupiah, 50_000);
        assert_eq!(r.untung_bersih_rupiah, 81_000);
        assert_eq!(r.untung_bersih_rupiah, d.laba_bersih().unwrap());
        assert_eq!(r.prive_rupiah, 25_000);
        assert_eq!(r.modal_rupiah, 500_000);
        assert_eq!(r.piutang_rupiah, 30_000);
        assert_eq!(r.hutang_rupiah, 50_000);
        assert_eq!(r.saldo_rupiah, 220_000);
        // Gas/listrik di kategori operasional, tidak dobel di HPP.
        let gas = r.biaya_per_kategori.iter()
            .find(|c| c.category_name == "Gas").unwrap();
        assert_eq!(gas.total_rupiah, 20_000);
        let listrik = r.biaya_per_kategori.iter()
            .find(|c| c.category_name == "Listrik").unwrap();
        assert_eq!(listrik.total_rupiah, 30_000);
        assert_eq!(r.biaya_per_kategori.iter().map(|c| c.total_rupiah).sum::<i64>(),
                   r.biaya_operasional_rupiah);
        // Tren + produk terlaris + insight.
        assert_eq!(r.tren_harian.len(), 1);
        assert_eq!(r.tren_harian[0].total_rupiah, 165_000);
        let top = &r.produk_terlaris[0];
        assert_eq!(top.name, "Ayam Geprek");
        assert_eq!(top.qty_milli, 11_000);
        assert_eq!(top.omzet_rupiah, 165_000);
        assert_eq!(top.hpp_rupiah, 44_000);
        assert_eq!(r.insight_biaya_per_pcs.biaya_operasional_rupiah, 50_000);
        assert_eq!(r.insight_biaya_per_pcs.pcs_terjual_milli, 11_000);
        assert_eq!(r.insight_biaya_per_pcs.biaya_per_pcs_rupiah, Some(4_545));
        // Drilldown cocok dengan komponen.
        let biaya = d.report_drilldown("biaya", &t, &t).unwrap();
        assert_eq!(biaya.iter().map(|x| x.total_rupiah).sum::<i64>(), 50_000);
        let hpp = d.report_drilldown("hpp", &t, &t).unwrap();
        assert_eq!(hpp.iter().map(|x| {
            if x.kind == "retur" { -x.cogs_rupiah } else { x.cogs_rupiah }
        }).sum::<i64>(), 44_000);
        let piutang = d.report_drilldown("piutang", &t, &t).unwrap();
        assert_eq!(piutang.iter().map(|x| x.total_rupiah).sum::<i64>(), 30_000);
        assert!(d.report_drilldown("ngawur", &t, &t).is_err());

        // CSV: total kolom uang cocok laporan periode sama.
        let sales = d.export_csv("sales", &t, &t).unwrap();
        assert!(sales.content.starts_with('\u{feff}'));
        assert!(sales.content.contains(';'));
        assert_eq!(csv_rows(&sales.content), 3); // 2 penjualan + 1 retur
        assert_eq!(csv_col_sum(&sales.content, 6), r.penjualan_bersih_rupiah);
        assert_eq!(csv_col_sum(&sales.content, 7), r.hpp_rupiah);
        let purchases = d.export_csv("purchases", &t, &t).unwrap();
        assert_eq!(csv_col_sum(&purchases.content, 3), 400_000);
        let cash = d.export_csv("cash", &t, &t).unwrap();
        assert_eq!(csv_col_sum(&cash.content, 8), 220_000);
        let stock = d.export_csv("stock", &t, &t).unwrap();
        // Ayam 8kgx35rb + kemasan 80x500 + geprek 9x4rb.
        assert_eq!(csv_col_sum(&stock.content, 5), 280_000 + 40_000 + 36_000);
        let rp = d.export_csv("receivables_payables", &t, &t).unwrap();
        let piutang_csv: i64 = rp.content.lines().skip(1)
            .filter(|l| l.starts_with("piutang;"))
            .map(|l| l.split(';').nth(4).unwrap().parse::<i64>().unwrap()).sum();
        let hutang_csv: i64 = rp.content.lines().skip(1)
            .filter(|l| l.starts_with("hutang;"))
            .map(|l| l.split(';').nth(4).unwrap().parse::<i64>().unwrap()).sum();
        assert_eq!(piutang_csv, r.piutang_rupiah);
        assert_eq!(hutang_csv, r.hutang_rupiah);
        assert!(d.export_csv("ngawur", &t, &t).is_err());
    }

    #[test]
    fn s7_empty_period_and_hpp_recorded_at_sale() {
        let d = db();
        let r = d.report("2020-01-01", "2020-01-07").unwrap();
        assert!(!r.has_data);
        assert_eq!(r.tren_harian.len(), 7);
        assert!(r.tren_harian.iter().all(|x| x.total_rupiah == 0));
        assert_eq!(r.insight_biaya_per_pcs.biaya_per_pcs_rupiah, None);
        assert!(d.report("2020-01-07", "2020-01-01").is_err());
        assert!(d.report("07-01-2020", "2020-01-07").is_err());
        // HPP laporan = tercatat saat jual, bukan harga rata-rata sekarang.
        let menu = d.create_item("Teh", "menu", "pcs", 5_000).unwrap();
        d.purchase(menu, 10_000, 10_000, false, None, None).unwrap(); // avg 1rb
        d.sale(&[crate::SaleLine { item_id: menu, qty_milli: 1_000,
                                   unit_price_rupiah: 5_000 }],
               &[pay("tunai", 5_000)], None, None).unwrap();
        d.purchase(menu, 10_000, 90_000, false, None, None).unwrap(); // avg naik
        let t = today(&d);
        assert_eq!(d.report(&t, &t).unwrap().hpp_rupiah, 1_000);
    }

    /* ---------------- S8 PIN ---------------- */

    #[test]
    fn s8_weak_pin_rejected_strong_accepted() {
        for weak in ["111111", "123456", "654321", "012345", "121212",
                     "123123", "112233", "112211", "111123", "135790",
                     "12345", "1234567", "abcdef", "999999", "102030"] {
            assert!(validate_pin_strength(weak).is_err(), "{weak} harus ditolak");
        }
        for strong in ["739215", "582047", "904173", "261845"] {
            assert!(validate_pin_strength(strong).is_ok(), "{strong} harus diterima");
        }
        let d = db();
        assert!(d.set_pin("123456", "123456").is_err());
        assert!(d.set_pin("739215", "739216").is_err(), "konfirmasi wajib sama");
        let setup = d.set_pin("739215", "739215").unwrap();
        // Format kode pemulihan: 4 grup x 4, tanpa karakter membingungkan.
        let groups: Vec<&str> = setup.recovery_code.split('-').collect();
        assert_eq!(groups.len(), 4);
        assert!(groups.iter().all(|g| g.len() == 4));
        assert!(!setup.recovery_code.chars()
            .any(|c| "ILOU01".contains(c)));
        assert!(d.set_pin("582047", "582047").is_err(), "PIN sudah terpasang");
        let status = d.auth_status().unwrap();
        assert!(status.pin_set && status.recovery_code_set);
        assert!(status.recovery_help_enabled, "Bantuan Pemulihan default ON");
        assert_eq!(status.auto_lock_minutes, 5);
    }

    #[test]
    fn s8_verify_lockout_persistent_and_change_pin() {
        let dir = std::env::temp_dir().join(format!(
            "usahaku-test-lockout-{}-{}", std::process::id(), hex(&rand_bytes(4))));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("db.sqlite");
        let t0 = 1_800_000_000i64;
        {
            let d = Db::open(path.to_str().unwrap()).unwrap();
            d.set_pin("739215", "739215").unwrap();
            assert!(d.verify_pin_at("739215", t0).unwrap().ok);
            for i in 1..5 {
                let r = d.verify_pin_at("000001", t0).unwrap();
                assert!(!r.ok);
                assert_eq!(r.attempts_remaining, 5 - i);
            }
            // Percobaan salah ke-5: kunci 30 detik.
            let r = d.verify_pin_at("000001", t0).unwrap();
            assert_eq!(r.attempts_remaining, 0);
            assert_eq!(r.lockout_seconds_remaining, 30);
            assert_eq!(r.locked_until_epoch, Some(t0 + 30));
            // PIN benar pun ditolak selama terkunci.
            assert!(!d.verify_pin_at("739215", t0 + 10).unwrap().ok);
        }
        // Lockout persisten lintas buka ulang database.
        let d = Db::open(path.to_str().unwrap()).unwrap();
        let status = d.auth_status_at(t0 + 10).unwrap();
        assert_eq!(status.lockout_seconds_remaining, 20);
        assert!(!d.verify_pin_at("739215", t0 + 29).unwrap().ok);
        assert!(d.verify_pin_at("739215", t0 + 31).unwrap().ok);
        // Ubah PIN: lama salah ditolak, lemah ditolak, benar berhasil.
        assert!(d.change_pin("000001", "582047", "582047").is_err());
        assert!(d.change_pin("739215", "123456", "123456").is_err());
        d.change_pin("739215", "582047", "582047").unwrap();
        assert!(!d.verify_pin("739215").unwrap().ok);
        assert!(d.verify_pin("582047").unwrap().ok);
        d.set_auto_lock_minutes(15).unwrap();
        assert_eq!(d.auth_status().unwrap().auto_lock_minutes, 15);
        assert!(d.set_auto_lock_minutes(-1).is_err());
        drop(d);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn s8_recovery_code_reset_and_regenerate() {
        let d = db();
        let setup = d.set_pin("739215", "739215").unwrap();
        // Buat ulang wajib PIN benar; kode lama mati.
        assert!(d.regenerate_recovery_code("000001").is_err());
        let regen = d.regenerate_recovery_code("739215").unwrap();
        assert_ne!(regen.recovery_code, setup.recovery_code);
        assert!(d.reset_pin_with_recovery_code(
            &setup.recovery_code, "582047", "582047").is_err(),
            "kode lama tidak berlaku");
        // Kode baru (huruf kecil/tanpa strip diterima) -> PIN baru +
        // kode pemulihan baru; kode yang dipakai langsung mati.
        let typed = regen.recovery_code.to_lowercase().replace('-', " ");
        let reset = d.reset_pin_with_recovery_code(&typed, "582047", "582047").unwrap();
        assert!(d.verify_pin("582047").unwrap().ok);
        assert!(d.reset_pin_with_recovery_code(
            &regen.recovery_code, "904173", "904173").is_err());
        let reset2 = d.reset_pin_with_recovery_code(
            &reset.recovery_code, "904173", "904173").unwrap();
        assert!(d.verify_pin("904173").unwrap().ok);
        assert_ne!(reset2.recovery_code, reset.recovery_code);
    }

    /* ---------------- S8 token admin ---------------- */

    fn make_token(signing: &SigningKey, device: &str, request: &str,
                  nonce: &str, issued: i64, expires: i64) -> String {
        let canonical = format!(
            "USHAKU-RESET-v1\n{device}\n{request}\n{nonce}\n{issued}\n{expires}");
        let sig = signing.sign(canonical.as_bytes());
        serde_json::json!({
            "format": "usahaku-reset", "version": 1,
            "device_id": device, "request_id": request, "nonce": nonce,
            "issued_at_epoch": issued, "expires_at_epoch": expires,
            "signature": B64.encode(sig.to_bytes()),
        }).to_string()
    }
    fn request_fields(content: &str) -> (String, String, String) {
        let v: serde_json::Value = serde_json::from_str(content).unwrap();
        (v["device_id"].as_str().unwrap().into(),
         v["request_id"].as_str().unwrap().into(),
         v["nonce"].as_str().unwrap().into())
    }

    #[test]
    fn s8_admin_token_once_bound_and_expiry() {
        let signing = SigningKey::from_bytes(&[7u8; 32]);
        let pubkey = signing.verifying_key().to_bytes();
        let now = 1_800_000_000i64;
        let d = db();
        d.set_profile("Arjuna", "Warung Makmur", "kuliner", 0).unwrap();
        let setup = d.set_pin("739215", "739215").unwrap();
        let _ = setup;
        // File permintaan tanpa data usaha.
        let req = d.create_recovery_request_at(now).unwrap();
        assert!(req.filename.ends_with(".usahaku-recovery"));
        assert!(req.content.contains("Warung Makmur"));
        let (device, request, nonce) = request_fields(&req.content);

        // Token device lain ditolak walau signature valid.
        let other = make_token(&signing, "dev-lain", &request, &nonce,
                               now, now + 24 * 3600);
        assert!(d.reset_pin_with_reset_token_at(
            &other, "582047", "582047", &pubkey, now).is_err());
        // Nonce tidak cocok ditolak.
        let wrong_nonce = make_token(&signing, &device, &request, "nonce-lain",
                                     now, now + 24 * 3600);
        assert!(d.reset_pin_with_reset_token_at(
            &wrong_nonce, "582047", "582047", &pubkey, now).is_err());
        // Kedaluwarsa ditolak.
        let expired = make_token(&signing, &device, &request, &nonce,
                                 now - 25 * 3600, now - 3600);
        assert!(d.reset_pin_with_reset_token_at(
            &expired, "582047", "582047", &pubkey, now).is_err());
        // Signature rusak (kunci lain) ditolak.
        let attacker = SigningKey::from_bytes(&[9u8; 32]);
        let forged = make_token(&attacker, &device, &request, &nonce,
                                now, now + 24 * 3600);
        assert!(d.reset_pin_with_reset_token_at(
            &forged, "582047", "582047", &pubkey, now).is_err());
        // Token benar: sekali pakai, PIN baru + kode pemulihan baru.
        let good = make_token(&signing, &device, &request, &nonce,
                              now, now + 24 * 3600);
        let reset = d.reset_pin_with_reset_token_at(
            &good, "582047", "582047", &pubkey, now).unwrap();
        assert!(d.verify_pin("582047").unwrap().ok);
        assert!(!reset.recovery_code.is_empty());
        assert!(d.reset_pin_with_reset_token_at(
            &good, "904173", "904173", &pubkey, now).is_err(),
            "token dipakai ulang harus ditolak");
        // Bantuan Pemulihan dimatikan -> permintaan baru ditolak.
        d.set_recovery_help_enabled(false).unwrap();
        assert!(d.create_recovery_request().is_err());
        d.set_recovery_help_enabled(true).unwrap();
        assert!(d.create_recovery_request().is_ok());
    }

    /* ---------------- S8 backup ---------------- */

    fn contains(haystack: &[u8], needle: &[u8]) -> bool {
        !needle.is_empty() && haystack.windows(needle.len()).any(|w| w == needle)
    }

    #[test]
    fn s8_backup_roundtrip_restore_and_no_plaintext_code() {
        let dir = std::env::temp_dir().join(format!(
            "usahaku-test-backup-{}-{}", std::process::id(), hex(&rand_bytes(4))));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("usahaku.db");
        let mut d = Db::open(path.to_str().unwrap()).unwrap();
        d.set_profile("Arjuna", "Warung Makmur", "kuliner", 100_000).unwrap();
        let menu = d.create_item("Ayam Geprek", "menu", "pcs", 15_000).unwrap();
        d.purchase(menu, 10_000, 40_000, false, None, None).unwrap();
        d.sale(&[crate::SaleLine { item_id: menu, qty_milli: 2_000,
                                   unit_price_rupiah: 15_000 }],
               &[pay("tunai", 30_000)], None, None).unwrap();
        // Logo 4x2 grayscale + QRIS ikut backup.
        d.set_store_logo(4, 2, &B64.encode([0u8, 0, 255, 255, 0, 0, 255, 255])).unwrap();
        d.save_qris_static(STATIC_QRIS).unwrap();
        let setup = d.set_pin("739215", "739215").unwrap();
        let saldo_before = d.saldo().unwrap();

        // PIN pendek/lemah ditolak.
        assert!(d.export_backup("123").is_err());
        assert!(d.export_backup("123456").is_err());
        let bytes = d.export_backup("739215").unwrap();
        assert!(bytes.starts_with(b"USHAKU-BACKUP"));
        // Kode pemulihan tidak terbaca di backup maupun file database.
        let code_norm = normalize_recovery_code(&setup.recovery_code);
        assert!(!contains(&bytes, code_norm.as_bytes()));
        assert!(!contains(&bytes, setup.recovery_code.as_bytes()));
        d.0.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)").unwrap();
        let db_bytes = std::fs::read(&path).unwrap();
        assert!(!contains(&db_bytes, code_norm.as_bytes()));
        assert!(!contains(&db_bytes, setup.recovery_code.as_bytes()));

        // Uji restore tanpa menimpa; PIN salah/file rusak ditolak.
        let info = d.test_restore_backup(&bytes, "739215").unwrap();
        assert!(info.integrity_ok);
        assert_eq!(info.store_name, "Warung Makmur");
        assert_eq!(info.item_count, 1);
        assert!(d.test_restore_backup(&bytes, "582047").is_err());
        let mut corrupted = bytes.clone();
        let last = corrupted.len() - 1;
        corrupted[last] ^= 0xFF;
        assert!(d.test_restore_backup(&corrupted, "739215").is_err());
        assert!(d.test_restore_backup(b"bukan backup", "739215").is_err());

        // Ubah data, restore PIN salah tidak merusak, restore benar
        // mengembalikan data identik (saldo, logo, QRIS, PIN).
        d.modal(999_000, None).unwrap();
        d.create_item("Item Baru", "produk", "pcs", 1_000).unwrap();
        assert!(d.restore_backup(&bytes, "582047").is_err());
        assert_eq!(d.saldo().unwrap(), saldo_before + 999_000);
        let restored = d.restore_backup(&bytes, "739215").unwrap();
        assert_eq!(restored.item_count, 1);
        assert_eq!(d.saldo().unwrap(), saldo_before);
        assert_eq!(d.list_items(true).unwrap().len(), 1);
        assert!(d.get_store_logo().unwrap().is_some());
        assert_eq!(d.qris_settings().unwrap().merchant_name.as_deref(),
                   Some("WARUNG MAKMUR"));
        assert!(d.verify_pin("739215").unwrap().ok);
        // Salinan pra-restore tersimpan di folder database.
        let has_pre = std::fs::read_dir(&dir).unwrap()
            .any(|e| e.unwrap().file_name().to_string_lossy()
                .contains("pre-restore"));
        assert!(has_pre);
        // Riwayat + pengingat backup.
        let status = d.backup_status().unwrap();
        assert!(!status.backups.is_empty());
        assert_eq!(status.reminder_days, 7);
        assert!(!status.due);
        d.set_backup_reminder_days(0).unwrap();
        assert!(!d.backup_status().unwrap().due);
        drop(d);
        std::fs::remove_dir_all(&dir).ok();
    }

    /* ---------------- S9 QRIS ---------------- */

    // Vektor sintetis; CRC dihitung independen (CRC16-CCITT, cek
    // "123456789" -> 29B1) di luar implementasi ini.
    const STATIC_QRIS: &str = "00020101021126660014ID.CO.QRIS.WWW011893600914312345678902151234567890123450303UMI5204541153033605502015802ID5913WARUNG MAKMUR6005JAMBI61053611162100106INV0016304DCFB";
    const DYNAMIC_QRIS_25000: &str = "00020101021226660014ID.CO.QRIS.WWW011893600914312345678902151234567890123450303UMI5204541153033605405250005502015802ID5913WARUNG MAKMUR6005JAMBI61053611162100106INV00163042E24";

    #[test]
    fn s9_qris_parse_dynamic_vector_and_rejects() {
        assert_eq!(crc16_ccitt("123456789"), 0x29B1);
        let info = parse_qris(STATIC_QRIS).unwrap();
        assert_eq!(info.merchant_name.as_deref(), Some("WARUNG MAKMUR"));
        assert_eq!(info.merchant_city.as_deref(), Some("JAMBI"));
        assert_eq!(info.initiation, "11");
        assert!(!info.is_dynamic);
        assert_eq!(info.amount_rupiah, None);
        // Dinamis persis vektor: 11->12, tag 54=25000, CRC ulang.
        let dyn_q = qris_dynamic_from(STATIC_QRIS, 25_000).unwrap();
        assert_eq!(dyn_q.payload, DYNAMIC_QRIS_25000);
        let dyn_info = parse_qris(&dyn_q.payload).unwrap();
        assert!(dyn_info.is_dynamic);
        assert_eq!(dyn_info.amount_rupiah, Some(25_000));
        assert_eq!(dyn_info.merchant_name.as_deref(), Some("WARUNG MAKMUR"));
        // CRC salah, bukan QRIS, nominal tidak valid ditolak.
        let mut bad = STATIC_QRIS.to_string();
        bad.replace_range(bad.len() - 1.., "0");
        if bad == STATIC_QRIS { bad.replace_range(bad.len() - 1.., "1"); }
        assert!(parse_qris(&bad).is_err());
        assert!(parse_qris("WIFI:T:WPA;S:warung;P:rahasia;;").is_err());
        assert!(parse_qris("0002010102115802ID6304XXXX").is_err());
        assert!(qris_dynamic_from(STATIC_QRIS, 0).is_err());
        assert!(qris_dynamic_from(STATIC_QRIS, -5).is_err());
        // Simpan di settings + generate dari tersimpan + toggle.
        let d = db();
        assert!(d.generate_qris_dynamic(10_000).is_err(), "belum diatur");
        assert!(d.save_qris_static("bukan qris").is_err());
        d.save_qris_static(STATIC_QRIS).unwrap();
        let settings = d.qris_settings().unwrap();
        assert!(settings.enabled);
        assert_eq!(settings.merchant_name.as_deref(), Some("WARUNG MAKMUR"));
        assert_eq!(d.generate_qris_dynamic(25_000).unwrap().payload,
                   DYNAMIC_QRIS_25000);
        d.set_qris_enabled(false).unwrap();
        assert!(d.generate_qris_dynamic(25_000).is_err());
    }

    /* ---------------- S9 printer ---------------- */

    struct MockPrinter { fail: bool, calls: std::cell::Cell<i64> }
    impl PrinterPort for MockPrinter {
        fn print(&self, _job: &PrintJob, bytes: &[u8]) -> Result<()> {
            self.calls.set(self.calls.get() + 1);
            assert!(bytes.starts_with(&[0x1B, 0x40]), "ESC/POS init");
            if self.fail { invalid("printer tidak terhubung") } else { Ok(()) }
        }
    }

    #[test]
    fn s9_print_queue_mock_retry_reprint_logo_raster() {
        let d = db();
        d.set_profile("Arjuna", "Warung Makmur", "kuliner", 0).unwrap();
        let menu = d.create_item("Ayam Geprek", "menu", "pcs", 15_000).unwrap();
        d.purchase(menu, 10_000, 40_000, false, None, None).unwrap();
        let sale = d.checkout(&SaleInput {
            lines: vec![CheckoutLine { item_id: Some(menu), qty_milli: 2_000,
                                       ..Default::default() }],
            payments: vec![pay("tunai", 30_000)],
            cash_received_rupiah: Some(50_000),
            ..Default::default()
        }).unwrap();
        // Logo 8x8 setengah hitam.
        let mut gray = vec![255u8; 64];
        for y in 0..8 { for x in 0..4 { gray[y * 8 + x] = 0; } }
        d.set_store_logo(8, 8, &B64.encode(&gray)).unwrap();
        assert!(d.set_store_logo(8, 8, &B64.encode([0u8; 10])).is_err());

        let job = d.enqueue_print(sale.transaction_id, 58).unwrap();
        assert_eq!(job.status, "pending");
        assert!(!job.is_reprint);
        let bytes = d.print_job_escpos(job.id).unwrap();
        // Raster logo GS v 0 + nama toko + total + kembalian.
        assert!(contains(&bytes, &[0x1D, 0x76, 0x30, 0x00]));
        assert!(contains(&bytes, b"Warung Makmur"));
        assert!(contains(&bytes, b"TOTAL"));
        assert!(contains(&bytes, b"30.000"));
        assert!(contains(&bytes, b"Kembalian"));
        assert!(contains(&bytes, b"20.000"));
        assert!(!contains(&bytes, b"CETAK ULANG"));
        assert!(d.enqueue_print(sale.transaction_id, 70).is_err());

        // Printer mati: job failed, penjualan tetap tepat satu.
        let failing = MockPrinter { fail: true, calls: Default::default() };
        let failed = d.process_print_job(job.id, &failing).unwrap();
        assert_eq!(failed.status, "failed");
        assert_eq!(failed.attempts, 1);
        assert!(failed.last_error.is_some());
        assert_eq!(d.list_transactions(Some("penjualan")).unwrap().len(), 1);
        assert_eq!(d.list_print_queue(Some("failed")).unwrap().len(), 1);
        // Retry -> pending -> printer hidup -> printed.
        assert_eq!(d.retry_print(job.id).unwrap().status, "pending");
        let ok_printer = MockPrinter { fail: false, calls: Default::default() };
        let printed = d.process_print_job(job.id, &ok_printer).unwrap();
        assert_eq!(printed.status, "printed");
        assert!(printed.printed_at.is_some());
        assert!(d.retry_print(job.id).is_err());
        // Cetak ulang dari riwayat ditandai.
        let reprint = d.enqueue_print(sale.transaction_id, 80).unwrap();
        assert!(reprint.is_reprint);
        assert!(contains(&d.print_job_escpos(reprint.id).unwrap(),
                         b"CETAK ULANG"));
        // Toggle logo mati -> tidak ada raster.
        d.set_logo_toggle(false).unwrap();
        let no_logo = d.enqueue_test_print(58).unwrap();
        assert!(!contains(&d.print_job_escpos(no_logo.id).unwrap(),
                          &[0x1D, 0x76, 0x30, 0x00]));
        assert!(contains(&d.print_job_escpos(no_logo.id).unwrap(),
                         b"TES CETAK"));
    }
}
