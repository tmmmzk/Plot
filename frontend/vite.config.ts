import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const backendTarget = process.env.PLOT_DEV_PROXY_TARGET ?? "http://localhost:8000";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": backendTarget,
      "/admin": backendTarget,
      "/static": backendTarget,
      "/images": backendTarget
    }
  }
});
