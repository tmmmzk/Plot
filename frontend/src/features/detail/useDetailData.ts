import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getCatalogDetail, getCatalogStructure } from "../../api/catalog";
import { getLibraryItem, listMediaEvents, listMediaTrackings, refreshLibraryItem } from "../../api/library";
import { useToast } from "../../components/feedback/Toast";
import { STABLE_MEDIA_CACHE_TTL_MS, mediaClientCacheTtl } from "../../lib/cache";
import { queryKeys } from "../../lib/queryKeys";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import type { SearchResult } from "../../types/media";
import { useLibraryDetailStructure } from "./useLibraryDetailStructure";

export function useLibraryDetailData(entryId: number, initialSeason: string | undefined, activityOpen: boolean) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const itemQuery = useQuery({ queryKey: queryKeys.library.detail(entryId), queryFn: ({ signal }) => getLibraryItem(entryId, signal) });
  const trackingsQuery = useQuery({
    queryKey: queryKeys.library.trackings(itemQuery.data?.media_id),
    queryFn: ({ signal }) => listMediaTrackings(itemQuery.data!.media_id, signal),
    enabled: !!itemQuery.data
  });
  const eventsQuery = useQuery({
    queryKey: queryKeys.library.events(itemQuery.data?.media_id),
    queryFn: ({ signal }) => listMediaEvents(itemQuery.data!.media_id, 100, signal),
    enabled: !!itemQuery.data && activityOpen
  });
  const structureData = useLibraryDetailStructure(entryId, itemQuery.data, initialSeason);
  const refreshMutation = useMutation({
    mutationFn: () => refreshLibraryItem(entryId),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.library.detail(entryId), updated);
      void invalidateTrackingQueries(queryClient, updated.media_id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.library.structuresForMedia(updated.media_id) });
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
    staleTime: mediaClientCacheTtl(result.metadata),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const structureQuery = useQuery({
    queryKey: queryKeys.providers.catalogStructureDetail(result.provider_key, result.provider_id, result.media_type, season ?? ""),
    queryFn: ({ signal }) => getCatalogStructure(result, signal, season),
    staleTime: mediaClientCacheTtl(result.metadata),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  return { detailQuery, structureQuery };
}
