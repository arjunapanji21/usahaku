# UsahaKu

Aplikasi offline-first untuk pemilik UMKM/pedagang kecil solo: belanja bahan
(foto struk OCR + manual), produksi & HPP, kasir, kas/biaya operasional,
laporan keuangan. Input sesederhana mungkin; semua data di HP, tanpa akun,
tanpa internet. Arah desain terkunci di [DESIGN.md](DESIGN.md); rencana dan
status sprint di [PROJECT_PLAN.md](PROJECT_PLAN.md).

- Nama: **UsahaKu** · Identifier: `com.lunakeras.usahaku` · Versi: **0.1.0**
- Repo publik: github.com/arjunapanji21/usahaku
- Stack: Tauri v2 Mobile (Rust core `crates/usahaku-core`, rusqlite bundled,
  SQLite WAL) + React 19 + TypeScript + TailwindCSS v4. Android dulu.
- Uang integer rupiah, qty integer mili-satuan, ledger sumber kebenaran,
  transaksi atomik + idempotency anti dobel-ketuk, void = entri pembalik.

## Status (2026-12-17, Sprint 12 hardening lokal)

S1–S11 selesai; S12 hardening lokal selesai: font Plus Jakarta Sans
ter-bundel lokal (woff2, OFL, tanpa Google Fonts runtime), ikon brand final
semua ukuran Tauri + adaptive icon, code-split layar berat (muatan awal JS
471 kB/gzip 138 kB), katalog 500 item terukur, kontras AA diaudit, target
sentuh ≥44px, error boundary + log diagnostik lokal, draf form pulih setelah
crash/reload, peringatan jam device tidak wajar, CSP aktif, audit secret
bersih, test migrasi DB skema 0001 → penuh dengan data utuh.

Verifikasi lokal: `cargo test -p usahaku-core` **61/61 PASS**;
`npm run build` PASS; preview 390×844 terang+gelap overflow 0, console
error 0 (harness). Belum terverifikasi di device untuk batch final ini.

Bridge native (2026-12-18, lokal, compile Android menunggu CI): **printer
Bluetooth ESC/POS** plugin lokal Kotlin (paired-only, izin Android 12+),
**sidik jari** tauri-plugin-biometric (PIN selalu jalan), kecerahan +
wakelock QRIS fullscreen, WhatsApp wa.me via opener. Belum terbukti fisik
di printer/sensor Arjuna. Mode sederhana font besar penuh = v1.1; beta 5
pedagang belum.

## Fitur

- Onboarding profil lokal + template 7 jenis usaha + import CSV data awal
  anti-duplikat; data contoh Warung Bu Sari berlabel, bisa dihapus total.
- Belanja manual multi-baris + searchable select + konversi satuan
  beli↔pakai + harga rata-rata bergerak + hutang supplier + opname +
  daftar belanja otomatis; gas/listrik diarahkan ke Kas (satu biaya satu pintu).
- Foto struk OCR on-device (tesseract.js ter-bundel ind+eng, ±12 MB, tanpa
  internet) + parser struk Indonesia + layar cek + alias diingat +
  peringatan struk dobel; scan barcode (BarcodeDetector/ZXing/manual).
- Produksi resep bahan+kemasan → HPP/pcs + margin + saran harga target margin.
- Kasir menu/keranjang terpisah: varian, paket, harga grosir, diskon,
  tahan pesanan, draf autosave; bayar tunai, QRIS dinamis, bon + batas bon,
  split payment, DP + pelunasan, retur beralasan anti-dobel; struk pratinjau
  + logo toko monokrom + antrean cetak.
- Kas: biaya, pendapatan lain, prive, modal, tutup kas, piutang + pengingat
  WhatsApp, hutang supplier, void beralasan di semua transaksi.
- Laporan periode + drilldown + export CSV; insight biaya jalan usaha/pcs
  tidak dihitung dua kali.
- Keamanan: PIN 6 digit (lockout 5× salah), kode pemulihan hash saja,
  Bantuan Pemulihan default aktif (Admin Pemulihan offline terpisah, di luar
  repo), backup terenkripsi argon2id + AES-256-GCM + uji restore.
- QRIS: upload statis → decode + validasi EMVCo → dinamis (tag 54 + CRC16)
  + fullscreen; konfirmasi settlement manual.
- Notifikasi lokal, penyimpanan, bantuan & diagnostik (log lokal tanpa data
  usaha, tidak dikirim diam-diam). Tema Sistem/Terang/Gelap.

## Menjalankan (pengembangan)

