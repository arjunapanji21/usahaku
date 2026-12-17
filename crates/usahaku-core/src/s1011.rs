//! Sprint 10+11 core UsahaKu.
//!
//! S10 Foto struk: OCR on-device ada di lapisan native/frontend (ML Kit
//!    di balik port frontend); core menerima hasil cek pengguna dan
//!    menyimpan lewat jalur belanja S3 yang sama (stok, moving average,
//!    kas/hutang, idempotency) — bukan jalur data kedua. Alias nama
//!    struk diingat per supplier, sidik jari struk memperingatkan dobel
//!    secara konservatif, foto terkompresi disimpan sebagai BLOB di
//!    database sehingga ikut backup terenkripsi dan pulih saat restore
//!    (menutup celah S8 yang hanya merujuk path), barcode dihubungkan
//!    ke item tanpa membuat item hantu.
//! S11 Gelombang 2: template 7 jenis usaha (data, hanya profil kosong),
//!    import CSV item (pratinjau per baris, atomik, re-import 0 dobel),
//!    saran harga dari HPP + target margin (snooze/abaikan persisten,
//!    tidak pernah mengubah harga sendiri), daftar belanja otomatis
//!    (stok menipis + kebutuhan rencana produksi − stok + estimasi),
//!    notifikasi lokal, statistik penyimpanan + bersih foto lama,
//!    diagnostik tanpa data usaha. Split/DP/retur/batas bon S5/S6
//!    diverifikasi + ditutup celahnya (retur sebagian berulang
//!    kumulatif, retur rusak, mode batas bon, teks pengingat WA).
//!
//! Uang = integer rupiah, qty = integer mili-satuan.

use super::{invalid, Db, Error, Item, PurchaseLine, Result, TextFile};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/* ================================================================== */
/* Helper: SHA-256 (tanpa dependensi baru), normalisasi nama           */
/* ================================================================== */

/// SHA-256 hex. Implementasi standar FIPS 180-4; diuji vektor "abc".
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
        0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
        0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
        0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
        0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
        0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
        0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
        0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 { msg.push(0); }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18)
                ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19)
                ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch)
                .wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1);
            d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        for (i, v) in [a, b, c, d, e, f, g, hh].iter().enumerate() {
            h[i] = h[i].wrapping_add(*v);
        }
    }
    h.iter().map(|v| format!("{v:08x}")).collect()
}

/// Normalisasi nama struk/item untuk pencocokan alias: huruf kecil,
/// tanda baca jadi spasi, spasi diringkas. "BRAS  5KG." -> "bras 5kg".
pub fn normalize_name(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut last_space = true;
    for c in s.chars() {
        if c.is_alphanumeric() {
            for lc in c.to_lowercase() { out.push(lc); }
            last_space = false;
        } else if !last_space {
            out.push(' ');
            last_space = true;
        }
    }
    out.trim().to_string()
}

fn supplier_key(supplier: Option<&str>) -> String {
    supplier.map(normalize_name).unwrap_or_default()
}

fn validate_date(s: &str) -> Result<()> {
    let ok = s.len() == 10 && s.chars().enumerate().all(|(i, c)|
        if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() });
    if !ok { return invalid("tanggal harus format YYYY-MM-DD"); }
    let (y, m, d) = (&s[0..4], &s[5..7], &s[8..10]);
    let (m, d) = (m.parse::<u32>().unwrap_or(0), d.parse::<u32>().unwrap_or(0));
    if y.parse::<u32>().unwrap_or(0) < 2000 || !(1..=12).contains(&m)
        || !(1..=31).contains(&d) {
        return invalid("tanggal tidak masuk akal");
    }
    Ok(())
}

/* ================================================================== */
/* S10a — Alias item                                                   */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ItemAlias {
    pub id: i64, pub item_id: i64, pub item_name: String,
    pub alias: String, pub normalized_alias: String,
    pub supplier_name: Option<String>, pub use_count: i64,
    pub created_at: String, pub last_used_at: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AliasMatch {
    pub item: Item,
    /// "alias_supplier" | "alias" | "nama" | "mirip"
    pub matched_by: String,
    pub alias: Option<String>,
    /// 10000 = persis; skor kemiripan untuk saran di layar cek OCR.
    pub score_bp: i64,
}

impl Db {
    fn alias_row(&self, id: i64) -> Result<ItemAlias> {
        self.0.query_row(
            "SELECT a.id,a.item_id,i.name,a.alias,a.normalized_alias,
                    a.supplier_name,a.use_count,a.created_at,a.last_used_at
             FROM item_aliases a JOIN items i ON i.id=a.item_id WHERE a.id=?1",
            [id], |r| Ok(ItemAlias {
                id: r.get(0)?, item_id: r.get(1)?, item_name: r.get(2)?,
                alias: r.get(3)?, normalized_alias: r.get(4)?,
                supplier_name: r.get(5)?, use_count: r.get(6)?,
                created_at: r.get(7)?, last_used_at: r.get(8)?,
            })).optional()?
            .ok_or_else(|| Error::Invalid("alias tidak ditemukan".into()))
    }

    /// Hubungkan nama struk sebagai alias item (diingat untuk struk
    /// berikutnya, per supplier bila disebut). Menghubungkan ulang alias
    /// yang sama memindahkannya ke item baru (koreksi pengguna).
    /// Alias yang persis nama item LAIN ditolak agar tidak membajak
    /// pencocokan nama item itu.
    pub fn link_item_alias(&self, item_id: i64, alias: &str,
                           supplier_name: Option<&str>) -> Result<ItemAlias> {
        let norm = normalize_name(alias);
        if norm.is_empty() { return invalid("alias wajib diisi"); }
        if !self.item_exists(item_id)? { return invalid("item tidak ditemukan"); }
        for item in self.list_items(true)? {
            if item.id != item_id && normalize_name(&item.name) == norm {
                return invalid(&format!(
                    "alias itu persis nama item lain ({}); pilih item itu atau ubah aliasnya",
                    item.name));
            }
        }
        let skey = supplier_key(supplier_name);
        let sname = supplier_name.map(str::trim).filter(|s| !s.is_empty());
        self.0.execute(
            "INSERT INTO item_aliases(item_id,alias,normalized_alias,supplier_name,supplier_key)
             VALUES(?1,?2,?3,?4,?5)
             ON CONFLICT(normalized_alias,supplier_key) DO UPDATE SET
               item_id=?1, alias=?2, supplier_name=?4",
            params![item_id, alias.trim(), norm, sname, skey])?;
        let id: i64 = self.0.query_row(
            "SELECT id FROM item_aliases WHERE normalized_alias=?1 AND supplier_key=?2",
            params![norm, skey], |r| r.get(0))?;
        self.alias_row(id)
    }

    pub fn list_item_aliases(&self, item_id: Option<i64>) -> Result<Vec<ItemAlias>> {
        let ids: Vec<i64> = match item_id {
            Some(id) => {
                let mut stmt = self.0.prepare(
                    "SELECT id FROM item_aliases WHERE item_id=?1 ORDER BY alias")?;
                let rows = stmt.query_map([id], |r| r.get(0))?
                    .collect::<std::result::Result<_, _>>()?;
                rows
            }
            None => {
                let mut stmt = self.0.prepare(
                    "SELECT id FROM item_aliases ORDER BY alias")?;
                let rows = stmt.query_map([], |r| r.get(0))?
                    .collect::<std::result::Result<_, _>>()?;
                rows
            }
        };
        ids.into_iter().map(|id| self.alias_row(id)).collect()
    }

    pub fn delete_item_alias(&self, alias_id: i64) -> Result<()> {
        let n = self.0.execute("DELETE FROM item_aliases WHERE id=?1", [alias_id])?;
        if n == 0 { return invalid("alias tidak ditemukan"); }
        Ok(())
    }

    /// Cari item dari nama struk: alias supplier ini dulu, lalu alias
    /// umum, lalu nama item ternormalisasi persis. None = tak dikenal
    /// (layar cek menawarkan tambah baru / hubungkan alias).
    pub fn match_item_by_name(&self, query: &str,
                              supplier_name: Option<&str>)
        -> Result<Option<AliasMatch>> {
        let norm = normalize_name(query);
        if norm.is_empty() { return Ok(None); }
        let skey = supplier_key(supplier_name);
        // Alias: supplier spesifik menang atas alias umum.
        let found: Option<(i64, String, String)> = self.0.query_row(
            "SELECT id,item_id,alias FROM item_aliases
             WHERE normalized_alias=?1 AND supplier_key IN (?2,'')
             ORDER BY CASE WHEN supplier_key=?2 AND ?2<>'' THEN 0 ELSE 1 END
             LIMIT 1",
            params![norm, skey],
            |r| Ok((r.get::<_, i64>(1)?, r.get::<_, String>(2)?,
                    String::new()))).optional()?
            .map(|(item_id, alias, _)| {
                let by = if skey.is_empty() { "alias" } else { "alias_supplier" };
                (item_id, alias, by.to_string())
            });
        // Koreksi matched_by: bila yang ketemu alias umum padahal ada
        // supplier, labelnya tetap "alias".
        let found = match found {
            Some((item_id, alias, _)) => {
                let specific: bool = !skey.is_empty() && self.0.query_row(
                    "SELECT 1 FROM item_aliases
                     WHERE normalized_alias=?1 AND supplier_key=?2",
                    params![norm, skey], |_| Ok(())).optional()?.is_some();
                Some((item_id, alias,
                      if specific { "alias_supplier" } else { "alias" }.to_string()))
            }
            None => None,
        };
        if let Some((item_id, alias, by)) = found {
            self.0.execute(
                "UPDATE item_aliases SET use_count=use_count+1,
                        last_used_at=datetime('now')
                 WHERE normalized_alias=?1 AND item_id=?2",
                params![norm, item_id]).ok();
            let item = self.list_items(false)?.into_iter()
                .find(|i| i.id == item_id);
            if let Some(item) = item {
                return Ok(Some(AliasMatch {
                    item, matched_by: by, alias: Some(alias), score_bp: 10_000,
                }));
            }
        }
        for item in self.list_items(false)? {
            if normalize_name(&item.name) == norm {
                return Ok(Some(AliasMatch {
                    item, matched_by: "nama".into(), alias: None,
                    score_bp: 10_000,
                }));
            }
        }
        Ok(None)
    }

    /// Saran item mirip untuk nama struk tak dikenal (skor token):
    /// persis > awalan > semua token query ada di nama/alias > tumpang
    /// tindih token. Hanya saran; pengguna yang memutuskan.
    pub fn suggest_item_matches(&self, query: &str,
                                supplier_name: Option<&str>, limit: i64)
        -> Result<Vec<AliasMatch>> {
        if let Some(exact) = self.match_item_by_name(query, supplier_name)? {
            return Ok(vec![exact]);
        }
        let norm = normalize_name(query);
        if norm.is_empty() { return Ok(Vec::new()); }
        let qtokens: HashSet<&str> = norm.split(' ').collect();
        let aliases = self.list_item_aliases(None)?;
        let mut scored: Vec<AliasMatch> = Vec::new();
        for item in self.list_items(false)? {
            let mut best = 0i64;
            let mut best_alias: Option<String> = None;
            let mut consider = |text: &str, alias: Option<String>| {
                let n = normalize_name(text);
                if n.is_empty() { return; }
                let score = if n == norm { 10_000 }
                    else if n.starts_with(&norm) || norm.starts_with(&n) { 8_000 }
                    else {
                        let tokens: HashSet<&str> = n.split(' ').collect();
                        let inter = qtokens.intersection(&tokens).count() as i64;
                        if inter == 0 { 0 }
                        else if inter == qtokens.len() as i64 { 7_000 }
                        else { inter * 6_000 / (qtokens.len() as i64).max(1) }
                    };
                if score > best { best = score; best_alias = alias; }
            };
            consider(&item.name.clone(), None);
            for a in aliases.iter().filter(|a| a.item_id == item.id) {
                consider(&a.alias.clone(), Some(a.alias.clone()));
            }
            if best >= 3_000 {
                scored.push(AliasMatch {
                    item, matched_by: "mirip".into(), alias: best_alias,
                    score_bp: best,
                });
            }
        }
        scored.sort_by(|a, b| b.score_bp.cmp(&a.score_bp)
            .then(a.item.name.cmp(&b.item.name)));
        scored.truncate(limit.clamp(1, 20) as usize);
        Ok(scored)
    }

    /* ---------------- S10e: barcode ---------------- */

    /// Hubungkan barcode ke item yang ada (barcode tak dikenal tidak
    /// membuat item hantu). Barcode milik item lain ditolak.
    pub fn link_barcode(&self, item_id: i64, barcode: &str) -> Result<Item> {
        let code = barcode.trim();
        if code.len() < 4 || code.len() > 64
            || !code.chars().all(|c| c.is_alphanumeric() || c == '-') {
            return invalid("barcode tidak valid (4-64 karakter huruf/angka/strip)");
        }
        if !self.item_exists(item_id)? { return invalid("item tidak ditemukan"); }
        if let Some(other) = self.find_item_by_barcode(code)? {
            if other.id != item_id {
                return invalid(&format!(
                    "barcode sudah terhubung ke item {}", other.name));
            }
            return Ok(other);
        }
        self.0.execute("UPDATE items SET barcode=?1 WHERE id=?2",
                       params![code, item_id])?;
        self.find_item_by_barcode(code)?
            .ok_or_else(|| Error::Invalid("barcode gagal tersimpan".into()))
    }

    pub fn unlink_barcode(&self, item_id: i64) -> Result<()> {
        let n = self.0.execute(
            "UPDATE items SET barcode=NULL WHERE id=?1", [item_id])?;
        if n == 0 { return invalid("item tidak ditemukan"); }
        Ok(())
    }
}

/* ================================================================== */
/* S10c — Foto struk ter-embed + statistik penyimpanan                 */
/* ================================================================== */

/// Batas foto terkompresi dari frontend (JPEG hasil kompres layar cek).
pub const MAX_RECEIPT_PHOTO_BYTES: usize = 3 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ReceiptPhoto {
    pub id: i64, pub transaction_id: Option<i64>,
    pub sha256: Option<String>, pub mime_type: Option<String>,
    pub size_bytes: i64, pub width: Option<i64>, pub height: Option<i64>,
    pub supplier_name: Option<String>, pub receipt_date: Option<String>,
    pub total_rupiah: Option<i64>, pub created_at: String,
    /// Bytes foto base64; hanya terisi pada get_receipt_photo.
    pub base64: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PhotoStorageStats {
    pub photo_count: i64, pub total_bytes: i64, pub avg_bytes: i64,
    pub oldest_at: Option<String>, pub newest_at: Option<String>,
    /// Foto lama tanpa bytes (pra-S10, hanya path) — tidak ikut backup.
    pub legacy_path_only_count: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CleanupResult {
    pub deleted_count: i64, pub freed_bytes: i64,
}

fn photo_dimensions(bytes: &[u8], mime: &str) -> Option<(i64, i64)> {
    match mime {
        "image/png" if bytes.len() >= 24 => Some((
            u32::from_be_bytes(bytes[16..20].try_into().ok()?) as i64,
            u32::from_be_bytes(bytes[20..24].try_into().ok()?) as i64)),
        "image/webp" if bytes.len() >= 30 && &bytes[12..16] == b"VP8X" => Some((
            (u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0]) + 1) as i64,
            (u32::from_le_bytes([bytes[27], bytes[28], bytes[29], 0]) + 1) as i64)),
        "image/jpeg" => {
            // Pindai marker SOF0/SOF2 untuk lebar/tinggi.
            let mut i = 2usize;
            while i + 9 < bytes.len() {
                if bytes[i] != 0xFF { i += 1; continue; }
                let marker = bytes[i + 1];
                if marker == 0xC0 || marker == 0xC2 {
                    let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as i64;
                    let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as i64;
                    return Some((w, h));
                }
                if marker == 0xD8 || marker == 0x01
                    || (0xD0..=0xD9).contains(&marker) { i += 2; continue; }
                let len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
                if len < 2 { return None; }
                i += 2 + len;
            }
            None
        }
        _ => None,
    }
}

fn decode_photo_base64(b64: &str) -> Result<(Vec<u8>, &'static str)> {
    let cleaned: String = b64.trim()
        .strip_prefix("data:").map(|rest| {
            rest.split_once(',').map(|(_, data)| data).unwrap_or(rest)
        }).unwrap_or(b64.trim())
        .chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = B64.decode(&cleaned)
        .map_err(|_| Error::Invalid("foto struk bukan base64 valid".into()))?;
    if bytes.is_empty() { return invalid("foto struk kosong"); }
    if bytes.len() > MAX_RECEIPT_PHOTO_BYTES {
        return invalid("foto struk terlalu besar; kompres dulu di layar cek (maks 3 MB)");
    }
    // Magic bytes: hanya JPEG/PNG/WebP yang diterima sebagai foto struk.
    let mime = if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) { "image/jpeg" }
        else if bytes.starts_with(&[0x89, b'P', b'N', b'G']) { "image/png" }
        else if bytes.len() > 12 && &bytes[0..4] == b"RIFF"
            && &bytes[8..12] == b"WEBP" { "image/webp" }
        else { return invalid("format foto struk harus JPEG/PNG/WebP"); };
    Ok((bytes, mime))
}

