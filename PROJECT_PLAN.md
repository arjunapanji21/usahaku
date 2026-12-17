# PROJECT_PLAN.md — UsahaKu

> Rencana pengembangan sprint-by-sprint dari scaffold sampai production-ready.
> Arah produk dan desain terkunci di [DESIGN.md](DESIGN.md) (2026-12-17).
> Gelombang 3–4 tetap roadmap (`ROADMAP-UsahaKu.md`), **bukan** bagian v1 di plan ini,
> kecuali item yang secara eksplisit disebut sebagai hardening/beta di Sprint 12.
> Nama **UsahaKu** dan identifier `com.lunakeras.usahaku` masih placeholder sampai
> Arjuna memutuskan nama final — keputusan nama/identifier adalah gerbang sebelum
> rilis publik (Sprint 12), karena menggantinya setelah rilis memutus jalur update.

Terakhir diperbarui: 2026-12-17.

---

## 1. Baseline saat plan ini ditulis

| Hal | Keadaan terverifikasi |
|---|---|
| Stack | Tauri v2 Mobile (Rust) + React 19 + TypeScript + TailwindCSS v4 (Vite) + SQLite WAL via `rusqlite` (bundled) di crate `crates/usahaku-core` |
| Scaffold (S0) | Selesai: struktur repo, skema + migrasi `0001_init.sql`, inti ledger, shell UI (nav Beranda \| Stok \| + \| Kas \| Pengaturan, urutan Pengaturan terkunci, tema Sistem/Terang/Gelap) |
| Test inti | `cargo test -p usahaku-core` PASS 11/11 (invariant ledger, lihat §4.4); `npm run build` (tsc + vite) PASS |
| Repo | Publik: `arjunapanji21/usahaku` |
| CI | GitHub Actions run #3 **sukses**, artefak APK debug ±120 MB. Run #1 gagal di setup Android, #2 gagal ikon bukan RGBA — keduanya sudah terlewati |
| Uji device pertama | Arjuna install APK debug di HP. Temuan: **header tertutup status bar, tombol Lonceng teks raksasa, nav Pengaturan terpotong tanpa ikon, tipografi terlalu besar, placeholder mendominasi layar** |
| Belum ada | Layar fitur nyata (masih placeholder berlabel), bridge native (OCR/printer/QRIS/biometrik/barcode), auth PIN terimplementasi, backup terenkripsi terimplementasi, keystore release, font lokal, ikon brand final |

Catatan: README.md masih menyebut "belum ada APK/repo" — itu keadaan saat scaffold
ditulis dan sudah dilewati baseline di atas. Menyinkronkan README adalah bagian dari
Sprint 1 (dokumentasi), bukan klaim baru.

Prinsip yang tidak boleh dilanggar di sprint mana pun (dari DESIGN.md):

- **Offline penuh.** Tidak ada fitur v1 yang butuh jaringan. Cloud sync bukan v1.
- **Uang = integer rupiah. Qty = integer mili-satuan.** Tidak ada float untuk uang/qty
  di core, command, maupun frontend.
- **Ledger adalah sumber kebenaran.** Saldo/stok adalah hasil ledger, tidak pernah
  diedit langsung. Void = entri pembalik beralasan, bukan hapus baris.
- **Satu biaya, satu pintu.** Kemasan lewat stok→produksi→HPP; gas/listrik = biaya
  operasional di Kas. Tidak ada template biaya produksi.
- **Transaksi atomik + idempotency key** anti dobel-ketuk di setiap transaksi.
- **Placeholder jujur.** Layar/fitur yang belum dibangun berlabel jelas; tidak ada
  angka palsu, tombol mati tanpa label, atau klaim "signed/live/berfungsi" tanpa
  verifikasi artefak itu sendiri.
- **Anti-slop mode During**; setiap deliverable UI ditutup Delivery Gate PASS/FAIL.

---

## 2. Status sprint

