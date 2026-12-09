import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The web app calls /api/..., and Vite forwards those calls to the server on port 3001.
// scripts/e2e-fresh.sh sets WEB_PORT and API_URL to run a second copy for tests next to the dev app.
export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    strictPort: true,
    proxy: { "/api": process.env.API_URL ?? "http://localhost:3001" },
  },
});