impl Db {
    fn photo_row(&self, id: i64, with_bytes: bool) -> Result<ReceiptPhoto> {
        let (mut photo, data): (ReceiptPhoto, Option<Vec<u8>>) = self.0.query_row(
            "SELECT id,transaction_id,sha256,mime_type,size_bytes,width,height,
                    supplier_name,receipt_date,total_rupiah,created_at,data
             FROM receipt_photos WHERE id=?1", [id], |r| Ok((ReceiptPhoto {
                id: r.get(0)?, transaction_id: r.get(1)?, sha256: r.get(2)?,
                mime_type: r.get(3)?, size_bytes: r.get(4)?, width: r.get(5)?,
                height: r.get(6)?, supplier_name: r.get(7)?,
                receipt_date: r.get(8)?, total_rupiah: r.get(9)?,
                created_at: r.get(10)?, base64: None,
            }, r.get::<_, Option<Vec<u8>>>(11)?))).optional()?
            .ok_or_else(|| Error::Invalid("foto struk tidak ditemukan".into()))?;
        if with_bytes {
            photo.base64 = data.map(|d| B64.encode(d));
        }
        Ok(photo)
    }

    /// Simpan foto struk (bytes terkompresi base64 dari frontend) ke
    /// database. Foto yang sama persis (sha256 sama) tidak digandakan:
    /// baris lama dikembalikan.
    pub fn save_receipt_photo(&self, photo_base64: &str,
                              transaction_id: Option<i64>,
                              supplier_name: Option<&str>,
                              receipt_date: Option<&str>,
                              total_rupiah: Option<i64>)
        -> Result<ReceiptPhoto> {
        let (bytes, mime) = decode_photo_base64(photo_base64)?;
        let hash = sha256_hex(&bytes);
        if let Some(id) = self.0.query_row(
            "SELECT id FROM receipt_photos WHERE sha256=?1", [&hash],
            |r| r.get::<_, i64>(0)).optional()? {
            if transaction_id.is_some() {
                self.0.execute(
                    "UPDATE receipt_photos SET transaction_id=COALESCE(transaction_id,?1)
                     WHERE id=?2", params![transaction_id, id])?;
            }
            return self.photo_row(id, false);
        }
        if let Some(d) = receipt_date { validate_date(d)?; }
        let (width, height) = match photo_dimensions(&bytes, mime) {
            Some((w, h)) => (Some(w), Some(h)),
            None => (None, None),
        };
        self.0.execute(
            "INSERT INTO receipt_photos(path,sha256,transaction_id,compressed,
                    data,mime_type,size_bytes,width,height,supplier_name,
                    receipt_date,total_rupiah)
             VALUES(NULL,?1,?2,1,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![hash, transaction_id, bytes, mime, bytes.len() as i64,
                    width, height, supplier_name, receipt_date,
                    total_rupiah])?;
        self.photo_row(self.0.last_insert_rowid(), false)
    }

    pub fn get_receipt_photo(&self, photo_id: i64) -> Result<ReceiptPhoto> {
        self.photo_row(photo_id, true)
    }
    pub fn get_transaction_photo(&self, transaction_id: i64)
        -> Result<Option<ReceiptPhoto>> {
        let id: Option<i64> = self.0.query_row(
            "SELECT id FROM receipt_photos WHERE transaction_id=?1
             ORDER BY id DESC LIMIT 1", [transaction_id], |r| r.get(0))
            .optional()?;
        match id { Some(id) => Ok(Some(self.photo_row(id, true)?)), None => Ok(None) }
    }
    pub fn list_receipt_photos(&self, limit: i64) -> Result<Vec<ReceiptPhoto>> {
        let mut stmt = self.0.prepare(
            "SELECT id FROM receipt_photos ORDER BY id DESC LIMIT ?1")?;
        let ids: Vec<i64> = stmt.query_map([limit.clamp(1, 500)], |r| r.get(0))?
            .collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        ids.into_iter().map(|id| self.photo_row(id, false)).collect()
    }
    pub fn delete_receipt_photo(&self, photo_id: i64) -> Result<CleanupResult> {
        let size: i64 = self.0.query_row(
            "SELECT size_bytes FROM receipt_photos WHERE id=?1", [photo_id],
            |r| r.get(0)).optional()?
            .ok_or_else(|| Error::Invalid("foto struk tidak ditemukan".into()))?;
        self.atomic(|d| {
            d.0.execute(
                "UPDATE receipt_records SET photo_id=NULL WHERE photo_id=?1",
                [photo_id])?;
            d.0.execute("DELETE FROM receipt_photos WHERE id=?1", [photo_id])?;
            Ok(())
        })?;
        Ok(CleanupResult { deleted_count: 1, freed_bytes: size })
    }

    pub fn photo_storage_stats(&self) -> Result<PhotoStorageStats> {
        let (count, total, oldest, newest, legacy) = self.0.query_row(
            "SELECT COUNT(*), COALESCE(SUM(size_bytes),0), MIN(created_at),
                    MAX(created_at),
                    COALESCE(SUM(CASE WHEN data IS NULL THEN 1 ELSE 0 END),0)
             FROM receipt_photos", [], |r| Ok((
                r.get::<_, i64>(0)?, r.get::<_, i64>(1)?,
                r.get::<_, Option<String>>(2)?, r.get::<_, Option<String>>(3)?,
                r.get::<_, i64>(4)?)))?;
        Ok(PhotoStorageStats {
            photo_count: count, total_bytes: total,
            avg_bytes: if count > 0 { total / count } else { 0 },
            oldest_at: oldest, newest_at: newest,
            legacy_path_only_count: legacy,
        })
    }

    /// Hapus foto lebih tua dari `older_than_days` hari (berdasarkan
    /// tanggal struk, jatuh ke tanggal simpan). Transaksi & sidik jari
    /// tetap ada; hanya bytes foto yang dibersihkan. VACUUM sesudahnya
    /// agar ukuran database benar-benar menyusut.
    pub fn cleanup_old_photos(&self, older_than_days: i64)
        -> Result<CleanupResult> {
        if older_than_days < 0 {
            return invalid("umur foto untuk dibersihkan tidak boleh negatif");
        }
        let (count, freed): (i64, i64) = self.0.query_row(
            "SELECT COUNT(*), COALESCE(SUM(size_bytes),0) FROM receipt_photos
             WHERE date(COALESCE(receipt_date, created_at))
                   < date('now','localtime',?1)",
            [format!("-{older_than_days} days")],
            |r| Ok((r.get(0)?, r.get(1)?)))?;
        if count > 0 {
            self.atomic(|d| {
                d.0.execute(
                    "UPDATE receipt_records SET photo_id=NULL WHERE photo_id IN
                       (SELECT id FROM receipt_photos
                        WHERE date(COALESCE(receipt_date, created_at))
                              < date('now','localtime',?1))",
                    [format!("-{older_than_days} days")])?;
                d.0.execute(
                    "DELETE FROM receipt_photos
                     WHERE date(COALESCE(receipt_date, created_at))
                           < date('now','localtime',?1)",
                    [format!("-{older_than_days} days")])?;
                Ok(())
            })?;
            // VACUUM tidak bisa di dalam transaksi/savepoint.
            self.0.execute_batch("VACUUM")?;
        }
        Ok(CleanupResult { deleted_count: count, freed_bytes: freed })
    }
}

