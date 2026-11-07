import { useT } from "../../i18n";
import type { LibraryRecord } from "../../types/library";
import type { SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { CatalogDetailContent } from "./CatalogDetailContent";
import { CatalogStructureSection } from "./CatalogStructureSection";
import { workDetailLoading, createCatalogDetailModel } from "./detailModels";
import { useCatalogDetailData } from "./useDetailData";

export function CatalogDetailScreen({ library, onOpenCatalog, onOpenDetail, onOpenSeason, preferences, result }: {
  library: LibraryRecord[];
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibraryRecord) => void;
  onOpenSeason: (season: string) => void;
  preferences: UserPreferences;
  result: SearchResult;
}) {
  const t = useT();
  const { baseQuery, detailQuery } = useCatalogDetailData(result);
  const model = createCatalogDetailModel(t, { detail: detailQuery.data, library, preferences, result });
  return (
    <CatalogDetailContent artworkPointColor={detailQuery.data?.images.point_color}
      error={detailQuery.error?.message} loading={detailQuery.isLoading ? workDetailLoading(result) : undefined}
      model={model} nextRelease={detailQuery.data?.next_release}
      onOpenCatalog={onOpenCatalog} onOpenDetail={onOpenDetail} preferences={preferences} result={result}
    >
      {(openRelated) => <CatalogStructureSection error={baseQuery.error?.message} loading={baseQuery.isLoading}
        mediaType={result.media_type} posterUrl={result.images.poster.url} preferences={preferences}
        structure={baseQuery.data} workTitles={[result.title, model.enrichedResult.original_title]} onOpenSeason={onOpenSeason} onOpenRelated={openRelated} />}
    </CatalogDetailContent>
  );
}
