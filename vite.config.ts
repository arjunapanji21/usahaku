import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Tauri expects a fixed dev port; host exposure only when TAURI_DEV_HOST is set.
const host = process.env.TAURI_DEV_HOST;
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    rollupOptions: {
      output: {
        // S12 code-split: layar berat/jarang dimuat React.lazy dari App.tsx;
        // React dipisah sebagai vendor agar chunk aplikasi tetap kecil dan
        // vendor tidak ikut berubah tiap rilis fitur. Library OCR/barcode/
        // QRIS (tesseract.js, @zxing/browser, jsqr, qrcode) SENGAJA tidak
        // dimasukkan manualChunks — mereka dynamic import dan harus tetap
        // chunk terpisah yang hanya dimuat saat fiturnya dibuka.
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) {
            return "vendor-react";
          }
          return undefined;
        },
      },
    },
  },
});
