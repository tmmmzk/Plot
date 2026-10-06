import { detailScreenForItem, isAuthPath, screenPath, type Screen } from "./routing";
import type { AppLibraryModel } from "./libraryModel";
import type { LibrarySummary } from "../types/library";

export function findDetailEntry(screen: Screen, model: AppLibraryModel) {
  if (screen.kind !== "detail") return undefined;
  if (screen.mediaType && screen.slug) return model.library.find((item) => item.media_type === screen.mediaType && item.slug === screen.slug);
  return screen.entryId ? model.entriesById.get(screen.entryId) : undefined;
}

export function detailTarget(
  entryId: number,
  entry: LibrarySummary | undefined,
  entriesById: Map<number, LibrarySummary>
): Extract<Screen, { kind: "detail" }> {
  const target = entry ?? entriesById.get(entryId);
  if (target?.media_type === "tv" && target.season_number !== null) {
    const parent = target.parent_entry_id === null
      ? undefined
      : entriesById.get(target.parent_entry_id);
    return { ...detailScreenForItem(parent ?? target), season: String(target.season_number) };
  }
  return target ? detailScreenForItem(target) : { kind: "detail", entryId };
}

type RedirectContext = {
  pathname: string;
  search: string;
  screen: Screen;
  setupCompleted: boolean;
  isStaff: boolean;
  libraryLoaded: boolean;
  entriesById: Map<number, LibrarySummary>;
  detailEntry?: LibrarySummary;
  catalogEntry?: LibrarySummary;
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
    return { ...detailScreenForItem(catalogEntry), season: screen.season };
  }
  if (screen.kind === "catalog" && pathname + search !== screenPath(screen)) return screen;
  return null;
}
