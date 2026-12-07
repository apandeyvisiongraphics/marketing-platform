import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The web app calls /api/..., and Vite forwards those calls to the server on port 3001.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": "http://localhost:3001" } },
});
