import { DetailSkeleton, StructureSkeleton } from "./DetailSkeleton";
import { EpisodeRow, SeasonRail, StructureItemRow } from "./StructureContent";
import { CharacterSection } from "./CharacterSection";
import { hasCredits } from "./characterPresentation";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faArrowLeft, faArrowUpRightFromSquare, faListUl, faPlus } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState } from "react";

import { getProviderName, summaryToSearchResult } from "../../lib/mediaDefinitions";
import {
  GameTimeToBeatSection,
  HeroScoreSummary,
  MediaHero,
  RelatedMediaRail,
  SynopsisDialog,
  hasGameTimeToBeat
} from "./MediaOverview";
import { AddTrackingDialog } from "../tracking/TrackingDialogs";
import type { LibraryRecord, MediaStructure } from "../../types/library";
import type { ItemSummary, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, DetailSection, Notice } from "../../components/ui";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { AddToListDialog } from "../lists/AddToListDialog";
import { createCatalogDetailModel } from "./detailModels";
import { NextReleaseSection } from "./NextReleaseSection";
import { useCatalogDetailData } from "./useDetailData";
import { cx } from "../../lib/cx";
import heroStyles from "./detail-hero.module.css";
import detailStyles from "./detail.module.css";
import structureStyles from "./detail-structure.module.css";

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
  library: LibraryRecord[];
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibraryRecord) => void;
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
    preferences,
    result,
    structure: structureQuery.data
  });
  const { credits, game } = enrichedResult.catalog;
  // An Open Library edition is the same work, so it opens in the category this one shows.
  const openRelated = (work: ItemSummary) => onOpenCatalog({
    ...summaryToSearchResult(work),
    ...(work.source.provider === "open-library" && work.source.id.startsWith("/books/")
      ? { context_category: result.context_category || enrichedResult.classification?.automatic } : {})
  });
  const hasTimeToBeat = result.media_type === "game" && hasGameTimeToBeat(game);
  const hasOverviewContent = hasTimeToBeat || hasCredits(credits);

  if (detailQuery.isLoading) {
    return <DetailSkeleton variant="catalog" />;
  }

  return (
    <section className={detailStyles.screen}>
      <MediaHero
        actions={(
          <>
            {isSeasonDetail && <ActionButton onClick={() => onSeasonChanged()} size="large"><FontAwesomeIcon icon={faArrowLeft} />시즌 목록</ActionButton>}
            <ActionButton variant="primary" className={detailStyles.catalogPrimaryAction} onClick={() => existing ? onOpenDetail(existing.id, existing) : setAdding(true)} size="large" type="button">
              {existing ? "기록 열기" : <><FontAwesomeIcon icon={faPlus} />{isSeasonDetail ? "시리즈 추가" : "추가"}</>}
            </ActionButton>
            <ActionButton
              aria-label="리스트에 추가"
              className={heroStyles.catalogAddToListButton}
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
        artworkPointColor={isSeasonDetail ? undefined : detailQuery.data?.images.point_color}
        backdrop={{ url: enrichedResult.images.backdrop.url }}
        description={displayCatalog.overview?.description ?? ""}
        genres={displayCatalog.overview?.genres ?? []}
        originalTitle={enrichedResult.original_title}
        posterUrl={selectedSeason?.poster_url || result.images.poster.url}
        scoreSummary={(
          <HeroScoreSummary item={{ ...enrichedResult, catalog: displayCatalog }} />
        )}
        title={displayTitle}
        onReadMore={() => setSynopsisOpen(true)}
      />
      {detailQuery.error && (
        <div className={detailStyles.stateNotice}>
          <Notice state="error">{detailQuery.error.message}</Notice>
        </div>
      )}
      <div className={cx(detailStyles.body, detailStyles.catalogDetailBody, hasOverviewContent ? detailStyles.hasOverviewContent : "")}>
        {hasOverviewContent && (
          <div className={cx(detailStyles.primary, detailStyles.catalogDetailPrimary)}>
            {hasTimeToBeat && <GameTimeToBeatSection game={game} />}
            {hasCredits(credits) && (
              <CharacterSection
                credits={credits}
                onOpenRelated={openRelated}
                preferences={preferences}
                source={{ kind: "catalog", result }}
              />
            )}
          </div>
        )}
        <div className={detailStyles.aside}>
          {!isSeasonDetail && detailQuery.data?.next_release && (
            <NextReleaseSection nextRelease={detailQuery.data.next_release} preferences={preferences} />
          )}
          <DetailSection className={detailStyles.factsSection}>
            <h2>작품 정보</h2>
            <dl className={detailStyles.factList}>
              {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              <div>
                <dt>공급자</dt>
                <dd>{result.source.url ? <a href={result.source.url} rel="noreferrer" target="_blank">{getProviderName(result.source.provider)}<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a> : getProviderName(result.source.provider)}</dd>
              </div>
            </dl>
          </DetailSection>
        </div>
      </div>
      <CatalogStructureSection
        error={structureQuery.error?.message}
        loading={structureQuery.isLoading}
        mediaType={result.media_type}
        posterUrl={result.images.poster.url}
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
  onOpenRelated: (work: ItemSummary) => void;
  onOpenSeason: (season: string) => void;
  posterUrl: string;
  preferences: UserPreferences;
  season?: string;
  structure?: MediaStructure;
}) {
  const [visibleCount, setVisibleCount] = useState(24);
  useEffect(() => setVisibleCount(24), [season, structure?.selected_group]);

  if (loading && !structure) return <StructureSkeleton mediaType={mediaType} rows={4} />;
  if (error && !structure) return <section className={structureStyles.section}><Notice state="error">{error}</Notice></section>;
  if (!structure) return null;
  if (season !== undefined && structure.selected_group !== season) {
    return <section className={structureStyles.section}><Notice state="error">해당 시즌 정보를 찾지 못했습니다.</Notice></section>;
  }

  const showGroups = mediaType === "tv" && season === undefined && structure.groups.length > 0;
  const visibleItems = showGroups ? [] : structure.items.slice(0, visibleCount);
  if (season === undefined && !showGroups && !visibleItems.length && !structure.related.length && !error) return null;

  return (
    <section className={cx(structureStyles.section, structure.kind === "editions" && structureStyles.editions)}>
      {showGroups && (
        <SeasonRail groups={structure.groups} posterUrl={posterUrl} preferences={preferences} onOpen={onOpenSeason} />
      )}
      {(!!visibleItems.length || season !== undefined) && (
        <div className={structureStyles.block}>
          <div className={structureStyles.heading}><h2>{structure.kind === "editions" ? "판본" : structure.kind === "episodes" ? "에피소드" : "작품 구성"}</h2></div>
          {!visibleItems.length && <p className={structureStyles.empty}>아직 등록된 에피소드가 없습니다.</p>}
          <div className={structure.kind === "episodes" ? structureStyles.episodeList : structureStyles.itemList}>
            {visibleItems.map((item) => structure.kind === "episodes" ? <EpisodeRow item={item} key={item.id} preferences={preferences} /> : (
              <div key={item.id}>
                <StructureItemRow item={item} preferences={preferences} />
                {structure.provider === "open-library" && /^\/books\/OL\d+M$/.test(item.id) && (
                  <ActionButton size="compact" type="button" onClick={() => onOpenRelated({
                    source: { provider: structure.provider, id: item.id, url: item.external_url }, title: item.title, original_title: null,
                    media_type: "book", images: { poster: { url: item.image_url } }, release_year: null
                  })}>이 판본으로 기록</ActionButton>
                )}
              </div>
            ))}
          </div>
          {visibleCount < structure.items.length && <ActionButton className={structureStyles.moreButton} onClick={() => setVisibleCount((count) => count + 24)} type="button">더 보기</ActionButton>}
        </div>
      )}
      {error && <Notice state="error">{error}</Notice>}
      {!!structure.related.length && <RelatedMediaRail preferences={preferences} related={structure.related} onOpenRelated={onOpenRelated} />}
    </section>
  );
}
