import { useMemo } from "react";
import { type QueryKey, useQuery } from "@tanstack/react-query";

import { getCatalogStructure } from "../../api/catalog";
import { getItemStructure } from "../../api/library";
import { MEDIA_GC_TIME_MS, catalogCacheTtl } from "../../lib/cache";
import type { MediaItem, MediaStructure } from "../../types/library";
import type { SearchResult } from "../../types/media";
import { queryKeys } from "../../lib/queryKeys";

// A work's structure is read as its default view plus, when another group is asked for, that group. The list of
// groups and the related works describe the work and come with either; a group's items come only with its own.
function useGroupedStructure({ baseKey, enabled = true, fetchGroup, groupKey, requestedGroup, staleTime }: {
  baseKey: QueryKey;
  enabled?: boolean;
  fetchGroup: (group: string, signal: AbortSignal) => Promise<MediaStructure>;
  groupKey: (group: string) => QueryKey;
  requestedGroup?: string;
  staleTime: number;
}) {
  const baseQuery = useQuery({
    queryKey: baseKey,
    queryFn: ({ signal }) => fetchGroup("", signal),
    enabled,
    staleTime,
    gcTime: MEDIA_GC_TIME_MS
  });
  const selectedGroup = requestedGroup ?? baseQuery.data?.selected_group ?? "";
  const groupQuery = useQuery({
    queryKey: groupKey(selectedGroup),
    queryFn: ({ signal }) => fetchGroup(selectedGroup, signal),
    enabled: enabled && !!selectedGroup && selectedGroup !== baseQuery.data?.selected_group,
    staleTime,
    gcTime: MEDIA_GC_TIME_MS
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

// Fetched alongside the work, so its release status only shortens the cache once the work has arrived.
export function useLibraryDetailStructure(mediaId: number, item: MediaItem | undefined, requestedGroup?: string) {
  return useGroupedStructure({
    baseKey: queryKeys.library.structureBase(mediaId),
    fetchGroup: (group, signal) => getItemStructure(mediaId, group, signal),
    groupKey: (group) => queryKeys.library.structureGroup(mediaId, group),
    requestedGroup,
    staleTime: catalogCacheTtl(item?.catalog)
  });
}

export function useCatalogDetailStructure(result: SearchResult, catalog: Parameters<typeof catalogCacheTtl>[0], requestedGroup?: string, enabled = true) {
  const key = (group: string) => queryKeys.providers.catalogStructureDetail(result.source.provider, result.source.id, result.media_type, group);
  return useGroupedStructure({
    baseKey: key(""),
    enabled,
    fetchGroup: (group, signal) => getCatalogStructure(result, signal, group),
    groupKey: key,
    requestedGroup,
    staleTime: catalogCacheTtl(catalog)
  });
}
