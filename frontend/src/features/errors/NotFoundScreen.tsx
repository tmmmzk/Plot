import { faArrowLeft, faHouse } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";

import { getAuthPosterManifest } from "../../api/admin";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { ActionButton } from "../../components/ui";
import { emptyMediaMetadata } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import type { LibrarySummary } from "../../types/library";
import type { SearchResult } from "../../types/media";

type NotFoundScreenProps = {
  kind?: "page" | "library-item";
  posterItems: Pick<LibrarySummary, "id" | "title" | "poster_url" | "score" | "provider" | "provider_id" | "media_type">[];
  onOpenDetail: (entryId: number) => void;
  onOpenCatalog: (result: SearchResult) => void;
  onBack: () => void;
  onGoHome: () => void;
};

function shuffled<T>(items: T[]) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[randomIndex]] = [result[randomIndex], result[index]];
  }
  return result;
}

function createPosterLayout(): CSSProperties[] {
  // Distribute the first four posters around the number even with a small library.
  const angles = [180, 0, 270, 90, 225, 45, 315, 135];
  const phase = Math.random() * 10 - 5;
  return angles.map((angle, index) => {
    const radians = (angle + phase + Math.random() * 8 - 4) * Math.PI / 180;
    const radiusX = 36 + Math.random() * 2;
    const radiusY = 29 + Math.random() * 2;
    const size = 13.5 + Math.random() * 2.4;
    const rotation = (index % 2 === 0 ? -1 : 1) * (4 + Math.random() * 10);
    return {
      "--poster-x": `${50 + Math.cos(radians) * radiusX}%`,
      "--poster-y": `${50 + Math.sin(radians) * radiusY}%`,
      "--poster-size": `${size}%`,
      "--poster-angle": `${rotation}deg`,
      "--poster-opacity": index < 4 ? 0.92 : 0.64 + Math.random() * 0.12,
      "--poster-layer": index < 4 ? 2 : 1
    } as CSSProperties;
  });
}

function Poster({ src, title, style, onClick, onError }: {
  src: string;
  title: string;
  style: CSSProperties;
  onClick: () => void;
  onError: () => void;
}) {
  return (
    <span className="notFoundPosterSlot">
      <button className="notFoundRingPoster notFoundPosterButton" style={style}
        type="button" title={title} aria-label={`${title} 상세 보기`} onClick={onClick}>
        <img src={src} alt="" decoding="async" onError={onError} />
      </button>
      <img className="notFoundRingPoster notFoundPosterFront" style={style}
        src={src} alt="" aria-hidden="true" decoding="async" />
    </span>
  );
}

export function NotFoundScreen({ kind = "page", posterItems, onOpenDetail, onOpenCatalog, onBack, onGoHome }: NotFoundScreenProps) {
  const isLibraryItem = kind === "library-item";
  const [posterLayout] = useState(createPosterLayout);
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const libraryCandidates = useMemo(() => {
    const available = posterItems.filter((item) => Boolean(item.poster_url));
    const ranked = [...available]
      .filter((item) => item.score !== null)
      .sort((left, right) => (right.score ?? 0) - (left.score ?? 0))
      .slice(0, 20);
    const rankedIds = new Set(ranked.map((item) => item.id));
    return [
      ...shuffled(ranked),
      ...shuffled(available.filter((item) => !rankedIds.has(item.id)))
    ];
  }, [posterItems]);
  // Keep the random order stable when a failed image is replaced.
  const libraryPosters = libraryCandidates.filter((item) => !failedSources.includes(item.poster_url)).slice(0, 8);
  const posterQuery = useQuery({
    queryKey: queryKeys.authPosters.public,
    queryFn: getAuthPosterManifest,
    enabled: libraryPosters.length < 8
  });
  const authCandidates = useMemo(() => shuffled(posterQuery.data?.items ?? []), [posterQuery.data?.items]);
  const usedWorks = new Set(libraryPosters.map((item) => `${item.provider}:${item.media_type}:${item.provider_id}`));
  const authPosters = authCandidates.filter((item) => (
    !failedSources.includes(item.image_url) && !usedWorks.has(`tmdb:${item.media_type}:${item.tmdb_id}`)
  )).slice(0, 8 - libraryPosters.length);
  const failPoster = (src: string) => setFailedSources((current) => current.includes(src) ? current : [...current, src]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${isLibraryItem ? "작품을 찾을 수 없습니다" : "페이지를 찾을 수 없습니다"} · Plot`;
    return () => { document.title = previousTitle; };
  }, [isLibraryItem]);

  return (
    <section className="notFoundScreen" aria-labelledby="not-found-title">
      <div className="notFoundContent">
        <div className="notFoundVisual">
          <div className="notFoundPosterRing">
            {libraryPosters.map((item, index) => (
              <Poster key={`library:${item.id}`} src={item.poster_url} title={item.title} style={posterLayout[index]}
                onClick={() => onOpenDetail(item.id)} onError={() => failPoster(item.poster_url)} />
            ))}
            {authPosters.map((poster, offset) => (
              <Poster key={`tmdb:${poster.media_type}:${poster.tmdb_id}`} src={poster.image_url} title={poster.title}
                style={posterLayout[libraryPosters.length + offset]} onError={() => failPoster(poster.image_url)}
                onClick={() => onOpenCatalog({
                  provider_key: "tmdb",
                  provider_name: "TMDB",
                  provider_id: String(poster.tmdb_id),
                  media_type: poster.media_type,
                  title: poster.title,
                  subtitle: "",
                  original_title: null,
                  year: poster.year,
                  poster_url: poster.image_url,
                  external_url: `https://www.themoviedb.org/${poster.media_type}/${poster.tmdb_id}`,
                  total: null,
                  raw: {},
                  metadata: emptyMediaMetadata
                })} />
            ))}
          </div>
          <span className="notFoundCode">404</span>
        </div>
        <div className="notFoundCopy">
          <h1 id="not-found-title">{isLibraryItem ? "작품을 찾을 수 없습니다" : "페이지를 찾을 수 없습니다"}</h1>
          <p>
            {isLibraryItem
              ? "삭제되었거나 라이브러리에 없는 작품입니다."
              : "주소가 잘못되었거나 페이지가 이동되었을 수 있습니다."}
          </p>
        </div>
        <div className="notFoundActions">
          <ActionButton onClick={onBack}>
            <FontAwesomeIcon icon={faArrowLeft} />이전 페이지
          </ActionButton>
          <ActionButton onClick={onGoHome} variant="primary">
            <FontAwesomeIcon icon={faHouse} />홈으로 가기
          </ActionButton>
        </div>
      </div>
    </section>
  );
}
