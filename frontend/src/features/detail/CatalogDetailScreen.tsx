import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faArrowUpRightFromSquare, faPlus } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { getCatalogDetail, getCatalogStructure } from "../../api";
import { formatLooseDate, getCatalogDetailRows, mergeMediaMetadata, relatedToSearchResult } from "../../lib/media";
import { STABLE_MEDIA_CACHE_TTL_MS, mediaClientCacheTtl } from "../../lib/cache";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import {
  CharacterSection,
  GameTimeToBeatSection,
  MediaHero,
  RelatedMediaRail,
  SynopsisDialog,
  hasGameTimeToBeat
} from "./MediaOverview";
import { AddTrackingDialog } from "../tracking/TrackingDialogs";
import type { LibrarySummary, MediaStructure, RelatedMedia, SearchResult, UserPreferences } from "../../types";
import { ActionButton, DetailSkeleton, Notice, StructureSkeleton } from "../../components/ui";

export function CatalogDetailScreen({
  library,
  onOpenCatalog,
  onOpenDetail,
  preferences,
  result
}: {
  library: LibrarySummary[];
  onOpenCatalog: (result: SearchResult) => void;
  onOpenDetail: (entryId: number, entry?: LibrarySummary) => void;
  preferences: UserPreferences;
  result: SearchResult;
}) {
  const [adding, setAdding] = useState(false);
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const detailQuery = useQuery({
    queryKey: ["catalog", result.provider_key, result.provider_id, result.media_type],
    queryFn: ({ signal }) => getCatalogDetail(result, signal),
    staleTime: mediaClientCacheTtl(result.metadata),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const structureQuery = useQuery({
    queryKey: ["catalog-structure", result.provider_key, result.provider_id, result.media_type],
    queryFn: ({ signal }) => getCatalogStructure(result, signal),
    staleTime: mediaClientCacheTtl(result.metadata),
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const existing = library.find(
    (item) => item.provider === result.provider_key && item.provider_id === result.provider_id && item.media_type === result.media_type
  );
  const metadata = mergeMediaMetadata(result.metadata, detailQuery.data?.metadata);
  const enrichedResult: SearchResult = {
    ...result,
    raw: detailQuery.data?.raw ?? result.raw,
    metadata
  };
  const rows = getCatalogDetailRows(result, metadata);
  const hasTimeToBeat = result.media_type === "game" && hasGameTimeToBeat(metadata);
  const hasOverviewContent = hasTimeToBeat || metadata.characters.length > 0;

  if (detailQuery.isLoading) {
    return <DetailSkeleton />;
  }

  return (
    <section className="detailScreen catalogDetailScreen">
      <MediaHero
        actions={(
          <ActionButton className="catalogPrimaryAction" onClick={() => existing ? onOpenDetail(existing.id, existing) : setAdding(true)} size="large" type="button">
            {existing ? "기록 열기" : <><FontAwesomeIcon icon={faPlus} />추가</>}
          </ActionButton>
        )}
        metadata={metadata}
        originalTitle={result.subtitle}
        posterUrl={result.poster_url}
        title={result.title}
        onReadMore={() => setSynopsisOpen(true)}
      />
      {detailQuery.error && (
        <div className="detailStateNotice">
          {detailQuery.error && <Notice state="error">{detailQuery.error.message}</Notice>}
        </div>
      )}
      <div className={`detailBody catalogDetailBody${hasOverviewContent ? " hasOverviewContent" : ""}`} data-testid="detail-layout">
        {hasOverviewContent && (
          <div className="detailPrimary catalogDetailPrimary">
            {hasTimeToBeat && <GameTimeToBeatSection metadata={metadata} />}
            {!!metadata.characters.length && <CharacterSection characters={metadata.characters} />}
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
        structure={structureQuery.data}
        onOpenRelated={(related, provider) => onOpenCatalog(relatedToSearchResult(related, provider))}
      />
      {synopsisOpen && <SynopsisDialog description={metadata.description} title={result.title} onClose={() => setSynopsisOpen(false)} />}
      {adding && (
        <AddTrackingDialog
          preferences={preferences}
          result={enrichedResult}
          onAdded={(entry) => onOpenDetail(entry.id, entry)}
          onClose={() => setAdding(false)}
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
  posterUrl,
  preferences,
  structure
}: {
  error?: string;
  loading: boolean;
  mediaType: string;
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  posterUrl: string;
  preferences: UserPreferences;
  structure?: MediaStructure;
}) {
  const [visibleCount, setVisibleCount] = useState(24);
  useEffect(() => setVisibleCount(24), [structure?.selected_group]);

  if (loading && !structure) return <StructureSkeleton mediaType={mediaType} rows={4} />;
  if (error && !structure) return <section className="detailStructureSection"><Notice state="error">{error}</Notice></section>;
  if (!structure) return null;

  const showGroups = mediaType === "tv" && structure.groups.length > 0;
  const visibleItems = showGroups ? [] : structure.items.slice(0, visibleCount);
  if (!showGroups && !visibleItems.length && !structure.related.length && !error) return null;

  return (
    <section className={`detailStructureSection structure-${structure.kind}`}>
      {showGroups && (
        <div className="structureBlock">
          <DragScrollRail className="relatedMediaRail" heading={<h2>시즌</h2>} headingClassName="structureHeading" itemCount={structure.groups.length} label="시즌">
            {structure.groups.map((group) => (
              <article className="relatedMediaCard" key={group.id}>
                <span>{group.poster_url || posterUrl ? <img alt="" loading="lazy" src={group.poster_url || posterUrl} /> : <span className="posterPlaceholder">TV</span>}</span>
                <strong>{group.title}</strong>
                <em>{group.item_count !== null ? `${group.item_count}개 에피소드` : group.release_date ? formatLooseDate(group.release_date, preferences) : ""}</em>
              </article>
            ))}
          </DragScrollRail>
        </div>
      )}
      {!!visibleItems.length && (
        <div className="structureBlock">
          <div className="structureHeading"><h2>{structure.kind === "editions" ? "판본" : "작품 구성"}</h2></div>
          <div className="structureItemList">
            {visibleItems.map((item) => (
              <article className="structureItem" key={item.id}>
                {item.image_url && <img alt="" loading="lazy" src={item.image_url} />}
                <span className="structureNumber">{item.number ?? "-"}</span>
                <div>
                  <strong>{item.title}</strong>
                  <span>{[item.subtitle, item.release_date ? formatLooseDate(item.release_date, preferences) : "", item.duration_minutes ? `${item.duration_minutes}분` : ""].filter(Boolean).join(" · ")}</span>
                  {item.description && <p>{item.description}</p>}
                </div>
                {item.external_url && <div className="structureItemActions"><a aria-label={`${item.title} 원본 열기`} className="structureIconButton" href={item.external_url} rel="noreferrer" target="_blank" title="원본 열기"><FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a></div>}
              </article>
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
