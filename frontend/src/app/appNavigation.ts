import { detailScreenForItem, detailScreenForRecord, seasonScreenForItem, isAuthPath, screenPath, type Screen } from "./routing";
import type { LibraryRecord } from "../types/library";
import { isStaffSettingsTab } from "./settingsTabs";

function isAtAddress(category: string | undefined, slug: string | undefined, item: LibraryRecord["item"]) {
  return category === item.classification.effective && slug === item.slug;
}

/**
 * The screens that still find works in the whole library list. It is read beside the first screen rather than before
 * it, so until it arrives these screens wait for it instead of deciding a work is missing.
 */
export function screenReadsLibrary(screen: Screen) {
  if (screen.kind === "tools") return screen.tool === "collage";
  // Notification exclusions are picked from the library's works.
  if (screen.kind === "settings") return screen.tab === "notifications";
  // A provider's season asks whether the work is in the library; a library season reads its address.
  if (screen.kind === "season") return screen.target.kind === "catalog";
  return ["search", "catalog", "lists", "stats", "replay"].includes(screen.kind);
}

/** A record's screen: by its work's address when the record is at hand, else by its ID, which the server answers. */
export function detailTarget(entryId: number, entry?: LibraryRecord): Extract<Screen, { kind: "detail" | "season" }> {
  return entry ? detailScreenForRecord(entry.item, entry.scope.season_number) : { kind: "detail", entryId };
}

type RedirectContext = {
  pathname: string;
  search: string;
  screen: Screen;
  setupCompleted: boolean;
  isStaff: boolean;
  detailEntry?: LibraryRecord;
  catalogEntry?: LibraryRecord;
};

export function appRedirect({
  pathname,
  search,
  screen,
  setupCompleted,
  isStaff,
  detailEntry,
  catalogEntry
}: RedirectContext): Screen | null {
  if (!setupCompleted && screen.kind !== "setup") return { kind: "setup" };
  if (isAuthPath(pathname)) return { kind: "home" };
  if (screen.kind === "settings" && isStaffSettingsTab(screen.tab) && !isStaff) {
    return { kind: "settings", tab: "account" };
  }
  // A renamed tab's old address.
  if (screen.kind === "settings" && pathname.startsWith("/settings/") && pathname !== screenPath(screen)) return screen;
  if (screen.kind === "detail" && detailEntry) {
    const isCanonicalDetailPath = Boolean(screen.slug) && !pathname.startsWith("/library/");
    if (!isCanonicalDetailPath) return detailTarget(detailEntry.id, detailEntry);
    if (!isAtAddress(screen.category, screen.slug, detailEntry.item)) return detailScreenForItem(detailEntry.item);
  }
  if (screen.kind === "season" && screen.target.kind === "library" && detailEntry && !isAtAddress(screen.target.category, screen.target.slug, detailEntry.item)) {
    return seasonScreenForItem(detailEntry.item, screen.season);
  }
  if (screen.kind === "category" && pathname.startsWith("/library/")) return screen;
  if (screen.kind === "catalog" && catalogEntry) {
    return detailScreenForItem(catalogEntry.item);
  }
  if (screen.kind === "season" && screen.target.kind === "catalog" && catalogEntry) {
    return seasonScreenForItem(catalogEntry.item, screen.season);
  }
  if ((screen.kind === "catalog" || screen.kind === "season" && screen.target.kind === "catalog") && pathname + search !== screenPath(screen)) return screen;
  return null;
}
