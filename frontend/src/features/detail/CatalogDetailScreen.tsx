import { useT } from "../../i18n";
import type { LibraryRecord } from "../../types/library";
import type { SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { CatalogDetailContent } from "./CatalogDetailContent";
import { CatalogStructureSection } from "./CatalogStructureSection";
import { workDetailLoading, createCatalogDetailModel } from "./detailModels";
import { useCatalogDetailData } from "./useDetailData";

type CatalogDetailScreenProps = {
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibraryRecord, replace?: boolean) => void;
  onOpenSeason: (season: string) => void;
  preferences: UserPreferences;
  result: SearchResult;
  /** Whether the library may have the work, still being asked: the page draws what the result gives, adds nothing yet,
   * and asks the provider only once the library has none, as a library work opens its library page instead. */
  waiting?: boolean;
};

export function CatalogDetailScreen({ onOpenCatalog, onOpenDetail, onOpenSeason, preferences, result, waiting = false }: CatalogDetailScreenProps) {
  const t = useT();
  const { baseQuery, detailQuery } = useCatalogDetailData(result, undefined, { enabled: !waiting });
  const model = createCatalogDetailModel(t, { detail: detailQuery.data, preferences, result });
  // The same page draws on once the library has no record, so what is open on it, such as the poster, stays open. A
  // failure kept from an earlier visit shows only once the provider may be asked again.
  return (
    <CatalogDetailContent artworkPointColor={detailQuery.data?.images.point_color}
      error={waiting ? undefined : detailQuery.error?.message} loading={waiting || detailQuery.isLoading ? workDetailLoading(result) : undefined}
      model={model} nextRelease={detailQuery.data?.next_release}
      onOpenCatalog={onOpenCatalog} onOpenDetail={onOpenDetail} onRetry={() => void detailQuery.refetch()} retrying={detailQuery.isFetching} preferences={preferences} result={result}
    >
      {(openRelated) => <CatalogStructureSection error={waiting ? undefined : baseQuery.error?.message} loading={waiting || baseQuery.isLoading}
        mediaType={result.media_type} onRetry={() => void baseQuery.refetch()} retrying={baseQuery.isFetching} posterUrl={result.images.poster.url} preferences={preferences}
        structure={baseQuery.data} workTitles={[result.title, model.enrichedResult.original_title]} onOpenSeason={onOpenSeason} onOpenRelated={openRelated} />}
    </CatalogDetailContent>
  );
}
