# DESIGN.md — UsahaKu

Status: **TERKUNCI 2026-12-17** (persetujuan Arjuna setelah prototype gelombang 2,
slug `ui-prototype-aplikasi-umkm`, Delivery Gate PASS sebagai prototype).
Perubahan arah desain setelah tanggal ini butuh persetujuan Arjuna dan catatan revisi di file ini.
Nama **UsahaKu** dipertahankan sebagai placeholder sampai Arjuna memutuskan nama final.

## 1. Produk dan stack

- Aplikasi offline-first untuk pemilik UMKM/pedagang kecil solo (anak buah = v2, role sendiri).
  Mengontrol belanja bahan, produksi & HPP, kasir, biaya operasional, laporan keuangan.
  Input sesederhana mungkin: pengguna sibuk, minim teknologi.
- Stack: Tauri v2 Mobile (Rust core) + React + TypeScript + TailwindCSS v4 + SQLite WAL.
  Offline penuh; sinkronisasi/cloud hanya bila Arjuna memintanya. Android dulu, iOS menyusul.
- Uang = integer rupiah. Qty = integer mili-satuan. Semua transaksi atomik.
- Build APK lewat GitHub Actions; signing via `keystore.properties` + patch Gradle +
  verifikasi `apksigner` pada artefak final. Tidak pernah klaim signed tanpa verifikasi file.
  Tauri v2 tidak punya env var `TAURI_ANDROID_*` untuk signing.
- Gelombang 3–4 = roadmap (`ROADMAP-UsahaKu.md`), bukan v1. Sengaja bukan v1: cloud sync,
  multi-cabang, double-entry penuh, loyalti rumit.

## 2. Struktur layar

- Navigasi bawah: **Beranda | Stok | + | Kas | Pengaturan**.
  Tombol `+` berisi Kasir, Foto Struk Belanja, Belanja Manual, Produksi.
- Urutan Pengaturan terkunci: 1 Pengaturan Toko (termasuk Logo Toko), 2 Laporan Keuangan,
  3 Printer Thermal, 4 Pembayaran QRIS, lalu Backup & Pindah Data, Penyimpanan,
  Bantuan & Diagnostik, Tema, Keamanan, Kunci Aplikasi.
- Kasir: menu dan keranjang/bayar terpisah, pencarian, scan barcode, banner keranjang
  hanya bila berisi, cetak struk thermal Bluetooth setelah bayar.
- Beranda: KPI satu permukaan, chart tren penjualan 7 hari, aktivitas terakhir bisa diketuk
  ke detail transaksi. Notifikasi lokal dari lonceng header.

## 3. Model biaya (satu biaya, satu pintu)

- Kemasan = bahan langsung: Belanja → Stok → Produksi → HPP.
- Gas isi ulang dan listrik = Biaya Operasional di Kas saat bayar. Bukan item stok,
  bukan template per batch. Tidak ada Pengaturan > Biaya Produksi.
- HPP/pcs = bahan + kemasan yang benar-benar terpakai.
- Laporan: Penjualan − HPP = Untung Kotor; − Biaya Operasional (termasuk gas/listrik)
  = Untung Bersih. Biaya jalan usaha per pcs terjual (30 hari) hanya insight harga,
  sudah dihitung di Laporan, tidak boleh ditambah dua kali.
- Prive/modal pemilik terpisah dari laba. Bon/hutang tidak mengubah saldo sampai dibayar.

## 4. Auth dan pemulihan (v1)

- Profil lokal (nama pemilik/toko/jenis usaha/kas awal) + PIN 6 digit. Tanpa email/kata sandi.
  PIN lemah ditolak, konfirmasi wajib, lockout setelah 5× salah, sidik jari.
- **Keputusan v1: PIN adalah kunci aplikasi + proteksi file backup**, bukan enkripsi
  database penuh. Alasan: keseimbangan keamanan vs risiko user terkunci dari datanya sendiri.
  Enkripsi database/master key dievaluasi ulang sebelum rilis publik.
- Kode pemulihan sekali tampil, wajib checkbox "sudah saya simpan", disimpan hanya sebagai
  hash/kunci terbungkus — tidak pernah bisa dibaca dari database, termasuk oleh developer.
