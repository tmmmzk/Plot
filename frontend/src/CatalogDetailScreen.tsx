import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowUpRightFromSquare, faPlus } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { getCatalogDetail } from "./api";
import { getCatalogDetailRows, mergeMediaMetadata } from "./media";
import { STABLE_MEDIA_CACHE_TTL_MS, mediaClientCacheTtl } from "./cache";
import {
  CharacterSection,
  GameTimeToBeatSection,
  MediaHero,
  SynopsisDialog,
  hasGameTimeToBeat
} from "./MediaOverview";
import { AddTrackingDialog } from "./TrackingDialogs";
import type { LibraryItem, SearchResult, UserPreferences } from "./types";
import { ActionButton, Notice } from "./ui";

export function CatalogDetailScreen({
  library,
  onOpenDetail,
  preferences,
  result
}: {
  library: LibraryItem[];
  onOpenDetail: (entryId: number, entry?: LibraryItem) => void;
  preferences: UserPreferences;
  result: SearchResult;
}) {
  const [adding, setAdding] = useState(false);
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const detailQuery = useQuery({
    queryKey: ["catalog", result.provider_key, result.provider_id, result.media_type],
    queryFn: () => getCatalogDetail(result),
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
      {(detailQuery.isLoading || detailQuery.error) && (
        <div className="detailStateNotice">
          {detailQuery.isLoading && <Notice state="loading">상세 정보를 불러오는 중입니다</Notice>}
          {detailQuery.error && <Notice state="error">{detailQuery.error.message}</Notice>}
        </div>
      )}
      <div className={`detailBody catalogDetailBody${hasTimeToBeat ? " hasTimeToBeat" : ""}`} data-testid="detail-layout">
        {hasTimeToBeat && <div className="detailPrimary catalogDetailPrimary"><GameTimeToBeatSection metadata={metadata} /></div>}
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
        {!!metadata.characters.length && <CharacterSection characters={metadata.characters} />}
      </div>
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
