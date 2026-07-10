import { useState } from "react";

import type { AppPreferences } from "../types";

const storageKey = "trackit.redesign.preferences.v1";

const defaults: AppPreferences = {
  defaultSearchType: "",
  motionEnabled: true
};

function loadPreferences() {
  try {
    const saved = window.localStorage.getItem(storageKey);
    return saved ? { ...defaults, ...(JSON.parse(saved) as Partial<AppPreferences>) } : defaults;
  } catch {
    return defaults;
  }
}

export function usePreferences() {
  const [preferences, setPreferences] = useState<AppPreferences>(loadPreferences);

  const updatePreferences = (patch: Partial<AppPreferences>) => {
    setPreferences((current) => {
      const next = { ...current, ...patch };
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Preferences remain active for the current session.
      }
      return next;
    });
  };

  return { preferences, updatePreferences };
}
