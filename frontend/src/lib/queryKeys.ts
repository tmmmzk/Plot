import type { UserPreferences } from "../types/preferences";

export const queryKeys = {
  app: {
    bootstrap: ["bootstrap"] as const,
    user: ["me"] as const
  },
  preferences: ["preferences"] as const,
  library: {
    all: ["library"] as const,
    detail: (entryId: number) => ["library", entryId] as const,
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
    structureRoot: ["media-structure"] as const,
    structuresForMedia: (mediaId: number) => ["media-structure", mediaId] as const,
    structureBase: (mediaId?: number) => ["media-structure", mediaId, "base"] as const,
    structureGroup: (mediaId: number | undefined, group: string) => ["media-structure", mediaId, "group", group] as const,
    structures: (entryIds?: number[]) => entryIds === undefined
      ? ["media-structures"] as const
      : ["media-structures", entryIds] as const
  },
  lists: {
    all: ["mediaLists"] as const,
    detailRoot: ["mediaList"] as const,
    detail: (listId: number | undefined) => ["mediaList", listId] as const,
    memberships: ["mediaListMemberships"] as const,
    libraryMemberships: (mediaId: number) => ["mediaListMemberships", "library", mediaId] as const,
    catalogMemberships: (providerKey: string, mediaType: string, providerId: string) =>
      ["mediaListMemberships", "catalog", providerKey, mediaType, providerId] as const,
    pickerSearch: (query: string, mediaType: string, sources: UserPreferences["search_sources"]) =>
      ["search", "list-picker", query, mediaType, sources] as const
  },
  notifications: {
    channels: ["notification-channels"] as const,
    rules: ["notification-rules"] as const
  },
  providers: {
    all: ["providers"] as const,
    search: ["search"] as const,
    catalog: ["catalog"] as const,
    catalogDetail: (providerKey: string, providerId: string, mediaType: string, posterUrl: string) =>
      ["catalog", providerKey, providerId, mediaType, posterUrl] as const,
    catalogStructure: ["catalog-structure"] as const,
    catalogStructureDetail: (providerKey: string, providerId: string, mediaType: string, group: string) =>
      ["catalog-structure", providerKey, providerId, mediaType, group] as const,
    searchSourceOptions: ["search-source-options"] as const
  },
  statsActivity: ["stats-activity"] as const,
  timeline: ["timeline"] as const,
  releaseCalendar: ["release-calendar"] as const
};
