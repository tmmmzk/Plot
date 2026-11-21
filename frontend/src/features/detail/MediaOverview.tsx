import { useT } from "../../i18n";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faChevronLeft, faChevronRight, faMagnifyingGlass } from "@fortawesome/free-solid-svg-icons";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { formatHourValue, normalizeCommunityScore } from "../../lib/format";
import { getGenreLabel, getCategoryLabel, getRelationLabel } from "../../lib/mediaDefinitions";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterMetaRow, PosterSummary } from "../../components/poster/PosterLayout";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import type { MediaItem } from "../../types/library";
import type { GameDetails, ItemSummary, RelatedMedia } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, DetailSection, IconButton, Tooltip, useClipped } from "../../components/ui";
import { artworkFocusCoordinate } from "../../lib/artwork";
import { cx } from "../../lib/cx";
import heroStyles from "./detail-hero.module.css";
import detailStyles from "./detail.module.css";
import structureStyles from "./detail-structure.module.css";
import galleryStyles from "./detail-gallery.module.css";
import type { DetailLoading } from "./detailModels";
import { BackdropSkeleton, GenresSkeleton, HeroPosterSkeleton, OriginalTitleSkeleton, SynopsisSkeleton } from "./DetailSkeleton";
import { ProviderScoreCard, type ProviderScoreWork } from "./ProviderScoreCard";

type GenreStyle = CSSProperties & { "--genre-point-color": string };

// The picture fades in over the skeleton once it has loaded, so the banner never stands empty in between. One
// the browser already holds simply appears.
function HeroBackdrop({ position, url }: { position: string; url: string }) {
  const [stage, setStage] = useState<"waiting" | "fading" | "shown">("waiting");
  const imageRef = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    if (imageRef.current?.complete && imageRef.current.naturalWidth) setStage("shown");
  }, []);
  // A fade can be skipped or cut short, as a theme change does, and then no event says it is over.
  useEffect(() => {
    if (stage !== "fading") return;
    let current = true;
    void Promise.allSettled(imageRef.current?.getAnimations().map((animation) => animation.finished) ?? [])
      .then(() => { if (current) setStage("shown"); });
    return () => { current = false; };
  }, [stage]);
  return <>
    {stage !== "shown" && <BackdropSkeleton />}
    {url && <img
      alt=""
      className={stage === "waiting" ? undefined : heroStyles.mediaImageShown}
      onError={() => setStage("shown")}
      onLoad={() => setStage((current) => current === "waiting" ? "fading" : current)}
      ref={imageRef}
      src={url}
      style={{ objectPosition: position }}
    />}
  </>;
}

