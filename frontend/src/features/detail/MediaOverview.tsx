import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faChevronLeft, faChevronRight, faMagnifyingGlass, faStar } from "@fortawesome/free-solid-svg-icons";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { formatHourValue, normalizeCommunityScore } from "../../lib/format";
import { getMediaTypeLabel, getProviderName, getRelationLabel } from "../../lib/mediaDefinitions";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import type { MediaItem } from "../../types/library";
import type { GameDetails, ItemSummary, RelatedMedia } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { IconButton, OverflowText, Tooltip } from "../../components/ui";
import { artworkFocusCoordinate } from "../../lib/artwork";
import heroStyles from "./detail-hero.module.css";
import detailStyles from "./detail.module.css";
import structureStyles from "./detail-structure.module.css";
import galleryStyles from "./detail-gallery.module.css";

type GenreStyle = CSSProperties & { "--genre-point-color": string };

export function MediaHero({
  actions,
  artworkPointColor,
  backdrop,
  description,
  genres,
  onReadMore,
  originalTitle,
  posterUrl,
  scoreSummary,
  title
}: {
  actions?: ReactNode;
  artworkPointColor?: string;
  backdrop: { url: string; focusX?: number; focusY?: number };
  description: string;
  genres: string[];
  onReadMore: () => void;
  originalTitle: string | null;
  posterUrl: string;
  scoreSummary?: ReactNode;
  title: string;
}) {
  const [galleryOpen, setGalleryOpen] = useState(false);
  const pointColor = artworkPointColor || "";
  const genreStyle: GenreStyle | undefined = /^#[0-9a-f]{6}$/i.test(pointColor)
    ? { "--genre-point-color": pointColor }
    : undefined;
  const hasBackdrop = Boolean(backdrop.url);
  const backdropPosition = [
    `${artworkFocusCoordinate(backdrop.focusX) * 100}%`,
    `${artworkFocusCoordinate(backdrop.focusY) * 100}%`
  ].join(" ");
  const visibleGenres = genres.slice(0, 5);
  const hiddenGenreCount = genres.length - visibleGenres.length;
  return (
    <header className={[heroStyles.hero, hasBackdrop ? heroStyles.hasBackdrop : heroStyles.noBackdrop].filter(Boolean).join(" ")}>
      {hasBackdrop && (
        <div className={heroStyles.media} aria-hidden="true">
          <img alt="" src={backdrop.url} style={{ objectPosition: backdropPosition }} />
        </div>
      )}
      <div className={heroStyles.content}>
        {posterUrl ? (
          <button
            aria-label={`${title} 이미지 크게 보기`}
            data-hero-poster="" className={[heroStyles.poster, galleryStyles.trigger].filter(Boolean).join(" ")}
            onClick={() => setGalleryOpen(true)}
            type="button"
          >
            <img alt={`${title} 포스터`} src={posterUrl} />
            <span className={galleryStyles.triggerHint}><FontAwesomeIcon icon={faMagnifyingGlass} />크게 보기</span>
          </button>
        ) : <div data-hero-poster="" className={heroStyles.poster}><span>이미지 없음</span></div>}
        <div className={heroStyles.copy}>
          <div className={heroStyles.heading}>
            <h1>{title}</h1>
            {originalTitle && <p className={heroStyles.originalTitle}>{originalTitle}</p>}
          </div>
          {!!genres.length && (
            <div className={[heroStyles.genreList, genreStyle ? heroStyles.hasPointColor : ""].filter(Boolean).join(" ")} style={genreStyle}>
              {visibleGenres.map((genre) => <span className={heroStyles.genreBadge} key={genre}>{genre}</span>)}
              {hiddenGenreCount > 0 && (
                <Tooltip announce={false} content={genres.slice(5).join(", ")} toggleOnTouch>
                  {(triggerProps) => (
                    <button
                      {...triggerProps}
                      aria-label={`장르 ${hiddenGenreCount}개 더 보기: ${genres.slice(5).join(", ")}`}
                      className={[heroStyles.genreBadge, heroStyles.genreOverflow].filter(Boolean).join(" ")}
                      type="button"
                    >+{hiddenGenreCount}</button>
                  )}
                </Tooltip>
              )}
            </div>
          )}
          {description && (
            <>
              <p className={heroStyles.synopsisPreview}>{description}</p>
              {description.length > 120 && <button className={heroStyles.readMoreButton} onClick={onReadMore} type="button">더보기</button>}
            </>
          )}
          {(scoreSummary || actions) && (
            <div className={heroStyles.footer}>
              {scoreSummary}
              {actions && <div className={heroStyles.actions}>{actions}</div>}
            </div>
          )}
        </div>
      </div>
      <DialogPresence>{galleryOpen && (
        <MediaGalleryDialog
          backdropUrl={backdrop.url}
          posterUrl={posterUrl}
          title={title}
          onClose={() => setGalleryOpen(false)}
        />
      )}</DialogPresence>
    </header>
  );
}

