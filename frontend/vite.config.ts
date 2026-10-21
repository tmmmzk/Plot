import { defineConfig } from "vitest/config";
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
  },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/setup.ts"],
    // Class names stay as written, so a test can tell which variant a component chose.
    css: { modules: { classNameStrategy: "non-scoped" } },
    restoreMocks: true
  }
});
