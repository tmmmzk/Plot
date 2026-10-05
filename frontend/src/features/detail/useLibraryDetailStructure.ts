import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { getItemStructure } from "../../api/library";
import { STABLE_MEDIA_CACHE_TTL_MS, catalogCacheTtl } from "../../lib/cache";
import type { MediaItem, MediaStructure } from "../../types/library";
import { queryKeys } from "../../lib/queryKeys";

// Fetched alongside the work, so its release status only shortens the cache once the work has arrived.
export function useLibraryDetailStructure(mediaId: number, item: MediaItem | undefined, requestedGroup?: string) {
  const baseQuery = useQuery({
    queryKey: queryKeys.library.structureBase(mediaId),
    queryFn: ({ signal }) => getItemStructure(mediaId, "", signal),
    staleTime: catalogCacheTtl(item?.catalog),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const selectedGroup = requestedGroup ?? baseQuery.data?.selected_group ?? "";
  const groupQuery = useQuery({
    queryKey: queryKeys.library.structureGroup(mediaId, selectedGroup),
    queryFn: ({ signal }) => getItemStructure(mediaId, selectedGroup, signal),
    enabled: !!selectedGroup && selectedGroup !== baseQuery.data?.selected_group,
    staleTime: catalogCacheTtl(item?.catalog),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const structure = useMemo<MediaStructure | undefined>(() => {
    const base = baseQuery.data;
    const selected = selectedGroup === base?.selected_group ? undefined : groupQuery.data;
    if (!base) return selected;
    if (!selected) return base;
    return {
      ...base,
      ...selected,
      groups: base.groups.map((group) => selected.groups.find((item) => item.id === group.id) ?? group),
      related: base.related.length ? base.related : selected.related
    };
  }, [baseQuery.data, groupQuery.data, selectedGroup]);
  const requestedQuery = baseQuery.data?.selected_group === selectedGroup ? baseQuery : groupQuery;

  return { baseQuery, groupQuery, requestedQuery, selectedGroup, structure };
}
