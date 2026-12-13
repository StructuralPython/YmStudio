import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { thirdPartyNotices } from "./scripts/notices.ts";

export default defineConfig({
  plugins: [react(), thirdPartyNotices()],
  base: "./",
  server: { port: 5173, strictPort: true, proxy: { "/api": "http://127.0.0.1:5174" } },
});
