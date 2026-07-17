import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

const backendTarget = process.env.PLOT_DEV_PROXY_TARGET ?? "http://localhost:8000";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@fortawesome/react-fontawesome": fileURLToPath(new URL("./src/ui/FontAwesomeIcon.tsx", import.meta.url))
    }
  },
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