Prasyarat: Node 22+, Rust stable (`~/.cargo/bin` di PATH).

```bash
npm install
npm run dev                    # pratinjau browser (mock localStorage berlabel)
npm run build                  # typecheck + build ke dist/
cargo test -p usahaku-core     # 61 test invariant/migrasi
npm run tauri android init     # butuh Android SDK/NDK + JDK 17
npm run tauri android dev
```

APK dibangun CI GitHub Actions (`.github/workflows/android.yml`): debug
selalu; release bertanda tangan hanya bila secrets keystore ada, diverifikasi
`apksigner verify` pada artefak final. Signing via `keystore.properties` +
`scripts/patch-android-signing.py` (Tauri v2 tidak punya env signing).
Kehilangan keystore = tidak bisa update lagi; backup di luar repo wajib dan
harus dikonfirmasi sebelum rilis pertama. Keystore belum dibuat.

## Checklist uji Arjuna (build final di HP)

Install APK final (timpa versi lama; data lama harus tetap ada — ini juga
uji migrasi/update), lalu centang satu per satu:

- [ ] **Mode pesawat sejak awal**: buka aplikasi, font/ikon tampil, alur
      belanja → produksi → kasir → tutup kas → laporan jalan tanpa internet.
- [ ] **Profil & PIN**: buat profil, buat PIN, kunci aplikasi, masuk lagi;
      PIN salah 5× terkunci; kode pemulihan tersimpan; lupa PIN via kode.
- [ ] **Backup/restore**: buat backup terenkripsi PIN, uji restore, restore
      di HP lain (atau setelah hapus data) — data utuh; PIN salah ditolak
      tanpa merusak data.
- [ ] **Belanja + stok**: belanja 1 karung beras, stok +25 kg, harga
      rata-rata bergerak; opname; void belanja mengembalikan stok+kas.
- [ ] **Foto struk nyata**: foto struk thermal asli, hasil OCR dicek/dikoreksi,
      item tak dikenal ditambah/dihubungkan alias, stok bertambah setelah simpan.
- [ ] **Produksi/HPP**: produksi menu, stok bahan+kemasan berkurang, HPP/pcs
      dan margin masuk akal; gas/listrik dicatat di Kas, bukan stok.
- [ ] **Kasir**: varian/paket/diskon, bayar tunai + kembalian, bon, split,
      DP; struk pratinjau + logo tampil.
- [ ] **QRIS scan sungguhan**: upload QRIS statis toko, bayar nominal kecil,
      pindai QR dinamis dengan **satu e-wallet dan satu aplikasi bank**,
      nominal + nama merchant benar, dana masuk ke acquirer; fullscreen jelas.
- [ ] **Printer thermal**: antrean + pratinjau 58/80mm benar; cetak fisik
      menunggu bridge Bluetooth (berlabel di aplikasi) — catat model printer.
- [ ] **Kas & laporan**: biaya gas/listrik, prive/modal tidak mengubah laba,
      tutup kas selisih tercatat, laporan + export CSV terbuka benar.
- [ ] **Tampilan**: terang+gelap, header bebas status bar, tidak ada teks
      terpotong, tombol mudah diketuk; screenshot bila ada yang meleset.
- [ ] **Ketahanan**: tutup paksa aplikasi di tengah isi form belanja/kas —
      draf pulih; jam HP sengaja disalahkan — peringatan muncul.

## Celah jujur / gerbang rilis tersisa

1. Keystore release + secrets CI + `apksigner verify` artefak final +
   konfirmasi backup keystore oleh Arjuna.
2. Uji device final (checklist di atas), termasuk QRIS e-wallet/bank/acquirer,
   OCR struk nyata, HP kelas bawah mode pesawat.
3. Uji fisik bridge Bluetooth printer + sidik jari + kecerahan QRIS + WA.
4. Beta 5 pedagang HP kelas bawah; temuan kritis nol sebelum rilis publik.
5. Keputusan enkripsi database penuh dievaluasi ulang sebelum rilis publik
   (v1: PIN = kunci aplikasi + proteksi backup, DESIGN.md §4).

## Delivery Gate (anti-slop During)

PASS Sprint 12 hardening lokal: font/ikon lokal, code-split, a11y AA,
error/draf/jam, CSP, audit secret, migrasi teruji, core 61/61, build PASS,
preview 390 terang/gelap bersih. FAIL untuk rilis publik — keystore, uji
device final, beta, dan bridge Bluetooth/sidik jari adalah gerbang tersisa.
