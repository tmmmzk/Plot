import { useEffect } from "react";
import type { UserPreferences } from "../types";

// The cached preference is only for first paint; the signed-in account is authoritative.
export function useTheme(theme: UserPreferences["theme"] | undefined, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      let preference = theme ?? "system";
      if (theme === undefined) {
        try {
          const cached = localStorage.getItem("plot-theme");
          if (cached === "light" || cached === "dark") preference = cached;
        } catch { /* Storage may be unavailable. */ }
      }
      const resolved = preference === "system" ? (media.matches ? "dark" : "light") : preference;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
      if (theme !== undefined) {
        try { localStorage.setItem("plot-theme", theme); } catch { /* Keep the in-memory theme. */ }
      }
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme, enabled]);
}
