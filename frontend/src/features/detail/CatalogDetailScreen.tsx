import { seasonOverview } from "./seasonOverview";
import { SeasonRail, StructureItemRow } from "./StructureContent";
import { CharacterSection } from "./CharacterSection";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faArrowLeft, faArrowUpRightFromSquare, faListUl, faPlus } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { getCatalogDetail, getCatalogStructure } from "../../api";
import { getCatalogDetailRows, mergeMediaMetadata, mergeProviderRaw, relatedToSearchResult } from "../../lib/media";
import { STABLE_MEDIA_CACHE_TTL_MS, mediaClientCacheTtl } from "../../lib/cache";
import {
  GameTimeToBeatSection,
  MediaHero,
  RelatedMediaRail,
  SynopsisDialog,
  hasGameTimeToBeat
} from "./MediaOverview";
import { AddTrackingDialog } from "../tracking/TrackingDialogs";
import type { LibrarySummary, MediaStructure, RelatedMedia, SearchResult, UserPreferences } from "../../types";
import { ActionButton, DetailSkeleton, Notice, StructureSkeleton } from "../../components/ui";
import { AddToListDialog } from "../lists/AddToListDialog";

export function CatalogDetailScreen({
  initialSeason,
  library,
  onOpenCatalog,
  onOpenDetail,
  onSeasonChanged,
  preferences,
  result
}: {
  initialSeason?: string;
  library: LibrarySummary[];
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
  onSeasonChanged: (season?: string) => void;
  preferences: UserPreferences;
  result: SearchResult;
}) {
  const [adding, setAdding] = useState(false);
  const [addingToList, setAddingToList] = useState(false);
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const openRelated = (related: RelatedMedia, provider: string) => onOpenCatalog({
    ...relatedToSearchResult(related, provider),
    ...(provider === "open-library" && related.id.startsWith("/books/")
      ? { library_category: result.library_category || result.metadata.library_category } : {})
  });
  const season = result.media_type === "tv" ? initialSeason : undefined;
  const isSeasonDetail = season !== undefined;
  useEffect(() => setSynopsisOpen(false), [season]);
  const detailQuery = useQuery({
    queryKey: ["catalog", result.provider_key, result.provider_id, result.media_type, result.poster_url],
    queryFn: ({ signal }) => getCatalogDetail(result, signal),
    staleTime: mediaClientCacheTtl(result.metadata),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const structureQuery = useQuery({
    queryKey: ["catalog-structure", result.provider_key, result.provider_id, result.media_type, season ?? ""],
    queryFn: ({ signal }) => getCatalogStructure(result, signal, season),
    staleTime: mediaClientCacheTtl(result.metadata),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const existing = library.find(
    (item) => item.provider === result.provider_key && item.provider_id === result.provider_id && item.media_type === result.media_type
  );
  const metadata = mergeMediaMetadata(result.metadata, detailQuery.data?.metadata);
  const enrichedResult: SearchResult = {
    ...result,
    library_category: result.library_category || metadata.library_category,
    total: result.media_type === "book" ? metadata.page_count ?? result.total : result.total,
    raw: mergeProviderRaw(result.raw, detailQuery.data?.raw),
    metadata
  };
  const selectedSeason = structureQuery.data?.groups.find((group) => group.id === season);
  const selectedOverview = isSeasonDetail ? seasonOverview(result.title, result.poster_url, metadata, season!, selectedSeason) : undefined;
  const displayMetadata = selectedOverview?.metadata ?? metadata;
  const displayTitle = selectedOverview?.title ?? result.title;
  const rows = getCatalogDetailRows(selectedOverview ? {
    ...result, year: selectedOverview.year, total: selectedOverview.total
  } : result, displayMetadata);
  const hasTimeToBeat = result.media_type === "game" && hasGameTimeToBeat(metadata);
  const hasOverviewContent = hasTimeToBeat || metadata.characters.length > 0;

  if (detailQuery.isLoading) {
    return <DetailSkeleton />;
  }

  return (
    <section className="detailScreen catalogDetailScreen">
      <MediaHero
        actions={(
          <>
            {isSeasonDetail && <ActionButton onClick={() => onSeasonChanged()} size="large"><FontAwesomeIcon icon={faArrowLeft} />시즌 목록</ActionButton>}
            <ActionButton variant="primary" className="catalogPrimaryAction" onClick={() => existing ? onOpenDetail(existing.id, existing) : setAdding(true)} size="large" type="button">
              {existing ? "기록 열기" : <><FontAwesomeIcon icon={faPlus} />{isSeasonDetail ? "시리즈 추가" : "추가"}</>}
            </ActionButton>
            <ActionButton
              aria-label="리스트에 추가"
              className="catalogAddToListButton"
              onClick={() => setAddingToList(true)}
              size="large"
              title="리스트에 추가"
              type="button"
              variant="primary"
            >
              <FontAwesomeIcon icon={faListUl} />
            </ActionButton>
          </>
        )}
        artworkPointColor={isSeasonDetail ? undefined : detailQuery.data?.artwork_point_color}
        metadata={displayMetadata}
        originalTitle={result.subtitle}
        posterUrl={selectedSeason?.poster_url || result.poster_url}
        title={displayTitle}
        onReadMore={() => setSynopsisOpen(true)}
      />
      {detailQuery.error && (
        <div className="detailStateNotice">
          <Notice state="error">{detailQuery.error.message}</Notice>
        </div>
      )}
      <div className={`detailBody catalogDetailBody${hasOverviewContent ? " hasOverviewContent" : ""}`} data-testid="detail-layout">
        {hasOverviewContent && (
          <div className="detailPrimary catalogDetailPrimary">
            {hasTimeToBeat && <GameTimeToBeatSection metadata={metadata} />}
            {!!metadata.characters.length && (
              <CharacterSection
                characters={metadata.characters}
                mediaProviderId={result.provider_id}
                mediaType={result.media_type}
                onOpenRelated={openRelated}
                preferences={preferences}
                provider={result.provider_key}
              />
            )}
          </div>
        )}
        <div className="detailAside">
          <section className="factsSection detailSection">
            <h2>작품 정보</h2>
            <dl className="factList">
              {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              <div>
                <dt>공급자</dt>
                <dd>{result.external_url ? <a href={result.external_url} rel="noreferrer" target="_blank">{result.provider_name}<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a> : result.provider_name}</dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
      <CatalogStructureSection
        error={structureQuery.error?.message}
        loading={structureQuery.isLoading}
        mediaType={result.media_type}
        posterUrl={result.poster_url}
        preferences={preferences}
        season={season}
        structure={structureQuery.data}
        onOpenSeason={onSeasonChanged}
        onOpenRelated={openRelated}
      />
      {synopsisOpen && <SynopsisDialog description={displayMetadata.description} title={displayTitle} onClose={() => setSynopsisOpen(false)} />}
      {adding && (
        <AddTrackingDialog
          preferences={preferences}
          result={enrichedResult}
          onAdded={(entry) => onOpenDetail(entry.id, entry)}
          onClose={() => setAdding(false)}
        />
      )}
      {addingToList && (
        <AddToListDialog
          target={{ kind: "catalog", result: enrichedResult }}
          onClose={() => setAddingToList(false)}
        />
      )}
    </section>
  );
}

function CatalogStructureSection({
  error,
  loading,
  mediaType,
  onOpenRelated,
  onOpenSeason,
  posterUrl,
  preferences,
  season,
  structure
}: {
  error?: string;
  loading: boolean;
  mediaType: string;
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  onOpenSeason: (season: string) => void;
  posterUrl: string;
  preferences: UserPreferences;
  season?: string;
  structure?: MediaStructure;
}) {
  const [visibleCount, setVisibleCount] = useState(24);
  useEffect(() => setVisibleCount(24), [season, structure?.selected_group]);

  if (loading && !structure) return <StructureSkeleton mediaType={mediaType} rows={4} />;
  if (error && !structure) return <section className="detailStructureSection"><Notice state="error">{error}</Notice></section>;
  if (!structure) return null;
  if (season !== undefined && structure.selected_group !== season) {
    return <section className="detailStructureSection"><Notice state="error">해당 시즌 정보를 찾지 못했습니다.</Notice></section>;
  }

  const showGroups = mediaType === "tv" && season === undefined && structure.groups.length > 0;
  const visibleItems = showGroups ? [] : structure.items.slice(0, visibleCount);
  if (season === undefined && !showGroups && !visibleItems.length && !structure.related.length && !error) return null;

  return (
    <section className={`detailStructureSection structure-${structure.kind}`}>
      {showGroups && (
        <SeasonRail groups={structure.groups} posterUrl={posterUrl} preferences={preferences} onOpen={onOpenSeason} />
      )}
      {(!!visibleItems.length || season !== undefined) && (
        <div className="structureBlock">
          <div className="structureHeading"><h2>{structure.kind === "editions" ? "판본" : structure.kind === "episodes" ? "에피소드" : "작품 구성"}</h2></div>
          {!visibleItems.length && <p className="structureEmpty">아직 등록된 에피소드가 없습니다.</p>}
          <div className="structureItemList">
            {visibleItems.map((item) => (
              <div key={item.id}>
                <StructureItemRow item={item} preferences={preferences} />
                {structure.provider === "open-library" && /^\/books\/OL\d+M$/.test(item.id) && (
                  <ActionButton size="compact" type="button" onClick={() => onOpenRelated({
                    id: item.id, title: item.title, subtitle: item.subtitle, relation: "판본",
                    media_type: "book", poster_url: item.image_url, external_url: item.external_url,
                    release_year: null
                  }, structure.provider)}>이 판본으로 기록</ActionButton>
                )}
              </div>
            ))}
          </div>
          {visibleCount < structure.items.length && <ActionButton className="structureMoreButton" onClick={() => setVisibleCount((count) => count + 24)} type="button">더 보기</ActionButton>}
        </div>
      )}
      {error && <Notice state="error">{error}</Notice>}
      {!!structure.related.length && <RelatedMediaRail preferences={preferences} provider={structure.provider} related={structure.related} onOpenRelated={onOpenRelated} />}
    </section>
  );
}
