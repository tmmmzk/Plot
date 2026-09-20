import { detailScreenForItem, isAuthPath, screenPath } from "./routing";
import type { AppLibraryModel } from "./libraryModel";
import type { Screen } from "./routing";
import type { LibrarySummary } from "../types/library";
import type { SearchResult } from "../types/media";

export function findDetailEntry(screen: Screen, model: AppLibraryModel) {
  if (screen.kind !== "detail") return undefined;
  if (screen.entryId) return model.entriesById.get(screen.entryId);
  return model.library.find((item) => item.media_type === screen.mediaType && item.slug === screen.slug);
}

export function findCatalogEntry(result: SearchResult, library: LibrarySummary[]) {
  return library.find(
    (item) => item.provider === result.provider_key
      && item.provider_id === result.provider_id
      && item.media_type === result.media_type
  );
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
