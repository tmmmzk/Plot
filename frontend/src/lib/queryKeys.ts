import type { LibraryAddress, LibraryView } from "../api/library";
import type { MediaCategory, StoredMediaType } from "../types/media";
import type { BuiltinHomeSection, UserPreferences } from "../types/preferences";

export const queryKeys = {
  app: {
    bootstrap: ["bootstrap"] as const,
    user: ["me"] as const
  },
  preferences: ["preferences"] as const,
  library: {
    all: ["library"] as const,
    // Under "library", so what refetches the whole list refetches the pages and counts too.
    pageRoot: ["library", "page"] as const,
    page: (view: LibraryView) => ["library", "page", view] as const,
    // A picker's library works by title; what refetches the whole list refetches them too.
    works: (query: string, locale: UserPreferences["locale"]) => ["library", "works", query, locale] as const,
    // A collage shelf group's works; read again when a record changes, as the pages are.
    shelfRoot: ["library", "shelf"] as const,
    shelf: (group: string, sort: string, query: string, locale: UserPreferences["locale"]) => ["library", "shelf", group, sort, query, locale] as const,
    counts: ["library", "counts"] as const,
    // The home's built-in sections as drawn, so another layout reads its own cards.
    homeRoot: ["library", "home"] as const,
    home: (sections: BuiltinHomeSection[]) => ["library", "home", sections] as const,
    // The record each detail or season address opens on.
    addressRoot: ["library", "address"] as const,
    address: (address: LibraryAddress) => ["library", "address", address] as const,
    // The user's record of a provider's work, which decides whether its catalog page opens the library's instead.
    lookupRoot: ["library", "lookup"] as const,
    lookup: (provider: string, providerId: string, mediaType: string) => ["library", "lookup", provider, providerId, mediaType] as const,
    // Not under "library": the list's refetch must not take the open work with it.
    item: (mediaId?: number) => mediaId === undefined ? ["media-item"] as const : ["media-item", mediaId] as const,
    trackings: (mediaId?: number) => mediaId === undefined
      ? ["media-trackings"] as const
      : ["media-trackings", mediaId] as const,
    events: (mediaId?: number) => mediaId === undefined
      ? ["media-events"] as const
      : ["media-events", mediaId] as const,
    episodeWatches: (mediaId?: number, seasonNumber?: number) => {
      if (mediaId === undefined) return ["episode-watches"] as const;
      if (seasonNumber === undefined) return ["episode-watches", mediaId] as const;
      return ["episode-watches", mediaId, seasonNumber] as const;
    },
    // A work's whole character or performer list, page by page; a refresh of the work makes it another list.
    credits: (mediaId: number, collection?: string, query?: string, group?: string) => collection === undefined
      ? ["media-credits", mediaId] as const
      : ["media-credits", mediaId, collection, query ?? "", group ?? ""] as const,
    // A season's cast preview, refreshed with the work's credits.
    groupCredits: (mediaId: number, group: string) => ["media-credits", mediaId, "group", group] as const,
    structureRoot: ["media-structure"] as const,
    structuresForMedia: (mediaId: number) => ["media-structure", mediaId] as const,
    structureBase: (mediaId?: number) => ["media-structure", mediaId, "base"] as const,
    structureGroup: (mediaId: number | undefined, group: string) => ["media-structure", mediaId, "group", group] as const
  },
  lists: {
    all: ["mediaLists"] as const,
    detailRoot: ["mediaList"] as const,
    detail: (listId: number | undefined) => ["mediaList", listId] as const,
    memberships: ["mediaListMemberships"] as const,
    smartPreview: (rules: string) => ["mediaLists", "smartPreview", rules] as const,
    smartOptions: ["mediaLists", "smartOptions"] as const,
    libraryMemberships: (mediaId: number) => ["mediaListMemberships", "library", mediaId] as const,
    catalogMemberships: (providerKey: string, mediaType: StoredMediaType, providerId: string) =>
      ["mediaListMemberships", "catalog", providerKey, mediaType, providerId] as const,
    pickerSearch: (query: string, category: MediaCategory | "", sources: UserPreferences["search_sources"]) =>
      ["search", "list-picker", query, category, sources] as const
  },
  notifications: {
    channels: ["notification-channels"] as const,
    settings: ["notification-settings"] as const,
    excluded: ["notification-excluded"] as const
  },
  providers: {
    all: ["providers"] as const,
    catalogSettings: ["catalog-settings"] as const,
    search: ["search"] as const,
    catalog: ["catalog"] as const,
    catalogDetail: (providerKey: string, providerId: string, mediaType: StoredMediaType, posterUrl: string) =>
      ["catalog", providerKey, providerId, mediaType, posterUrl] as const,
    catalogCredits: (providerKey: string, providerId: string, mediaType: StoredMediaType, collection: string, query: string, group = "") =>
      ["catalog-credits", providerKey, providerId, mediaType, collection, query, group] as const,
    catalogGroupCredits: (providerKey: string, providerId: string, mediaType: StoredMediaType, group: string) =>
      ["catalog-credits", providerKey, providerId, mediaType, "group", group] as const,
    catalogRating: (source: string, providerKey: string, providerId: string, mediaType: StoredMediaType) =>
      ["catalog-rating", source, providerKey, providerId, mediaType] as const,
    catalogStructure: ["catalog-structure"] as const,
    catalogStructureDetail: (providerKey: string, providerId: string, mediaType: StoredMediaType, group: string) =>
      ["catalog-structure", providerKey, providerId, mediaType, group] as const,
    searchSourceOptions: ["search-source-options"] as const
  },
  search: {
    // The search screen's pages, whose results say which works are in the library.
    numberedRoot: ["search", "numbered"] as const,
    numbered: (
      query: string,
      category: MediaCategory | "",
      sources: UserPreferences["search_sources"],
      page: number
    ) => ["search", "numbered", query, category, sources, page] as const
  },
  discover: (category?: MediaCategory) => category === undefined ? ["discover"] as const : ["discover", category] as const,
  characters: {
    all: ["character-detail"] as const,
    detail: (provider: string, entityType: string, entityId: string) => ["character-detail", provider, entityType, entityId] as const
  },
  sharedLists: {
    detail: (token: string) => ["shared-list", token] as const
  },
  authPosters: {
    public: ["auth-posters", "public"] as const,
    admin: ["auth-posters", "admin"] as const,
    ranking: (mode?: string) => mode === undefined ? ["auth-posters", "ranking"] as const : ["auth-posters", "ranking", mode] as const
  },
  security: ["security"] as const,
  managedUsers: ["managed-users"] as const,
  stats: {
    all: ["stats"] as const,
    activity: ["stats", "activity"] as const,
    summary: ["stats", "summary"] as const,
    // The panel's first ten, or the dialog's pages.
    ranking: (category: MediaCategory | null, shown: "top" | "all") => ["stats", "ranking", category ?? "all", shown] as const,
    replay: (year: number) => ["stats", "replay", year] as const
  },
  timeline: ["timeline"] as const,
  releaseEvents: {
    all: ["release-events"] as const,
    subscription: ["calendar-subscription"] as const,
    range: (start: string, end: string) => ["release-events", start, end] as const
  }
};
