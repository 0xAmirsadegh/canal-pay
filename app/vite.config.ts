import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Dev server only: listen on all interfaces so Codespaces port forwarding can reach it.
  server: { host: true, allowedHosts: true },
});
