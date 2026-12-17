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
});
