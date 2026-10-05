import { SeasonRail, StructureItemRow } from "./StructureContent";
import { CharacterSection } from "./CharacterSection";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faArrowLeft, faArrowUpRightFromSquare, faListUl, faPlus } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState } from "react";

import { getGenreLabels, relatedToSearchResult } from "../../lib/mediaDefinitions";
import {
  GameTimeToBeatSection,
  MediaHero,
  RelatedMediaRail,
  SynopsisDialog,
  hasGameTimeToBeat
} from "./MediaOverview";
import { AddTrackingDialog } from "../tracking/TrackingDialogs";
import type { LibrarySummary, MediaStructure } from "../../types/library";
import type { LinkedMedia, MediaType, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, DetailSkeleton, Notice, StructureSkeleton } from "../../components/ui";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { AddToListDialog } from "../lists/AddToListDialog";
import { createCatalogDetailModel } from "./detailModels";
import { useCatalogDetailData } from "./useDetailData";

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
  const season = result.media_type === "tv" ? initialSeason : undefined;
  const isSeasonDetail = season !== undefined;
  useEffect(() => setSynopsisOpen(false), [season]);
  const { detailQuery, structureQuery } = useCatalogDetailData(result, season);
  const { displayCatalog, displayTitle, enrichedResult, existing, rows, selectedSeason } = createCatalogDetailModel({
    detail: detailQuery.data,
    initialSeason,
    library,
    result,
    structure: structureQuery.data
  });
  const { credits, game } = enrichedResult.catalog;
  // An Open Library edition is the same work, so it opens in the category this one shows.
  const openRelated = (related: LinkedMedia, provider: string) => onOpenCatalog({
    ...relatedToSearchResult(related, provider),
    ...(provider === "open-library" && related.id.startsWith("/books/")
      ? { context_category: result.context_category || enrichedResult.library_category as MediaType | undefined } : {})
  });
  const hasTimeToBeat = result.media_type === "game" && hasGameTimeToBeat(game);
  const hasOverviewContent = hasTimeToBeat || (credits.character_participations.items.length || credits.performances.items.length) > 0;

  if (detailQuery.isLoading) {
    return <DetailSkeleton variant="catalog" />;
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
        backdrop={{ url: enrichedResult.backdrop_url }}
        description={displayCatalog.overview?.description ?? ""}
        genres={getGenreLabels(result.provider_key, displayCatalog.overview?.genres)}
        originalTitle={enrichedResult.original_title}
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
            {hasTimeToBeat && <GameTimeToBeatSection game={game} />}
            {!!(credits.character_participations.items.length || credits.performances.items.length) && (
              <CharacterSection
                credits={credits}
                mediaProviderId={result.provider_id}
                mediaType={result.media_type}
                onOpenRelated={openRelated}
                preferences={preferences}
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
      <DialogPresence>{synopsisOpen && <SynopsisDialog description={displayCatalog.overview?.description ?? ""} title={displayTitle} onClose={() => setSynopsisOpen(false)} />}</DialogPresence>
      <DialogPresence>{adding && (
        <AddTrackingDialog
          preferences={preferences}
          result={enrichedResult}
          onAdded={(entry) => onOpenDetail(entry.id, entry)}
          onClose={() => setAdding(false)}
        />
      )}</DialogPresence>
      <DialogPresence>{addingToList && (
        <AddToListDialog
          target={{ kind: "catalog", result: enrichedResult }}
          onClose={() => setAddingToList(false)}
        />
      )}</DialogPresence>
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
  onOpenRelated: (related: LinkedMedia, provider: string) => void;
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
                    id: item.id, title: item.title, subtitle: item.subtitle, original_title: null,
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
