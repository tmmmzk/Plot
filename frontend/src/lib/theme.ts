import { useEffect, useRef } from "react";
import type { UserPreferences } from "../types/preferences";

let transition: ViewTransition | undefined;
let revision = 0;

function applyTheme(resolved: "light" | "dark", animate: boolean) {
  const root = document.documentElement;
  if (!transition && root.dataset.theme === resolved) return;
  const current = ++revision;
  transition?.skipTransition();
  transition = undefined;
  // Disable individual control transitions while capturing both complete palettes.
  root.classList.add("themeChanging");
  const update = () => {
    if (current !== revision) return;
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
    void root.offsetWidth;
  };
  const finish = () => {
    if (current !== revision) return;
    root.classList.remove("themeChanging");
    transition = undefined;
  };
  if (!animate || !document.startViewTransition
    || window.matchMedia("(prefers-reduced-motion: reduce)").matches
    || document.visibilityState === "hidden") {
    update();
    finish();
    return;
  }
  try {
    transition = document.startViewTransition(update);
    // Skipped/interrupted snapshots still run the update callback.
    void transition.ready.catch(() => {});
    void transition.finished.then(finish, finish);
  } catch {
    update();
    finish();
  }
}

// The cached preference is only for first paint; the signed-in account is authoritative.
export function useTheme(theme: UserPreferences["theme"] | undefined, enabled = true) {
  const initialized = useRef(false);
  useEffect(() => {
    if (!enabled) {
      initialized.current = false;
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = (animate: boolean) => {
      let preference = theme ?? "system";
      if (theme === undefined) {
        try {
          const cached = localStorage.getItem("plot-theme");
          if (cached === "light" || cached === "dark") preference = cached;
        } catch { /* Storage may be unavailable. */ }
      }
      const resolved = preference === "system" ? (media.matches ? "dark" : "light") : preference;
      applyTheme(resolved, animate);
      if (theme !== undefined) {
        try { localStorage.setItem("plot-theme", theme); } catch { /* Keep the in-memory theme. */ }
      }
    };
    apply(initialized.current);
    initialized.current = true;
    const onSystemChange = () => apply(true);
    media.addEventListener("change", onSystemChange);
    return () => media.removeEventListener("change", onSystemChange);
  }, [theme, enabled]);
}
