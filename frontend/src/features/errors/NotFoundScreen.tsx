import { faArrowLeft, faHouse } from "@fortawesome/free-solid-svg-icons";
import { useMemo, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";

import { getAuthPosterManifest } from "../../api/admin";
import { listLibraryPosters } from "../../api/library";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { ActionButton, DocumentTitle } from "../../components/ui";
import { storedMediaType, summaryToSearchResult, workKey } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";
import { useT } from "../../i18n";
import type { SearchResult } from "../../types/media";
import styles from "./NotFoundScreen.module.css";

type NotFoundScreenProps = {
  kind?: "page" | "library-item";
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
  const t = useT();
  return (
    <span className={styles.posterSlot}>
      <button className={[styles.ringPoster, styles.posterButton].join(" ")} style={style}
        type="button" title={title} aria-label={t("app.notFound.openWork", { title })} onClick={onClick}>
        <img src={src} alt="" decoding="async" onError={onError} />
      </button>
      <img className={[styles.ringPoster, styles.posterFront].join(" ")} style={style}
        src={src} alt="" aria-hidden="true" decoding="async" />
    </span>
  );
}

export function NotFoundScreen({ kind = "page", onOpenDetail, onOpenCatalog, onBack, onGoHome }: NotFoundScreenProps) {
  const t = useT();
  const isLibraryItem = kind === "library-item";
  const [posterLayout] = useState(createPosterLayout);
  const [failedSources, setFailedSources] = useState<string[]>([]);
  // The user's works, the high scores first; each part is shuffled on its own so a score still puts a work ahead.
  const libraryQuery = useQuery({ queryKey: queryKeys.library.posters, queryFn: ({ signal }) => listLibraryPosters(signal) });
  const libraryCandidates = useMemo(() => {
    const available = (libraryQuery.data ?? []).filter((row) => Boolean(row.item.images.poster.url));
    return [
      ...shuffled(available.filter((row) => row.last_score !== null)),
      ...shuffled(available.filter((row) => row.last_score === null))
    ];
  }, [libraryQuery.data]);
  // The login screen's posters fill the slots left once the user's have answered, or failed to.
  const libraryAnswered = !libraryQuery.isPending;
  // Keep the random order stable when a failed image is replaced.
  const libraryPosters = libraryCandidates.filter((row) => !failedSources.includes(row.item.images.poster.url)).slice(0, 8);
  const posterQuery = useQuery({
    queryKey: queryKeys.authPosters.public,
    queryFn: getAuthPosterManifest,
    enabled: libraryAnswered && libraryPosters.length < 8
  });
  const authCandidates = useMemo(() => shuffled(posterQuery.data?.items ?? []), [posterQuery.data?.items]);
  const usedWorks = new Set(libraryPosters.map((row) => workKey(row.item)));
  const authPosters = !libraryAnswered ? [] : authCandidates.filter((item) => (
    !failedSources.includes(item.image_url) && !usedWorks.has(`tmdb:${item.media_type}:${item.tmdb_id}`)
  )).slice(0, 8 - libraryPosters.length);
  const failPoster = (src: string) => setFailedSources((current) => current.includes(src) ? current : [...current, src]);

  return (
    <section className={styles.screen} aria-labelledby="not-found-title">
      <DocumentTitle title={isLibraryItem ? t("app.notFound.workTitle") : t("app.notFound.pageTitle")} />
      <div className={styles.content}>
        <div className={styles.visual}>
          <div className={styles.posterRing}>
            {libraryPosters.map((item, index) => (
              <Poster key={`library:${item.id}`} src={item.item.images.poster.url} title={item.item.title} style={posterLayout[index]}
                onClick={() => onOpenDetail(item.id)} onError={() => failPoster(item.item.images.poster.url)} />
            ))}
            {authPosters.map((poster, offset) => (
              <Poster key={`tmdb:${poster.media_type}:${poster.tmdb_id}`} src={poster.image_url} title={poster.title}
                style={posterLayout[libraryPosters.length + offset]} onError={() => failPoster(poster.image_url)}
                onClick={() => onOpenCatalog(summaryToSearchResult({
                  title: poster.title,
                  original_title: null,
                  media_type: storedMediaType(poster.media_type),
                  release_year: poster.year,
                  source: { provider: "tmdb", id: String(poster.tmdb_id), url: `https://www.themoviedb.org/${poster.media_type}/${poster.tmdb_id}` },
                  images: { poster: { url: poster.image_url } }
                }))} />
            ))}
          </div>
          <span className={styles.code}>404</span>
        </div>
        <div className={styles.copy}>
          <h1 id="not-found-title">{isLibraryItem ? t("app.notFound.workTitle") : t("app.notFound.pageTitle")}</h1>
          <p>
            {isLibraryItem
              ? t("app.notFound.workBody")
              : t("app.notFound.pageBody")}
          </p>
        </div>
        <div className={styles.actions}>
          <ActionButton onClick={onBack}>
            <FontAwesomeIcon icon={faArrowLeft} />{t("app.notFound.back")}
          </ActionButton>
          <ActionButton onClick={onGoHome} variant="primary">
            <FontAwesomeIcon icon={faHouse} />{t("app.notFound.home")}
          </ActionButton>
        </div>
      </div>
    </section>
  );
}
