import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { getLibraryStructure } from "../../api/library";
import { STABLE_MEDIA_CACHE_TTL_MS, mediaClientCacheTtl } from "../../lib/cache";
import type { LibraryItem, MediaStructure } from "../../types/library";
import { queryKeys } from "../../lib/queryKeys";

export function useLibraryDetailStructure(entryId: number, item: LibraryItem | undefined, requestedGroup?: string) {
  const baseQuery = useQuery({
    queryKey: queryKeys.library.structureBase(item?.media_id),
    queryFn: ({ signal }) => getLibraryStructure(entryId, "", signal),
    enabled: !!item,
    staleTime: mediaClientCacheTtl(item?.release_status),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const selectedGroup = requestedGroup ?? baseQuery.data?.selected_group ?? "";
  const groupQuery = useQuery({
    queryKey: queryKeys.library.structureGroup(item?.media_id, selectedGroup),
    queryFn: ({ signal }) => getLibraryStructure(entryId, selectedGroup, signal),
    enabled: !!item && !!selectedGroup && selectedGroup !== baseQuery.data?.selected_group,
    staleTime: mediaClientCacheTtl(item?.release_status),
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