export function MediaHero({
  actions,
  artworkPointColor,
  backdrop,
  description,
  genres,
  headingContent,
  loading,
  onOpenTitle,
  onReadMore,
  originalTitle,
  posterUrl,
  scoreSummary,
  title
}: {
  actions?: ReactNode;
  artworkPointColor?: string | null;
  backdrop: { url: string; focusX?: number; focusY?: number };
  description: string;
  genres: string[];
  headingContent?: ReactNode;
  // Parts that belong to something still arriving (the work's details, or a season of the work) stand in
  // place rather than show the work's own.
  loading?: DetailLoading;
  // A season page's title is its series', and opens it.
  onOpenTitle?: () => void;
  onReadMore: () => void;
  originalTitle: string | null;
  posterUrl: string;
  scoreSummary?: ReactNode;
  title: string;
}) {
  const t = useT();
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [synopsisRef, synopsisClipped] = useClipped<HTMLParagraphElement>(description, 3);
  // The synopsis fades out under the whole read-more button, however long its label is in the language shown.
  const [readMoreButton, setReadMoreButton] = useState<HTMLButtonElement | null>(null);
  const [readMoreWidth, setReadMoreWidth] = useState(0);
  useEffect(() => {
    if (!readMoreButton || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setReadMoreWidth(readMoreButton.offsetWidth));
    observer.observe(readMoreButton);
    return () => observer.disconnect();
  }, [readMoreButton]);
  // A colour still on its way (null or undefined), such as a season's when moving to it, keeps the last one shown, so
  // the badges move from one colour to the next rather than through grey. "" is a colour known to be missing.
  const [shownPointColor, setShownPointColor] = useState(artworkPointColor ?? "");
  if (artworkPointColor != null && artworkPointColor !== shownPointColor) setShownPointColor(artworkPointColor);
  const pointColor = artworkPointColor ?? shownPointColor;
  const genreStyle: GenreStyle | undefined = /^#[0-9a-f]{6}$/i.test(pointColor)
    ? { "--genre-point-color": pointColor }
    : undefined;
  const hasBackdrop = Boolean(backdrop.url) || !!loading?.backdrop;
  const backdropPosition = [
    `${artworkFocusCoordinate(backdrop.focusX) * 100}%`,
    `${artworkFocusCoordinate(backdrop.focusY) * 100}%`
  ].join(" ");
  const genreNames = genres.map((value) => getGenreLabel(t, value));
  const visibleGenres = genreNames.slice(0, 5);
  const hiddenGenreCount = genreNames.length - visibleGenres.length;
  return (
    <header className={cx(heroStyles.hero, hasBackdrop ? heroStyles.hasBackdrop : heroStyles.noBackdrop)}>
      {hasBackdrop && (
        <div className={heroStyles.media} aria-hidden="true">
          <HeroBackdrop key={backdrop.url} position={backdropPosition} url={backdrop.url} />
        </div>
      )}
      <div className={heroStyles.content}>
        {loading?.poster ? <HeroPosterSkeleton /> : posterUrl ? (
          <button
            aria-label={t("detail.hero.enlargeImage", { title })}
            data-hero-poster="" className={cx(heroStyles.poster, galleryStyles.trigger)}
            onClick={() => setGalleryOpen(true)}
            type="button"
          >
            <img alt={t("detail.hero.poster", { title })} src={posterUrl} />
            <span className={galleryStyles.triggerHint}><FontAwesomeIcon icon={faMagnifyingGlass} />{t("detail.hero.enlarge")}</span>
          </button>
        ) : <div data-hero-poster="" className={heroStyles.poster}><span>{t("common.artworkOption.noImage")}</span></div>}
        <div className={heroStyles.copy}>
          <div className={heroStyles.heading}>
            <div className={heroStyles.headingRow}>
              <h1>{onOpenTitle ? <ActionButton className={heroStyles.titleButton} onClick={onOpenTitle} title={t("detail.hero.openSeries")} variant="text">{title}</ActionButton> : title}</h1>
              {headingContent && <div className={heroStyles.headingContent}>{headingContent}</div>}
            </div>
            {originalTitle ? <p className={heroStyles.originalTitle}>{originalTitle}</p> : loading?.originalTitle && <OriginalTitleSkeleton />}
          </div>
          {loading?.genres ? <GenresSkeleton /> : !!genres.length && (
            <div className={cx(heroStyles.genreList, genreStyle ? heroStyles.hasPointColor : "")} style={genreStyle}>
              {visibleGenres.map((genre) => <span className={heroStyles.genreBadge} key={genre}>{genre}</span>)}
              {hiddenGenreCount > 0 && (
                <Tooltip announce={false} content={genreNames.slice(5).join(", ")} toggleOnTouch>
                  {(triggerProps) => (
                    <button
                      {...triggerProps}
                      aria-label={t("detail.hero.moreGenres", { count: hiddenGenreCount, genres: genreNames.slice(5).join(", ") })}
                      className={cx(heroStyles.genreBadge, heroStyles.genreOverflow)}
                      type="button"
                    >+{hiddenGenreCount}</button>
                  )}
                </Tooltip>
              )}
            </div>
          )}
          {loading?.synopsis ? <SynopsisSkeleton /> : (
            <div className={heroStyles.synopsis} style={readMoreWidth ? { "--read-more-space": `${readMoreWidth}px` } as CSSProperties : undefined}>
              <p className={cx(heroStyles.synopsisPreview, synopsisClipped && heroStyles.isClipped)} ref={synopsisRef}>{description}</p>
              {synopsisClipped && <ActionButton className={heroStyles.readMoreButton} onClick={onReadMore} ref={setReadMoreButton} variant="text">{t("detail.hero.readMore")}</ActionButton>}
            </div>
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
  const t = useT();
  const slides = useMemo(() => [
    posterUrl ? { alt: t("detail.hero.poster", { title }), label: t("common.artwork.poster"), url: posterUrl } : null,
    backdropUrl ? { alt: t("detail.hero.banner", { title }), label: t("detail.hero.bannerLabel"), url: backdropUrl } : null
  ].filter((slide): slide is { alt: string; label: string; url: string } => Boolean(slide)), [backdropUrl, posterUrl, title, t]);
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
    <DialogFrame title={t("detail.hero.images", { title })} variant="media" onClose={onClose}>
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
            <IconButton className={cx(galleryStyles.arrow, galleryStyles.isPrevious)} label={t("detail.hero.previousImage")} onClick={() => move(-1)}>
              <FontAwesomeIcon icon={faChevronLeft} />
            </IconButton>
            <IconButton className={cx(galleryStyles.arrow, galleryStyles.isNext)} label={t("detail.hero.nextImage")} onClick={() => move(1)}>
              <FontAwesomeIcon icon={faChevronRight} />
            </IconButton>
          </>
        )}
      </div>
      <div className={galleryStyles.meta} aria-live="polite">
        <strong>{activeSlide.label}</strong>
        {hasMultipleSlides && (
          <div className={galleryStyles.pagination} aria-label={t("detail.hero.selectImage")}>
            {slides.map((slide, index) => (
              <button
                aria-label={t("detail.hero.viewImage", { label: slide.label })}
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
  const t = useT();
  const times = game?.time_to_beat;
  if (!times) return null;
  const metrics: Array<readonly [string, number | null]> = [
    [t("detail.gameTime.hastily"), secondsToHours(times.hastily_seconds)],
    [t("detail.gameTime.normally"), secondsToHours(times.normally_seconds)],
    [t("detail.gameTime.completely"), secondsToHours(times.completely_seconds)]
  ];
  const availableMetrics = metrics.filter((metric): metric is readonly [string, number] => metric[1] !== null);
  if (!availableMetrics.length) return null;

  return (
    <DetailSection className={detailStyles.timeToBeatSection}>
      <div className={detailStyles.sectionHeading}>
        <h2>{t("detail.gameTime.heading")}</h2>
        <span className={detailStyles.timeToBeatSource}>
          IGDB{times.sample_count !== null ? t("detail.gameTime.records", { count: times.sample_count.toLocaleString("ko-KR") }) : ""}
        </span>
      </div>
      <div className={cx(detailStyles.timeToBeatGrid, detailStyles[`metricCount${availableMetrics.length}`])}>
        {availableMetrics.map(([label, hours]) => (
          <article className={detailStyles.timeToBeatCard} key={label}>
            <span>{label}</span>
            <p><strong>{formatHourValue(hours)}</strong><small>{t("media.progressUnits.hour")}</small></p>
          </article>
        ))}
      </div>
    </DetailSection>
  );
}


export function SynopsisDialog({ title, description, onClose }: { title: string; description: string; onClose: () => void }) {
  return (
    <DialogFrame className={heroStyles.synopsisDialog} title={title} onClose={onClose}><p>{description}</p></DialogFrame>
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
  const t = useT();
  return (
    <div className={structureStyles.block}>
      <DragScrollRail className={detailStyles.relatedMediaRail} heading={<h2>{t("detail.structure.related")}</h2>} headingClassName={structureStyles.heading} itemCount={related.length} label={t("detail.structure.related")}>
        {related.map((item) => {
          const meta = [getRelationLabel(t, item.relation), item.release_year].filter(Boolean).join(" · ");
          const title = item.title || t("detail.structure.untitled");
          const external = preferences.related_link_behavior === "external";
          return (
            <PosterCardSlot inRail key={`${item.media_type}:${item.source.id}`}>
              <PosterButton
                href={external ? item.source.url || undefined : undefined}
                label={meta ? `${title}: ${meta}` : title}
                onOpen={() => onOpenRelated(item)}
                placeholder={getCategoryLabel(t, item.classification.automatic).slice(0, 2)}
                posterUrl={item.images.poster.url}
                title={title}
              />
              <PosterMetaRow><PosterSummary textOnly tooltip={meta}>{meta}</PosterSummary></PosterMetaRow>
            </PosterCardSlot>
          );
        })}
      </DragScrollRail>
    </div>
  );
}

export function HeroScoreSummary({
  children,
  item
}: {
  // A library work's personal card, after the provider's.
  children?: ReactNode;
  item: ProviderScoreWork & Pick<MediaItem, "catalog">;
}) {
  const t = useT();
  const rating = item.catalog.overview?.rating;
  const communityScore = rating ? normalizeCommunityScore(rating.value, rating.scale) : null;
  // A work with rating sources keeps its card without an average, as before a work airs, for its spread and rankings.
  const hasProviderCard = communityScore !== null || item.source.rating_sources.length > 0;
  // With no card the row would still take the footer's gap on a phone.
  if (!hasProviderCard && !children) return null;
  return (
    <div aria-label={t("detail.hero.scores")} className={heroStyles.scores}>
      {hasProviderCard && <ProviderScoreCard item={item} score={communityScore} />}
      {children}
    </div>
  );
}