| Sprint | Nama | Status |
|---|---|---|
| S0 | Scaffold: struktur, skema, inti ledger, shell UI, CI APK debug | ✅ Selesai (CI run #3 sukses, APK debug terinstall di HP Arjuna) |
| S1 | Shell + safe-area + paritas visual prototype | ✅ Selesai (terkunci screenshot HP Arjuna 2026-12-17, CI run #8) |
| S2 | Data layer nyata: profil, item, dashboard dari SQLite | ✅ Kode+test selesai 2026-12-17, menunggu CI + verifikasi HP |
| S3 | Belanja manual + stok + searchable select + satuan konversi/moving average/opname | ✅ Kode+test selesai 2026-12-17, menunggu CI + verifikasi HP |
| S4 | Produksi + HPP | ✅ Kode selesai 2026-12-17 (core+frontend), menunggu CI + verifikasi HP |
| S5 | Kasir + keranjang + pembayaran (varian/paket/grosir/tahan/diskon/draf) | ✅ Kode selesai 2026-12-17 (core+frontend, termasuk split/DP/retur gelombang 2), menunggu CI + verifikasi HP |
| S6 | Kas + ledger + void + tutup kas + piutang/hutang + prive/modal | ✅ Kode selesai 2026-12-17 (core+frontend, termasuk batas bon + pratinjau WA), menunggu CI + verifikasi HP |
| S7 | Laporan keuangan + export CSV | ✅ Selesai lokal (2026-12-17, core 43/43; uji device di deploy final) |
| S8 | Auth PIN + backup terenkripsi + uji restore + recovery + Admin Pemulihan | ✅ Selesai lokal (sidik jari bridge menyusul, berlabel; Admin di ~/workspace/usahaku-admin di luar repo) |
| S9 | QRIS dinamis + fullscreen + printer thermal + antrean cetak + logo struk | ✅ Selesai lokal (bridge Bluetooth + uji acquirer/printer nyata = gerbang S12, berlabel jujur) |
| S10 | Foto struk OCR on-device (tesseract.js lokal) + alias + struk dobel + barcode | ✅ Selesai lokal 2026-12-17 (core 59/59, OCR uji sintetis 7/7 baris+harga) |
| S11 | Gelombang 2: template usaha, import CSV, saran harga/margin, daftar belanja, split/DP/retur, batas bon + pengingat WA, notifikasi, penyimpanan, diagnostik | ✅ Selesai lokal 2026-12-17 |
| S12 | Hardening + keystore release + signing terverifikasi + beta 5 pedagang + rilis | 🔄 Hardening lokal selesai 2026-12-17 (font/ikon lokal, code-split, a11y AA, error/draf/jam, CSP, audit secret, migrasi 0001→penuh teruji, core 61/61); tersisa keystore+signing, uji device final, beta 5 pedagang, rilis |

Urutan ini disengaja: shell harus benar di device nyata dulu (S1) sebelum layar fitur
dibangun di atasnya; data layer (S2) sebelum transaksi (S3–S6); laporan (S7) membaca
ledger yang sudah lengkap; auth/backup (S8) sebelum data pengguna beta masuk;
bridge native (S9–S10) setelah alur inti stabil; gelombang 2 (S11) di atas fondasi
yang sudah teruji; hardening dan rilis (S12) terakhir, bukan disisipkan diam-diam.

Sprint boleh berjalan tumpang tindih hanya untuk pekerjaan yang tidak menyentuh
lapisan yang sama (mis. riset bridge printer saat S7 berjalan). Gerbang masuk sprint
berikutnya tetap: acceptance criteria sprint sebelumnya terpenuhi atau deviasinya
dicatat eksplisit dan disetujui Arjuna.

---

## 3. Prinsip arsitektur SOLID per lapisan

SOLID di sini bukan slogan; tiap prinsip diterjemahkan jadi aturan konkret yang bisa
dicek di review. Pelanggaran aturan ini = temuan review, bukan selera.

### 3.1 Peta lapisan

```
┌─────────────────────────────────────────────────────────────┐
│ Frontend React/TS (src/)                                    │
│  features/<fitur>/  components/  hooks/  services/          │
│         │  hanya lewat adapter                              │
│  src/lib/api.ts  ← satu-satunya pintu ke native             │
├─────────────────────────────────────────────────────────────┤
│ Tauri commands tipis (src-tauri/)                           │
│  validasi bentuk input → panggil core → map error           │
│  TIDAK ada logika bisnis, TIDAK ada SQL di sini             │
├─────────────────────────────────────────────────────────────┤
│ Domain core Rust (crates/usahaku-core/)                     │
│  domain/ (aturan bisnis murni) · ledger/ · repo/ (SQLite)   │
│  TIDAK tahu Tauri, TIDAK tahu Android, bisa diuji headless  │
├─────────────────────────────────────────────────────────────┤
│ Bridge native (plugin/modul Android di balik trait/port)    │
│  OCR ML Kit · printer ESC/POS · QRIS · biometrik · barcode  │
└─────────────────────────────────────────────────────────────┘
```

### 3.2 Single Responsibility (SRP) — satu modul, satu alasan berubah

- **Core Rust** dipecah per tanggung jawab, bukan satu `lib.rs` raksasa:
  `domain/` (aturan: HPP, moving average, konversi satuan, split, margin — fungsi
  murni tanpa I/O), `ledger/` (pencatatan entri, void, idempotency), `repo/`
  (akses SQLite per agregat: item, stok, kas, transaksi), `migrations/` (skema saja).
  Modul domain tidak mengimpor `rusqlite`; modul repo tidak memutuskan aturan bisnis.
- **Tauri command** satu command = satu use-case, isinya hanya: terima DTO →
  validasi bentuk (tipe, rentang kasar) → panggil satu fungsi core → kembalikan DTO
  atau error terstruktur. Command yang mulai menghitung HPP atau menyusun SQL
  berarti logika bocor ke lapisan yang salah.
- **Frontend feature-sliced**: `src/features/<fitur>/` (mis. `kasir/`, `stok/`,
  `kas/`, `laporan/`, `pengaturan/`) berisi layar + komponen khusus fitur itu;
  `src/components/` hanya komponen bersama yang benar-benar dipakai ≥2 fitur
  (tombol, bottom sheet, searchable select, empty state, toast);
  `src/hooks/` hook bersama; `src/services/` layanan frontend non-UI
  (format rupiah/tanggal, antrean cetak sisi UI, preferensi tema).
  Fitur tidak mengimpor internal fitur lain; komunikasi antar-fitur lewat
  komponen bersama, hook bersama, atau `api.ts`.
- Satu file layar tidak sekaligus: mengambil data, menghitung total, dan menggambar
  300 baris JSX. Pisahkan: hook data (`useKasirCart`), perhitungan murni
  (`cartMath.ts`, teruji unit), komponen presentasi.

### 3.3 Open/Closed (OCP) — tambah kemampuan tanpa mengubah yang sudah teruji

- **Bridge native di balik port/trait**: core dan frontend bergantung pada kontrak
  (`OcrPort`, `PrinterPort`, `QrisPort`, `BiometricPort`, `BarcodePort`), bukan pada
  ML Kit/ESC-POS/Android API langsung. Implementasi Android adalah adapter di balik
  kontrak itu. Menambah printer merek lain atau mengganti mesin OCR = adapter baru,
  bukan membongkar alur kasir/belanja.
- **Metode pembayaran** (tunai, QRIS, bon, split, DP) adalah varian di balik satu
  kontrak penyelesaian pembayaran di core; menambah metode tidak mengubah
  perhitungan keranjang.
- **Jenis entri ledger** ditambah sebagai varian baru + aturan void-nya, bukan
  dengan mengedit perilaku entri lama yang sudah tercatat di database pengguna.
- **Migrasi skema hanya maju**: file migrasi baru bernomor berikutnya; migrasi yang
  sudah pernah jalan di device pengguna tidak pernah diedit.
- **Template jenis usaha (S11)** adalah data (daftar item/satuan awal), bukan cabang
  `if` per jenis usaha di kode.

### 3.4 Liskov Substitution (LSP) — pengganti harus berperilaku sama

- Adapter palsu/mock untuk port native (dipakai di test dan pratinjau browser)
  wajib memenuhi kontrak yang sama, termasuk bentuk error-nya: OCR gagal, printer
  tidak terhubung, biometrik ditolak — semua harus bisa disimulasikan mock dengan
  hasil yang sama seperti adapter asli, supaya UI yang lulus test tidak kaget di HP.
- Implementasi `api.ts` untuk pratinjau browser (data contoh berlabel) tidak boleh
  diam-diam berhasil untuk operasi yang di device akan gagal; kegagalan harus
  muncul sebagai error yang sama bentuknya.

### 3.5 Interface Segregation (ISP) — kontrak kecil per kebutuhan

- `src/lib/api.ts` adalah fasad, tapi di dalamnya terpecah per domain
  (`api.items`, `api.stock`, `api.cashier`, `api.cash`, `api.reports`,
  `api.backup`, `api.native`) dengan tipe DTO masing-masing. Layar kasir tidak
  mengimpor seluruh permukaan API hanya untuk mengambil daftar item.
- Command Tauri menerima DTO sempit per use-case, bukan satu struct raksasa
  "simpan transaksi apa pun" dengan 30 field opsional.
- Komponen bersama menerima props sempit (nilai + callback), bukan objek domain
  utuh yang membuatnya tahu terlalu banyak.

### 3.6 Dependency Inversion (DIP) — bergantung pada abstraksi

- **Frontend → native hanya lewat `src/lib/api.ts`.** Tidak ada `invoke()` Tauri,
  tidak ada `@tauri-apps/*` yang diimpor langsung dari fitur/komponen/hook.
  Ini membuat UI bisa diuji dan dipratinjau di browser dengan adapter mock, dan
  perubahan nama/bentuk command hanya menyentuh satu file.
- **Core tidak bergantung pada Tauri/Android.** Arah dependensi: `src-tauri`
  bergantung pada `usahaku-core`, tidak pernah sebaliknya. Core menerima port
  (trait) untuk hal yang butuh dunia luar (waktu, pembangkit id, enkripsi backup)
  supaya test deterministik.
- **Domain tidak bergantung pada SQLite.** Aturan bisnis menerima data yang sudah
  dibaca repo dan mengembalikan keputusan/entri ledger; repo yang menyimpan.
  Dengan begitu invariant HPP/moving average/split diuji tanpa database, dan
  invariant ledger diuji dengan database in-memory.

### 3.7 Aturan lintas lapisan

- **Error terstruktur, bukan string bebas.** Core mengembalikan kode error stabil
  (mis. `VOID_ALREADY_DONE`, `INSUFFICIENT_STOCK`, `SPLIT_TOTAL_MISMATCH`) +
  pesan Bahasa Indonesia sederhana untuk pengguna. Frontend memetakan kode →
  tampilan; tidak menebak dari teks pesan.
- **DTO di batas, tipe domain di dalam.** Yang menyeberang command/`api.ts` adalah
  DTO serialisasi (integer rupiah, mili-satuan, string ISO untuk waktu); tipe
  domain Rust/TS tidak bocor apa adanya ke lapisan lain.
- **Satu sumber kebenaran untuk format.** Format rupiah, qty, tanggal hanya di
  `src/services/format.ts` (frontend) dan padanannya di core bila perlu;
  `tabular-nums` wajib di semua angka uang/qty/tanggal (DESIGN.md §6).
- **Tidak ada logika bisnis di JSX.** Total, HPP, margin, sisa bon dihitung di
  core (sumber kebenaran) atau fungsi murni teruji di frontend untuk pratinjau —
  dan hasil akhir yang disimpan selalu hasil core.
- **Test mengikuti lapisan**: domain murni → unit test Rust; ledger/repo →
  test invariant dengan SQLite in-memory; command → test tipis pemetaan DTO/error;
  frontend → unit test fungsi murni + hook, dan uji visual/device untuk layar.

---

## 4. Definition of Done global

Sebuah sprint (dan tiap item di dalamnya) baru disebut selesai bila **semua** ini
terpenuhi. "Kode sudah ditulis" bukan selesai.

1. **Fungsi**: acceptance criteria sprint terpenuhi dan bisa ditunjukkan, bukan
   diklaim. Placeholder yang digantikan fitur nyata sudah hilang dari layar itu;
   placeholder yang masih ada tetap berlabel jujur.
2. **Test**: test baru untuk aturan/invariant yang disentuh; seluruh suite lama
   tetap hijau. Invariant DESIGN.md §7 yang relevan dibuktikan test otomatis,
   bukan uji manual sekali.
3. **Build**: `npm run build` (tsc + vite) PASS; `cargo test -p usahaku-core` PASS;
   CI GitHub Actions hijau dan menghasilkan artefak APK untuk sprint itu.
4. **Device**: perubahan UI/alur diuji di HP Android nyata (minimal HP Arjuna;
   HP kelas bawah mulai S12/beta). Temuan device dicatat dan ditutup atau
   dijadwalkan eksplisit — tidak dibiarkan menggantung tanpa catatan.
5. **Visual**: mengikuti DESIGN.md §6 (clean-ui mobile, tombol utama solid,
   target sentuh ≥44px, tabular-nums, tema Sistem/Terang/Gelap) dan ditutup
   **Delivery Gate PASS/FAIL** tertulis. FAIL berarti belum selesai, dengan
   daftar perbaikan konkret.
6. **Data aman**: migrasi skema (bila ada) teruji dari versi sebelumnya dengan
   data contoh; tidak ada jalur yang menghapus/menimpa data pengguna tanpa
   konfirmasi dan jalan pulang (void/backup).
7. **Dokumentasi**: README/DESIGN/plan diperbarui bila keadaan berubah (status
   sprint, celah jujur, keputusan baru). Keputusan desain baru butuh persetujuan
   Arjuna dan catatan revisi di DESIGN.md.
8. **Tidak ada klaim berlebih**: signed hanya setelah `apksigner verify` pada
   artefak final; QRIS hanya "teruji" setelah uji e-wallet/bank + acquirer;
   OCR/printer/biometrik hanya "berfungsi" setelah terbukti di device.

### 4.1 Gerbang rilis (semua wajib sebelum rilis publik, dirinci di S12)

- **Delivery Gate** anti-slop During PASS untuk seluruh layar v1.
- **Uji device**: HP kelas bawah (RAM/storage terbatas) menjalankan alur inti
  (belanja → produksi → kasir → tutup kas → laporan) tanpa crash/ANR, dalam
  mode pesawat (offline penuh terbukti).
- **Backup/restore**: backup terenkripsi PIN dibuat di satu device, direstore di
  device lain, data utuh; backup tanpa PIN ditolak; restore backup rusak/PIN
  salah gagal dengan pesan jelas tanpa merusak data yang ada.
- **QRIS acquirer**: QR dinamis hasil generate dipindai dan dibayar sukses lewat
  minimal satu e-wallet dan satu aplikasi bank, dan terkonfirmasi pada acquirer/
  merchant sungguhan; nominal dan nama merchant benar.
- **Signing**: APK/AAB release ditandatangani keystore release, diverifikasi
  `apksigner verify` pada artefak final, dan keystore + kredensialnya sudah
  ter-backup aman di luar repo (kehilangan keystore = tidak bisa update lagi).
- **Beta**: 5 pedagang memakai versi beta untuk usaha nyata; temuan kritis
  (data hilang/salah hitung/tidak bisa transaksi) nol sebelum rilis.
- **Keputusan final Arjuna**: nama aplikasi, identifier, ikon brand, dan
  keputusan enkripsi database/master key (DESIGN.md §4) sudah diputuskan.

---

## 5. Sprint-by-sprint

Format tiap sprint: **Tujuan · Scope · Deliverable · Acceptance criteria ·
Verifikasi · Risiko + mitigasi**. Acceptance criteria ditulis terukur: angka,
perilaku yang bisa diamati, atau test yang harus hijau.

---

### S0 — Scaffold ✅ Selesai

**Tujuan.** Fondasi berdiri dan terbukti bisa dibangun jadi APK yang terinstall,
sebelum fitur apa pun ditulis.

**Scope (sudah dikerjakan).** Struktur repo Tauri v2 + React/TS/Tailwind v4;
crate `usahaku-core` (rusqlite bundled, migrasi `0001_init.sql`, inti ledger);
shell UI nav + urutan Pengaturan terkunci + tema; `src/lib/api.ts` sebagai
adapter awal; skrip patch signing Gradle; workflow CI Android; DESIGN.md terkunci.

**Deliverable.** Repo publik `arjunapanji21/usahaku`; CI run #3 sukses; APK debug
±120 MB terinstall di HP Arjuna.

**Acceptance criteria (terpenuhi).** `cargo test -p usahaku-core` 11/11 PASS;
`npm run build` PASS; CI hijau menghasilkan APK; APK terinstall dan terbuka di HP.

**Verifikasi.** Test invariant lokal, build frontend lokal, CI GitHub Actions,
install manual di HP Arjuna (menghasilkan temuan S1).

**Risiko + mitigasi.** Lapisan Tauri belum ter-compile di mesin scaffold (tidak ada
webkit2gtk) → dibuktikan lewat CI Android, bukan diklaim dari lokal. Ukuran APK
debug 120 MB → diukur ulang di S12 (release + optimasi), bukan ditebak sekarang.

---

### S1 — Shell + safe-area + paritas visual prototype ✅ Selesai

**Tujuan.** Shell aplikasi benar dan nyaman di HP nyata, setara prototype
gelombang 2, sehingga layar fitur S2+ dibangun di atas fondasi visual yang sudah
lulus di device — bukan di atas shell yang headernya tertutup status bar.

**Scope.**
- Safe-area: header tidak tertutup status bar; nav bawah tidak tertutup gesture
  bar; berlaku portrait, dan tidak rusak saat keyboard muncul.
- Header: tombol Lonceng menjadi ikon (bukan teks raksasa), target sentuh ≥44px,
  membuka notifikasi lokal (daftar boleh kosong berlabel; isi notifikasi nyata
  menyusul fitur terkait).
- Nav bawah Beranda | Stok | + | Kas | Pengaturan: kelima item utuh terlihat
  (Pengaturan tidak terpotong), masing-masing berikon + label, state aktif jelas,
  tombol `+` membuka pilihan Kasir / Foto Struk Belanja / Belanja Manual /
  Produksi (tujuan masih placeholder berlabel sampai sprint-nya).
- Skala tipografi sesuai prototype: judul, isi, label, angka; tidak ada teks
  raksasa; `tabular-nums` untuk angka.
- Placeholder tidak lagi mendominasi: layar yang belum dibangun menampilkan
  empty state DESIGN.md §6 (penjelasan + satu CTA bila relevan + label
  "belum dibangun"), bukan blok placeholder memenuhi layar.
- Paritas visual prototype gelombang 2 untuk shell: permukaan slate/zinc,
  aksen emerald, border 1px, kartu KPI satu permukaan, tombol utama solid,
  tema Sistem (default)/Terang/Gelap berfungsi di device.
- Sinkronkan README dengan baseline nyata (repo + CI + APK debug sudah ada).
- Tetapkan token desain bersama (warna, spacing, radius, skala teks) di satu
  tempat agar fitur S2+ tidak mengarang gaya sendiri-sendiri.

**Deliverable.** APK debug baru dari CI dengan shell terkoreksi; catatan Delivery
Gate S1; README tersinkron.

**Acceptance criteria.**
1. Di HP Arjuna: header utuh di bawah status bar, nav bawah utuh di atas gesture
   bar, kelima item nav terlihat penuh dengan ikon + label, tidak ada teks
   terpotong pada lebar layar HP tersebut.
2. Tombol Lonceng berupa ikon ≤24px visual dengan area sentuh ≥44×44px dan bisa
   diketuk membuka layar/panel notifikasi.
3. Skala teks shell sama dengan prototype (judul layar, label nav, isi) — tidak
   ada elemen teks yang tampil >1,5× ukuran prototype-nya.
4. Tema Sistem mengikuti tema HP; Terang/Gelap bisa dipilih dan bertahan setelah
   aplikasi ditutup-buka.
5. Tidak ada layar shell yang didominasi placeholder: tiap layar belum-dibangun
   menunjukkan empty state berlabel jujur.
6. Delivery Gate S1 PASS tertulis.

**Verifikasi.** Build lokal PASS; CI hijau + APK debug; install dan cek visual di
HP Arjuna (screenshot sebelum/sesudah untuk header, nav, lonceng); cek tema
terang/gelap; `cargo test` tetap 11/11 (S1 tidak menyentuh core — bila menyentuh,
suite tetap hijau).

**Risiko + mitigasi.**
- Safe-area berbeda antar merek HP/Android versi → gunakan inset resmi
  (CSS `env(safe-area-inset-*)` / window insets Android), bukan padding tebak;
  uji minimal di HP Arjuna dan satu HP lain bila tersedia.
- WebView Tauri merender skala berbeda dari browser prototype → tetapkan ukuran
  dalam token dan buktikan di device, bukan menyamakan angka CSS membabi buta.
- Perbaikan shell melebar jadi redesign → scope dikunci ke temuan device +
  paritas prototype; ide visual baru dicatat, bukan dikerjakan di S1.

---

### S2 — Data layer nyata: profil, item, dashboard SQLite ✅ Kode selesai, verifikasi device menyusul

**Tujuan.** Aplikasi berhenti menampilkan data contoh: profil toko, daftar item,
dan angka Beranda dibaca/ditulis sungguhan ke SQLite lewat core dan `api.ts`.

**Scope.**
- Profil lokal: nama pemilik, nama toko, jenis usaha, kas awal — dibuat saat
  onboarding pertama, bisa diubah di Pengaturan > Pengaturan Toko. (PIN menyusul
  S8; S2 profil tanpa kunci, dan itu dinyatakan jujur di UI/dokumen.)
- Item: tambah/ubah/nonaktifkan item (nama, satuan dasar, harga jual, harga beli
  terakhir, stok awal sebagai entri ledger pembuka — bukan edit angka stok).
- Beranda dari data nyata: KPI satu permukaan (penjualan hari ini, kas, stok
  menipis), chart tren penjualan 7 hari, aktivitas terakhir bisa diketuk ke
  detail. Selama belum ada transaksi, angka nol/empty state jujur.
- Layar Stok membaca daftar item + stok hasil ledger; pencarian item dasar.
- Command Tauri tipis + DTO untuk profil/item/dashboard; `api.ts` terpecah per
  domain (`api.profile`, `api.items`, `api.dashboard`); mock browser berlabel.
- Migrasi skema bila perlu (nomor berikutnya, hanya maju).

**Deliverable.** APK debug: onboarding profil → tambah item → Beranda dan Stok
menampilkan data itu setelah aplikasi ditutup-buka (persisten di SQLite).

**Acceptance criteria.**
1. Profil dan item yang dibuat tetap ada setelah aplikasi ditutup paksa dan
   dibuka lagi; tidak ada data contoh yang muncul sebagai data pengguna.
2. Stok awal tercatat sebagai entri ledger; stok tampil = hasil ledger, dan
   mengubah nama/harga item tidak mengubah stok.
3. KPI Beranda = 0/empty state jujur sebelum ada transaksi; setelah entri uji,
   KPI dan chart 7 hari sama persis dengan isi ledger (dibuktikan test core +
   cek manual satu skenario).
4. Item nonaktif tidak muncul di pilihan transaksi, tapi riwayatnya tetap terbaca.
5. Semua akses data frontend lewat `api.ts`; tidak ada `invoke()` di luar file itu
   (dicek grep di review).

**Verifikasi.** Unit test core untuk repo profil/item + agregasi dashboard;
test pemetaan DTO/error command; build + CI hijau; uji device: onboarding,
tambah item, tutup-buka aplikasi, data utuh.

**Risiko + mitigasi.**
- Skema awal ternyata kurang untuk fitur S3–S6 → migrasi bernomor sejak sekarang;
  jangan mengedit `0001_init.sql` setelah ada device yang memakainya.
- Dashboard lambat saat ledger besar → agregasi di SQL dengan indeks sejak S2;
  ukur dengan data uji ribuan entri, bukan menunggu keluhan beta.
- Onboarding terasa berat untuk pedagang minim teknologi → form pendek, bahasa
  sederhana, bisa dilewati sebagian (kas awal boleh 0), sesuai DESIGN.md §6.

---

### S3 — Belanja manual + stok + searchable select + satuan konversi/moving average/opname ✅ Kode selesai, verifikasi device menyusul

**Tujuan.** Jalur masuk bahan lengkap dan benar hitungannya: belanja tercatat,
stok bertambah dalam satuan pakai, harga rata-rata bergerak menggerakkan nilai
stok, dan opname bisa mengoreksi stok secara beralasan.

**Scope.**
- Belanja Manual: pilih item, qty + satuan beli, harga beli per satuan beli,
  supplier (opsional), bayar tunai atau hutang supplier (pencatatan hutangnya;
  pelunasan penuh di S6), tanggal; simpan atomik + idempotency key.
- **Searchable select** nama item (komponen bersama): yang sering dipakai tampil
  dulu, meta stok + harga terakhir, tambah item baru dari hasil kosong tanpa
  keluar alur.
- **Satuan konversi beli↔pakai** per item (mis. 1 karung = 25 kg; 1 dus = 12 pcs):
  stok dan pemakaian selalu dalam satuan dasar/pakai; konversi eksplisit, tidak
  ditebak aplikasi.
- **Harga rata-rata bergerak (moving average)**: tiap belanja memperbarui harga
  rata-rata per satuan pakai; nilai stok = stok × rata-rata.
- **Opname/penyesuaian beralasan**: stok fisik diinput, selisih tercatat sebagai
  entri penyesuaian beralasan (rusak, hilang, salah catat, dll.), bukan edit stok.
- Riwayat belanja + detail; void belanja beralasan (membalik stok + kas/hutang,
  void kedua ditolak) — memakai mekanisme ledger yang sudah teruji di core.
- Peringatan stok menipis/habis di Stok dan Beranda (ambang per item).

**Deliverable.** APK debug: belanja manual end-to-end mengubah stok, rata-rata
harga, dan kas/hutang secara konsisten; opname tercatat beralasan.

**Acceptance criteria.**
1. Skenario hitung teruji otomatis: stok 10 kg @ rata-rata Rp14.000, belanja
   1 karung (25 kg) seharga Rp400.000 → stok 35 kg, rata-rata baru sesuai rumus
   moving average; angka di layar sama dengan hasil test core.
2. Konversi satuan konsisten: belanja dalam satuan beli, stok tampil dalam satuan
   pakai (dan satuan beli bila relevan), tanpa sisa pembulatan yang mengubah
   nilai uang (qty mili-satuan, uang integer).
3. Opname selisih −2 kg beralasan "rusak" mengurangi stok tepat 2 kg, tercatat di
   riwayat, dan tidak mengubah kas.
4. Void belanja mengembalikan stok + kas/hutang seperti sebelum belanja; void
   kedua pada transaksi yang sama ditolak dengan pesan jelas.
5. Dobel-ketuk tombol simpan (idempotency) menghasilkan tepat satu transaksi.
6. Searchable select: item sering dipakai di atas, meta stok/harga tampil, tambah
   baru dari hasil kosong langsung terpilih di form belanja.

**Verifikasi.** Unit test domain (konversi, moving average) + test invariant
ledger (void, idempotency, opname); build + CI; uji device satu siklus belanja
nyata (termasuk satuan karung→kg) dan opname.

**Risiko + mitigasi.**
- Pengguna bingung satuan beli vs pakai → label eksplisit di form ("beli per
  karung, stok dihitung per kg"), contoh konversi tampil sebelum simpan.
- Harga beli per satuan beli disalahartikan per satuan pakai (pelajaran KasirHPP)
  → form menanyakan harga sesuai cara pengguna membeli, aplikasi yang mengonversi.
- Moving average dengan stok nol/negatif → aturan eksplisit di domain + test
  kasus tepi (stok habis lalu belanja lagi, opname ke nol).

---

### S4 — Produksi + HPP ✅ Kode selesai, verifikasi device menyusul

**Tujuan.** Produksi mengubah bahan+kemasan menjadi produk jadi dengan HPP/pcs
yang benar menurut model satu biaya satu pintu.

**Scope.**
- Resep/BOM sederhana per produk: bahan + kemasan per batch/pcs, dalam satuan
  pakai; bisa diubah, perubahan tidak mengubah HPP batch lama.
- Produksi: pilih produk, jumlah batch/pcs hasil → bahan terpotong dari stok
  (ledger), produk jadi bertambah ke stok, HPP/pcs = total biaya bahan+kemasan
  terpakai ÷ pcs hasil, memakai harga rata-rata bergerak saat produksi.
- Peringatan bahan tidak cukup sebelum simpan, dengan pilihan jelas (batal /
  catat belanja dulu); stok tidak boleh minus diam-diam.
- Riwayat produksi + detail (bahan terpakai, HPP/pcs); void produksi beralasan
  membalik bahan + produk jadi.
- Gas/listrik **tidak** masuk produksi/HPP (biaya operasional di Kas, S6) dan
  tidak ada Pengaturan > Biaya Produksi — ditegaskan di UI bila perlu dengan
  penjelasan singkat.

**Status implementasi (2026-12-17).** Core + `src/lib/api.ts` selesai lebih dulu
(cargo 34/34); frontend `src/features/produksi.tsx`: daftar menu+resep, edit resep
(searchable select bahan/kemasan, qty per hasil resep), produksi dengan preview
kebutuhan vs stok + estimasi HPP + peringatan kurang/tidak sebanding, HPP/pcs +
harga jual editable + margin live dari HPP terakhir, riwayat + detail + void
beralasan, penjelasan gas/listrik di Kas. Build PASS; preview mock 390×844
terang+gelap terverifikasi screenshot. APK/CI/uji HP menyusul.

**Deliverable.** APK debug: produksi end-to-end dengan HPP/pcs tampil dan
tersimpan per batch, siap dipakai kasir (S5) dan laporan (S7).

**Acceptance criteria.**
1. Skenario hitung teruji: resep 10 pcs memakai bahan A 2 kg @ rata-rata
   Rp15.000 + kemasan 10 pcs @ Rp500 → HPP/pcs Rp3.500; stok bahan berkurang
   tepat, stok produk bertambah 10, HPP tersimpan pada batch.
2. Produksi yang bahannya kurang ditolak/diperingatkan sebelum simpan; tidak ada
   stok minus tanpa entri penyesuaian beralasan.
3. Mengubah resep/harga bahan setelah produksi tidak mengubah HPP batch lama.
4. Void produksi mengembalikan bahan dan mengurangi produk jadi; void kedua
   ditolak; void ditolak/diperingatkan bila produk batch itu sudah terjual
   sebagian (aturan eksplisit, bukan diam-diam).
5. Kemasan terpotong dari stok sama seperti bahan (satu pintu), terbukti di
   riwayat stok kemasan.

**Verifikasi.** Unit test domain HPP + test ledger produksi/void; build + CI;
uji device: satu produk nyata dari belanja (S3) → produksi → cek stok & HPP.

**Risiko + mitigasi.**
- Resep terasa rumit untuk pedagang → mulai dari resep per batch yang sederhana,
  bahasa "bahan untuk sekali buat", bukan istilah manufaktur.
- HPP berubah karena rata-rata bergerak membuat harga jual terasa tidak stabil →
  tampilkan HPP batch terakhir + rata-rata, saran harga menyusul S11.
- Hasil produksi tidak selalu persis resep (susut) → v1: jumlah hasil aktual
  diinput pengguna dan HPP dihitung dari hasil aktual; catatan waste/yield
  adalah gelombang 4, bukan v1.

---

### S5 — Kasir + keranjang + pembayaran (varian/paket/grosir/tahan/diskon/draf) ✅ Kode selesai, verifikasi device menyusul

**Tujuan.** Penjualan harian bisa dilayani cepat dan benar: menu, keranjang,
pembayaran tunai/QRIS-manual/bon, tanpa kehilangan keranjang saat aplikasi
terganggu.

**Scope.**
- Kasir: menu dan keranjang/bayar terpisah; pencarian item; grid/list item
  dengan harga; banner keranjang hanya bila berisi; scan barcode menyusul S10
  (tombolnya placeholder berlabel sampai S10).
- Keranjang: tambah/kurang qty, catatan per item bila perlu, **varian** (harga
  berbeda per varian), **paket/bundel** (harga paket, stok komponen terpotong),
  **harga grosir** (ambang qty), **diskon** per item dan/atau total (nominal/
  persen, tercatat, bukan mengubah harga master).
- **Tahan pesanan**: keranjang disimpan sebagai pesanan tertahan bernama/nomor,
  bisa dilanjutkan; **draf keranjang autosave**: keranjang aktif tersimpan
  otomatis dan pulih setelah aplikasi ditutup/crash.
- Pembayaran v1 tahap ini: tunai (uang diterima + kembalian), QRIS konfirmasi
  manual (QR dinamis penuh S9), bon/piutang (tercatat, saldo tidak berubah
  sampai dibayar — pelunasan & batas bon S6/S11). Split/DP/retur menyusul S11;
  struktur pembayaran di core sudah berbentuk varian agar S11 tidak membongkar S5.
- Simpan penjualan atomik: stok berkurang, kas/piutang tercatat, HPP batch
  terpakai tercatat untuk laporan; idempotency anti dobel-ketuk.
- Struk: ringkasan transaksi di layar; cetak thermal menyusul S9 (antrean cetak
  dirancang di S9, bukan ditambal di S5).
- Riwayat penjualan + detail; void penjualan beralasan (stok+kas kembali).

**Status implementasi (2026-12-17).** Frontend `src/features/kasir.tsx` +
`paket.tsx` + detail/retur di `transaksi.tsx`: grid/list menu+paket, pencarian,
barcode manual (scan berlabel S10), varian, keranjang terpisah + banner, diskon
item/total nominal/persen, tahan pesanan bernama, draf autosave + banner pulih,
tunai pecahan+kembalian, QRIS manual, bon + batas + override beralasan, split
tunai+QRIS exact, DP (buat dari keranjang, bayar sisa, settle jadi penjualan),
retur sekali per penjualan dari detail, struk pratinjau (logo/cetak berlabel S9),
riwayat + detail + void; kelola paket/varian/grosir/barcode dari Stok → Menu.
Split/DP/retur yang di plan awal menyusul S11 sudah ikut dibangun (gelombang 2).
Build PASS; preview mock terverifikasi screenshot + uji alur (barcode, grosir di
ambang, draf pulih setelah reload, settle DP, retur). APK/CI/uji HP menyusul.

**Deliverable.** APK debug: jualan end-to-end dari menu sampai bayar dan riwayat,
termasuk varian/paket/grosir/tahan/diskon/draf.

**Acceptance criteria.**
1. Penjualan tunai: total, kembalian, pengurangan stok, dan penambahan kas sama
   persis dengan hitungan manual skenario uji; tercatat satu kali walau tombol
   bayar diketuk dua kali.
2. Varian terjual pada harga variannya; paket mengurangi stok semua komponen;
   harga grosir berlaku tepat pada ambang qty dan kembali normal di bawahnya;
   diskon tercatat terpisah dari harga master.
3. Pesanan tertahan bisa dilanjutkan dan diselesaikan; draf keranjang pulih utuh
   setelah aplikasi ditutup paksa di tengah transaksi.
4. Penjualan bon tidak mengubah saldo kas; piutang tercatat atas nama pembeli.
5. Void penjualan mengembalikan stok + kas; void kedua ditolak.
6. Kasir tetap responsif dengan katalog uji ≥500 item (pencarian dan tambah ke
   keranjang tanpa jeda terasa; diukur, bukan dirasa — catat angka di catatan
   sprint).

**Verifikasi.** Unit test domain keranjang/harga (varian/paket/grosir/diskon) +
test ledger penjualan/void/bon; build + CI; uji device: skenario jualan jam
ramai simulasi (beberapa transaksi berurutan, tahan + lanjut, tutup paksa di
tengah keranjang).

**Risiko + mitigasi.**
- Kasir lambat = pedagang kembali ke catatan kertas → target sentuh besar,
  langkah sesedikit mungkin, ukur waktu dari buka kasir sampai bayar pada
  skenario uji; optimasi hanya dari hasil ukur.
- Aturan harga bertumpuk (grosir + diskon + paket) membingungkan → urutan
  penerapan harga ditulis eksplisit di domain + test kombinasi; total akhir
  selalu tampil sebelum bayar.
- Stok produk jadi habis tapi tetap terjual → peringatan stok tidak cukup
  sebelum bayar, keputusan pengguna tercatat; tidak minus diam-diam.

---

### S6 — Kas + ledger + void + tutup kas + piutang/hutang + prive/modal ✅ Kode selesai, verifikasi device menyusul

**Tujuan.** Uang usaha terkendali penuh: semua arus kas tercatat di ledger,
bon/hutang bisa dilunasi, tutup kas harian membuktikan selisih, dan uang
pemilik terpisah dari laba.

**Scope.**
- Layar Kas: saldo hasil ledger, daftar mutasi, **Catat Biaya** (termasuk
  gas/listrik sebagai biaya operasional — satu pintu) dan **Catat Pendapatan**
  lain, tombol solid sesuai DESIGN.md §6.
- Ledger kas+stok tampil sebagai riwayat yang bisa ditelusuri ke transaksi asal;
  **void beralasan** untuk entri yang boleh di-void, anti-dobel, entri pembalik
  terlihat (bukan baris hilang).
- **Tutup kas**: saldo menurut aplikasi vs uang fisik dihitung pengguna,
  selisih tercatat beralasan; riwayat tutup kas; kas awal periode berikutnya
  jelas.
- **Piutang/bon**: daftar per pembeli, pelunasan sebagian/penuh, umur bon;
  saldo kas hanya berubah saat dibayar. (Batas bon + pengingat WA di S11.)
- **Hutang supplier**: daftar per supplier dari belanja hutang (S3), pembayaran
  sebagian/penuh; saldo hanya berubah saat dibayar.
- **Prive/modal pemilik**: catat ambil uang (prive) dan tambah modal; mengubah
  saldo, tidak mengubah laba; tampil terpisah di laporan (S7).

**Status implementasi (2026-12-17).** Frontend `src/features/kas.tsx`: saldo
tunai laci + QRIS + total, Catat Biaya/Pendapatan solid 68px + prive/modal,
kategori (Gas/Listrik/dll + tambah kategori), riwayat ledger + detail + void,
tutup kas (expected tunai, fisik, selisih live, catatan wajib bila selisih,
riwayat closing), piutang per pelanggan (sisa, jatuh tempo, batas bon editable,
bayar sebagian/lunas alokasi tertua + pratinjau alokasi, pratinjau pesan WA sopan
+ salin teks), hutang supplier bayar sebagian/lunas. Batas bon + pengingat WA
yang di plan awal menyusul S11 sudah ikut dibangun. Build PASS; preview mock
terverifikasi screenshot + uji alur (catat biaya, bayar bon/hutang sebagian,
tutup kas pas). APK/CI/uji HP menyusul.

**Deliverable.** APK debug: satu hari usaha penuh bisa ditutup kasnya dan semua
saldo bisa dijelaskan dari ledger.

**Acceptance criteria.**
1. Saldo kas di layar selalu = jumlah entri ledger (test core + skenario manual);
   tidak ada jalan mengedit saldo langsung.
2. Bon Rp50.000 belum dibayar: saldo tidak berubah; dibayar Rp20.000: saldo naik
   tepat Rp20.000, sisa bon Rp30.000.
3. Hutang supplier berperilaku sama dari sisi pembayaran keluar.
4. Prive Rp100.000 menurunkan saldo tanpa mengubah laba; modal Rp500.000 menaikkan
   saldo tanpa mengubah laba (dibuktikan test + tampil benar di laporan S7).
5. Tutup kas dengan selisih −Rp5.000 mencatat selisih itu beralasan dan riwayatnya
   terbaca; tutup kas tanpa selisih tercatat bersih.
6. Void entri kas menghasilkan entri pembalik beralasan; void kedua ditolak.

**Verifikasi.** Test invariant core (bon/hutang/prive/modal/tutup kas/void —
sebagian sudah hijau sejak scaffold, diperluas ke jalur UI/command); build + CI;
uji device: siklus hari penuh belanja→produksi→jual→biaya→tutup kas.

**Risiko + mitigasi.**
- Istilah akuntansi membingungkan → bahasa layar sederhana ("Bon pelanggan",
  "Hutang ke supplier", "Ambil uang pemilik"); istilah formal hanya di laporan
  dengan penjelasan.
- Tutup kas terasa menghakimi saat selisih → bahasa netral, selisih dicatat
  bukan dilarang; tujuannya kejujuran angka, bukan memaksa nol.
- Pelunasan sebagian salah alokasi → alokasi ke bon tertua secara default,
  tampil jelas sebelum simpan, tercatat per pembayaran.

---

### S7 — Laporan keuangan + export CSV ✅ Selesai lokal 2026-12-17

**Tujuan.** Pemilik bisa menjawab "usaha saya untung berapa?" dari data ledger
sendiri, dan membawa datanya keluar kapan pun.

**Scope.**
- Pengaturan > Laporan Keuangan: periode (hari ini, 7 hari, 30 hari, bulan ini,
  rentang bebas); **Penjualan − HPP = Untung Kotor; − Biaya Operasional
  (termasuk gas/listrik) = Untung Bersih**; prive/modal tampil terpisah, bukan
  bagian laba; bon/hutang tampil sebagai posisi, bukan pendapatan/biaya.
- Insight biaya jalan usaha per pcs terjual (30 hari) dengan label jelas bahwa
  itu sudah termasuk di laporan dan tidak boleh ditambah dua kali (DESIGN.md §3).
- Rincian pendukung: penjualan per produk, biaya per kategori, HPP per produk;
  angka bisa ditelusuri ke transaksi (drilldown penuh "kenapa angka ini?" adalah
  gelombang 3; v1 cukup rincian + tautan ke riwayat terkait).
- **Export CSV**: penjualan, belanja, mutasi kas, stok, piutang/hutang — file
  dibagikan lewat share sheet Android; export hanya setelah aplikasi terbuka
  (menghormati kunci S8 bila sudah aktif).
- Chart tren penjualan 7 hari di Beranda memakai agregasi yang sama dengan
  laporan (satu sumber hitung, bukan dua rumus).

**Deliverable.** APK debug: laporan periode apa pun cocok dengan ledger, CSV
terexport dan terbaca di spreadsheet.

**Acceptance criteria.**
1. Skenario sebulan data uji: Untung Kotor dan Untung Bersih di layar sama persis
   dengan hitungan manual dari ledger; prive/modal/bon belum dibayar tidak
   menggeser laba.
2. Gas/listrik yang dicatat di Kas muncul di Biaya Operasional, tidak muncul di
   HPP; kemasan muncul di HPP, tidak dobel di operasional.
3. Export CSV tiap jenis: jumlah baris dan total kolom uang sama dengan laporan
   periode yang sama; file terbuka benar di spreadsheet (pemisah, angka integer
   rupiah, tanggal terbaca).
4. Laporan periode kosong menampilkan empty state jujur, bukan angka nol yang
   menyamar sebagai hasil usaha.
5. Laporan 30 hari dengan data uji ribuan transaksi tampil <2 detik di HP uji
   (diukur; bila gagal, optimasi query adalah bagian sprint ini).

**Verifikasi.** Unit test agregasi laporan + export; build + CI; uji device:
bandingkan laporan dengan catatan manual satu hari simulasi, export dan buka CSV.

**Risiko + mitigasi.**
- Angka laporan tidak dipercaya karena tidak bisa ditelusuri → rincian per
  kategori/produk + tautan riwayat sejak v1; bahasa penjelasan di tiap baris.
- CSV berantakan di Excel locale Indonesia → uji buka file hasil export sungguhan;
  pilih pemisah/format yang terbukti terbaca, catat keputusannya.
- HPP laporan memakai harga sekarang, bukan HPP batch saat terjual → HPP yang
  tercatat saat penjualan (S5) yang dipakai; test membuktikannya.

---

### S8 — Auth PIN + backup terenkripsi + uji restore + recovery + Admin Pemulihan ✅ Selesai lokal 2026-12-17

**Tujuan.** Data usaha terkunci dan bisa dipindah/dipulihkan dengan aman, tanpa
mengunci pemilik dari datanya sendiri. Mengimplementasikan DESIGN.md §4 persis.

**Scope.**
- Profil lokal + **PIN 6 digit**: PIN lemah ditolak, konfirmasi wajib, lockout
  setelah 5× salah, **sidik jari** (biometrik di balik `BiometricPort`) sebagai
  pembuka alternatif; layar kunci hanya PIN/sidik jari/Lupa PIN; Kunci Aplikasi
  = logout; import hanya onboarding + Pengaturan setelah terbuka; export hanya
  setelah terbuka.
- Keputusan v1 ditegakkan: PIN = kunci aplikasi + proteksi file backup, bukan
  enkripsi database penuh; evaluasi ulang enkripsi database/master key adalah
  gerbang S12 sebelum rilis publik, dicatat sebagai keputusan, bukan kelalaian.
- **Kode pemulihan** sekali tampil, wajib checkbox "sudah saya simpan", disimpan
  hanya sebagai hash/kunci terbungkus — tidak bisa dibaca dari database oleh
  siapa pun termasuk developer.
- **Backup terenkripsi PIN wajib**: file backup terenkripsi dengan kunci turunan
  PIN; backup tanpa PIN ditolak; **uji restore** bawaan (verifikasi backup bisa
  dibuka tanpa menimpa data) + restore penuh/pindah device dengan konfirmasi
  berlapis; backup ikut membawa logo toko dan pengaturan.
- **Bantuan Pemulihan** default aktif (opt-out): file `.usahaku-recovery` tanpa
  data usaha → verifikasi identitas → token `.usahaku-reset`/QR sekali pakai,
  terikat device+request, kedaluwarsa 24 jam.
- **Admin Pemulihan**: tool offline terpisah milik Arjuna untuk membuat token;
  kunci privat terenkripsi passphrase, tidak pernah di app/server/GitHub; audit
  log pembuatan token di sisi admin.

**Deliverable.** APK debug terkunci PIN + biometrik; backup terenkripsi teruji
restore di device lain; Admin Pemulihan offline berfungsi membuat token yang
diterima aplikasi tepat satu kali.

**Acceptance criteria.**
1. PIN lemah (berurutan/berulang/pola umum yang didefinisikan) ditolak; PIN salah
   5× memicu lockout berdurasi jelas; sidik jari membuka aplikasi di HP yang
   mendukung, dan kegagalan biometrik jatuh kembali ke PIN.
2. Aplikasi terkunci tidak menampilkan data usaha di layar mana pun, termasuk
   setelah dibuka dari recent apps; export/import tidak bisa diakses terkunci.
3. Backup tanpa PIN ditolak; backup dengan PIN direstore di device/instalasi lain
   menghasilkan data identik (profil, item, stok, kas, riwayat, logo); PIN salah
   saat restore gagal tanpa merusak data yang ada; file backup rusak ditolak
   dengan pesan jelas.
4. Uji restore melaporkan backup sehat/tidak tanpa mengubah data aktif.
5. Kode pemulihan tidak ditemukan dalam bentuk terbaca di database/file backup
   (dicek langsung pada artefak); lupa PIN + kode pemulihan membuka jalan reset
   PIN tanpa kehilangan data.
6. Token pemulihan: hanya berlaku untuk device+request yang meminta, sekali
   pakai, kedaluwarsa 24 jam; token untuk device lain / dipakai ulang / kedaluwarsa
   ditolak — semua dibuktikan test.
7. Kunci privat Admin Pemulihan tidak ada di repo, APK, maupun server (dicek);
   token dibuat sepenuhnya offline.

**Verifikasi.** Unit test core (hash PIN, lockout, enkripsi/dekripsi backup,
token sekali pakai/kedaluwarsa/ikatan device); build + CI; uji device: kunci/
buka, biometrik, backup → hapus data → restore, lupa PIN via kode pemulihan,
alur Bantuan Pemulihan ujung-ke-ujung dengan Admin Pemulihan.

**Risiko + mitigasi.**
- Pengguna terkunci dari datanya sendiri (risiko terbesar sprint ini) → kode
  pemulihan wajib disimpan sebelum lanjut, Bantuan Pemulihan default aktif,
  bahasa peringatan sederhana dan tidak bisa dilewati tanpa checkbox.
- Enkripsi backup lemah/salah implementasi → gunakan primitif kriptografi
  standar yang terawat (KDF + AEAD), bukan kripto karangan; parameter dicatat
  di format file agar bisa dievolusikan.
- Biometrik berbeda antar HP → port + fallback PIN selalu tersedia; biometrik
  tidak pernah jadi satu-satunya jalan masuk.
- Admin Pemulihan disalahgunakan → token terikat device+request+24 jam+sekali
  pakai, verifikasi identitas manual oleh Arjuna, audit log; kunci privat
  terenkripsi passphrase dan offline.

---

### S9 — QRIS dinamis + fullscreen + printer thermal + antrean cetak + logo struk ✅ Selesai lokal 2026-12-17

**Tujuan.** Pembayaran QRIS dan struk kertas bekerja di dunia nyata: QR dinamis
dari QRIS statis merchant, terbayar lewat e-wallet/bank sungguhan, dan struk
tercetak di printer thermal Bluetooth 58/80mm.

**Scope.**
- **QRIS dinamis**: upload/pindai QRIS statis sekali di Pengaturan > Pembayaran
  QRIS; decode + validasi EMVCo on-device; generate dinamis dengan initiation
  11→12 + amount tag 54 + CRC16; identitas merchant tidak berubah; QR salah/
  bukan QRIS ditolak dengan pesan jelas.
- **QR fullscreen** saat pembayaran: nama merchant + nominal besar, latar putih,
  wakelock + kecerahan maksimal selama tampil, kembali normal setelahnya;
  konfirmasi settlement manual oleh kasir (tidak ada klaim deteksi otomatis).
- **Printer thermal Bluetooth ESC/POS** 58mm dan 80mm di balik `PrinterPort`:
  pairing/pilih printer di Pengaturan > Printer Thermal, tes cetak, cetak struk
  setelah bayar dari kasir.
- **Antrean cetak + cetak ulang**: struk yang gagal cetak (printer mati/jauh)
  masuk antrean, bisa dicetak ulang dari riwayat; kegagalan cetak tidak pernah
  membatalkan/menggandakan transaksi penjualan.
- **Logo toko monokrom** di kepala struk (Pengaturan Toko > Logo Toko): toggle
  default aktif, bitmap 1-bit 384 titik (58mm) / 576 titik (80mm), raster
  ESC/POS, ikut backup (S8).

**Deliverable.** APK debug: bayar QRIS dinamis terbayar sungguhan dan struk
berlogo tercetak di printer thermal nyata, termasuk jalur gagal-cetak→antrean→
cetak ulang.

**Acceptance criteria.**
1. QR dinamis untuk nominal uji dipindai e-wallet dan aplikasi bank: nama
   merchant benar, nominal terkunci sesuai tag 54, pembayaran sukses dan masuk
   ke merchant yang benar (uji acquirer sungguhan; hasil dicatat).
2. QR statis yang bukan QRIS / rusak / CRC salah ditolak saat pengaturan, bukan
   saat pelanggan menunggu bayar.
3. Layar QR fullscreen: latar putih, nominal + merchant terbaca dari jarak
   pelanggan, layar tidak mati selama tampil, kecerahan pulih setelah ditutup.
4. Struk tercetak utuh dan terbaca di printer 58mm dan 80mm: logo monokrom di
   kepala (bila toggle aktif), item, total, pembayaran, kembalian; tidak ada
   teks terpotong di tepi kertas.
5. Printer dimatikan saat bayar: penjualan tetap tersimpan tepat satu kali,
   struk masuk antrean, cetak ulang setelah printer hidup menghasilkan struk
   yang sama (ditandai cetak ulang bila itu keputusannya).
6. Mengganti QRIS statis/logo/printer tidak mengubah riwayat transaksi lama.

**Verifikasi.** Unit test domain QRIS (decode/validasi EMVCo, 11→12, tag 54,
CRC16, vektor uji QRIS contoh) + test antrean cetak dengan mock `PrinterPort`;
build + CI; uji device + printer nyata 58/80mm; uji bayar QRIS e-wallet + bank
+ konfirmasi acquirer.

**Risiko + mitigasi.**
- QRIS hasil generate ditolak sebagian aplikasi pembayaran → validasi EMVCo
  ketat + uji minimal satu e-wallet dan satu bank sebelum sprint dinyatakan
  selesai; kegagalan satu aplikasi dicatat jujur, bukan disembunyikan.
- Printer Bluetooth beragam perilakunya → ESC/POS standar, lebar kertas
  eksplisit 58/80, tes cetak di pengaturan; merek yang teruji dicatat.
- Settlement QRIS tidak terdeteksi otomatis → konfirmasi manual dirancang jelas
  (kasir memastikan notifikasi merchant), tidak ada UI yang menyiratkan deteksi
  otomatis yang tidak ada.
- Logo berwarna/terlalu detail jadi blob hitam → pratinjau monokrom sebelum
  simpan, pengguna melihat hasil 1-bit yang akan tercetak.

---

### S10 — Foto struk OCR on-device + alias + peringatan struk dobel + barcode ✅ Selesai lokal 2026-12-17

> Catatan realisasi: ML Kit butuh gen/android native; diganti tesseract.js WASM ter-bundel lokal (ind+eng, ±12,05 MB di public/ocr, tanpa internet runtime) di balik port OCR yang sama. Uji struk sintetis: 7/7 baris+harga benar (PNG bersih & JPG miring), total cocok. Belum uji struk nyata/device — gerbang S12/beta.

**Tujuan.** Belanja dari struk kertas masuk tanpa ketik ulang: foto → OCR
on-device → layar cek → simpan, dengan perlindungan dari struk yang sama
dimasukkan dua kali.

**Scope.**
- **Foto Struk Belanja** dari tombol `+`: kamera/galeri → **OCR on-device
  ML Kit** di balik `OcrPort` (offline, tanpa server) → layar cek hasil baca
  (item, qty, harga) yang wajib dikonfirmasi/dikoreksi pengguna sebelum simpan.
- Item tak dikenal: sekali klik **tambah baru** atau **hubungkan sebagai alias**
  ke item yang ada; alias diingat untuk struk berikutnya dari supplier yang sama.
- **Peringatan struk dobel**: sidik jari struk (supplier, tanggal, total, isi)
  dibandingkan dengan belanja sebelumnya; kemiripan tinggi memicu peringatan
  sebelum simpan, keputusan pengguna tercatat.
- Hasil simpan masuk jalur belanja yang sama dengan S3 (stok, moving average,
  kas/hutang, idempotency) — OCR hanya cara mengisi form, bukan jalur data kedua.
- **Scan barcode** di kasir (dan untuk item): kamera membaca barcode, item
  ditemukan langsung masuk keranjang / terbuka; barcode tak dikenal menawarkan
  hubungkan ke item.

**Deliverable.** APK debug: struk belanja nyata difoto, dicek, tersimpan benar;
struk yang sama difoto lagi memicu peringatan dobel; barcode produk memasukkan
item ke keranjang kasir.

**Acceptance criteria.**
1. Pada kumpulan struk uji nyata (minimal 10 struk dari supplier berbeda, foto
   kondisi warung: miring/redup): baris item+harga yang terbaca benar di layar
   cek cukup tinggi untuk menghemat ketik — target dan hasil ukur dicatat di
   catatan sprint; yang salah selalu bisa dikoreksi sebelum simpan, tidak ada
   yang tersimpan tanpa konfirmasi.
2. OCR berjalan dalam mode pesawat (on-device terbukti), dan foto struk tidak
   dikirim ke mana pun.
3. Alias: nama item struk yang dihubungkan sekali dikenali otomatis pada struk
   berikutnya; tambah baru dari layar cek langsung terpilih.
4. Struk yang sama dimasukkan kedua kali memicu peringatan dobel sebelum simpan;
   struk berbeda dengan total sama tidak memicu peringatan palsu pada kasus uji.
5. Barcode item yang terdaftar masuk keranjang kasir dalam sekali pindai;
   barcode tak dikenal tidak membuat item hantu.
6. Kegagalan OCR (foto buram total) jatuh ke belanja manual dengan form terisi
   sebisanya, bukan jalan buntu.

**Verifikasi.** Unit test pemetaan hasil OCR → baris belanja + deteksi dobel +
alias (dengan fixture teks OCR); build + CI; uji device dengan struk nyata dan
barcode produk nyata, termasuk mode pesawat.

**Risiko + mitigasi.**
- Akurasi OCR struk Indonesia beragam (font thermal pudar, singkatan item) →
  layar cek wajib, alias belajar dari koreksi, target akurasi diukur jujur;
  bila ML Kit kurang, port OCR memungkinkan ganti mesin tanpa membongkar alur.
- Ukuran APK membengkak karena model ML Kit → ukur kontribusi ukuran; pertimbangkan
  model unduhan vs bundel dengan konsekuensi offline dinyatakan eksplisit
  (keputusan Arjuna, dicatat).
- Peringatan dobel palsu mengganggu → ambang kemiripan konservatif, peringatan
  bisa dilewati dengan konfirmasi, bukan blokir mutlak.
- Izin kamera ditolak pengguna → penjelasan + jalan manual tetap tersedia.

---

### S11 — Gelombang 2: template, import CSV, saran harga, daftar belanja, split/DP/retur, batas bon + WA ✅ Selesai lokal 2026-12-17

**Tujuan.** Fitur gelombang 2 DESIGN.md §5 yang belum masuk sprint sebelumnya,
di atas fondasi S2–S10 yang sudah stabil. Sprint ini boleh dipecah jadi
S11a/S11b bila ukurannya membengkak, tanpa mengubah urutan gerbangnya.

**Scope.**
- **Template jenis usaha**: pilihan saat onboarding (mis. warung makan, toko
  kelontong, kopi/minuman, jasa sederhana) mengisi item/satuan/kategori awal
  sebagai data template; semua bisa diubah/dihapus, tidak mengunci pengguna.
- **Import CSV data awal**: item + stok awal + harga dari CSV (format
  didokumentasikan + contoh file); pratinjau + laporan baris gagal; **import
  ulang file yang sama tidak menggandakan** data.
- **Saran harga + peringatan margin**: dari HPP + biaya jalan per pcs, aplikasi
  menyarankan rentang harga jual dan memperingatkan margin terlalu tipis/negatif
  saat harga diatur; saran tidak pernah mengubah harga tanpa persetujuan.
- **Daftar belanja otomatis**: dari stok menipis/habis + laju pemakaian,
  daftar belanja tersusun dengan qty saran; bisa dicentang, dibagikan (teks/WA),
  dan dijadikan belanja manual saat barang datang.
- **Split payment**: satu penjualan dibayar beberapa metode (tunai + QRIS +
  bon); jumlah porsi = total persis; QRIS dinamis hanya untuk porsi QRIS (S9).
- **DP + pelunasan**: pesanan/penjualan dengan uang muka, sisa tercatat sebagai
  piutang terikat transaksi, pelunasan menutupnya; stok/pendapatan diakui
  menurut aturan eksplisit yang ditulis di domain dan diuji.
- **Retur beralasan anti-dobel**: retur sebagian/penuh dari penjualan asal,
  stok kembali (atau tercatat rusak, tidak kembali ke stok jual), uang/kas
  menyesuaikan; retur kedua atas item yang sama ditolak melebihi qty asal.
- **Batas bon + pengingat WhatsApp**: batas bon per pembeli (peringatan/blokir
  sesuai pengaturan saat bon baru melewati batas); pengingat bon lewat WhatsApp
  (pesan tersusun, dikirim pengguna dari WA-nya — aplikasi tidak mengirim
  diam-diam).

**Deliverable.** APK debug gelombang 2 lengkap; pengguna baru bisa mulai dari
template/import dalam hitungan menit; penjualan rumit (split/DP/retur) tercatat
benar.

**Acceptance criteria.**
1. Onboarding template menghasilkan item awal yang bisa langsung dipakai kasir/
   belanja; menghapus/mengubah item template tidak merusak apa pun.
2. Import CSV contoh 100 baris: yang valid masuk, yang gagal dilaporkan per
   baris; import file yang sama kedua kali menambah 0 data baru.
3. Saran harga tampil dari HPP nyata produk itu; harga di bawah HPP memicu
   peringatan margin sebelum simpan; mengabaikan saran tidak mengubah harga.
4. Daftar belanja memuat item di bawah ambang dengan qty saran masuk akal
   terhadap laju pakai data uji; item yang stoknya cukup tidak ikut.
5. Split tunai Rp30.000 + QRIS Rp20.000 untuk total Rp50.000 tersimpan persis;
   split yang jumlahnya ≠ total ditolak; QR yang tampil bernominal porsi QRIS.
6. DP tercatat, sisa piutang benar, pelunasan menutup tanpa menggandakan
   pendapatan; retur mengembalikan stok/uang tepat dan retur melebihi qty asal
   ditolak.
7. Bon melewati batas pembeli memicu peringatan/blokir sesuai pengaturan;
   pengingat WA tersusun dengan nama, sisa bon, dan tanggal, siap kirim manual.

**Verifikasi.** Unit test domain (split persis, DP, retur anti-dobel, margin,
daftar belanja, import idempoten); build + CI; uji device: onboarding template
dari instalasi bersih, import CSV contoh, satu penjualan split + DP + retur.

**Risiko + mitigasi.**
- Sprint terlalu besar → pecah S11a (template/import/saran/daftar belanja) dan
  S11b (split/DP/retur/batas bon/WA) bila perlu; jangan menurunkan acceptance
  criteria diam-diam.
- Aturan pengakuan DP/retur membingungkan laporan → aturan ditulis eksplisit di
  domain + test laporan S7 diperluas; angka laba tetap bisa dijelaskan.
- Import CSV dari sumber berantakan → pratinjau + laporan gagal per baris,
  tidak ada import setengah diam-diam; file contoh disediakan.

---

### S12 — Hardening + keystore release + beta 5 pedagang + rilis 🔄 Hardening lokal selesai, gerbang rilis tersisa


> Catatan realisasi hardening lokal (2026-12-17): font Plus Jakarta Sans woff2
> ter-bundel (OFL, tanpa Google Fonts runtime); ikon brand final semua ukuran
> Tauri + adaptive (workflow menyalin mipmap ke gen/android); nama/identifier/
> versi final UsahaKu / com.lunakeras.usahaku / 0.1.0 konsisten 4 tempat;
> code-split layar berat (muatan awal JS 719→471 kB, gzip 201→138 kB; OCR/
> barcode/QRIS tetap chunk dynamic); katalog 500 item terukur preview desktop
> (Stok render median 48 ms, Kasir 23 ms, cap render 60); kontras AA diaudit
> + diperbaiki, target sentuh <44px = 0 di audit 18 layar, focus ring global;
> mode font besar penuh tetap v1.1 (layout 125% overflow 0 di preview);
> ErrorBoundary + log diagnostik lokal, draf form belanja/kas/produksi pulih,
> peringatan jam device; label placeholder habis kecuali bridge Bluetooth +
> sidik jari berlabel jujur; CSP aktif (wajib uji OCR/download di device);
> audit secret bersih, .gitignore ditutup .env/*.pem/*.key; test migrasi
> DB 0001 berisi data → 0005 utuh + fresh/0-byte; core 61/61, build PASS,
> preview 390 terang/gelap overflow 0 console 0. Belum: keystore/signing
> apksigner, uji HP kelas bawah/mode pesawat/QRIS acquirer/OCR struk nyata/
> printer fisik, beta 5 pedagang, keputusan enkripsi DB final.

**Tujuan.** Dari "berfungsi di HP Arjuna" menjadi production-ready: cepat di HP
kentang, aman dirilis, teruji pedagang sungguhan, dan bisa di-update selamanya.

**Scope.**
- **Font lokal** dibundel (offline penuh, tidak ada unduhan font); **ikon brand**
  final menggantikan placeholder; nama aplikasi + identifier final diputuskan
  Arjuna sebelum build release pertama.
- **Performa HP kentang**: ukur dan perbaiki waktu buka aplikasi, buka kasir,
  pencarian item, laporan 30 hari, ukuran APK/AAB release (dari baseline debug
  ±120 MB), pemakaian storage; budget angka ditetapkan dari hasil ukur awal
  sprint dan dicatat.
- **Aksesibilitas**: target sentuh ≥44px di semua layar, kontras AA teks/tombol,
  label pembaca layar untuk aksi ikon, mode font besar sistem tidak merusak
  layout (mode sederhana font besar penuh adalah v1.1).
- **Penyimpanan + diagnostik**: Pengaturan > Penyimpanan (ukuran database/foto/
  backup, bersihkan cache aman) dan Bantuan & Diagnostik (versi, info device,
  log error lokal yang bisa dibagikan pengguna untuk dukungan — tanpa data
  usaha, tanpa pengiriman diam-diam).
- **Keputusan enkripsi database/master key** dievaluasi ulang dan diputuskan
  sebelum rilis publik (DESIGN.md §4); apa pun keputusannya dicatat di DESIGN.md.
- **Keystore release + signing**: buat keystore, simpan secrets di CI, patch
  Gradle signing, build release, **verifikasi `apksigner verify` pada artefak
  final**; keystore + kredensial di-backup aman di luar repo dan backup itu
  dikonfirmasi Arjuna sebelum rilis pertama.
- **Uji update + migrasi**: install versi sebelumnya dengan data, update ke
  release, data utuh dan migrasi berjalan; uji backup/restore pindah device
  sekali lagi pada build release.
- **Beta 5 pedagang** HP kelas bawah untuk usaha nyata (durasi dan kriteria
  lulus disepakati sebelum mulai); kanal umpan balik + cara mengambil diagnostik;
  perbaikan temuan kritis, temuan nonkritis masuk backlog gelombang 3/v1.1.
- **Rilis**: artefak final terverifikasi, catatan rilis Bahasa Indonesia,
  checklist gerbang rilis (§4.1) ditandatangani satu per satu dengan bukti.

**Deliverable.** Build release ter-sign dan terverifikasi `apksigner`; laporan
beta 5 pedagang; checklist gerbang rilis lengkap; aplikasi siap dibagikan/
dipublikasikan sesuai keputusan Arjuna.

**Acceptance criteria.**
1. Seluruh gerbang rilis §4.1 terpenuhi dengan bukti: Delivery Gate PASS semua
   layar, uji HP kelas bawah mode pesawat alur inti lulus, backup/restore antar
   device utuh, QRIS terbayar e-wallet + bank + acquirer, signing terverifikasi
   pada artefak final, beta selesai tanpa temuan kritis terbuka, nama/identifier/
   ikon/keputusan enkripsi final.
2. Angka performa terukur di HP kelas bawah dicatat dan memenuhi budget sprint
   (buka aplikasi, kasir, pencarian, laporan, ukuran artefak release).
3. Update dari build sebelumnya mempertahankan seluruh data uji; migrasi dari
   skema tertua yang pernah dibagikan ke beta berjalan tanpa kehilangan data.
4. Font tampil sama dalam mode pesawat sejak instalasi bersih; tidak ada aset
   yang diunduh diam-diam.
5. Keystore release ter-backup di luar repo dan Arjuna mengonfirmasi bisa
   mengakses backup itu; secrets tidak ada di repo/APK.
6. Tidak ada placeholder "belum dibangun" tersisa untuk fitur v1 gelombang 1–2;
   yang memang bukan v1 tidak tampil sebagai janji di UI.

**Verifikasi.** Seluruh suite test hijau; CI release hijau + `apksigner verify`;
uji device kelas bawah + mode pesawat; uji update/migrasi; beta 5 pedagang
dengan catatan temuan; checklist gerbang rilis ditinjau bersama Arjuna.

**Risiko + mitigasi.**
- Kehilangan keystore = tidak bisa update aplikasi selamanya → backup berlapis
  di luar repo + konfirmasi akses sebelum rilis; ini gerbang, bukan formalitas.
- Beta menemukan salah hitung/data hilang → beta sebelum rilis publik memang
  untuk itu; temuan kritis menghentikan rilis sampai diperbaiki dan diuji ulang.
- Ukuran/performa tidak layak di HP kentang → ukur sejak awal sprint, optimasi
  dari profil nyata (aset, ML Kit, WebView), bukan tebakan.
- Nama/identifier berubah setelah beta menyebar → keputusan final sebelum beta
  luas; beta memakai identifier yang sama dengan rilis.

---

## 6. Cakupan gelombang 1–2 (DESIGN.md §5) — peta ke sprint

Tidak ada item gelombang 1–2 yang hilang; tiap item punya rumah sprint:

| Item DESIGN.md §5 | Sprint |
|---|---|
| Searchable select nama item | S3 |
| Satuan konversi beli↔pakai + harga rata-rata bergerak | S3 |
| Opname/penyesuaian beralasan | S3 |
| Ledger stok/kas + void beralasan anti-dobel | S3 (belanja), S4 (produksi), S5 (penjualan), S6 (kas penuh) |
| Varian/paket/grosir/tahan pesanan/diskon | S5 |
| Draf keranjang autosave | S5 |
| Tutup kas | S6 |
| Bon/piutang + hutang supplier | S5 (catat bon), S6 (pelunasan penuh) |
| Prive/modal | S6 |
| Export CSV | S7 |
| Backup terenkripsi PIN wajib + uji restore | S8 |
| QRIS dinamis + fullscreen + uji acquirer | S9 (gerbang ulang S12) |
| Antrean cetak + cetak ulang | S9 |
| Logo toko monokrom struk thermal | S9 (ikut backup sejak S8) |
| Foto struk OCR ML Kit + alias item | S10 |
| Peringatan struk dobel | S10 |
| Template jenis usaha + import CSV data awal | S11 |
| Saran harga/peringatan margin | S11 |
| Daftar belanja otomatis | S11 |
| Split payment (QRIS hanya porsi QRIS) | S11 |
| DP + pelunasan | S11 |
| Retur beralasan anti-dobel | S11 |
| Batas bon + pengingat WhatsApp | S11 |
| Penyimpanan + diagnostik | S12 (pengaturan tampil sejak shell, isi penuh S12) |
| Font lokal, ikon brand, performa HP kentang, a11y | S12 |
| Keystore release + signing `apksigner`, beta 5 pedagang, rilis | S12 |

Di luar v1 (tetap roadmap, tidak dikerjakan diam-diam di sprint mana pun):
gelombang 3 (laporan pagi, prediksi stok, kasir super cepat, mode latihan,
multi dompet/rekonsiliasi QRIS-MDR, tutup hari terpandu, deteksi anomali,
drilldown), gelombang 4 (menu engineering, riwayat harga supplier, kalender
kewajiban, katalog WA, suara pembayaran/widget, waste/yield, loyalti, input
suara), v1.1 (kadaluarsa/FEFO, label barcode thermal, pajak UMKM/KUR, font
besar, PIN aksi sensitif), v2 (karyawan/shift, harga kanal ojol, pre-order,
konsinyasi), dan yang sengaja bukan v1: cloud sync, multi-cabang, double-entry
penuh, loyalti rumit.

---

## 7. Tabel risiko utama

| # | Risiko | Dampak | Sprint terkait | Mitigasi utama | Sinyal peringatan dini |
|---|---|---|---|---|---|
| R1 | Pengguna terkunci dari datanya (lupa PIN, HP hilang/rusak) | Kehilangan kepercayaan total; data usaha hilang | S8, S12 | Kode pemulihan wajib simpan, Bantuan Pemulihan default aktif, backup terenkripsi + uji restore, Admin Pemulihan offline | Beta ada yang tidak menyimpan kode pemulihan |
| R2 | Salah hitung uang/stok/HPP | Laba dan stok bohong; pedagang kembali ke kertas | S3–S7, S11 | Integer rupiah/mili-satuan, ledger sumber kebenaran, invariant test otomatis, skenario hitung manual tiap sprint | Selisih tutup kas berulang tanpa sebab |
| R3 | Keystore release hilang | Tidak bisa update aplikasi selamanya | S12 | Backup berlapis di luar repo + konfirmasi akses Arjuna sebagai gerbang rilis | Backup belum dikonfirmasi saat build release pertama |
| R4 | QRIS dinamis ditolak aplikasi pembayaran/acquirer | Pembayaran gagal di depan pelanggan | S9, S12 | Validasi EMVCo ketat, uji e-wallet + bank + acquirer sungguhan sebelum klaim | Satu aplikasi menolak QR hasil generate |
| R5 | Printer thermal tidak kompatibel/gagal cetak | Struk tidak keluar, antre kasir | S9 | `PrinterPort`, ESC/POS standar 58/80, antrean + cetak ulang, tes cetak di pengaturan | Merek printer beta gagal pairing/cetak |
| R6 | OCR struk tidak akurat | Input belanja salah, stok/HPP ikut salah | S10 | Layar cek wajib, alias belajar, target akurasi diukur pada struk nyata, fallback manual | Koreksi manual > ketik ulang pada uji struk |
| R7 | Performa/ukuran tidak layak di HP kentang | Aplikasi ditinggalkan pedagang sasaran | S5, S7, S12 | Ukur sejak kasir/laporan, budget performa S12, uji HP kelas bawah + beta | Kasir/laporan lambat pada data uji ribuan |
| R8 | Shell/layout rusak di merek HP lain (safe-area, skala) | Tampilan terpotong seperti temuan S1 terulang | S1, S12 | Inset resmi, token desain, uji device nyata tiap sprint UI, a11y/font besar S12 | Screenshot beta menunjukkan teks terpotong |
| R9 | Migrasi skema merusak data pengguna lama | Data hilang saat update | S2–S12 | Migrasi hanya maju, uji update dari versi lama dengan data, backup sebelum migrasi besar | Test migrasi gagal / data uji berubah |
| R10 | Scope melebar ke gelombang 3–4 sebelum v1 rilis | v1 tidak pernah selesai | Semua | Peta cakupan §6 dikunci; ide baru masuk roadmap, bukan sprint berjalan | Item sprint bertambah tanpa persetujuan Arjuna |
| R11 | Keamanan backup/token pemulihan lemah | Data usaha bocor atau diambil alih | S8 | KDF+AEAD standar, token terikat device+request+24 jam+sekali pakai, kunci privat offline terenkripsi | Token bisa dipakai ulang/di device lain pada test |
| R12 | Bahasa/istilah tidak dipahami pedagang | Fitur benar tapi tidak dipakai | S2–S11, beta S12 | Bahasa layar sederhana, istilah akuntansi hanya di laporan + penjelasan, beta 5 pedagang | Beta bertanya arti istilah yang sama berulang |

---

## 8. Cara memakai plan ini

- Mulai sprint: baca scope + acceptance criteria sprint itu dan DESIGN.md;
  catat deviasi yang disetujui Arjuna di file ini (status sprint diperbarui).
- Selesai sprint: buktikan acceptance criteria + Definition of Done global (§4),
  tulis Delivery Gate untuk UI, perbarui tabel status §2 dan celah jujur README.
- Temuan device/beta yang tidak masuk scope sprint berjalan dicatat sebagai
  risiko/backlog dengan sprint tujuan, bukan dikerjakan diam-diam dan bukan
  dibiarkan hilang.
- Perubahan arah (fitur v1 ditambah/dikurangi, urutan sprint berubah, keputusan
  §4 DESIGN.md berubah) butuh persetujuan Arjuna dan catatan revisi di DESIGN.md
  serta plan ini.