/* ================================================================== */
/* S10b+d — Sidik jari struk dobel + simpan belanja dari struk         */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ReceiptLineInput {
    pub item_id: i64, pub qty_milli: i64, pub total_cost_rupiah: i64,
    /// Nama di struk untuk baris ini; bila diisi, diingat sebagai alias.
    #[serde(default)] pub alias: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct OperationalLineInput {
    /// "Gas" | "Listrik" (kategori biaya Kas; satu biaya satu pintu).
    pub category_name: String, pub amount_rupiah: i64,
    #[serde(default)] pub note: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ReceiptPurchaseInput {
    #[serde(default)] pub lines: Vec<ReceiptLineInput>,
    #[serde(default)] pub operational_lines: Vec<OperationalLineInput>,
    #[serde(default)] pub pay_later: bool,
    #[serde(default)] pub supplier_name: Option<String>,
    #[serde(default)] pub receipt_date: Option<String>,
    #[serde(default)] pub note: Option<String>,
    /// Foto terkompresi base64 dari frontend; ikut backup (BLOB di DB).
    #[serde(default)] pub photo_base64: Option<String>,
    /// Pengguna memilih tetap simpan walau peringatan dobel muncul.
    #[serde(default)] pub force_duplicate: bool,
    #[serde(default)] pub duplicate_reason: Option<String>,
    #[serde(default)] pub idempotency_key: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ReceiptPurchaseResult {
    /// Transaksi belanja (atau transaksi biaya pertama bila struk hanya
    /// berisi gas/listrik).
    pub transaction_id: i64,
    pub total_rupiah: i64,
    pub operational_total_rupiah: i64,
    pub operational_transaction_ids: Vec<i64>,
    pub photo_id: Option<i64>,
    pub fingerprint: String,
    pub duplicate_forced: bool,
    pub duplicate_of_transaction_id: Option<i64>,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct DuplicateCheckInput {
    #[serde(default)] pub photo_base64: Option<String>,
    #[serde(default)] pub supplier_name: Option<String>,
    #[serde(default)] pub receipt_date: Option<String>,
    pub total_rupiah: i64,
    #[serde(default)] pub lines: Vec<ReceiptLineInput>,
    #[serde(default)] pub operational_total_rupiah: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DuplicateMatch {
    pub transaction_id: i64, pub score_bp: i64, pub reasons: Vec<String>,
    pub supplier_name: Option<String>, pub receipt_date: Option<String>,
    pub total_rupiah: i64, pub created_at: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DuplicateCheck {
    /// True hanya pada kemiripan tinggi (konservatif): foto sama persis,
    /// atau supplier+tanggal+total sama DAN isi baris >=80% sama.
    /// Total sama saja tidak pernah memicu peringatan.
    pub is_suspect: bool,
    pub score_bp: i64,
    pub fingerprint: String,
    pub photo_hash: Option<String>,
    pub matches: Vec<DuplicateMatch>,
}

fn receipt_lines_json(lines: &[ReceiptLineInput], operational_total: i64) -> String {
    let mut tuples: Vec<String> = lines.iter()
        .map(|l| format!("{}:{}:{}", l.item_id, l.qty_milli, l.total_cost_rupiah))
        .collect();
    if operational_total > 0 {
        tuples.push(format!("operasional:{operational_total}"));
    }
    tuples.sort();
    serde_json::to_string(&tuples).unwrap_or_else(|_| "[]".into())
}
fn receipt_fingerprint(photo_hash: Option<&str>, supplier_key: &str,
                       receipt_date: Option<&str>, total: i64,
                       lines_json: &str) -> String {
    sha256_hex(format!("{}|{}|{}|{}|{}",
        photo_hash.unwrap_or(""), supplier_key,
        receipt_date.unwrap_or(""), total, lines_json).as_bytes())
}
fn line_similarity_bp(a_json: &str, b_json: &str) -> i64 {
    let parse = |s: &str| -> Vec<String> {
        serde_json::from_str(s).unwrap_or_default()
    };
    let (a, b) = (parse(a_json), parse(b_json));
    if a.is_empty() || b.is_empty() { return 0; }
    let mut b_counts: HashMap<&str, i64> = HashMap::new();
    for x in &b { *b_counts.entry(x.as_str()).or_default() += 1; }
    let mut inter = 0i64;
    for x in &a {
        if let Some(c) = b_counts.get_mut(x.as_str()) {
            if *c > 0 { *c -= 1; inter += 1; }
        }
    }
    inter * 10_000 / (a.len().max(b.len()) as i64)
}

impl Db {
    /// Cek kemiripan struk dengan belanja sebelumnya (dari struk maupun
    /// manual). Konservatif: lihat DuplicateCheck.is_suspect.
    pub fn check_receipt_duplicate(&self, input: &DuplicateCheckInput)
        -> Result<DuplicateCheck> {
        if input.total_rupiah < 0 { return invalid("total struk tidak valid"); }
        if let Some(d) = &input.receipt_date { validate_date(d)?; }
        let photo_hash = match &input.photo_base64 {
            Some(b64) if !b64.trim().is_empty() => {
                Some(sha256_hex(&decode_photo_base64(b64)?.0))
            }
            _ => None,
        };
        let skey = supplier_key(input.supplier_name.as_deref());
        let lines_json = receipt_lines_json(&input.lines,
                                            input.operational_total_rupiah);
        let fingerprint = receipt_fingerprint(photo_hash.as_deref(), &skey,
            input.receipt_date.as_deref(), input.total_rupiah, &lines_json);

        // Kandidat: receipt_records + belanja manual tanpa record.
        struct Cand {
            tx: i64, photo_hash: Option<String>, supplier_key: String,
            supplier_name: Option<String>, date: Option<String>,
            total: i64, lines_json: String, created_at: String,
            fingerprint: Option<String>,
        }
        let mut cands: Vec<Cand> = Vec::new();
        {
            let mut stmt = self.0.prepare(
                "SELECT r.transaction_id,r.photo_hash,r.supplier_key,
                        r.supplier_name,r.receipt_date,r.total_rupiah,
                        r.lines_json,r.created_at,r.fingerprint
                 FROM receipt_records r
                 LEFT JOIN transactions t ON t.id=r.transaction_id
                 WHERE r.transaction_id IS NULL OR t.status='posted'
                 ORDER BY r.id DESC LIMIT 500")?;
            let rows = stmt.query_map([], |r| Ok(Cand {
                tx: r.get::<_, Option<i64>>(0)?.unwrap_or(0),
                photo_hash: r.get(1)?, supplier_key: r.get(2)?,
                supplier_name: r.get(3)?, date: r.get(4)?,
                total: r.get(5)?, lines_json: r.get(6)?,
                created_at: r.get(7)?, fingerprint: r.get(8)?,
            }))?.collect::<std::result::Result<Vec<_>, _>>()?;
            cands.extend(rows);
        }
        {
            // Belanja manual: tanggal = tanggal transaksi, baris dari
            // transaction_lines (total baris = unit_price*qty/1000).
            let mut stmt = self.0.prepare(
                "SELECT t.id, COALESCE(s.name,''), date(t.created_at,'localtime'),
                        t.total_rupiah, t.created_at
                 FROM transactions t
                 LEFT JOIN suppliers s ON s.id=t.supplier_id
                 WHERE t.kind='belanja' AND t.status='posted'
                   AND t.id NOT IN (SELECT transaction_id FROM receipt_records
                                    WHERE transaction_id IS NOT NULL)
                 ORDER BY t.id DESC LIMIT 500")?;
            let rows = stmt.query_map([], |r| Ok((
                r.get::<_, i64>(0)?, r.get::<_, String>(1)?,
                r.get::<_, String>(2)?, r.get::<_, i64>(3)?,
                r.get::<_, String>(4)?)))?
                .collect::<std::result::Result<Vec<_>, _>>()?;
            drop(stmt);
            for (tx, supplier, date, total, created) in rows {
                let mut stmt = self.0.prepare(
                    "SELECT item_id,qty_milli,unit_price_rupiah
                     FROM transaction_lines WHERE transaction_id=?1")?;
                let lines: Vec<ReceiptLineInput> = stmt.query_map([tx], |r| {
                    let qty: i64 = r.get(1)?;
                    let unit: i64 = r.get(2)?;
                    Ok(ReceiptLineInput {
                        item_id: r.get(0)?, qty_milli: qty,
                        total_cost_rupiah: qty * unit / 1000, alias: None,
                    })
                })?.collect::<std::result::Result<_, _>>()?;
                drop(stmt);
                cands.push(Cand {
                    tx, photo_hash: None,
                    supplier_key: normalize_name(&supplier),
                    supplier_name: if supplier.is_empty() { None }
                        else { Some(supplier) },
                    date: Some(date), total,
                    lines_json: receipt_lines_json(&lines, 0),
                    created_at: created, fingerprint: None,
                });
            }
        }

        let mut matches: Vec<DuplicateMatch> = Vec::new();
        for c in cands {
            if c.tx == 0 { continue; }
            let mut reasons: Vec<String> = Vec::new();
            let mut score = 0i64;
            let photo_same = photo_hash.is_some()
                && photo_hash == c.photo_hash;
            if photo_same {
                reasons.push("foto struk sama persis".into());
                score = 10_000;
            }
            if c.fingerprint.as_deref() == Some(fingerprint.as_str())
                && !fingerprint.is_empty() {
                reasons.push("sidik jari struk sama".into());
                score = score.max(10_000);
            }
            let supplier_same = !skey.is_empty() && skey == c.supplier_key;
            let date_same = input.receipt_date.is_some()
                && input.receipt_date == c.date;
            let total_same = input.total_rupiah == c.total
                && input.total_rupiah > 0;
            let sim = line_similarity_bp(&lines_json, &c.lines_json);
            if supplier_same { reasons.push("supplier sama".into()); }
            if date_same { reasons.push("tanggal sama".into()); }
            if total_same { reasons.push("total sama".into()); }
            if sim >= 8_000 {
                reasons.push(format!("isi baris {}% sama", sim / 100));
            }
            // Ambang konservatif: kombinasi kuat saja yang jadi tersangka.
            let suspect = photo_same
                || (supplier_same && date_same && total_same && sim >= 8_000)
                || (skey.is_empty() && date_same && total_same && sim >= 9_000)
                || (supplier_same && total_same && sim >= 9_500
                    && input.receipt_date.is_none());
            if suspect {
                score = score.max(if photo_same { 10_000 }
                    else { 8_000 + sim / 5 });
                matches.push(DuplicateMatch {
                    transaction_id: c.tx, score_bp: score.min(10_000),
                    reasons, supplier_name: c.supplier_name,
                    receipt_date: c.date, total_rupiah: c.total,
                    created_at: c.created_at,
                });
            }
        }
        matches.sort_by(|a, b| b.score_bp.cmp(&a.score_bp));
        matches.truncate(5);
        Ok(DuplicateCheck {
            is_suspect: !matches.is_empty(),
            score_bp: matches.first().map(|m| m.score_bp).unwrap_or(0),
            fingerprint, photo_hash, matches,
        })
    }

    /// Simpan belanja dari struk (hasil OCR yang sudah dicek pengguna)
    /// atomik lewat jalur belanja S3: stok/moving average/kas/hutang/
    /// idempotency sama persis dengan belanja manual. Baris gas/listrik
    /// jadi biaya Kas (kategori Gas/Listrik) dalam transaksi yang sama
    /// — dibayar tunai dari kas walau baris stoknya hutang, karena biaya
    /// operasional tidak masuk hutang supplier stok. Alias per baris
    /// diingat. Peringatan dobel: tanpa force_duplicate, simpan ditolak
    /// dengan pesan berawalan "STRUK_DOBEL:"; dengan force, keputusan
    /// + alasan + transaksi pembanding tercatat di receipt_records.
    pub fn save_receipt_purchase(&self, input: &ReceiptPurchaseInput)
        -> Result<ReceiptPurchaseResult> {
        if let Some(k) = &input.idempotency_key {
            if let Some(tx) = self.tx_id_by_key(k)? {
                // Replay dobel-ketuk: kembalikan hasil pertama.
                let rec: Option<(String, Option<i64>, i64, Option<i64>)> =
                    self.0.query_row(
                        "SELECT fingerprint,photo_id,force_duplicate,
                                duplicate_of_transaction_id
                         FROM receipt_records WHERE transaction_id=?1",
                        [tx], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                        .optional()?;
                let total: i64 = self.0.query_row(
                    "SELECT total_rupiah FROM transactions WHERE id=?1",
                    [tx], |r| r.get(0)).unwrap_or(0);
                let (fingerprint, photo_id, forced, dup_of) = rec
                    .unwrap_or_default();
                return Ok(ReceiptPurchaseResult {
                    transaction_id: tx, total_rupiah: total,
                    operational_total_rupiah: 0,
                    operational_transaction_ids: Vec::new(),
                    photo_id, fingerprint,
                    duplicate_forced: forced != 0,
                    duplicate_of_transaction_id: dup_of,
                });
            }
        }
        if input.lines.is_empty() && input.operational_lines.is_empty() {
            return invalid("struk harus punya minimal satu baris");
        }
        if let Some(d) = &input.receipt_date {
            validate_date(d)?;
            let today: String = self.0.query_row(
                "SELECT date('now','localtime')", [], |r| r.get(0))?;
            if d.as_str() > today.as_str() {
                return invalid("tanggal struk tidak boleh di masa depan");
            }
        }
        for l in &input.lines {
            if l.qty_milli <= 0 || l.total_cost_rupiah < 0 {
                return invalid("qty/harga baris struk tidak valid");
            }
        }
        let mut operational_total = 0i64;
        for o in &input.operational_lines {
            if o.amount_rupiah <= 0 {
                return invalid("nominal gas/listrik harus lebih dari nol");
            }
            let cat = normalize_name(&o.category_name);
            if cat != "gas" && cat != "listrik" {
                return invalid(
                    "baris operasional struk hanya Gas/Listrik; biaya lain catat lewat Kas");
            }
            operational_total += o.amount_rupiah;
        }
        let stock_total: i64 = input.lines.iter()
            .map(|l| l.total_cost_rupiah).sum();
        let grand_total = stock_total + operational_total;

        let check = self.check_receipt_duplicate(&DuplicateCheckInput {
            photo_base64: input.photo_base64.clone(),
            supplier_name: input.supplier_name.clone(),
            receipt_date: input.receipt_date.clone(),
            total_rupiah: grand_total,
            lines: input.lines.clone(),
            operational_total_rupiah: operational_total,
        })?;
        if check.is_suspect && !input.force_duplicate {
            let m = &check.matches[0];
            return invalid(&format!(
                "STRUK_DOBEL: struk ini mirip belanja #{} ({}). \
                 Periksa dulu; bila memang belanja berbeda, simpan dengan konfirmasi tetap simpan.",
                m.transaction_id, m.reasons.join(", ")));
        }
        let duplicate_of = if check.is_suspect {
            check.matches.first().map(|m| m.transaction_id)
        } else { None };

        let supplier = input.supplier_name.as_deref()
            .map(str::trim).filter(|s| !s.is_empty());
        self.atomic(|d| {
            // Jalur belanja S3 persis (validasi item aktif, moving
            // average, kas/hutang). Idempotency key di transaksi belanja;
            // struk operasional-saja memakai key di transaksi biaya.
            let (tx, operational_ids) = if input.lines.is_empty() {
                let mut ids = Vec::new();
                for (i, o) in input.operational_lines.iter().enumerate() {
                    let key = if i == 0 {
                        input.idempotency_key.as_deref()
                    } else { None };
                    ids.push(d.record_cash("biaya", o.amount_rupiah,
                        Some(&o.category_name), o.note.as_deref(), key)?);
                }
                (ids[0], ids)
            } else {
                let purchase_lines: Vec<PurchaseLine> = input.lines.iter()
                    .map(|l| PurchaseLine {
                        item_id: l.item_id, qty_milli: l.qty_milli,
                        total_cost_rupiah: l.total_cost_rupiah,
                    }).collect();
                let note = match (&input.note, &input.receipt_date) {
                    (Some(n), Some(date)) if !n.trim().is_empty() =>
                        Some(format!("{n} (struk {date})")),
                    (Some(n), None) if !n.trim().is_empty() => Some(n.clone()),
                    (_, Some(date)) => Some(format!("Foto struk {date}")),
                    _ => Some("Foto struk".to_string()),
                };
                let tx = d.purchase_multi(&purchase_lines, input.pay_later,
                    supplier, note.as_deref(),
                    input.idempotency_key.as_deref())?;
                let mut ids = Vec::new();
                for o in &input.operational_lines {
                    ids.push(d.record_cash("biaya", o.amount_rupiah,
                        Some(&o.category_name), o.note.as_deref(), None)?);
                }
                (tx, ids)
            };
            // Alias diingat (per supplier struk ini).
            for l in &input.lines {
                if let Some(alias) = l.alias.as_deref()
                    .map(str::trim).filter(|a| !a.is_empty()) {
                    // Alias yang menabrak nama item lain tidak menggagalkan
                    // belanja; alias itu saja yang dilewati.
                    let _ = d.link_item_alias(l.item_id, alias, supplier);
                }
            }
            // Foto ter-embed + sidik jari + keputusan force.
            let photo_id = match &input.photo_base64 {
                Some(b64) if !b64.trim().is_empty() => Some(
                    d.save_receipt_photo(b64, Some(tx), supplier,
                        input.receipt_date.as_deref(),
                        Some(grand_total))?.id),
                _ => None,
            };
            d.0.execute(
                "INSERT INTO receipt_records(transaction_id,photo_id,fingerprint,
                        photo_hash,supplier_name,supplier_key,receipt_date,
                        total_rupiah,lines_json,force_duplicate,
                        duplicate_of_transaction_id,duplicate_reason)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![tx, photo_id, check.fingerprint, check.photo_hash,
                        supplier, supplier_key(supplier), input.receipt_date,
                        grand_total,
                        receipt_lines_json(&input.lines, operational_total),
                        (check.is_suspect && input.force_duplicate) as i64,
                        duplicate_of,
                        input.duplicate_reason.as_deref()
                            .map(str::trim).filter(|s| !s.is_empty())])?;
            if check.is_suspect && input.force_duplicate {
                d.0.execute(
                    "INSERT INTO audit_log(action,detail)
                     VALUES('struk_dobel_force',?1)",
                    [format!("tx {tx} tetap disimpan walau mirip tx {:?}: {}",
                             duplicate_of,
                             input.duplicate_reason.as_deref().unwrap_or("-"))])?;
            }
            Ok(ReceiptPurchaseResult {
                transaction_id: tx,
                total_rupiah: if input.lines.is_empty() {
                    operational_total
                } else { stock_total },
                operational_total_rupiah: operational_total,
                operational_transaction_ids: operational_ids,
                photo_id, fingerprint: check.fingerprint.clone(),
                duplicate_forced: check.is_suspect && input.force_duplicate,
                duplicate_of_transaction_id: duplicate_of,
            })
        })
    }
}

/* ================================================================== */
/* S11f — Template 7 jenis usaha (data; hanya profil baru/kosong)      */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TemplateItem {
    pub name: String, pub kind: String, pub unit: String,
    pub sell_price_rupiah: i64, pub min_stock_milli: i64,
    pub aliases: Vec<String>,
    /// Satuan beli: (nama, faktor mili-satuan pakai per 1 satuan beli).
    pub purchase_units: Vec<(String, i64)>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BusinessTemplate {
    pub id: String, pub name: String, pub description: String,
    pub items: Vec<TemplateItem>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ApplyTemplateResult {
    pub template_id: String, pub created_item_ids: Vec<i64>,
    pub created_count: i64,
}

fn titem(name: &str, kind: &str, unit: &str, sell: i64, min_milli: i64)
    -> TemplateItem {
    TemplateItem {
        name: name.into(), kind: kind.into(), unit: unit.into(),
        sell_price_rupiah: sell, min_stock_milli: min_milli,
        aliases: Vec::new(), purchase_units: Vec::new(),
    }
}
fn titem_a(name: &str, kind: &str, unit: &str, sell: i64, min_milli: i64,
           aliases: &[&str], units: &[(&str, i64)]) -> TemplateItem {
    let mut t = titem(name, kind, unit, sell, min_milli);
    t.aliases = aliases.iter().map(|s| s.to_string()).collect();
    t.purchase_units = units.iter().map(|(n, f)| (n.to_string(), *f)).collect();
    t
}

/// Tujuh template awal. Harga = saran awal yang bisa diubah; stok awal
/// nol (pengguna belanja/opname sendiri). Gas/listrik TIDAK ada di sini:
/// biaya operasional lewat Kas (satu biaya satu pintu).
pub fn business_templates() -> Vec<BusinessTemplate> {
    vec![
        BusinessTemplate {
            id: "warung-makan".into(), name: "Warung Makan".into(),
            description: "Nasi, lauk, dan minuman; bahan + kemasan untuk HPP per porsi.".into(),
            items: vec![
                titem_a("Beras", "bahan", "kg", 0, 5_000, &["BRAS", "BERAS PREMIUM"], &[("karung", 25_000)]),
                titem("Ayam Potong", "bahan", "kg", 0, 2_000),
                titem_a("Telur Ayam", "bahan", "pcs", 0, 30_000, &["TELOR"], &[("tray", 30_000)]),
                titem("Minyak Goreng", "bahan", "liter", 0, 2_000),
                titem("Bawang Merah", "bahan", "kg", 0, 1_000),
                titem("Cabai Merah", "bahan", "kg", 0, 1_000),
                titem("Gula Pasir", "bahan", "kg", 0, 1_000),
                titem("Teh Celup", "bahan", "pcs", 0, 20_000),
                titem("Kotak Nasi", "kemasan", "pcs", 0, 50_000),
                titem("Plastik Kresek", "kemasan", "pcs", 0, 50_000),
                titem("Nasi Ayam Geprek", "menu", "pcs", 12_000, 0),
                titem("Nasi Telur Dadar", "menu", "pcs", 10_000, 0),
                titem("Es Teh Manis", "menu", "gelas", 5_000, 0),
                titem("Kopi Hitam", "menu", "gelas", 5_000, 0),
            ],
        },
        BusinessTemplate {
            id: "toko-kelontong".into(), name: "Toko Kelontong / Sembako".into(),
            description: "Barang jual ulang harian; stok minimum untuk daftar belanja.".into(),
            items: vec![
                titem_a("Beras 5 kg", "produk", "pcs", 72_000, 5_000, &["BRAS 5KG"], &[("karung", 5_000)]),
                titem("Minyak Goreng 1 L", "produk", "pcs", 19_000, 12_000),
                titem("Gula Pasir 1 kg", "produk", "pcs", 17_000, 10_000),
                titem("Telur Ayam", "produk", "pcs", 2_500, 30_000),
                titem("Mie Instan", "produk", "pcs", 3_500, 40_000),
                titem("Kopi Sachet", "produk", "pcs", 2_000, 50_000),
                titem("Susu Kental Manis", "produk", "kaleng", 12_000, 12_000),
                titem("Sabun Mandi", "produk", "pcs", 5_000, 24_000),
                titem("Deterjen Sachet", "produk", "pcs", 2_000, 50_000),
                titem("Air Mineral 600 ml", "produk", "botol", 4_000, 24_000),
                titem("Plastik Kresek", "kemasan", "pcs", 0, 100_000),
            ],
        },
        BusinessTemplate {
            id: "kopi-minuman".into(), name: "Kopi & Minuman".into(),
            description: "Kedai kopi/minuman kekinian; bahan per gelas untuk HPP.".into(),
            items: vec![
                titem("Biji Kopi", "bahan", "gram", 0, 500_000),
                titem("Susu UHT", "bahan", "ml", 0, 2_000_000),
                titem("Gula Aren Cair", "bahan", "ml", 0, 500_000),
                titem("Sirup Karamel", "bahan", "ml", 0, 250_000),
                titem("Bubuk Matcha", "bahan", "gram", 0, 100_000),
                titem("Es Batu Kristal", "bahan", "kg", 0, 5_000),
                titem("Cup Plastik 16 oz", "kemasan", "pcs", 0, 100_000),
                titem("Sedotan", "kemasan", "pcs", 0, 100_000),
                titem("Es Kopi Susu", "menu", "gelas", 15_000, 0),
                titem("Americano", "menu", "gelas", 13_000, 0),
                titem("Matcha Latte", "menu", "gelas", 17_000, 0),
                titem("Kopi Tubruk", "menu", "gelas", 8_000, 0),
            ],
        },
        BusinessTemplate {
            id: "roti-kue".into(), name: "Roti & Kue Rumahan".into(),
            description: "Produksi batch roti/kue; tepung dan kemasan masuk HPP.".into(),
            items: vec![
                titem_a("Tepung Terigu", "bahan", "kg", 0, 5_000, &["TERIGU"], &[("karung", 25_000)]),
                titem("Gula Pasir", "bahan", "kg", 0, 2_000),
                titem_a("Telur Ayam", "bahan", "pcs", 0, 30_000, &["TELOR"], &[("tray", 30_000)]),
                titem("Mentega", "bahan", "kg", 0, 1_000),
                titem("Ragi Instan", "bahan", "gram", 0, 100_000),
                titem("Cokelat Batang", "bahan", "kg", 0, 1_000),
                titem("Keju Parut", "bahan", "kg", 0, 1_000),
                titem("Kotak Kue", "kemasan", "pcs", 0, 50_000),
                titem("Plastik Roti", "kemasan", "pcs", 0, 100_000),
                titem("Roti Cokelat", "menu", "pcs", 8_000, 0),
                titem("Roti Keju", "menu", "pcs", 9_000, 0),
                titem("Bolu Original", "menu", "loyang", 35_000, 0),
            ],
        },
        BusinessTemplate {
            id: "buah-sayur".into(), name: "Kios Buah & Sayur".into(),
            description: "Jual per kg/ikat; stok minimum kecil karena cepat rusak.".into(),
            items: vec![
                titem("Pisang", "produk", "kg", 15_000, 5_000),
                titem("Jeruk", "produk", "kg", 20_000, 5_000),
                titem("Apel", "produk", "kg", 35_000, 3_000),
                titem("Mangga", "produk", "kg", 25_000, 5_000),
                titem("Cabai Rawit", "produk", "kg", 45_000, 2_000),
                titem("Bawang Merah", "produk", "kg", 38_000, 3_000),
                titem("Tomat", "produk", "kg", 12_000, 3_000),
                titem("Kentang", "produk", "kg", 16_000, 5_000),
                titem("Sayur Bayam", "produk", "ikat", 5_000, 10_000),
                titem("Plastik Kresek", "kemasan", "pcs", 0, 100_000),
            ],
        },
        BusinessTemplate {
            id: "frozen-camilan".into(), name: "Frozen Food & Camilan".into(),
            description: "Produksi camilan beku/kering untuk dijual ulang dan titip jual.".into(),
            items: vec![
                titem("Daging Ayam Giling", "bahan", "kg", 0, 3_000),
                titem("Tepung Tapioka", "bahan", "kg", 0, 5_000),
                titem("Tepung Terigu", "bahan", "kg", 0, 5_000),
                titem("Bawang Putih", "bahan", "kg", 0, 1_000),
                titem("Kulit Pangsit", "bahan", "pcs", 0, 100_000),
                titem("Minyak Goreng", "bahan", "liter", 0, 2_000),
                titem("Plastik Vakum", "kemasan", "pcs", 0, 100_000),
                titem("Stiker Label", "kemasan", "pcs", 0, 100_000),
                titem("Dimsum Ayam (isi 10)", "menu", "pack", 25_000, 0),
                titem("Cireng Bumbu Rujak", "menu", "pack", 15_000, 0),
                titem("Risol Mayo (isi 5)", "menu", "pack", 20_000, 0),
            ],
        },
        BusinessTemplate {
            id: "jasa".into(), name: "Jasa Sederhana".into(),
            description: "Laundry, cukur, servis ringan; jasa sebagai menu, bahan habis pakai tercatat.".into(),
            items: vec![
                titem("Deterjen Cair", "bahan", "ml", 0, 1_000_000),
                titem("Pewangi Pakaian", "bahan", "ml", 0, 500_000),
                titem("Plastik Laundry", "kemasan", "pcs", 0, 100_000),
                titem("Minyak Rambut", "bahan", "ml", 0, 250_000),
                titem("Cuci Kering per kg", "menu", "kg", 7_000, 0),
                titem("Cuci Setrika per kg", "menu", "kg", 10_000, 0),
                titem("Potong Rambut", "menu", "kali", 25_000, 0),
                titem("Servis Ringan", "menu", "kali", 50_000, 0),
            ],
        },
    ]
}

impl Db {
    /// Daftar template + pratinjau itemnya (untuk onboarding/pengaturan).
    pub fn list_templates(&self) -> Result<Vec<BusinessTemplate>> {
        Ok(business_templates())
    }

    /// Terapkan template HANYA pada profil baru/kosong (belum ada item
    /// dan belum ada transaksi). Profil yang sudah berjalan ditolak
    /// agar template tidak menimpa/menggandakan data usaha.
    pub fn apply_template(&self, template_id: &str)
        -> Result<ApplyTemplateResult> {
        let template = business_templates().into_iter()
            .find(|t| t.id == template_id)
            .ok_or_else(|| Error::Invalid("template tidak dikenal".into()))?;
        let item_count: i64 = self.0.query_row(
            "SELECT COUNT(*) FROM items", [], |r| r.get(0))?;
        let tx_count: i64 = self.0.query_row(
            "SELECT COUNT(*) FROM transactions", [], |r| r.get(0))?;
        if item_count > 0 || tx_count > 0 {
            return invalid(
                "template hanya untuk usaha baru/kosong; data yang sudah ada tidak ditimpa");
        }
        self.atomic(|d| {
            let mut ids = Vec::new();
            for item in &template.items {
                let id = d.create_item_full(&item.name, &item.kind, &item.unit,
                    item.sell_price_rupiah, item.min_stock_milli, 0, 0)?;
                for (unit_name, factor) in &item.purchase_units {
                    d.add_item_unit(id, unit_name, *factor)?;
                }
                for alias in &item.aliases {
                    let _ = d.link_item_alias(id, alias, None);
                }
                ids.push(id);
            }
            // Jenis usaha profil mengikuti template bila profil sudah ada.
            d.0.execute(
                "UPDATE profile SET business_type=?1 WHERE id=1",
                [&template.name])?;
            d.set_setting("applied_template_id", &template.id)?;
            Ok(ApplyTemplateResult {
                template_id: template.id.clone(),
                created_count: ids.len() as i64,
                created_item_ids: ids,
            })
        })
    }
}

/* ================================================================== */
/* S11g — Import CSV item                                              */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CsvImportRow {
    pub row_number: i64,
    pub name: String, pub kind: String, pub unit: String,
    pub sell_price_rupiah: i64, pub opening_stock_milli: i64,
    pub opening_cost_rupiah: i64, pub min_stock_milli: i64,
    pub barcode: Option<String>,
    /// "valid" | "error" | "duplikat"
    pub status: String,
    pub message: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CsvImportPreview {
    pub rows: Vec<CsvImportRow>,
    pub valid_count: i64, pub error_count: i64, pub duplicate_count: i64,
    pub delimiter: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CsvImportResult {
    pub imported_count: i64, pub duplicate_count: i64, pub error_count: i64,
    pub imported_item_ids: Vec<i64>,
    pub rows: Vec<CsvImportRow>,
}

/// Contoh file import (format yang didokumentasikan ke pengguna).
pub fn csv_import_example() -> TextFile {
    TextFile {
        filename: "contoh-import-item.csv".into(),
        content: "nama;jenis;satuan;harga_jual;stok_awal;nilai_stok_awal;stok_minimum;barcode\n\
                  Beras;bahan;kg;0;25;350000;5;\n\
                  Telur Ayam;bahan;pcs;0;60;120000;30;\n\
                  Nasi Ayam Geprek;menu;pcs;12000;0;0;0;\n\
                  Minyak Goreng 1 L;produk;pcs;19000;12;204000;6;8991234567890\n"
            .into(),
    }
}

/// Pisah satu baris CSV dengan dukungan tanda kutip ganda.
fn split_csv_line(line: &str, delim: char) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') { cur.push('"'); chars.next(); }
                else { in_quotes = false; }
            } else { cur.push(c); }
        } else if c == '"' && cur.trim().is_empty() {
            in_quotes = true;
            cur.clear();
        } else if c == delim {
            out.push(cur.trim().to_string());
            cur = String::new();
        } else {
            cur.push(c);
        }
    }
    out.push(cur.trim().to_string());
    out
}

/// Angka format Indonesia: "15.000" -> 15000, "1,5" -> 1.5, "Rp12.500".
fn parse_id_number(s: &str) -> Option<f64> {
    let cleaned: String = s.trim().trim_start_matches("Rp").trim()
        .chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.is_empty() { return Some(0.0); }
    let normalized = if cleaned.contains(',') {
        // Koma = desimal, titik = ribuan.
        cleaned.replace('.', "").replace(',', ".")
    } else if cleaned.matches('.').count() >= 1
        && cleaned.rsplit('.').next().map(|p| p.len() == 3).unwrap_or(false)
        && !cleaned.starts_with('.') {
        // "15.000" ribuan; "1.5" desimal (bagian akhir bukan 3 digit).
        cleaned.replace('.', "")
    } else {
        cleaned.clone()
    };
    normalized.parse::<f64>().ok()
}

fn csv_kind(s: &str) -> Option<&'static str> {
    match normalize_name(s).as_str() {
        "bahan" | "bahan baku" | "ingredient" => Some("bahan"),
        "kemasan" | "packaging" => Some("kemasan"),
        "menu" | "jasa" | "siap jual" => Some("menu"),
        "produk" | "barang" | "jual ulang" => Some("produk"),
        _ => None,
    }
}

impl Db {
    /// Pratinjau import CSV: parse + validasi per baris tanpa menulis.
    /// Kolom (header wajib, urutan bebas): nama, jenis, satuan,
    /// harga_jual, stok_awal, nilai_stok_awal, stok_minimum, barcode.
    /// Pemisah ';' atau ',' terdeteksi dari header. Angka format
    /// Indonesia diterima. Baris duplikat = nama+jenis sudah ada
    /// (di database atau di file yang sama) atau barcode sudah dipakai.
    pub fn preview_import_csv(&self, csv: &str) -> Result<CsvImportPreview> {
        if csv.len() > 2 * 1024 * 1024 {
            return invalid("file CSV terlalu besar (maks 2 MB)");
        }
        let mut lines = csv.lines().filter(|l| !l.trim().is_empty());
        let header = lines.next()
            .ok_or_else(|| Error::Invalid("CSV kosong".into()))?;
        let delim = if header.contains(';') { ';' } else { ',' };
        let cols: Vec<String> = split_csv_line(header, delim).iter()
            .map(|c| normalize_name(c).replace(' ', "_")).collect();
        let col = |names: &[&str]| cols.iter().position(|c| names.contains(&c.as_str()));
        let (c_name, c_kind, c_unit) = (
            col(&["nama", "name", "item"]),
            col(&["jenis", "kind", "tipe"]),
            col(&["satuan", "unit"]),
        );
        let (Some(c_name), Some(c_kind), Some(c_unit)) = (c_name, c_kind, c_unit)
            else {
                return invalid(
                    "header CSV wajib memuat kolom nama, jenis, satuan (lihat contoh file)");
            };
        let c_price = col(&["harga_jual", "harga", "sell_price", "price"]);
        let c_stock = col(&["stok_awal", "stok", "opening_stock"]);
        let c_cost = col(&["nilai_stok_awal", "nilai_stok", "opening_cost"]);
        let c_min = col(&["stok_minimum", "min_stok", "min_stock"]);
        let c_barcode = col(&["barcode", "kode_barcode"]);

        let existing: HashSet<(String, String)> = self.list_items(true)?
            .iter().map(|i| (normalize_name(&i.name), i.kind.clone())).collect();
        let existing_barcodes: HashSet<String> = self.list_items(true)?
            .iter().filter_map(|i| i.barcode.clone()).collect();
        let mut seen_in_file: HashSet<(String, String)> = HashSet::new();
        let mut seen_barcodes: HashSet<String> = HashSet::new();

        let mut rows: Vec<CsvImportRow> = Vec::new();
        for (idx, line) in lines.enumerate() {
            let row_number = idx as i64 + 2; // header = baris 1
            if rows.len() >= 5_000 {
                return invalid("CSV melebihi 5.000 baris; pecah file-nya");
            }
            let cells = split_csv_line(line, delim);
            let get = |c: Option<usize>| c
                .and_then(|i| cells.get(i)).cloned().unwrap_or_default();
            let name = get(Some(c_name));
            let kind_raw = get(Some(c_kind));
            let unit = get(Some(c_unit));
            let mut row = CsvImportRow {
                row_number, name: name.clone(),
                kind: csv_kind(&kind_raw).unwrap_or("").into(),
                unit: unit.clone(), sell_price_rupiah: 0,
                opening_stock_milli: 0, opening_cost_rupiah: 0,
                min_stock_milli: 0,
                barcode: {
                    let b = get(c_barcode);
                    if b.trim().is_empty() { None } else { Some(b.trim().into()) }
                },
                status: "valid".into(), message: String::new(),
            };
            let mut errors: Vec<String> = Vec::new();
            if name.trim().is_empty() { errors.push("nama kosong".into()); }
            if super::is_operational_name(&name) {
                errors.push("gas/listrik adalah biaya operasional, bukan item stok".into());
            }
            if row.kind.is_empty() {
                errors.push(format!(
                    "jenis '{kind_raw}' tidak dikenal (bahan/kemasan/menu/produk)"));
            }
            if unit.trim().is_empty() { errors.push("satuan kosong".into()); }
            let mut num = |c: Option<usize>, label: &str| -> f64 {
                let raw = get(c);
                if raw.trim().is_empty() { return 0.0; }
                match parse_id_number(&raw) {
                    Some(v) if v >= 0.0 => v,
                    _ => {
                        errors.push(format!("{label} '{raw}' bukan angka valid"));
                        0.0
                    }
                }
            };
            row.sell_price_rupiah = num(c_price, "harga_jual").round() as i64;
            row.opening_stock_milli = (num(c_stock, "stok_awal") * 1000.0).round() as i64;
            row.opening_cost_rupiah = num(c_cost, "nilai_stok_awal").round() as i64;
            row.min_stock_milli = (num(c_min, "stok_minimum") * 1000.0).round() as i64;
            if let Some(b) = &row.barcode {
                if b.len() < 4 || !b.chars().all(|c| c.is_alphanumeric() || c == '-') {
                    errors.push(format!("barcode '{b}' tidak valid"));
                }
            }
            if !errors.is_empty() {
                row.status = "error".into();
                row.message = errors.join("; ");
            } else {
                let key = (normalize_name(&name), row.kind.clone());
                let dup_name = existing.contains(&key)
                    || seen_in_file.contains(&key);
                let dup_barcode = row.barcode.as_ref().map(|b|
                    existing_barcodes.contains(b) || seen_barcodes.contains(b))
                    .unwrap_or(false);
                if dup_name || dup_barcode {
                    row.status = "duplikat".into();
                    row.message = if dup_barcode && !dup_name {
                        "barcode sudah dipakai item lain; baris dilewati".into()
                    } else {
                        "item nama+jenis ini sudah ada; baris dilewati".into()
                    };
                } else {
                    seen_in_file.insert(key);
                    if let Some(b) = &row.barcode {
                        seen_barcodes.insert(b.clone());
                    }
                    row.message = "siap diimport".into();
                }
            }
            rows.push(row);
        }
        Ok(CsvImportPreview {
            valid_count: rows.iter().filter(|r| r.status == "valid").count() as i64,
            error_count: rows.iter().filter(|r| r.status == "error").count() as i64,
            duplicate_count: rows.iter()
                .filter(|r| r.status == "duplikat").count() as i64,
            rows, delimiter: delim.to_string(),
        })
    }

    /// Import baris valid secara atomik (stok awal = ledger penyesuaian,
    /// sama seperti tambah item manual). Baris error/duplikat dilewati
    /// dan dilaporkan; import file yang sama kedua kali menambah 0.
    pub fn import_csv(&self, csv: &str) -> Result<CsvImportResult> {
        let preview = self.preview_import_csv(csv)?;
        let valid: Vec<CsvImportRow> = preview.rows.iter()
            .filter(|r| r.status == "valid").cloned().collect();
        let ids = self.atomic(|d| {
            let mut ids = Vec::new();
            for row in &valid {
                let id = d.create_item_full(&row.name, &row.kind, &row.unit,
                    row.sell_price_rupiah, row.min_stock_milli,
                    row.opening_stock_milli, row.opening_cost_rupiah)?;
                if let Some(barcode) = &row.barcode {
                    d.link_barcode(id, barcode)?;
                }
                ids.push(id);
            }
            Ok(ids)
        })?;
        Ok(CsvImportResult {
            imported_count: ids.len() as i64,
            duplicate_count: preview.duplicate_count,
            error_count: preview.error_count,
            imported_item_ids: ids,
            rows: preview.rows,
        })
    }
}

/* ================================================================== */
/* S11h — Saran harga dari HPP + target margin                         */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PriceSuggestion {
    pub item_id: i64, pub item_name: String, pub unit: String,
    pub sell_price_rupiah: i64,
    /// HPP per satuan utuh; 0 = belum ada HPP (belum produksi/belanja).
    pub hpp_rupiah: i64,
    /// "resep" | "batch_terakhir" | "rata_rata_beli" | "belum_ada"
    pub hpp_source: String,
    /// Margin kotor saat ini (harga-HPP)/harga dalam basis point.
    pub margin_bp: Option<i64>,
    pub target_margin_bp: i64,
    /// Harga saran mencapai target, dibulatkan ke atas kelipatan Rp500.
    pub suggested_price_rupiah: Option<i64>,
    /// Rentang saran: target-10 poin s.d. target+10 poin (kelipatan 500).
    pub suggested_low_rupiah: Option<i64>,
    pub suggested_high_rupiah: Option<i64>,
    /// "rugi" | "tipis" | "sehat" | "tanpa_hpp" | "tanpa_harga"
    pub status: String,
    pub snoozed: bool, pub dismissed: bool,
    pub snooze_until_epoch: Option<i64>,
    /// True bila perlu perhatian sekarang (rugi/tipis dan tidak sedang
    /// di-snooze/abaikan pada HPP+harga yang sama).
    pub action_needed: bool,
}

fn ceil_to_500(v: i64) -> i64 {
    if v <= 0 { 0 } else { ((v + 499) / 500) * 500 }
}
fn price_for_margin_bp(hpp: i64, margin_bp: i64) -> Option<i64> {
    if hpp <= 0 || margin_bp >= 10_000 { return None; }
    // harga = HPP / (1 - margin)
    Some(ceil_to_500(hpp * 10_000 / (10_000 - margin_bp)))
}

impl Db {
    pub fn target_margin_bp(&self) -> Result<i64> {
        Ok(self.get_setting("target_margin_bp")?
            .and_then(|v| v.parse().ok()).unwrap_or(5_500)
            .clamp(0, 9_000))
    }
    pub fn set_target_margin_bp(&self, bp: i64) -> Result<()> {
        if !(0..=9_000).contains(&bp) {
            return invalid("target margin harus 0% sampai 90%");
        }
        self.set_setting("target_margin_bp", &bp.to_string())
    }

    fn item_hpp(&self, item: &Item) -> Result<(i64, &'static str)> {
        if let Some(recipe) = self.get_recipe(item.id)? {
            if recipe.est_hpp_rupiah > 0 {
                return Ok((recipe.est_hpp_rupiah, "resep"));
            }
        }
        if item.last_hpp_rupiah > 0 {
            return Ok((item.last_hpp_rupiah, "batch_terakhir"));
        }
        if item.avg_cost_rupiah > 0 {
            return Ok((item.avg_cost_rupiah, "rata_rata_beli"));
        }
        Ok((0, "belum_ada"))
    }

    /// Status margin + saran harga semua menu/produk aktif. Saran tidak
    /// pernah mengubah harga; pengguna menerapkan lewat edit harga.
    pub fn price_suggestions(&self) -> Result<Vec<PriceSuggestion>> {
        let target = self.target_margin_bp()?;
        let now = super::s789::now_epoch();
        let mut out = Vec::new();
        for item in self.list_items(false)? {
            if !matches!(item.kind.as_str(), "menu" | "produk") { continue; }
            let (hpp, source) = self.item_hpp(&item)?;
            let price = item.sell_price_rupiah;
            let margin_bp = if price > 0 && hpp > 0 {
                Some((price - hpp) * 10_000 / price)
            } else { None };
            let status = if hpp <= 0 { "tanpa_hpp" }
                else if price <= 0 { "tanpa_harga" }
                else if price < hpp { "rugi" }
                else if margin_bp.unwrap_or(0) < target { "tipis" }
                else { "sehat" };
            let snooze: Option<(String, Option<i64>, i64, i64)> = self.0
                .query_row(
                    "SELECT action,until_epoch,hpp_rupiah,sell_price_rupiah
                     FROM margin_snoozes WHERE item_id=?1", [item.id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                .optional()?;
            // Keputusan lama hanya berlaku pada HPP+harga yang sama.
            let (mut snoozed, mut dismissed, mut until) = (false, false, None);
            if let Some((action, u, snap_hpp, snap_price)) = snooze {
                if snap_hpp == hpp && snap_price == price {
                    match action.as_str() {
                        "snooze" if u.map(|x| x > now).unwrap_or(false) => {
                            snoozed = true; until = u;
                        }
                        "dismiss" => dismissed = true,
                        _ => {}
                    }
                }
            }
            out.push(PriceSuggestion {
                item_id: item.id, item_name: item.name.clone(),
                unit: item.unit.clone(), sell_price_rupiah: price,
                hpp_rupiah: hpp, hpp_source: source.into(),
                margin_bp, target_margin_bp: target,
                suggested_price_rupiah: price_for_margin_bp(hpp, target),
                suggested_low_rupiah: price_for_margin_bp(
                    hpp, (target - 1_000).max(0)),
                suggested_high_rupiah: price_for_margin_bp(
                    hpp, (target + 1_000).min(9_000)),
                status: status.into(), snoozed, dismissed,
                snooze_until_epoch: until,
                action_needed: matches!(status, "rugi" | "tipis" | "tanpa_harga")
                    && !snoozed && !dismissed,
            });
        }
        out.sort_by(|a, b| {
            let rank = |s: &PriceSuggestion| match s.status.as_str() {
                "rugi" => 0, "tanpa_harga" => 1, "tipis" => 2,
                "sehat" => 3, _ => 4,
            };
            rank(a).cmp(&rank(b)).then(a.item_name.cmp(&b.item_name))
        });
        Ok(out)
    }

    /// Tunda saran margin item ini (default dari setting, 7 hari).
    pub fn snooze_margin(&self, item_id: i64, days: Option<i64>) -> Result<()> {
        let days = days.unwrap_or_else(|| self.get_setting("margin_snooze_days")
            .ok().flatten().and_then(|v| v.parse().ok()).unwrap_or(7));
        if !(1..=90).contains(&days) {
            return invalid("snooze margin harus 1 sampai 90 hari");
        }
        let item = self.list_items(true)?.into_iter().find(|i| i.id == item_id)
            .ok_or_else(|| Error::Invalid("item tidak ditemukan".into()))?;
        let (hpp, _) = self.item_hpp(&item)?;
        let until = super::s789::now_epoch() + days * 86_400;
        self.0.execute(
            "INSERT INTO margin_snoozes(item_id,action,until_epoch,hpp_rupiah,sell_price_rupiah)
             VALUES(?1,'snooze',?2,?3,?4)
             ON CONFLICT(item_id) DO UPDATE SET action='snooze',until_epoch=?2,
               hpp_rupiah=?3,sell_price_rupiah=?4,created_at=datetime('now')",
            params![item_id, until, hpp, item.sell_price_rupiah])?;
        Ok(())
    }
    /// Abaikan saran margin item ini sampai HPP/harganya berubah.
    pub fn dismiss_margin(&self, item_id: i64) -> Result<()> {
        let item = self.list_items(true)?.into_iter().find(|i| i.id == item_id)
            .ok_or_else(|| Error::Invalid("item tidak ditemukan".into()))?;
        let (hpp, _) = self.item_hpp(&item)?;
        self.0.execute(
            "INSERT INTO margin_snoozes(item_id,action,until_epoch,hpp_rupiah,sell_price_rupiah)
             VALUES(?1,'dismiss',NULL,?2,?3)
             ON CONFLICT(item_id) DO UPDATE SET action='dismiss',until_epoch=NULL,
               hpp_rupiah=?2,sell_price_rupiah=?3,created_at=datetime('now')",
            params![item_id, hpp, item.sell_price_rupiah])?;
        Ok(())
    }
    pub fn clear_margin_snooze(&self, item_id: i64) -> Result<()> {
        self.0.execute("DELETE FROM margin_snoozes WHERE item_id=?1", [item_id])?;
        Ok(())
    }
}

/* ================================================================== */
/* S11i — Daftar belanja otomatis + rencana produksi                   */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ProductionPlanInput {
    pub menu_item_id: i64, pub qty_milli: i64,
    #[serde(default)] pub planned_date: Option<String>,
    #[serde(default)] pub note: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ProductionPlanLine {
    pub id: i64, pub menu_item_id: i64, pub menu_name: String,
    pub unit: String, pub qty_milli: i64,
    pub planned_date: Option<String>, pub note: Option<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ShoppingSuggestion {
    pub item_id: i64, pub item_name: String, pub kind: String,
    pub unit: String, pub stock_milli: i64, pub min_stock_milli: i64,
    /// Kebutuhan bahan dari rencana produksi (mili-satuan).
    pub plan_need_milli: i64,
    /// Target stok setelah belanja (2x stok minimum, atau kebutuhan
    /// rencana bila lebih besar).
    pub target_stock_milli: i64,
    pub suggested_qty_milli: i64,
    /// Estimasi biaya saran qty pada harga beli terakhir/rata-rata.
    pub est_cost_rupiah: i64,
    pub est_price_rupiah: i64,
    /// "habis" | "rencana_produksi" | "stok_menipis"
    pub reason: String,
    pub checked: bool,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ShoppingSuggestions {
    pub lines: Vec<ShoppingSuggestion>,
    pub total_est_cost_rupiah: i64,
    pub plan: Vec<ProductionPlanLine>,
}

impl Db {
    /// Ganti rencana produksi tersimpan (kosong = hapus rencana).
    pub fn set_production_plan(&self, lines: &[ProductionPlanInput])
        -> Result<Vec<ProductionPlanLine>> {
        for l in lines {
            if l.qty_milli <= 0 {
                return invalid("qty rencana produksi harus lebih dari nol");
            }
            let (_, kind, ..) = self.item_row(l.menu_item_id)?
                .ok_or_else(|| Error::Invalid(
                    "menu rencana produksi tidak ditemukan".into()))?;
            if !matches!(kind.as_str(), "menu" | "produk") {
                return invalid("rencana produksi hanya untuk menu/produk jadi");
            }
            if self.get_recipe(l.menu_item_id)?.is_none() {
                return invalid(
                    "menu rencana produksi belum punya resep; buat resep dulu agar kebutuhan bahan bisa dihitung");
            }
            if let Some(d) = &l.planned_date { validate_date(d)?; }
        }
        self.atomic(|d| {
            d.0.execute("DELETE FROM production_plan_lines", [])?;
            for l in lines {
                d.0.execute(
                    "INSERT INTO production_plan_lines(menu_item_id,qty_milli,planned_date,note)
                     VALUES(?1,?2,?3,?4)",
                    params![l.menu_item_id, l.qty_milli, l.planned_date, l.note])?;
            }
            Ok(())
        })?;
        self.get_production_plan()
    }
    pub fn get_production_plan(&self) -> Result<Vec<ProductionPlanLine>> {
        let mut stmt = self.0.prepare(
            "SELECT p.id,p.menu_item_id,i.name,i.unit,p.qty_milli,
                    p.planned_date,p.note
             FROM production_plan_lines p JOIN items i ON i.id=p.menu_item_id
             ORDER BY p.id")?;
        let rows = stmt.query_map([], |r| Ok(ProductionPlanLine {
            id: r.get(0)?, menu_item_id: r.get(1)?, menu_name: r.get(2)?,
            unit: r.get(3)?, qty_milli: r.get(4)?, planned_date: r.get(5)?,
            note: r.get(6)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        Ok(rows)
    }

    /// Daftar belanja otomatis: item bahan/kemasan/produk yang habis
    /// (pernah dipakai), di/bawah stok minimum, atau kurang untuk
    /// rencana produksi. Menu jadi tidak masuk (diproduksi, bukan
    /// dibeli). `plan` eksplisit mengesampingkan rencana tersimpan
    /// tanpa menyimpannya; None = pakai rencana tersimpan.
    pub fn shopping_suggestions(&self, plan: Option<&[ProductionPlanInput]>)
        -> Result<ShoppingSuggestions> {
        let plan_inputs: Vec<ProductionPlanInput> = match plan {
            Some(p) => p.to_vec(),
            None => self.get_production_plan()?.iter().map(|l|
                ProductionPlanInput {
                    menu_item_id: l.menu_item_id, qty_milli: l.qty_milli,
                    planned_date: l.planned_date.clone(), note: l.note.clone(),
                }).collect(),
        };
        // Kebutuhan bahan rencana: resep per yield, dibulatkan ke atas
        // agar saran tidak kurang dari kebutuhan.
        let mut need: HashMap<i64, i64> = HashMap::new();
        for p in &plan_inputs {
            if p.qty_milli <= 0 {
                return invalid("qty rencana produksi harus lebih dari nol");
            }
            let recipe = self.get_recipe(p.menu_item_id)?
                .ok_or_else(|| Error::Invalid(
                    "menu rencana produksi belum punya resep".into()))?;
            for line in &recipe.lines {
                let num = line.qty_milli.checked_mul(p.qty_milli)
                    .ok_or_else(|| Error::Invalid(
                        "rencana produksi terlalu besar".into()))?;
                let qty = (num + recipe.yield_milli - 1) / recipe.yield_milli;
                *need.entry(line.item_id).or_default() += qty;
            }
        }
        let checked: HashMap<i64, bool> = {
            let mut stmt = self.0.prepare(
                "SELECT item_id,checked FROM shopping_checks")?;
            let rows = stmt.query_map([], |r| Ok((
                r.get::<_, i64>(0)?, r.get::<_, i64>(1)? != 0)))?
                .collect::<std::result::Result<HashMap<_, _>, _>>()?;
            rows
        };
        let mut lines: Vec<ShoppingSuggestion> = Vec::new();
        for item in self.list_items(false)? {
            if item.kind == "menu" { continue; }
            let plan_need = need.get(&item.id).copied().unwrap_or(0);
            let plan_shortage = (plan_need - item.stock_milli).max(0);
            let low = item.min_stock_milli > 0
                && item.stock_milli <= item.min_stock_milli;
            let habis = item.stock_milli <= 0 && item.usage_count > 0;
            if !low && !habis && plan_shortage <= 0 { continue; }
            let replenish_target = if item.min_stock_milli > 0 {
                item.min_stock_milli * 2
            } else { item.stock_milli };
            let target = replenish_target.max(plan_need);
            let mut suggested = (target - item.stock_milli).max(plan_shortage);
            if suggested <= 0 && habis { suggested = 1_000; }
            if suggested <= 0 { continue; }
            let est_price = if item.last_buy_price_rupiah > 0 {
                item.last_buy_price_rupiah
            } else { item.avg_cost_rupiah };
            lines.push(ShoppingSuggestion {
                item_id: item.id, item_name: item.name.clone(),
                kind: item.kind.clone(), unit: item.unit.clone(),
                stock_milli: item.stock_milli,
                min_stock_milli: item.min_stock_milli,
                plan_need_milli: plan_need,
                target_stock_milli: target,
                suggested_qty_milli: suggested,
                est_cost_rupiah: suggested * est_price / 1000,
                est_price_rupiah: est_price,
                reason: if habis { "habis" }
                    else if plan_shortage > 0 { "rencana_produksi" }
                    else { "stok_menipis" }.into(),
                checked: checked.get(&item.id).copied().unwrap_or(false),
            });
        }
        lines.sort_by(|a, b| {
            let rank = |r: &str| match r {
                "habis" => 0, "rencana_produksi" => 1, _ => 2,
            };
            rank(&a.reason).cmp(&rank(&b.reason))
                .then(a.item_name.cmp(&b.item_name))
        });
        Ok(ShoppingSuggestions {
            total_est_cost_rupiah: lines.iter()
                .map(|l| l.est_cost_rupiah).sum(),
            lines,
            plan: self.get_production_plan()?,
        })
    }

    pub fn set_shopping_checked(&self, item_id: i64, checked: bool)
        -> Result<()> {
        if !self.item_exists(item_id)? { return invalid("item tidak ditemukan"); }
        self.0.execute(
            "INSERT INTO shopping_checks(item_id,checked,updated_at)
             VALUES(?1,?2,datetime('now'))
             ON CONFLICT(item_id) DO UPDATE SET checked=?2,
               updated_at=datetime('now')",
            params![item_id, checked as i64])?;
        Ok(())
    }
    pub fn clear_shopping_checks(&self) -> Result<()> {
        self.0.execute("DELETE FROM shopping_checks", [])?;
        Ok(())
    }

    /// Teks daftar belanja siap dibagikan (WA/teks) oleh pengguna.
    pub fn shopping_list_text(&self, plan: Option<&[ProductionPlanInput]>)
        -> Result<TextFile> {
        let s = self.shopping_suggestions(plan)?;
        let store = self.get_profile()?.store_name;
        let mut out = format!("Daftar Belanja{}\n",
            if store.is_empty() { String::new() } else { format!(" {store}") });
        if s.lines.is_empty() {
            out.push_str("Tidak ada yang perlu dibeli. Stok aman.\n");
        }
        for l in &s.lines {
            out.push_str(&format!("{} {} — {} {} (stok {}){}\n",
                if l.checked { "[x]" } else { "[ ]" },
                l.item_name,
                super::fmt_qty(l.suggested_qty_milli), l.unit,
                super::fmt_qty(l.stock_milli),
                if l.est_cost_rupiah > 0 {
                    format!(", perkiraan Rp{}", l.est_cost_rupiah)
                } else { String::new() }));
        }
        if s.total_est_cost_rupiah > 0 {
            out.push_str(&format!(
                "Total perkiraan: Rp{}\n", s.total_est_cost_rupiah));
        }
        Ok(TextFile { filename: "daftar-belanja.txt".into(), content: out })
    }
}

/* ================================================================== */
/* S11j — Notifikasi lokal                                             */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AppNotification {
    pub id: i64, pub kind: String, pub title: String,
    pub body: Option<String>, pub read: bool, pub created_at: String,
    /// Layar tujuan ketuk: "stok" | "backup" | "harga" | "beranda".
    pub target_screen: Option<String>, pub target_id: Option<i64>,
    pub severity: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct NotificationList {
    pub notifications: Vec<AppNotification>,
    pub unread_count: i64,
}

impl Db {
    fn upsert_notification(&self, kind: &str, dedupe: &str, title: &str,
                           body: &str, target_screen: &str,
                           target_id: Option<i64>, severity: &str)
        -> Result<()> {
        // Sudah ada (terbaca atau belum): perbarui isi tanpa membuat
        // dobel dan tanpa menghidupkan lagi yang sudah dibaca.
        self.0.execute(
            "INSERT INTO notifications(kind,title,body,target_screen,target_id,severity,dedupe_key)
             VALUES(?1,?2,?3,?4,?5,?6,?7)
             ON CONFLICT(dedupe_key) WHERE dedupe_key IS NOT NULL
               DO UPDATE SET title=?2, body=?3,
               target_screen=?4, target_id=?5, severity=?6",
            params![kind, title, body, target_screen, target_id, severity,
                    dedupe])?;
        Ok(())
    }

    /// Hasilkan notifikasi dari kondisi saat ini: stok menipis/habis,
    /// backup lama, margin rugi/tipis, ringkasan penjualan hari ini.
    /// Dedupe per kondisi; kondisi yang sudah pulih dibersihkan agar
    /// bisa muncul lagi bila kambuh. Aman dipanggil berulang (mis.
    /// setiap Beranda dibuka).
    pub fn generate_notifications(&self) -> Result<NotificationList> {
        let mut active_keys: HashSet<String> = HashSet::new();
        // Stok menipis/habis (bahan/kemasan/produk; menu diproduksi).
        for item in self.list_items(false)? {
            if item.kind == "menu" { continue; }
            let low = item.min_stock_milli > 0
                && item.stock_milli <= item.min_stock_milli;
            let habis = item.stock_milli <= 0 && item.usage_count > 0;
            if !low && !habis { continue; }
            let key = format!("stok_menipis:{}", item.id);
            active_keys.insert(key.clone());
            self.upsert_notification("stok_menipis", &key,
                &format!("Stok {} {}", item.name,
                    if habis { "habis" } else { "menipis" }),
                &format!("Tersisa {} {} (minimum {} {}). Masuk daftar belanja.",
                    super::fmt_qty(item.stock_milli), item.unit,
                    super::fmt_qty(item.min_stock_milli), item.unit),
                "stok", Some(item.id),
                if habis { "penting" } else { "peringatan" })?;
        }
        // Backup lama.
        let backup = self.backup_status()?;
        if backup.due {
            let key = "backup_lama".to_string();
            active_keys.insert(key.clone());
            self.upsert_notification("backup_lama", &key,
                "Backup data sudah lama",
                &match &backup.last_backup_at {
                    Some(at) => format!(
                        "Backup terakhir {at}. Buat backup terenkripsi baru agar data aman."),
                    None => "Belum pernah backup. Buat backup terenkripsi agar data aman bila HP hilang/rusak.".into(),
                },
                "backup", None, "peringatan")?;
        }
        // Margin rugi/tipis yang butuh perhatian.
        for s in self.price_suggestions()? {
            if !s.action_needed { continue; }
            let key = format!("margin:{}", s.item_id);
            active_keys.insert(key.clone());
            self.upsert_notification("margin", &key,
                &format!("Margin {} {}", s.item_name,
                    if s.status == "rugi" { "rugi" } else { "tipis" }),
                &format!("Harga Rp{} vs HPP Rp{}. Saran harga Rp{}.",
                    s.sell_price_rupiah, s.hpp_rupiah,
                    s.suggested_price_rupiah.unwrap_or(0)),
                "harga", Some(s.item_id),
                if s.status == "rugi" { "penting" } else { "peringatan" })?;
        }
        // Ringkasan hari ini (satu per hari).
        let today: String = self.0.query_row(
            "SELECT date('now','localtime')", [], |r| r.get(0))?;
        let dash = self.dashboard()?;
        if dash.penjualan_hari_ini_rupiah > 0 {
            let key = format!("ringkasan:{today}");
            active_keys.insert(key.clone());
            self.upsert_notification("ringkasan", &key,
                "Ringkasan hari ini",
                &format!("Penjualan hari ini Rp{}. Saldo kas Rp{}.",
                    dash.penjualan_hari_ini_rupiah, dash.saldo_rupiah),
                "beranda", None, "info")?;
        }
        // Bersihkan notifikasi kondisi yang sudah pulih (kecuali
        // ringkasan hari-hari lalu yang memang riwayat).
        let mut stmt = self.0.prepare(
            "SELECT dedupe_key FROM notifications
             WHERE dedupe_key IS NOT NULL AND kind <> 'ringkasan'")?;
        let keys: Vec<String> = stmt.query_map([], |r| r.get(0))?
            .collect::<std::result::Result<_, _>>()?;
        drop(stmt);
        for key in keys {
            if !active_keys.contains(&key) {
                self.0.execute(
                    "DELETE FROM notifications WHERE dedupe_key=?1", [&key])?;
            }
        }
        self.list_notifications(100)
    }

    pub fn list_notifications(&self, limit: i64) -> Result<NotificationList> {
        let mut stmt = self.0.prepare(
            "SELECT id,kind,title,body,read,created_at,target_screen,
                    target_id,severity
             FROM notifications ORDER BY read ASC, id DESC LIMIT ?1")?;
        let notifications = stmt.query_map([limit.clamp(1, 500)], |r|
            Ok(AppNotification {
                id: r.get(0)?, kind: r.get(1)?, title: r.get(2)?,
                body: r.get(3)?, read: r.get::<_, i64>(4)? != 0,
                created_at: r.get(5)?, target_screen: r.get(6)?,
                target_id: r.get(7)?, severity: r.get(8)?,
            }))?.collect::<std::result::Result<Vec<_>, _>>()?;
        drop(stmt);
        Ok(NotificationList {
            unread_count: self.notification_unread_count()?,
            notifications,
        })
    }
    pub fn notification_unread_count(&self) -> Result<i64> {
        Ok(self.0.query_row(
            "SELECT COUNT(*) FROM notifications WHERE read=0", [],
            |r| r.get(0))?)
    }
    pub fn mark_notification_read(&self, id: i64) -> Result<i64> {
        let n = self.0.execute(
            "UPDATE notifications SET read=1 WHERE id=?1", [id])?;
        if n == 0 { return invalid("notifikasi tidak ditemukan"); }
        self.notification_unread_count()
    }
    pub fn mark_all_notifications_read(&self) -> Result<i64> {
        self.0.execute("UPDATE notifications SET read=1 WHERE read=0", [])?;
        self.notification_unread_count()
    }
}

/* ================================================================== */
/* S11k+l — Penyimpanan + diagnostik tanpa data usaha                  */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StorageStats {
    pub database_bytes: i64,
    pub photo: PhotoStorageStats,
    pub backup_count: i64, pub backup_bytes: i64,
    pub item_count: i64, pub transaction_count: i64,
    pub logo_bytes: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DiagnosticLog {
    pub id: i64, pub level: String, pub source: String, pub code: String,
    pub message: String, pub created_at: String,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DiagnosticsInfo {
    pub app_version: String, pub schema_version: i64,
    pub storage: StorageStats,
    pub log_count: i64,
    pub generated_at: String,
}

/// Klasifikasikan pesan error jadi (kode, pesan generik). Teks mentah
/// TIDAK disimpan: bisa memuat nama item/pelanggan/nominal (data usaha).
pub fn classify_diagnostic_error(message: &str) -> (String, String) {
    let m = message.to_lowercase();
    let (code, generic) = if m.starts_with("database:") {
        ("database", "Kesalahan database lokal")
    } else if m.contains("stok") && m.contains("tidak cukup") {
        ("stok_tidak_cukup", "Stok tidak cukup untuk transaksi")
    } else if m.contains("struk_dobel") {
        ("struk_dobel", "Peringatan struk dobel ditampilkan")
    } else if m.contains("tidak ditemukan") {
        ("tidak_ditemukan", "Data yang dirujuk tidak ditemukan")
    } else if m.contains("sudah") {
        ("sudah_diproses", "Transaksi/data sudah diproses sebelumnya")
    } else if m.contains("melebihi") || m.contains("melewati batas") {
        ("melebihi_batas", "Nominal/qty melebihi batas yang diizinkan")
    } else if m.contains("wajib") {
        ("wajib_diisi", "Kolom wajib belum diisi")
    } else if m.contains("pin") || m.contains("kode pemulihan") {
        ("auth", "Kesalahan PIN/kode pemulihan")
    } else if m.contains("backup") {
        ("backup", "Kesalahan backup/restore")
    } else if m.contains("tidak valid") || m.contains("tidak boleh")
        || m.contains("tidak dikenal") || m.contains("harus") {
        ("tidak_valid", "Input tidak valid")
    } else {
        ("lainnya", "Kesalahan lain pada aplikasi")
    };
    (code.into(), generic.into())
}

impl Db {
    pub fn storage_stats(&self) -> Result<StorageStats> {
        let page_count: i64 = self.0.query_row(
            "PRAGMA page_count", [], |r| r.get(0))?;
        let page_size: i64 = self.0.query_row(
            "PRAGMA page_size", [], |r| r.get(0))?;
        let count = |table: &str| -> Result<i64> {
            Ok(self.0.query_row(
                &format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))?)
        };
        let backup_bytes: i64 = self.0.query_row(
            "SELECT COALESCE(SUM(size_bytes),0) FROM backups", [],
            |r| r.get(0))?;
        let logo_bytes: i64 = self.0.query_row(
            "SELECT COALESCE(SUM(length(gray)),0) FROM store_logo", [],
            |r| r.get(0))?;
        Ok(StorageStats {
            database_bytes: page_count * page_size,
            photo: self.photo_storage_stats()?,
            backup_count: count("backups")?, backup_bytes,
            item_count: count("items")?,
            transaction_count: count("transactions")?,
            logo_bytes,
        })
    }

    /// Catat error command ke log lokal tanpa data usaha (hanya kode
    /// klasifikasi + pesan generik). Source = nama command/layar.
    pub fn log_diagnostic(&self, source: &str, message: &str)
        -> Result<DiagnosticLog> {
        let (code, generic) = classify_diagnostic_error(message);
        self.record_diagnostic_classified(source, &code, &generic)
    }
    pub fn record_diagnostic_classified(&self, source: &str, code: &str,
                                        message: &str)
        -> Result<DiagnosticLog> {
        let source: String = source.chars()
            .filter(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))
            .take(64).collect();
        let source = if source.is_empty() { "app".into() } else { source };
        self.0.execute(
            "INSERT INTO diagnostic_logs(level,source,code,message)
             VALUES('error',?1,?2,?3)",
            params![source, code, message])?;
        let id = self.0.last_insert_rowid();
        // Jaga log tetap ramping: simpan 500 terakhir.
        self.0.execute(
            "DELETE FROM diagnostic_logs WHERE id NOT IN
               (SELECT id FROM diagnostic_logs ORDER BY id DESC LIMIT 500)",
            [])?;
        Ok(DiagnosticLog {
            id, level: "error".into(), source, code: code.into(),
            message: message.into(),
            created_at: self.0.query_row(
                "SELECT created_at FROM diagnostic_logs WHERE id=?1", [id],
                |r| r.get(0)).unwrap_or_default(),
        })
    }
    pub fn list_diagnostic_logs(&self, limit: i64)
        -> Result<Vec<DiagnosticLog>> {
        let mut stmt = self.0.prepare(
            "SELECT id,level,source,code,message,created_at
             FROM diagnostic_logs ORDER BY id DESC LIMIT ?1")?;
        let rows = stmt.query_map([limit.clamp(1, 500)], |r| Ok(DiagnosticLog {
            id: r.get(0)?, level: r.get(1)?, source: r.get(2)?,
            code: r.get(3)?, message: r.get(4)?, created_at: r.get(5)?,
        }))?.collect::<std::result::Result<_, _>>()?;
        Ok(rows)
    }
    pub fn clear_diagnostic_logs(&self) -> Result<()> {
        self.0.execute("DELETE FROM diagnostic_logs", [])?;
        Ok(())
    }

    pub fn diagnostics_info(&self) -> Result<DiagnosticsInfo> {
        Ok(DiagnosticsInfo {
            app_version: env!("CARGO_PKG_VERSION").into(),
            schema_version: super::MIGRATIONS_LEN as i64,
            storage: self.storage_stats()?,
            log_count: self.0.query_row(
                "SELECT COUNT(*) FROM diagnostic_logs", [], |r| r.get(0))?,
            generated_at: self.0.query_row(
                "SELECT datetime('now','localtime')", [], |r| r.get(0))?,
        })
    }

    /// Ekspor log diagnostik teks untuk dibagikan pengguna ke dukungan.
    /// Isi: versi, skema, ukuran penyimpanan (angka agregat), log kode
    /// error. Tanpa nama usaha/item/pelanggan/nominal transaksi.
    pub fn export_diagnostic_log(&self) -> Result<TextFile> {
        let info = self.diagnostics_info()?;
        let mut out = format!(
            "Diagnostik UsahaKu\nVersi aplikasi: {}\nVersi skema database: {}\nDibuat: {}\nUkuran database: {} byte\nFoto struk: {} file, {} byte\nBackup tercatat: {} ({} byte)\nItem: {}, transaksi: {}\n\nLog error lokal (tanpa data usaha):\n",
            info.app_version, info.schema_version, info.generated_at,
            info.storage.database_bytes,
            info.storage.photo.photo_count, info.storage.photo.total_bytes,
            info.storage.backup_count, info.storage.backup_bytes,
            info.storage.item_count, info.storage.transaction_count);
        let logs = self.list_diagnostic_logs(500)?;
        if logs.is_empty() {
            out.push_str("(belum ada error tercatat)\n");
        }
        for log in logs.iter().rev() {
            out.push_str(&format!("{} [{}] {} {}: {}\n",
                log.created_at, log.level, log.source, log.code, log.message));
        }
        Ok(TextFile {
            filename: "diagnostik-usahaku.txt".into(), content: out,
        })
    }
}

/* ================================================================== */
/* S11 — Batas bon mode + pengingat WhatsApp                            */
/* ================================================================== */

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BonReminder {
    pub customer_id: i64, pub customer_name: String,
    pub whatsapp: Option<String>,
    pub total_remaining_rupiah: i64, pub open_count: i64,
    pub oldest_due_date: Option<String>,
    /// Pesan siap kirim manual dari WhatsApp pengguna sendiri;
    /// aplikasi tidak mengirim diam-diam.
    pub text: String,
    /// Tautan wa.me bila nomor tersedia (dibuka pengguna).
    pub wa_url: Option<String>,
}

impl Db {
    /// "blokir" (default): bon melewati batas ditolak kecuali alasan
    /// override. "peringatan": boleh lewat, tercatat di audit log.
    pub fn bon_limit_mode(&self) -> Result<String> {
        Ok(self.get_setting("bon_limit_mode")?
            .filter(|v| v == "peringatan")
            .unwrap_or_else(|| "blokir".into()))
    }
    pub fn set_bon_limit_mode(&self, mode: &str) -> Result<()> {
        if !matches!(mode, "blokir" | "peringatan") {
            return invalid("mode batas bon harus 'blokir' atau 'peringatan'");
        }
        self.set_setting("bon_limit_mode", mode)
    }

    pub fn bon_reminder(&self, customer_id: i64) -> Result<BonReminder> {
        let customer = self.list_customers()?.into_iter()
            .find(|c| c.id == customer_id)
            .ok_or_else(|| Error::Invalid("pelanggan tidak ditemukan".into()))?;
        if customer.outstanding_rupiah <= 0 {
            return invalid("pelanggan ini tidak punya bon berjalan");
        }
        let store = self.get_profile()?.store_name;
        let due = customer.nearest_due_date.as_deref()
            .map(|d| format!(" Jatuh tempo terdekat: {d}."))
            .unwrap_or_default();
        let text = format!(
            "Halo {}, ini pengingat dari {}: sisa bon Anda Rp{} ({} catatan).{} Terima kasih.",
            customer.name,
            if store.is_empty() { "toko kami".into() } else { store },
            customer.outstanding_rupiah, customer.open_count, due);
        let wa_url = customer.whatsapp.as_deref().and_then(|raw| {
            let digits: String = raw.chars().filter(|c| c.is_ascii_digit())
                .collect();
            let intl = if let Some(rest) = digits.strip_prefix('0') {
                format!("62{rest}")
            } else { digits };
            if intl.len() < 10 { None } else {
                // Encode minimal untuk query text.
                let encoded: String = text.chars().map(|c| match c {
                    'A'..='Z' | 'a'..='z' | '0'..='9' | '-' | '_' | '.' | '~' =>
                        c.to_string(),
                    ' ' => "%20".into(),
                    _ => c.to_string().bytes()
                        .map(|b| format!("%{b:02X}")).collect(),
                }).collect();
                Some(format!("https://wa.me/{intl}?text={encoded}"))
            }
        });
        Ok(BonReminder {
            customer_id, customer_name: customer.name,
            whatsapp: customer.whatsapp,
            total_remaining_rupiah: customer.outstanding_rupiah,
            open_count: customer.open_count,
            oldest_due_date: customer.nearest_due_date,
            text, wa_url,
        })
    }
}

/* ================================================================== */
/* Test S10+S11                                                        */
/* ================================================================== */

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CheckoutLine, CreateDpInput, Payment, ReturLineInput, SaleInput};

    fn db() -> Db { Db::open_in_memory().unwrap() }
    fn jpeg_b64(tag: u8) -> String {
        let mut bytes = vec![0xFF, 0xD8, 0xFF, 0xE0];
        bytes.extend(std::iter::repeat(tag).take(64));
        B64.encode(bytes)
    }
    fn rline(item_id: i64, qty_milli: i64, total: i64) -> ReceiptLineInput {
        ReceiptLineInput { item_id, qty_milli, total_cost_rupiah: total, alias: None }
    }

    #[test]
    fn s10_sha256_and_normalize() {
        assert_eq!(sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(normalize_name("  BRAS  5KG. "), "bras 5kg");
        assert_eq!(normalize_name("Telor-Ayam"), "telor ayam");
    }

    #[test]
    fn s10_alias_remembered_per_supplier_and_suggest() {
        let d = db();
        let beras = d.create_item_full("Beras", "bahan", "kg", 0, 0, 0, 0).unwrap();
        let gula = d.create_item_full("Gula Pasir", "bahan", "kg", 0, 0, 0, 0).unwrap();
        d.link_item_alias(beras, "BRAS", Some("Toko A")).unwrap();
        d.link_item_alias(gula, "BRAS", Some("Toko B")).unwrap();
        // Alias sama, arti beda per supplier.
        let m = d.match_item_by_name("bras.", Some("toko a")).unwrap().unwrap();
        assert_eq!(m.item.id, beras);
        assert_eq!(m.matched_by, "alias_supplier");
        assert_eq!(d.match_item_by_name("BRAS", Some("Toko B")).unwrap()
            .unwrap().item.id, gula);
        // Nama item persis ternormalisasi.
        assert_eq!(d.match_item_by_name("gula  pasir", None).unwrap()
            .unwrap().matched_by, "nama");
        // Tak dikenal -> None; saran mirip tetap ada.
        assert!(d.match_item_by_name("minyak", None).unwrap().is_none());
        let s = d.suggest_item_matches("gula", None, 5).unwrap();
        assert_eq!(s[0].item.id, gula);
        // Alias membajak nama item lain ditolak; relink memindahkan.
        assert!(d.link_item_alias(beras, "Gula Pasir", None).is_err());
        d.link_item_alias(gula, "BRAS", Some("Toko A")).unwrap();
        assert_eq!(d.match_item_by_name("BRAS", Some("Toko A")).unwrap()
            .unwrap().item.id, gula);
        assert_eq!(d.list_item_aliases(Some(gula)).unwrap().len(), 2);
    }

    #[test]
    fn s10_barcode_link_conflict_no_ghost() {
        let d = db();
        let a = d.create_item_full("Mie Instan", "produk", "pcs", 3_500, 0, 10_000, 25_000).unwrap();
        let b = d.create_item_full("Kopi Sachet", "produk", "pcs", 2_000, 0, 10_000, 10_000).unwrap();
        assert!(d.find_item_by_barcode("8991234567890").unwrap().is_none(),
            "barcode tak dikenal tidak membuat item hantu");
        assert_eq!(d.list_items(true).unwrap().len(), 2);
        d.link_barcode(a, "8991234567890").unwrap();
        assert_eq!(d.find_item_by_barcode("8991234567890").unwrap().unwrap().id, a);
        assert!(d.link_barcode(b, "8991234567890").is_err(), "barcode milik item lain");
        assert!(d.link_barcode(a, "x!").is_err());
        d.unlink_barcode(a).unwrap();
        assert!(d.find_item_by_barcode("8991234567890").unwrap().is_none());
    }

    #[test]
    fn s10_photo_embedded_stats_cleanup() {
        let d = db();
        let photo = d.save_receipt_photo(&jpeg_b64(1), None, Some("Toko A"),
            Some("2020-01-01"), Some(50_000)).unwrap();
        assert_eq!(photo.mime_type.as_deref(), Some("image/jpeg"));
        assert!(photo.size_bytes > 0);
        // Foto sama tidak digandakan.
        let again = d.save_receipt_photo(&jpeg_b64(1), None, None, None, None).unwrap();
        assert_eq!(again.id, photo.id);
        let got = d.get_receipt_photo(photo.id).unwrap();
        assert_eq!(got.base64.as_deref(), Some(jpeg_b64(1).as_str()));
        assert!(d.save_receipt_photo("bukan-base64!!", None, None, None, None).is_err());
        assert!(d.save_receipt_photo(&B64.encode(b"halo dunia"), None, None, None, None)
            .is_err(), "bukan gambar ditolak");
        // Dimensi PNG dibaca dari header IHDR.
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        png.extend_from_slice(&[0, 0, 0, 13]);
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&800u32.to_be_bytes());
        png.extend_from_slice(&600u32.to_be_bytes());
        png.extend_from_slice(&[8, 2, 0, 0, 0]);
        let png_photo = d.save_receipt_photo(&B64.encode(&png), None, None,
            None, None).unwrap();
        assert_eq!(png_photo.width, Some(800));
        assert_eq!(png_photo.height, Some(600));
        d.delete_receipt_photo(png_photo.id).unwrap();
        let stats = d.photo_storage_stats().unwrap();
        assert_eq!(stats.photo_count, 1);
        assert_eq!(stats.total_bytes, photo.size_bytes);
        // Bersih foto lama: tanggal struk 2020 < 365 hari lalu.
        let cleaned = d.cleanup_old_photos(365).unwrap();
        assert_eq!(cleaned.deleted_count, 1);
        assert_eq!(cleaned.freed_bytes, photo.size_bytes);
        assert_eq!(d.photo_storage_stats().unwrap().photo_count, 0);
    }

    #[test]
    fn s10_receipt_purchase_atomic_gas_alias_photo_hutang() {
        let d = db();
        d.modal(1_000_000, None).unwrap();
        let beras = d.create_item_full("Beras", "bahan", "kg", 0, 0, 10_000, 100_000).unwrap();
        let mut line = rline(beras, 10_000, 140_000);
        line.alias = Some("BRAS".into());
        let input = ReceiptPurchaseInput {
            lines: vec![line],
            operational_lines: vec![OperationalLineInput {
                category_name: "Gas".into(), amount_rupiah: 20_000, note: None,
            }],
            supplier_name: Some("Toko A".into()),
            receipt_date: Some("2026-12-10".into()),
            photo_base64: Some(jpeg_b64(2)),
            idempotency_key: Some("struk-1".into()),
            ..Default::default()
        };
        let r = d.save_receipt_purchase(&input).unwrap();
        assert_eq!(r.total_rupiah, 140_000);
        assert_eq!(r.operational_total_rupiah, 20_000);
        assert_eq!(d.stock_milli(beras).unwrap(), 20_000);
        let item = d.list_items(true).unwrap().into_iter()
            .find(|i| i.id == beras).unwrap();
        assert_eq!(item.avg_cost_rupiah, 12_000, "moving average (10x10rb+140rb)/20");
        assert_eq!(d.saldo().unwrap(), 1_000_000 - 140_000 - 20_000);
        assert_eq!(d.laba_bersih().unwrap(), -20_000, "gas = biaya operasional");
        assert_eq!(d.match_item_by_name("BRAS", Some("Toko A")).unwrap()
            .unwrap().item.id, beras, "alias diingat dari struk");
        let photo = d.get_transaction_photo(r.transaction_id).unwrap().unwrap();
        assert_eq!(photo.base64.as_deref(), Some(jpeg_b64(2).as_str()));
        // Idempotency: simpan ulang kunci sama tidak menggandakan stok.
        let replay = d.save_receipt_purchase(&input).unwrap();
        assert_eq!(replay.transaction_id, r.transaction_id);
        assert_eq!(d.stock_milli(beras).unwrap(), 20_000);
        // Hutang: stok masuk, saldo hanya berkurang gas tunai.
        let saldo = d.saldo().unwrap();
        let hutang = d.save_receipt_purchase(&ReceiptPurchaseInput {
            lines: vec![rline(beras, 5_000, 70_000)],
            operational_lines: vec![OperationalLineInput {
                category_name: "Listrik".into(), amount_rupiah: 50_000, note: None,
            }],
            pay_later: true, supplier_name: Some("Toko B".into()),
            receipt_date: Some("2026-12-11".into()),
            ..Default::default()
        }).unwrap();
        assert_eq!(d.dashboard().unwrap().hutang_rupiah, 70_000);
        assert_eq!(d.saldo().unwrap(), saldo - 50_000);
        assert_eq!(hutang.operational_transaction_ids.len(), 1);
        // Atomik: item nonaktif menggagalkan seluruh struk incl. biaya.
        d.set_item_active(beras, false).unwrap();
        let biaya_before = d.list_transactions(Some("biaya")).unwrap().len();
        assert!(d.save_receipt_purchase(&ReceiptPurchaseInput {
            lines: vec![rline(beras, 1_000, 14_000)],
            operational_lines: vec![OperationalLineInput {
                category_name: "Gas".into(), amount_rupiah: 20_000, note: None,
            }],
            receipt_date: Some("2026-12-12".into()),
            ..Default::default()
        }).is_err());
        assert_eq!(d.list_transactions(Some("biaya")).unwrap().len(), biaya_before,
            "biaya tidak ikut tersimpan saat belanja gagal");
        // Struk listrik saja: biaya Kas + foto, tanpa belanja stok.
        let listrik = d.save_receipt_purchase(&ReceiptPurchaseInput {
            operational_lines: vec![OperationalLineInput {
                category_name: "Listrik".into(), amount_rupiah: 100_000, note: None,
            }],
            receipt_date: Some("2026-12-12".into()),
            photo_base64: Some(jpeg_b64(3)),
            ..Default::default()
        }).unwrap();
        assert_eq!(listrik.total_rupiah, 100_000);
        assert!(listrik.photo_id.is_some());
    }

    #[test]
    fn s10_duplicate_conservative_and_force_recorded() {
        let d = db();
        d.modal(1_000_000, None).unwrap();
        let beras = d.create_item_full("Beras", "bahan", "kg", 0, 0, 0, 0).unwrap();
        let gula = d.create_item_full("Gula", "bahan", "kg", 0, 0, 0, 0).unwrap();
        let input = ReceiptPurchaseInput {
            lines: vec![rline(beras, 10_000, 140_000)],
            supplier_name: Some("Toko A".into()),
            receipt_date: Some("2026-12-10".into()),
            photo_base64: Some(jpeg_b64(4)),
            ..Default::default()
        };
        let first = d.save_receipt_purchase(&input).unwrap();
        // Struk sama persis: tersangka.
        let check = d.check_receipt_duplicate(&DuplicateCheckInput {
            photo_base64: Some(jpeg_b64(4)),
            supplier_name: Some("Toko A".into()),
            receipt_date: Some("2026-12-10".into()),
            total_rupiah: 140_000, lines: input.lines.clone(),
            operational_total_rupiah: 0,
        }).unwrap();
        assert!(check.is_suspect);
        assert_eq!(check.matches[0].transaction_id, first.transaction_id);
        // Total+supplier+tanggal sama tapi isi beda: TIDAK palsu.
        let diff = d.check_receipt_duplicate(&DuplicateCheckInput {
            supplier_name: Some("Toko A".into()),
            receipt_date: Some("2026-12-10".into()),
            total_rupiah: 140_000,
            lines: vec![rline(gula, 10_000, 140_000)],
            ..Default::default()
        }).unwrap();
        assert!(!diff.is_suspect, "total sama saja bukan dobel");
        // Tanpa force ditolak, stok tidak berubah.
        let err = d.save_receipt_purchase(&input).unwrap_err().to_string();
        assert!(err.starts_with("STRUK_DOBEL:"), "{err}");
        assert_eq!(d.stock_milli(beras).unwrap(), 10_000);
        // Force + alasan: tersimpan dan keputusan tercatat.
        let mut forced = input.clone();
        forced.force_duplicate = true;
        forced.duplicate_reason = Some("memang beli dua kali hari sama".into());
        let r = d.save_receipt_purchase(&forced).unwrap();
        assert!(r.duplicate_forced);
        assert_eq!(r.duplicate_of_transaction_id, Some(first.transaction_id));
        assert_eq!(d.stock_milli(beras).unwrap(), 20_000);
    }

    #[test]
    fn s10_photo_survives_backup_restore() {
        let dir = std::env::temp_dir().join(format!(
            "usahaku-s10-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path1 = dir.join("a.db");
        let path2 = dir.join("b.db");
        let _ = std::fs::remove_file(&path1);
        let _ = std::fs::remove_file(&path2);
        let bytes = {
            let d = Db::open(path1.to_str().unwrap()).unwrap();
            d.set_profile("Arjuna", "Warung Uji", "kuliner", 0).unwrap();
            let beras = d.create_item_full("Beras", "bahan", "kg", 0, 0, 0, 0).unwrap();
            d.modal(500_000, None).unwrap();
            d.save_receipt_purchase(&ReceiptPurchaseInput {
                lines: vec![rline(beras, 10_000, 140_000)],
                supplier_name: Some("Toko A".into()),
                receipt_date: Some("2026-12-10".into()),
                photo_base64: Some(jpeg_b64(5)),
                ..Default::default()
            }).unwrap();
            d.export_backup("739215").unwrap()
        };
        let mut d2 = Db::open(path2.to_str().unwrap()).unwrap();
        d2.restore_backup(&bytes, "739215").unwrap();
        let photos = d2.list_receipt_photos(10).unwrap();
        assert_eq!(photos.len(), 1);
        let got = d2.get_receipt_photo(photos[0].id).unwrap();
        assert_eq!(got.base64.as_deref(), Some(jpeg_b64(5).as_str()),
            "bytes foto pulih dari backup, bukan hanya path");
        drop(d2);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn s11_templates_seven_preview_apply_only_empty() {
        let d = db();
        let templates = d.list_templates().unwrap();
        assert_eq!(templates.len(), 7);
        assert!(templates.iter().all(|t| t.items.len() >= 8));
        assert!(templates.iter().flat_map(|t| &t.items)
            .all(|i| !super::super::is_operational_name(&i.name)),
            "gas/listrik tidak ada di template");
        let r = d.apply_template("warung-makan").unwrap();
        assert!(r.created_count >= 10);
        assert!(d.match_item_by_name("BRAS", None).unwrap().is_some(),
            "alias template ikut");
        // Kedua kali / profil sudah berisi: ditolak, tidak menggandakan.
        assert!(d.apply_template("warung-makan").is_err());
        assert!(d.apply_template("kopi-minuman").is_err());
        assert_eq!(d.list_items(true).unwrap().len() as i64, r.created_count);
        let d2 = db();
        d2.create_item_full("Sudah Ada", "bahan", "kg", 0, 0, 0, 0).unwrap();
        assert!(d2.apply_template("jasa").is_err());
        assert!(db().apply_template("tidak-ada").is_err());
    }

    #[test]
    fn s11_csv_preview_import_reimport_zero() {
        let d = db();
        d.create_item_full("Gula Pasir", "bahan", "kg", 0, 0, 0, 0).unwrap();
        let csv = "nama;jenis;satuan;harga_jual;stok_awal;nilai_stok_awal;stok_minimum;barcode\n\
                   Beras;bahan;kg;0;25;350.000;5;\n\
                   Nasi Ayam;menu;pcs;12.000;0;0;0;\n\
                   Gas Elpiji;bahan;tabung;0;2;40.000;1;\n\
                   Aneh;xyz;pcs;1000;1;1000;0;\n\
                   Beras;bahan;kg;0;1;14.000;0;\n\
                   Gula Pasir;bahan;kg;0;5;75.000;1;\n\
                   Mie Instan;produk;pcs;3.500;40;100.000;10;8991234567890\n";
        let preview = d.preview_import_csv(csv).unwrap();
        assert_eq!(preview.valid_count, 3);
        assert_eq!(preview.error_count, 2);
        assert_eq!(preview.duplicate_count, 2);
        assert_eq!(preview.rows[2].status, "error"); // gas
        let result = d.import_csv(csv).unwrap();
        assert_eq!(result.imported_count, 3);
        let beras = d.list_items(true).unwrap().into_iter()
            .find(|i| i.name == "Beras").unwrap();
        assert_eq!(beras.stock_milli, 25_000, "stok awal masuk ledger");
        assert_eq!(beras.avg_cost_rupiah, 14_000);
        assert!(d.find_item_by_barcode("8991234567890").unwrap().is_some());
        // Re-import file sama: 0 baru.
        let again = d.import_csv(csv).unwrap();
        assert_eq!(again.imported_count, 0);
        assert_eq!(again.duplicate_count, 5);
        assert!(d.preview_import_csv("salah,header\nx,y").is_err());
        assert!(csv_import_example().content.contains("nama;jenis"));
    }

    #[test]
    fn s11_margin_suggestion_snooze_dismiss() {
        let d = db();
        let tipis = d.create_item_full("Geprek", "menu", "pcs", 10_000, 0, 10_000, 70_000).unwrap();
        let rugi = d.create_item_full("Es Teh", "menu", "pcs", 5_000, 0, 10_000, 70_000).unwrap();
        let sehat = d.create_item_full("Kopi", "menu", "pcs", 20_000, 0, 10_000, 70_000).unwrap();
        d.set_target_margin_bp(5_500).unwrap();
        let s = d.price_suggestions().unwrap();
        let by_id = |id: i64| s.iter().find(|x| x.item_id == id).unwrap().clone();
        assert_eq!(by_id(rugi).status, "rugi");
        assert_eq!(by_id(tipis).status, "tipis");
        assert_eq!(by_id(tipis).hpp_rupiah, 7_000);
        assert_eq!(by_id(tipis).margin_bp, Some(3_000));
        assert_eq!(by_id(tipis).suggested_price_rupiah, Some(16_000),
            "7000/(1-0,55)=15555 dibulatkan ke 16000");
        assert_eq!(by_id(sehat).status, "sehat");
        assert!(!by_id(sehat).action_needed);
        // Snooze persisten; harga berubah -> muncul lagi.
        d.snooze_margin(tipis, Some(7)).unwrap();
        let s = d.price_suggestions().unwrap();
        assert!(s.iter().find(|x| x.item_id == tipis).unwrap().snoozed);
        assert!(!s.iter().find(|x| x.item_id == tipis).unwrap().action_needed);
        d.update_item_pricing(tipis, 11_000, 0, 10_000, None).unwrap();
        let s = d.price_suggestions().unwrap();
        assert!(s.iter().find(|x| x.item_id == tipis).unwrap().action_needed,
            "harga berubah, snooze lama tidak membungkam");
        // Dismiss sampai HPP/harga berubah.
        d.dismiss_margin(rugi).unwrap();
        let s = d.price_suggestions().unwrap();
        assert!(s.iter().find(|x| x.item_id == rugi).unwrap().dismissed);
        d.clear_margin_snooze(rugi).unwrap();
        assert!(d.set_target_margin_bp(9_500).is_err());
    }

    #[test]
    fn s11_shopping_low_stock_plan_estimate_checked() {
        let d = db();
        let beras = d.create_item_full("Beras", "bahan", "kg", 0, 5_000, 2_000, 28_000).unwrap();
        let menu = d.create_item_full("Nasi", "menu", "pcs", 10_000, 0, 0, 0).unwrap();
        d.set_recipe(menu, 1_000, &[crate::RecipeLineInput {
            item_id: beras, qty_milli: 2_000,
        }]).unwrap();
        // Tanpa rencana: stok menipis, saran ke 2x minimum (10-2=8 kg).
        let s = d.shopping_suggestions(None).unwrap();
        assert_eq!(s.lines.len(), 1);
        assert_eq!(s.lines[0].reason, "stok_menipis");
        assert_eq!(s.lines[0].suggested_qty_milli, 8_000);
        assert_eq!(s.lines[0].est_cost_rupiah, 8 * 14_000);
        // Rencana 3 porsi: kebutuhan 6 kg, kekurangan 4 kg.
        d.set_production_plan(&[ProductionPlanInput {
            menu_item_id: menu, qty_milli: 3_000,
            planned_date: None, note: None,
        }]).unwrap();
        let s = d.shopping_suggestions(None).unwrap();
        assert_eq!(s.lines[0].plan_need_milli, 6_000);
        assert_eq!(s.plan.len(), 1);
        // Rencana eksplisit besar mengalahkan target minimum.
        let s = d.shopping_suggestions(Some(&[ProductionPlanInput {
            menu_item_id: menu, qty_milli: 10_000,
            planned_date: None, note: None,
        }])).unwrap();
        assert_eq!(s.lines[0].plan_need_milli, 20_000);
        assert_eq!(s.lines[0].suggested_qty_milli, 18_000);
        assert_eq!(s.lines[0].reason, "rencana_produksi");
        // Centang persisten + teks bagikan.
        d.set_shopping_checked(beras, true).unwrap();
        assert!(d.shopping_suggestions(None).unwrap().lines[0].checked);
        let text = d.shopping_list_text(None).unwrap();
        assert!(text.content.contains("Beras"));
        assert!(text.content.contains("[x]"));
        // Menu tanpa resep tidak bisa masuk rencana.
        let lain = d.create_item_full("Tanpa Resep", "menu", "pcs", 1_000, 0, 0, 0).unwrap();
        assert!(d.set_production_plan(&[ProductionPlanInput {
            menu_item_id: lain, qty_milli: 1_000,
            planned_date: None, note: None,
        }]).is_err());
    }

    #[test]
    fn s11_notifications_generate_dedupe_read_resolve() {
        let d = db();
        d.modal(500_000, None).unwrap();
        let beras = d.create_item_full("Beras", "bahan", "kg", 0, 5_000, 2_000, 28_000).unwrap();
        let menu = d.create_item_full("Geprek", "menu", "pcs", 5_000, 0, 10_000, 70_000).unwrap();
        d.checkout(&SaleInput {
            lines: vec![CheckoutLine { item_id: Some(menu), qty_milli: 1_000,
                                       ..Default::default() }],
            payments: vec![Payment { method: "tunai".into(), amount_rupiah: 5_000 }],
            ..Default::default()
        }).unwrap();
        let first = d.generate_notifications().unwrap();
        let kinds: Vec<&str> = first.notifications.iter()
            .map(|n| n.kind.as_str()).collect();
        assert!(kinds.contains(&"stok_menipis"), "{kinds:?}");
        assert!(kinds.contains(&"backup_lama"), "{kinds:?}");
        assert!(kinds.contains(&"margin"), "{kinds:?}");
        assert!(kinds.contains(&"ringkasan"), "{kinds:?}");
        assert!(first.notifications.iter()
            .all(|n| n.target_screen.is_some()));
        // Generate ulang: tidak dobel.
        let second = d.generate_notifications().unwrap();
        assert_eq!(second.notifications.len(), first.notifications.len());
        assert_eq!(second.unread_count, first.unread_count);
        // Tandai satu dibaca; generate tidak menghidupkan lagi.
        let id = first.notifications[0].id;
        let unread = d.mark_notification_read(id).unwrap();
        assert_eq!(unread, first.unread_count - 1);
        assert_eq!(d.generate_notifications().unwrap().unread_count, unread);
        // Stok pulih -> notifikasi stok dibersihkan.
        d.purchase_multi(&[PurchaseLine {
            item_id: beras, qty_milli: 10_000, total_cost_rupiah: 140_000,
        }], false, None, None, None).unwrap();
        let after = d.generate_notifications().unwrap();
        assert!(!after.notifications.iter().any(|n| n.kind == "stok_menipis"));
        assert_eq!(d.mark_all_notifications_read().unwrap(), 0);
        assert_eq!(d.notification_unread_count().unwrap(), 0);
    }

    #[test]
    fn s11_storage_and_diagnostics_no_business_data() {
        let d = db();
        let secret = d.create_item_full("Beras Rahasia Toko", "bahan", "kg", 0, 0, 1_000, 14_000).unwrap();
        let _ = secret;
        d.save_receipt_photo(&jpeg_b64(6), None, None, None, None).unwrap();
        let stats = d.storage_stats().unwrap();
        assert!(stats.database_bytes > 0);
        assert_eq!(stats.photo.photo_count, 1);
        assert_eq!(stats.item_count, 1);
        // Error mentah memuat nama item + nominal: yang tersimpan hanya kode.
        d.log_diagnostic("checkout",
            "stok Beras Rahasia Toko tidak cukup: tersedia 1 kg, dibutuhkan 99 kg (Rp123456)")
            .unwrap();
        let logs = d.list_diagnostic_logs(10).unwrap();
        assert_eq!(logs[0].code, "stok_tidak_cukup");
        assert!(!logs[0].message.contains("Rahasia"));
        assert!(!logs[0].message.contains("123456"));
        let export = d.export_diagnostic_log().unwrap();
        assert!(export.content.contains("stok_tidak_cukup"));
        assert!(!export.content.contains("Rahasia"));
        let info = d.diagnostics_info().unwrap();
        assert_eq!(info.schema_version, 5);
        assert_eq!(info.log_count, 1);
    }

    #[test]
    fn s11_split_three_way_bon_mode_and_wa_reminder() {
        let d = db();
        d.modal(100_000, None).unwrap();
        let menu = d.create_item_full("Nasi Box", "menu", "pcs", 50_000, 0, 5_000, 150_000).unwrap();
        let cust = d.save_customer(None, "Bu Ani", Some("081234567890"), 20_000).unwrap();
        let mut input = SaleInput {
            lines: vec![CheckoutLine { item_id: Some(menu), qty_milli: 1_000,
                                       ..Default::default() }],
            payments: vec![
                Payment { method: "tunai".into(), amount_rupiah: 10_000 },
                Payment { method: "qris".into(), amount_rupiah: 15_000 },
                Payment { method: "bon".into(), amount_rupiah: 25_000 },
            ],
            customer_id: Some(cust),
            ..Default::default()
        };
        // Mode blokir (default): bon 25rb > batas 20rb ditolak.
        assert_eq!(d.bon_limit_mode().unwrap(), "blokir");
        assert!(d.checkout(&input).is_err());
        // Mode peringatan: lewat, tercatat, dompet QRIS hanya porsinya.
        d.set_bon_limit_mode("peringatan").unwrap();
        let saldo = d.saldo().unwrap();
        d.checkout(&input).unwrap();
        assert_eq!(d.saldo().unwrap(), saldo + 25_000);
        assert_eq!(d.wallet_saldo("qris").unwrap(), 15_000);
        assert_eq!(d.dashboard().unwrap().piutang_rupiah, 25_000);
        // Pengingat WA tersusun, tidak terkirim sendiri.
        let reminder = d.bon_reminder(cust).unwrap();
        assert!(reminder.text.contains("Bu Ani"));
        assert!(reminder.text.contains("25000"));
        assert!(reminder.wa_url.as_deref().unwrap()
            .starts_with("https://wa.me/6281234567890?text="));
        input.payments[2].amount_rupiah = 24_000;
        assert!(d.checkout(&input).is_err(), "split tidak exact tetap ditolak");
    }

    #[test]
    fn s11_dp_settle_bon_remainder_laba_once() {
        let d = db();
        d.modal(500_000, None).unwrap();
        let menu = d.create_item_full("Katering", "menu", "pcs", 100_000, 0, 5_000, 200_000).unwrap();
        let dp = d.create_dp(&CreateDpInput {
            customer_name: Some("Pak Budi".into()),
            order_name: "Katering Jumat".into(),
            total_rupiah: 100_000, dp_rupiah: 30_000, method: "tunai".into(),
            ..Default::default()
        }).unwrap();
        assert_eq!(d.laba_bersih().unwrap(), 0, "DP bukan pendapatan");
        let saldo = d.saldo().unwrap();
        let r = d.settle_dp(dp.id, &SaleInput {
            lines: vec![CheckoutLine { item_id: Some(menu), qty_milli: 1_000,
                                       ..Default::default() }],
            payments: vec![
                Payment { method: "dp".into(), amount_rupiah: 30_000 },
                Payment { method: "bon".into(), amount_rupiah: 70_000 },
            ],
            ..Default::default()
        }).unwrap();
        assert_eq!(r.total_rupiah, 100_000);
        assert_eq!(d.saldo().unwrap(), saldo, "sisa bon, DP tidak dobel masuk kas");
        assert_eq!(d.dashboard().unwrap().piutang_rupiah, 70_000);
        assert_eq!(d.laba_bersih().unwrap(), 100_000 - 40_000,
            "laba diakui sekali saat penjualan, bukan saat DP");
        // DP dibayar penuh dulu, settle tanpa kas tambahan.
        let dp2 = d.create_dp(&CreateDpInput {
            customer_name: Some("Bu Cici".into()), total_rupiah: 100_000,
            dp_rupiah: 40_000, method: "qris".into(), ..Default::default()
        }).unwrap();
        d.pay_dp(dp2.id, 60_000, "tunai", None).unwrap();
        let saldo = d.saldo().unwrap();
        d.settle_dp(dp2.id, &SaleInput {
            lines: vec![CheckoutLine { item_id: Some(menu), qty_milli: 1_000,
                                       ..Default::default() }],
            payments: vec![Payment { method: "dp".into(), amount_rupiah: 100_000 }],
            ..Default::default()
        }).unwrap();
        assert_eq!(d.saldo().unwrap(), saldo);
    }

    #[test]
    fn s11_retur_partial_cumulative_damaged_exact_refund() {
        let d = db();
        d.modal(500_000, None).unwrap();
        let menu = d.create_item_full("Geprek", "menu", "pcs", 10_000, 0, 10_000, 60_000).unwrap();
        let sale = d.checkout(&SaleInput {
            lines: vec![CheckoutLine { item_id: Some(menu), qty_milli: 4_000,
                                       ..Default::default() }],
            payments: vec![Payment { method: "tunai".into(), amount_rupiah: 36_000 }],
            discount_rupiah: 4_000,
            ..Default::default()
        }).unwrap();
        assert_eq!(d.stock_milli(menu).unwrap(), 6_000);
        let rline = |qty: i64, damaged: bool| ReturLineInput {
            item_id: Some(menu), package_id: None, qty_milli: qty, damaged,
        };
        // Retur 1 rusak: refund proporsional, stok tidak kembali.
        let r1 = d.retur_sale(sale.transaction_id, &[rline(1_000, true)],
            "rusak di jalan", "tunai", None).unwrap();
        assert_eq!(r1.refund_rupiah, 9_000);
        assert_eq!(r1.cogs_rupiah, 0, "HPP barang rusak hangus");
        assert_eq!(d.stock_milli(menu).unwrap(), 6_000);
        // Retur 2 normal: stok kembali, HPP dibalik.
        let r2 = d.retur_sale(sale.transaction_id, &[rline(1_000, false)],
            "salah pesan", "tunai", None).unwrap();
        assert_eq!(r2.refund_rupiah, 9_000);
        assert_eq!(r2.cogs_rupiah, 6_000);
        assert_eq!(d.stock_milli(menu).unwrap(), 7_000);
        // Kumulatif melebihi asal ditolak.
        assert!(d.retur_sale(sale.transaction_id, &[rline(3_000, false)],
            "kelebihan", "tunai", None).is_err());
        // Retur terakhir menggenapkan: refund sisa persis.
        let r3 = d.retur_sale(sale.transaction_id, &[rline(2_000, false)],
            "sisanya", "tunai", None).unwrap();
        assert_eq!(r3.refund_rupiah, 18_000);
        assert_eq!(r1.refund_rupiah + r2.refund_rupiah + r3.refund_rupiah,
            36_000, "kumulatif refund = total penjualan persis");
        assert_eq!(d.stock_milli(menu).unwrap(), 9_000,
            "3 kembali, 1 rusak hilang");
        assert!(d.retur_sale(sale.transaction_id, &[rline(1_000, false)],
            "lagi", "tunai", None).is_err());
    }
}