- Bantuan Pemulihan default aktif (opt-out): file `.usahaku-recovery` tanpa data usaha →
  verifikasi identitas → token `.usahaku-reset`/QR sekali pakai, terikat device+request,
  kedaluwarsa 24 jam. Token dibuat Arjuna dengan Admin Pemulihan offline terpisah
  (langkah 4 scaffold, belum dibangun); kunci privat tidak pernah di app/server/GitHub.
- Layar kunci hanya PIN/sidik jari/Lupa PIN. Import hanya onboarding + Pengaturan setelah
  terbuka. Export hanya setelah terbuka. Logout = Kunci Aplikasi.

## 5. Fitur v1 (gelombang 1–2 prototype)

Ledger stok/kas + void beralasan anti-dobel, draf keranjang autosave, backup terenkripsi
PIN wajib + uji restore + export CSV, satuan konversi beli↔pakai + harga rata-rata
bergerak + opname/penyesuaian beralasan, tutup kas, bon/piutang + batas bon + pengingat
WhatsApp, hutang supplier, varian/paket/grosir/tahan pesanan/diskon, antrean cetak +
cetak ulang, peringatan struk dobel, template jenis usaha + import CSV data awal,
saran harga/peringatan margin, daftar belanja otomatis, prive/modal, split payment
(QRIS hanya porsi QRIS), DP + pelunasan, retur beralasan anti-dobel.
Searchable select nama item (sering dipakai dulu, stok/harga terakhir sebagai meta,
tambah baru dari hasil kosong). Foto struk: OCR on-device ML Kit → layar cek → simpan;
item tak dikenal sekali klik tambah baru atau hubungkan sebagai alias.
QRIS dinamis: upload statis sekali, decode + validasi EMVCo on-device, initiation
11→12 + amount tag 54 + CRC16, identitas merchant tidak berubah, QR fullscreen
(nama merchant + nominal, latar putih, wakelock/kecerahan), konfirmasi settlement manual.
Wajib uji e-wallet/bank + acquirer sungguhan sebelum rilis.
Logo toko monokrom di kepala struk thermal (toggle default aktif, bitmap 1-bit
384 titik 58mm / 576 titik 80mm, raster ESC/POS, ikut backup).

## 6. Aturan visual (clean-ui mobile + anti-slop During)

- Permukaan netral slate (terang) / zinc (gelap), satu aksen emerald, border tipis 1px,
  soft badges maks 3 + "+N lainnya", kartu KPI satu permukaan tanpa garis pembelah internal,
  daftar full-width, form di bottom sheet/dialog, maks 2 aksi cepat per item + overflow,
  empty state dengan penjelasan + satu CTA, toast feedback, target sentuh ≥44px.
  Warna shell/header mengikuti identitas brand, tidak dipaksa netral.
- `tabular-nums` wajib untuk uang, qty, tanggal.
- Aksi utama harus terlihat seperti tombol: solid filled, teks putih tebal, elevasi,
  efek tertekan, focus ring. Aksi sekunder outline jelas.
  (Pelajaran 2026-12-17: Catat Biaya solid rose, Catat Pendapatan solid emerald,
  kontras putih AA terukur 6,29 / 5,48.)
- Tema Sistem (default) / Terang / Gelap. Font dibundel lokal agar offline penuh.
- Bahasa layar utama sederhana; istilah akuntansi hanya di laporan dengan penjelasan.
- Anti-slop mode During; setiap deliverable UI ditutup Delivery Gate PASS/FAIL.
  Tanpa DESIGN.md ini UI hanya draft — dokumen ini adalah arahnya.

## 7. Prinsip data

Ledger adalah sumber kebenaran; saldo/stok adalah hasil ledger, bukan angka yang diedit
langsung. Void = entri pembalik beralasan, bukan hapus baris. Idempotency key anti
dobel-ketuk di setiap transaksi. Invariant wajib uji otomatis sejak scaffold:
void mengembalikan stok+kas dan void kedua ditolak; bon/hutang tidak mengubah saldo
sampai dibayar; prive/modal mengubah saldo tanpa mengubah laba; split payment jumlah
porsi = total persis; retur anti-dobel; konversi satuan + moving average menggerakkan
HPP; tutup kas selisih tercatat; import CSV ulang tidak menggandakan; backup tanpa
PIN ditolak.
