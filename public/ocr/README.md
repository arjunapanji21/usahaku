# Aset OCR lokal (S10)

OCR struk berjalan on-device/offline. File di folder ini dibundel ke
aplikasi dan dimuat dari path lokal — tidak ada CDN/internet saat runtime.

| File | Sumber | Ukuran |
|---|---|---|
| `worker.min.js` | `tesseract.js@7.0.0` dist, patch `-relaxedsimd` → `-simd` | 111.293 B |
| `tesseract-core-simd-lstm.wasm.js` | `tesseract.js-core` (dependensi tesseract.js) | 3.899.472 B |
| `tesseract-core-lstm.wasm.js` | `tesseract.js-core` | 3.896.484 B |
| `lang/ind.traineddata.gz` | `@tesseract.js-data/ind@1.0.0`, varian `4.0.0_best_int` | 1.194.182 B |
| `lang/eng.traineddata.gz` | `@tesseract.js-data/eng@1.0.0`, varian `4.0.0_best_int` | 2.952.873 B |
| **Total** | | **±12,05 MB** |

Keputusan ukuran: hanya mesin LSTM (OEM LSTM_ONLY) dan dua varian core
(SIMD + non-SIMD fallback). Worker bawaan memilih varian relaxed-simd
bila perangkat mendukung; patch satu string di salinan worker membuat
perangkat relaxed-simd memakai file simd, sehingga varian ketiga
(±3,9 MB) tidak perlu dibundel. Total tetap di bawah ambang ±15 MB.

Regenerasi setelah upgrade tesseract.js:

```sh
cp node_modules/tesseract.js/dist/worker.min.js public/ocr/worker.min.js
sed -i 's/-relaxedsimd/-simd/g' public/ocr/worker.min.js
cp node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js public/ocr/
cp node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js public/ocr/
# lang: ambil 4.0.0_best_int/{ind,eng}.traineddata.gz dari
# @tesseract.js-data/ind dan @tesseract.js-data/eng ke public/ocr/lang/
```

Lisensi: tesseract.js Apache-2.0; data bahasa tessdata Apache-2.0.