function MediaGalleryDialog({
  backdropUrl,
  onClose,
  posterUrl,
  title
}: {
  backdropUrl: string;
  onClose: () => void;
  posterUrl: string;
  title: string;
}) {
  const slides = useMemo(() => [
    posterUrl ? { alt: `${title} 포스터`, label: "포스터", url: posterUrl } : null,
    backdropUrl ? { alt: `${title} 배너 이미지`, label: "배너 이미지", url: backdropUrl } : null
  ].filter((slide): slide is { alt: string; label: string; url: string } => Boolean(slide)), [backdropUrl, posterUrl, title]);
  const [activeIndex, setActiveIndex] = useState(0);
  const touchStartXRef = useRef<number | null>(null);
  const hasMultipleSlides = slides.length > 1;

  const move = useCallback((direction: -1 | 1) => {
    if (!hasMultipleSlides) return;
    setActiveIndex((current) => (current + direction + slides.length) % slides.length);
  }, [hasMultipleSlides, slides.length]);

  useEffect(() => {
    const navigateWithKeyboard = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") move(-1);
      if (event.key === "ArrowRight") move(1);
    };
    window.addEventListener("keydown", navigateWithKeyboard);
    return () => window.removeEventListener("keydown", navigateWithKeyboard);
  }, [move]);

  const activeSlide = slides[activeIndex];
  if (!activeSlide) return null;

  return (
    <DialogFrame backdropClassName={galleryStyles.backdrop} className={galleryStyles.dialog} title={`${title} 이미지`} onClose={onClose}>
      <div
        className={galleryStyles.viewport}
        onTouchEnd={(event) => {
          if (touchStartXRef.current === null) return;
          const distance = event.changedTouches[0].clientX - touchStartXRef.current;
          touchStartXRef.current = null;
          if (Math.abs(distance) < 44) return;
          move(distance > 0 ? -1 : 1);
        }}
        onTouchStart={(event) => { touchStartXRef.current = event.touches[0].clientX; }}
      >
        <img alt={activeSlide.alt} src={activeSlide.url} />
        {hasMultipleSlides && (
          <>
            <IconButton className={[galleryStyles.arrow, galleryStyles.isPrevious].filter(Boolean).join(" ")} label="이전 이미지" onClick={() => move(-1)}>
              <FontAwesomeIcon icon={faChevronLeft} />
            </IconButton>
            <IconButton className={[galleryStyles.arrow, galleryStyles.isNext].filter(Boolean).join(" ")} label="다음 이미지" onClick={() => move(1)}>
              <FontAwesomeIcon icon={faChevronRight} />
            </IconButton>
          </>
        )}
      </div>
      <div className={galleryStyles.meta} aria-live="polite">
        <strong>{activeSlide.label}</strong>
        {hasMultipleSlides && (
          <div className={galleryStyles.pagination} aria-label="이미지 선택">
            {slides.map((slide, index) => (
              <button
                aria-label={`${slide.label} 보기`}
                aria-pressed={activeIndex === index}
                key={slide.label}
                onClick={() => setActiveIndex(index)}
                type="button"
              />
            ))}
          </div>
        )}
      </div>
    </DialogFrame>
  );
}


// Hours to a tenth; a time that rounds to zero is not worth a card.
const secondsToHours = (seconds: number | null) => seconds === null || seconds < 180 ? null : Math.round(seconds / 360) / 10;

export function hasGameTimeToBeat(game: GameDetails | null | undefined) {
  const times = game?.time_to_beat;
  return !!times && [times.hastily_seconds, times.normally_seconds, times.completely_seconds].some((value) => secondsToHours(value) !== null);
}


export function GameTimeToBeatSection({ game }: { game: GameDetails | null | undefined }) {
  const times = game?.time_to_beat;
  if (!times) return null;
  const metrics: Array<readonly [string, number | null]> = [
    ["빠른 클리어", secondsToHours(times.hastily_seconds)],
    ["일반 플레이", secondsToHours(times.normally_seconds)],
    ["100% 완료", secondsToHours(times.completely_seconds)]
  ];
  const availableMetrics = metrics.filter((metric): metric is readonly [string, number] => metric[1] !== null);
  if (!availableMetrics.length) return null;

  return (
    <section className={[detailStyles.timeToBeatSection, "detailSection"].filter(Boolean).join(" ")}>
      <div className={detailStyles.sectionHeading}>
        <h2>예상 플레이타임</h2>
        <span className={detailStyles.timeToBeatSource}>
          IGDB{times.sample_count !== null ? ` · ${times.sample_count.toLocaleString("ko-KR")}개 기록` : ""}
        </span>
      </div>
      <div className={[detailStyles.timeToBeatGrid, detailStyles[`metricCount${availableMetrics.length}`]].filter(Boolean).join(" ")}>
        {availableMetrics.map(([label, hours]) => (
          <article className={detailStyles.timeToBeatCard} key={label}>
            <span>{label}</span>
            <p><strong>{formatHourValue(hours)}</strong><small>시간</small></p>
          </article>
        ))}
      </div>
    </section>
  );
}


