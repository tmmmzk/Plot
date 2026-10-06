import { detailScreenForItem, isAuthPath, screenPath, type Screen } from "./routing";
import type { AppLibraryModel } from "./libraryModel";
import type { LibraryRecord } from "../types/library";

export function findDetailEntry(screen: Screen, model: AppLibraryModel) {
  if (screen.kind !== "detail") return undefined;
  if (screen.mediaType && screen.slug) return model.library.find((row) => row.item.media_type === screen.mediaType && row.item.slug === screen.slug);
  return screen.entryId ? model.entriesById.get(screen.entryId) : undefined;
}

export function detailTarget(
  entryId: number,
  entry: LibraryRecord | undefined,
  entriesById: Map<number, LibraryRecord>
): Extract<Screen, { kind: "detail" }> {
  const target = entry ?? entriesById.get(entryId);
  // A season record opens its season on the work's screen.
  if (target?.item.media_type === "tv" && target.scope.season_number !== null) {
    return { ...detailScreenForItem(target.item), season: String(target.scope.season_number) };
  }
  return target ? detailScreenForItem(target.item) : { kind: "detail", entryId };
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
  if (screen.kind === "settings" && (screen.tab === "providers" || screen.tab === "users") && !isStaff) {
    return { kind: "settings", tab: "account" };
  }
  if (screen.kind === "detail" && detailEntry && libraryLoaded) {
    const isCanonicalDetailPath = Boolean(screen.slug) && !pathname.startsWith("/library/");
    if (!isCanonicalDetailPath) return detailTarget(detailEntry.id, detailEntry, entriesById);
  }
  if (screen.kind === "category" && pathname.startsWith("/library/")) return screen;
  if (screen.kind === "catalog" && catalogEntry) {
    return { ...detailScreenForItem(catalogEntry.item), season: screen.season };
  }
  if (screen.kind === "catalog" && pathname + search !== screenPath(screen)) return screen;
  return null;
}
