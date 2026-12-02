import { useT } from "../../i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { getCatalogDetail, getCatalogGroupCredits } from "../../api/catalog";
import { getItemGroupCredits, getMediaItem, listMediaEvents, listMediaTrackings, refreshMediaItem } from "../../api/library";
import { useToast } from "../../components/feedback/Toast";
import { MEDIA_GC_TIME_MS, catalogCacheTtl } from "../../lib/cache";
import { untilNextReleaseEnds } from "../../lib/nextRelease";
import { queryKeys } from "../../lib/queryKeys";
import { applyItemChange, readLibraryAgain, readWorkViewsAgain } from "../../lib/trackingCache";
import type { LibraryItem, MediaItem } from "../../types/library";
import type { SearchResult } from "../../types/media";
import { libraryItemPreview } from "./detailModels";
import { useCatalogDetailStructure, useLibraryDetailStructure } from "./useDetailStructure";

// The work, its records and its structure are all read by the work's ID, so they load together.
export function useLibraryDetailData(work: LibraryItem, requestedGroup: string | undefined, activityOpen: boolean) {
  const t = useT();
  const mediaId = work.id;
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  // Reading the work fetches its details once they are due, days apart; until then coming back to the work
  // needs no request.
  const itemQuery = useQuery({
    queryKey: queryKeys.library.item(mediaId),
    queryFn: ({ signal }) => getMediaItem(mediaId, signal),
    placeholderData: libraryItemPreview(work),
    staleTime: (query) => untilNextReleaseEnds(catalogCacheTtl(query.state.data?.catalog), query.state.data?.next_release),
    gcTime: MEDIA_GC_TIME_MS
  });
  const trackingsQuery = useQuery({
    queryKey: queryKeys.library.trackings(mediaId),
    queryFn: ({ signal }) => listMediaTrackings(mediaId, signal)
  });
  const eventsQuery = useQuery({
    queryKey: queryKeys.library.events(mediaId),
    queryFn: ({ signal }) => listMediaEvents(mediaId, 100, signal),
    enabled: activityOpen
  });
  const structureData = useLibraryDetailStructure(mediaId, itemQuery.data, requestedGroup);
  // Reading the work fetched its details again, so the records and structure fetched alongside may predate them.
  const refreshed = itemQuery.data?.refreshed === true;
  useEffect(() => {
    if (!refreshed) return;
    queryClient.setQueryData<MediaItem>(queryKeys.library.item(mediaId), (current) => current && { ...current, refreshed: false });
    void queryClient.invalidateQueries({ queryKey: queryKeys.library.trackings(mediaId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.library.structuresForMedia(mediaId) });
    // The refreshed credits are another list; old cursors would only be refused.
    void queryClient.invalidateQueries({ queryKey: queryKeys.library.credits(mediaId) });
    // The work's cards on every library view may show another title, picture or category, and so may the views outside
    // the library, as after a refresh the user asked for.
    void readLibraryAgain(queryClient);
    void readWorkViewsAgain(queryClient);
  }, [mediaId, queryClient, refreshed]);
  const refreshMutation = useMutation({
    mutationFn: () => refreshMediaItem(mediaId),
    onSuccess: (change) => {
      void applyItemChange(queryClient, change);
      void queryClient.invalidateQueries({ queryKey: queryKeys.library.trackings(mediaId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.library.structuresForMedia(mediaId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.library.credits(mediaId) });
      showToast(t("detail.records.refreshed"));
    },
    onError: (error) => showToast(error.message || t("detail.records.refreshFailed"), "error")
  });
  // A season page's own cast, read apart from its episodes so either can fail alone.
  const groupCreditsQuery = useQuery({
    queryKey: queryKeys.library.groupCredits(mediaId, requestedGroup ?? ""),
    queryFn: ({ signal }) => getItemGroupCredits(mediaId, requestedGroup!, signal),
    enabled: requestedGroup !== undefined,
    staleTime: catalogCacheTtl(itemQuery.data?.catalog),
    gcTime: MEDIA_GC_TIME_MS
  });
  return { eventsQuery, groupCreditsQuery, itemQuery, refreshMutation, trackingsQuery, ...structureData };
}

// `enabled: false` holds the provider's reads until the page may ask, such as while the library may still have the work.
export function useCatalogDetailData(result: SearchResult, season?: string, { enabled = true } = {}) {
  const detailQuery = useQuery({
    queryKey: queryKeys.providers.catalogDetail(result.source.provider, result.source.id, result.media_type, result.images.poster.url),
    queryFn: ({ signal }) => getCatalogDetail(result, signal),
    enabled,
    staleTime: (query) => untilNextReleaseEnds(catalogCacheTtl(query.state.data?.catalog), query.state.data?.next_release),
    gcTime: MEDIA_GC_TIME_MS
  });
  const groupCreditsQuery = useQuery({
    queryKey: queryKeys.providers.catalogGroupCredits(result.source.provider, result.source.id, result.media_type, season ?? ""),
    queryFn: ({ signal }) => getCatalogGroupCredits(result, season!, signal),
    enabled: enabled && season !== undefined,
    staleTime: catalogCacheTtl(detailQuery.data?.catalog),
    gcTime: MEDIA_GC_TIME_MS
  });
  return { detailQuery, groupCreditsQuery, ...useCatalogDetailStructure(result, detailQuery.data?.catalog, season, enabled) };
}
