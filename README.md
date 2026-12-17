# UsahaKu

Aplikasi offline-first untuk pemilik UMKM/pedagang kecil: belanja bahan, produksi &
HPP, kasir, biaya operasional, laporan keuangan. Input sesederhana mungkin.
Arah desain terkunci di [DESIGN.md](DESIGN.md) (2026-12-17). Nama UsahaKu masih
placeholder. Identifier Android `com.lunakeras.usahaku` juga placeholder.

Status: **Sprint 2+3 (data layer nyata + belanja manual/stok)** — lihat
[PROJECT_PLAN.md](PROJECT_PLAN.md). Repo publik: github.com/arjunapanji21/usahaku.
Sprint 1 terkunci dari screenshot HP Arjuna (CI run #8, safe-area/ikon/skala
prototype). Sprint 2+3: onboarding profil, item CRUD, Beranda KPI/tren/aktivitas
dari ledger SQLite nyata, Stok, Belanja Manual multi-baris + searchable select +
konversi satuan + moving average + opname + void + daftar belanja; core 22/22
test PASS. Kasir/Foto Struk/Produksi/Kas masih empty-state jujur sprint
berikutnya; belum ada APK release bertanda tangan atau rilis apa pun.

## Stack

Tauri v2 Mobile (Rust core) + React + TypeScript + TailwindCSS v4 (Vite) +
SQLite WAL. Android dulu, iOS menyusul. Uang integer rupiah, qty integer mili-satuan.

Pilihan database: **rusqlite (bundled SQLite)** di crate `crates/usahaku-core`.
Alasan: satu file database lokal tanpa server, API sinkron cocok untuk ledger
transaksional di device, `bundled` menghindari perbedaan versi SQLite antar HP,
dan logika uang/stok bisa diuji penuh tanpa WebView/Android SDK. `src-tauri`
hanya lapisan command tipis di atas core.

## Struktur

```
DESIGN.md                  arah terkunci (clean-ui mobile, anti-slop During)
crates/usahaku-core/       skema SQLite + migrasi + logika ledger + test invariant
  migrations/0001_init.sql
  src/lib.rs
src-tauri/                 Tauri v2: tauri.conf.json, capabilities minimal, command layer
src/                       React feature-sliced: components/ (shell, ikon, ui),
                           features/ (layar), lib/api.ts adapter + navigation.ts
scripts/patch-android-signing.py
.github/workflows/android.yml   build APK debug; signing release + apksigner verify bila secrets ada
```

## Menjalankan

Prasyarat: Node 22+, Rust stable (`~/.cargo/bin` di PATH).

```bash
npm install
npm run dev          # pratinjau frontend di browser (data native tidak terhubung)
npm run build        # typecheck + build frontend ke dist/
cargo test -p usahaku-core   # test invariant ledger
npm run tauri dev    # aplikasi desktop — butuh webkit2gtk-4.1 + gtk3 di Linux
```

Android (butuh Android SDK/NDK + JDK 17, tidak tersedia di mesin scaffold ini):

```bash
npm run tauri android init
npm run tauri android dev
```

## Signing Android

Tauri v2 tidak punya env var `TAURI_ANDROID_*` untuk signing. Alurnya standar
Android: `keystore.properties` (tidak pernah di-commit) dibaca
`app/build.gradle.kts` hasil patch `scripts/patch-android-signing.py`, lalu
artefak final diverifikasi `apksigner verify`. Workflow
`.github/workflows/android.yml` melakukan semuanya di CI dan butuh secrets
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
`ANDROID_KEY_PASSWORD`. Kehilangan keystore = tidak bisa update aplikasi lagi;
backup aman wajib sebelum rilis pertama. Belum ada keystore yang dibuat.

## Verifikasi scaffold (2026-12-17, mesin ini)

- `npm install` OK; `npm run build` (tsc + vite) PASS — dist JS 230,70 kB
  (gzip 71,97 kB), CSS 21,46 kB (gzip 4,72 kB).
- `cargo test -p usahaku-core` PASS 11/11: void membalikkan stok+kas dan void
  kedua ditolak; bon tidak mengubah saldo sampai dibayar; hutang supplier sama;
  prive/modal mengubah saldo tanpa mengubah laba; split payment harus persis;
  retur mengembalikan stok dan retur kedua ditolak; konversi karung→kg +
  moving average Rp14.000→Rp15.000; import CSV ulang tidak menggandakan;
  backup tanpa PIN ditolak; idempotency anti dobel-ketuk; tutup kas selisih
  −Rp5.000 tercatat.
- `cargo check -p usahaku-core` PASS. `cargo check -p usahaku` (src-tauri)
  GAGAL di mesin ini karena `webkit2gtk-4.1`/`gtk+-3.0` tidak terpasang
  (dikonfirmasi `tauri info`) — bukan error kode yang teramati, tapi lapisan
  Tauri belum ter-compile di sini. CI Android tidak membutuhkan WebKit desktop.
- Versi terpasang: react 19.3.1, vite 6.4.6, typescript 5.9.3, tailwindcss
  4.3.5, @tauri-apps/api 2.13.0, @tauri-apps/cli 2.13.1, tauri crate 2.13.1,
  rusqlite 0.32.1, node v24.22.1, cargo/rustc 1.100.1.
- APK debug CI run #3 terbangun dan terinstall di HP Arjuna (2026-12-17);
  Sprint 1 memperbaiki temuan visualnya, verifikasi HP ulang oleh Arjuna.
- TIDAK diklaim: APK release ter-sign, OCR/printer/QRIS/sidik jari berfungsi.

## Celah jujur / langkah berikutnya

1. Layar fitur (Kasir, Foto Struk, Belanja Manual, Produksi, Stok, Laporan, dst.)
   masih placeholder; implementasi mengikuti prototype gelombang 2.
2. Bridge native belum ada: OCR ML Kit, barcode kamera, printer Bluetooth
   ESC/POS, decode/generate QRIS, sidik jari.
3. Auth PIN + backup terenkripsi/uji restore belum diimplementasikan
   (skema + guard PIN backup sudah ada). Admin Pemulihan = langkah 4, terpisah.
4. Font masih system stack; wajib bundel font lokal sebelum rilis offline penuh.
5. Ikon masih placeholder warna solid; ganti ikon brand final.
6. `src-tauri/gen/android` digenerate di CI (tidak di-commit). Keystore release
   belum dibuat; signing dilewati sampai secrets ada.
7. Uji wajib sebelum rilis: HP Android kelas bawah, printer 58/80mm, QRIS
   e-wallet/bank + acquirer sungguhan, backup/restore pindah device,
   update + migrasi database, beta lima pedagang.

## Delivery Gate (anti-slop During)

PASS sebagai Sprint 2+3: data nyata SQLite, belanja/stok end-to-end teruji core
22/22 + preview 390px terang/gelap, skala Sprint 1 utuh. FAIL untuk rilis —
Kasir/Produksi/Kas/laporan/auth/bridge native sprint berikutnya, verifikasi HP
batch ini menyusul setelah CI, belum ada signing.