export function SynopsisDialog({ title, description, onClose }: { title: string; description: string; onClose: () => void }) {
  return (
    <DialogFrame className="synopsisDialog" title={title} onClose={onClose}><p>{description}</p></DialogFrame>
  );
}

export function RelatedMediaRail({
  onOpenRelated,
  preferences,
  related
}: {
  onOpenRelated: (work: ItemSummary) => void;
  preferences: UserPreferences;
  related: RelatedMedia[];
}) {
  return (
    <div className={structureStyles.block}>
      <DragScrollRail className={detailStyles.relatedMediaRail} heading={<h2>추천 및 연관 작품</h2>} headingClassName={structureStyles.heading} itemCount={related.length} label="추천 및 연관 작품">
        {related.map((item) => preferences.related_link_behavior === "external" ? (
          <a data-related-media-card="" className={detailStyles.relatedMediaCard} href={item.source.url || undefined} key={`${item.media_type}:${item.source.id}`} rel="noreferrer" target="_blank">
            <span>{item.images.poster.url ? <img alt="" loading="lazy" src={item.images.poster.url} /> : <span className="posterPlaceholder">{getMediaTypeLabel(item.media_type).slice(0, 2)}</span>}</span>
            <OverflowText as="strong" focusParent tooltip={item.title}>{item.title}</OverflowText>
            <OverflowText as="em" tooltip={[getRelationLabel(item.relation), item.release_year].filter(Boolean).join(" · ")}>{[getRelationLabel(item.relation), item.release_year].filter(Boolean).join(" · ")}</OverflowText>
          </a>
        ) : (
          <button data-related-media-card="" className={detailStyles.relatedMediaCard} key={`${item.media_type}:${item.source.id}`} onClick={() => onOpenRelated(item)} type="button">
            <span>{item.images.poster.url ? <img alt="" loading="lazy" src={item.images.poster.url} /> : <span className="posterPlaceholder">{getMediaTypeLabel(item.media_type).slice(0, 2)}</span>}</span>
            <OverflowText as="strong" focusParent tooltip={item.title}>{item.title}</OverflowText>
            <OverflowText as="em" tooltip={[getRelationLabel(item.relation), item.release_year].filter(Boolean).join(" · ")}>{[getRelationLabel(item.relation), item.release_year].filter(Boolean).join(" · ")}</OverflowText>
          </button>
        ))}
      </DragScrollRail>
    </div>
  );
}

export function HeroScoreSummary({
  item,
  onPersonalScoreClick,
  personalScore
}: {
  item: MediaItem;
  onPersonalScoreClick?: () => void;
  personalScore: number | null;
}) {
  const rating = item.catalog.overview?.rating;
  const communityScore = rating ? normalizeCommunityScore(rating.value, rating.scale) : null;
  const source = getProviderName(item.source.provider);
  return (
    <div aria-label="점수 및 기록" className={heroStyles.scores}>
      {communityScore !== null && (
        <span className={heroStyles.scoreCard}>
          <em>{source} 평점</em>
          <span className={heroStyles.scoreValue}><FontAwesomeIcon icon={faStar} /><strong>{communityScore.toFixed(1)}</strong><small>/ 10</small></span>
        </span>
      )}
      {onPersonalScoreClick ? (
        <button className={[heroStyles.scoreCard, heroStyles.personal].filter(Boolean).join(" ")} onClick={onPersonalScoreClick} type="button">
          <em>내 평점</em>
          <span className={heroStyles.scoreValue}><FontAwesomeIcon icon={faStar} /><strong>{personalScore === null ? "-" : personalScore.toFixed(1)}</strong><small>/ 10</small></span>
        </button>
      ) : (
        <span className={[heroStyles.scoreCard, heroStyles.personal].filter(Boolean).join(" ")}>
          <em>내 평점</em>
          <span className={heroStyles.scoreValue}><FontAwesomeIcon icon={faStar} /><strong>{personalScore === null ? "-" : personalScore.toFixed(1)}</strong><small>/ 10</small></span>
        </span>
      )}
    </div>
  );
}
