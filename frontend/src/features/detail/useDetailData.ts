import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { getCatalogDetail, getCatalogStructure } from "../../api/catalog";
import { getMediaItem, listLibraryRows, listMediaEvents, listMediaTrackings, refreshMediaItem } from "../../api/library";
import { useToast } from "../../components/feedback/Toast";
import { MEDIA_GC_TIME_MS, catalogCacheTtl } from "../../lib/cache";
import { queryKeys } from "../../lib/queryKeys";
import { applyItemChange, applyLibraryRows } from "../../lib/trackingCache";
import type { MediaItem } from "../../types/library";
import type { SearchResult } from "../../types/media";
import { useLibraryDetailStructure } from "./useLibraryDetailStructure";

// The work, its records and its structure are all read by the work's ID, so they load together.
export function useLibraryDetailData(mediaId: number, initialSeason: string | undefined, activityOpen: boolean) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  // Reading the work fetches its details once they are due, days apart; until then coming back to the work
  // needs no request.
  const itemQuery = useQuery({
    queryKey: queryKeys.library.item(mediaId),
    queryFn: ({ signal }) => getMediaItem(mediaId, signal),
    staleTime: (query) => catalogCacheTtl(query.state.data?.catalog),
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
  const structureData = useLibraryDetailStructure(mediaId, itemQuery.data, initialSeason);
  // Reading the work fetched its details again, so the records and structure fetched alongside may predate them.
  const refreshed = itemQuery.data?.refreshed === true;
  useEffect(() => {
    if (!refreshed) return;
    queryClient.setQueryData<MediaItem>(queryKeys.library.item(mediaId), (current) => current && { ...current, refreshed: false });
    void queryClient.invalidateQueries({ queryKey: queryKeys.library.trackings(mediaId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.library.structuresForMedia(mediaId) });
    // Only this work's rows of the library can have changed; without them, the whole list is fetched again.
    void listLibraryRows(mediaId).then(
      (rows) => applyLibraryRows(queryClient, mediaId, rows),
      () => queryClient.invalidateQueries({ queryKey: queryKeys.library.all })
    );
  }, [mediaId, queryClient, refreshed]);
  const refreshMutation = useMutation({
    mutationFn: () => refreshMediaItem(mediaId),
    onSuccess: (change) => {
      void applyItemChange(queryClient, change);
      void queryClient.invalidateQueries({ queryKey: queryKeys.library.trackings(mediaId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.library.structuresForMedia(mediaId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.library.structures() });
      showToast("작품 정보를 새로고침했습니다");
    },
    onError: (error) => showToast(error.message || "작품 정보를 새로 받아오지 못했습니다", "error")
  });
  return { eventsQuery, itemQuery, refreshMutation, trackingsQuery, ...structureData };
}

export function useCatalogDetailData(result: SearchResult, season?: string) {
  const detailQuery = useQuery({
    queryKey: queryKeys.providers.catalogDetail(result.provider_key, result.provider_id, result.media_type, result.poster_url),
    queryFn: ({ signal }) => getCatalogDetail(result, signal),
    staleTime: catalogCacheTtl(result.catalog),
    gcTime: MEDIA_GC_TIME_MS
  });
  const structureQuery = useQuery({
    queryKey: queryKeys.providers.catalogStructureDetail(result.provider_key, result.provider_id, result.media_type, season ?? ""),
    queryFn: ({ signal }) => getCatalogStructure(result, signal, season),
    staleTime: catalogCacheTtl(result.catalog),
    gcTime: MEDIA_GC_TIME_MS
  });
  return { detailQuery, structureQuery };
}
