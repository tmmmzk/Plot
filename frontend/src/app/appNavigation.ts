import { detailScreenForItem, detailScreenForRecord, seasonScreenForItem, isAuthPath, screenPath, type Screen } from "./routing";
import type { AppLibraryModel } from "./libraryModel";
import type { LibraryRecord } from "../types/library";
import { isStaffSettingsTab } from "./settingsTabs";

// A work by its address, or by the one it gave up to another type's work, which old links still name.
function findByAddress(library: LibraryRecord[], mediaType: string, slug: string) {
  const ofType = library.filter((row) => row.item.media_type === mediaType);
  return ofType.find((row) => row.item.slug === slug) ?? ofType.find((row) => row.item.previous_slugs.includes(slug));
}

export function findDetailEntry(screen: Screen, model: AppLibraryModel) {
  if (screen.kind === "season") return screen.target.kind === "library" ? findByAddress(model.library, "tv", screen.target.slug) : undefined;
  if (screen.kind !== "detail") return undefined;
  if (screen.mediaType && screen.slug) return findByAddress(model.library, screen.mediaType, screen.slug);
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
    if (screen.slug !== detailEntry.item.slug) return detailScreenForItem(detailEntry.item);
  }
  if (screen.kind === "season" && screen.target.kind === "library" && detailEntry && screen.target.slug !== detailEntry.item.slug) {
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
