// Provider cursors cannot be calculated from a page number. Keep visited cursors
// in this tab so previous-page navigation survives detail views and reloads.
export function readSearchPages(scope: string): Record<string, string> {
  try {
    const value = JSON.parse(sessionStorage.getItem(`search-pages:${scope}`) || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([page, cursor]) => /^\d+$/.test(page) && typeof cursor === "string")) as Record<string, string>;
  } catch {
    return {};
  }
}

export function saveSearchPages(scope: string, pages: Record<string, string>) {
  try {
    sessionStorage.setItem(`search-pages:${scope}`, JSON.stringify(pages));
  } catch {
    // In-memory React state still supports navigation when storage is unavailable.
  }
}
