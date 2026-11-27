import { detailScreenForItem, detailScreenForRecord, seasonScreenForItem, isAuthPath, screenPath, type Screen } from "./routing";
import type { AppLibraryModel } from "./libraryModel";
import type { LibraryRecord } from "../types/library";
import { isStaffSettingsTab } from "./settingsTabs";

// A work by its address, whose first part is the work's category, or its stored type on a link from before addresses
// followed the category. Another type's work can hold an address a work gave up, so the first part settles who an
// address means, and it only stops mattering when no work answers to it.
function findByAddress(library: LibraryRecord[], category: string, slug: string) {
  return library.find(({ item }) => item.slug === slug && (item.classification.effective === category || item.media_type === category))
    ?? library.find(({ item }) => item.media_type === category && item.previous_slugs.includes(slug))
    ?? library.find(({ item }) => item.slug === slug);
}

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
  return ["search", "catalog", "detail", "season", "lists", "stats", "replay"].includes(screen.kind);
}

export function findDetailEntry(screen: Screen, model: AppLibraryModel) {
  if (screen.kind === "season") {
    const { target } = screen;
    return target.kind === "library" ? findByAddress(model.addressable.filter(({ item }) => item.media_type === "tv"), target.category, target.slug) : undefined;
  }
  if (screen.kind !== "detail") return undefined;
  if (screen.category && screen.slug) return findByAddress(model.addressable, screen.category, screen.slug);
  return screen.entryId ? model.entriesById.get(screen.entryId) : undefined;
}

export function detailTarget(
  entryId: number,
  entry: LibraryRecord | undefined,
  entriesById: Map<number, LibraryRecord>
): Extract<Screen, { kind: "detail" | "season" }> {
  const target = entry ?? entriesById.get(entryId);
  return target ? detailScreenForRecord(target.item, target.scope.season_number) : { kind: "detail", entryId };
}

type RedirectContext = {
  pathname: string;
  search: string;
  screen: Screen;
  setupCompleted: boolean;
  isStaff: boolean;
  libraryLoaded: boolean;
  entriesById: Map<number, LibraryRecord>;
  detailEntry?: LibraryRecord;
  catalogEntry?: LibraryRecord;
};

export function appRedirect({
  pathname,
  search,
  screen,
  setupCompleted,
  isStaff,
  libraryLoaded,
  entriesById,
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
  if (screen.kind === "detail" && detailEntry && libraryLoaded) {
    const isCanonicalDetailPath = Boolean(screen.slug) && !pathname.startsWith("/library/");
    if (!isCanonicalDetailPath) return detailTarget(detailEntry.id, detailEntry, entriesById);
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
