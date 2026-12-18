import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const desktopOnly = /^(?:.*\/)(?:workerReportTemplateDesktop|originalProcessExcelTemplateDesktop|excelSyncDesktopContract|monthlyWorkbookDesktopStream|sharedDesktopResource)\.cjs$/;
const browserAliases = [
  { find: desktopOnly, replacement: here("./src/workers/desktopOnly.cjs") },
  { find: /^exceljs$/, replacement: here("./node_modules/exceljs/dist/exceljs.min.js") },
];
export default defineConfig({
  base: "./",
  plugins: [react()],
  worker: { format: "es" },
  resolve: { alias: browserAliases },
  build: { emptyOutDir: true, sourcemap: false, ...(process.env.KTC_BROWSER_V6_CI === "true" ? { rollupOptions: { input: { main: here("./index.html"), parity: here("./browser-v6-ci.html") } } } : {}) },
});
