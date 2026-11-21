import { useT } from "../../i18n";
import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { applyTrackingChange } from "../../lib/trackingCache";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { faCheck, faRotateRight, faStar } from "@fortawesome/free-solid-svg-icons";
import NumberFlow from "@number-flow/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { adjustTrackingProgress } from "../../api/library";
import { formatNextRelease, nextReleaseWhen } from "../../lib/nextRelease";
import {
  getNextRelease,
  getPosterDate,
  getPosterSummaryText,
  getProgressPercent,
  getRowPoster,
  getRowProgressUnit,
  getRowSeasonLabel,
  getTrackingNumber,
  playthroughLabel
} from "../../lib/librarySelectors";
import { getCategoryLabel, getStatusIcon, getStatusLabel, episodeNumbersLabel, seasonNumberLabel } from "../../lib/mediaDefinitions";
import { DragScrollRail } from "../scroll/DragScrollRail";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { IconButton, Notice, OverflowText, Tooltip } from "../ui";
import { numberFlowOpacityTiming, numberFlowTransformTiming } from "../../lib/numberFlow";
import { cx } from "../../lib/cx";
import posterStyles from "./poster.module.css";

// A picture fades in once it has loaded instead of popping over the placeholder. One the browser already holds,
// such as on going back, simply appears.
export function PosterImage({ url }: { url: string }) {
  // It starts shown and hides before the first paint only when not loaded yet, so a held picture never changes.
  const [stage, setStage] = useState<"shown" | "waiting" | "fading">("shown");
  const imageRef = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const image = imageRef.current;
    if (image && !(image.complete && image.naturalWidth)) setStage("waiting");
  }, []);
  return <img
    alt=""
    className={stage === "waiting" ? posterStyles.imageWaiting : stage === "fading" ? posterStyles.imageFade : undefined}
    loading="lazy"
    onLoad={() => setStage((current) => current === "waiting" ? "fading" : current)}
    ref={imageRef}
    src={url}
  />;
}

export function PosterShelf({
  className,
  ref,
  title,
  items,
  emptyLabel,
  layout = "rail",
  onOpenDetail,
  preferences,
  quickProgress = false,
  showNextRelease = false,
  showDateMetadata = false,
  showStatusIcon = false,
  showStatusSummary = true,
  trackingNumbers,
  showPlaythrough = false
}: {
  className?: string;
  ref?: Ref<HTMLElement>;
  title: string;
  items: LibraryRecord[];
  emptyLabel: string;
  layout?: "grid" | "rail";
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
  quickProgress?: boolean;
  showNextRelease?: boolean;
  showDateMetadata?: boolean;
  showStatusIcon?: boolean;
  showStatusSummary?: boolean;
  trackingNumbers?: Map<number, number>;
  /** Shows each card's playthrough number in its summary line from the second on, when only each one's latest is listed. */
  showPlaythrough?: boolean;
}) {
  const t = useT();
  const showStandaloneTitle = Boolean(title) && (!items.length || layout === "grid");
  return (
    <section className={cx(posterStyles.shelf, className)} ref={ref}>
      {showStandaloneTitle && <h2>{title}</h2>}
      {!items.length && emptyLabel && <Notice>{emptyLabel}</Notice>}
      {!!items.length && (
        layout === "grid"
          ? <PosterGrid items={items} preferences={preferences} showDateMetadata={showDateMetadata} showStatusIcon={showStatusIcon} showPlaythrough={showPlaythrough} showStatusSummary={showStatusSummary} trackingNumbers={trackingNumbers} onOpenDetail={onOpenDetail} />
          : (
              <DragScrollRail variant="poster" heading={title ? <h2>{title}</h2> : undefined} itemCount={items.length} label={title || t("common.posterCards.workList")}>
                {items.map((item) => (
                  <PosterCard inRail item={item} key={item.id} preferences={preferences} quickProgress={quickProgress} showDateMetadata={showDateMetadata} showNextRelease={showNextRelease} showPlaythrough={showPlaythrough} showStatusIcon={showStatusIcon} showStatusSummary={showStatusSummary} trackingNumber={trackingNumbers?.get(item.id)} onOpen={() => onOpenDetail(item.id)} />
                ))}
              </DragScrollRail>
            )
      )}
    </section>
  );
}

export function PosterGrid({
  items,
  onOpenDetail,
  preferences,
  showDateMetadata = true,
  showStatusIcon = true,
  showStatusSummary = true,
  trackingNumbers,
  showPlaythrough = false
}: {
  items: LibraryRecord[];
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
  showDateMetadata?: boolean;
  showStatusIcon?: boolean;
  showStatusSummary?: boolean;
  trackingNumbers?: Map<number, number>;
  showPlaythrough?: boolean;
}) {
  return (
    <div className={posterStyles.grid} role="list">
      {items.map((item) => (
        <PosterCard
          item={item}
          key={item.id}
          preferences={preferences}
          quickProgress={false}
          showDateMetadata={showDateMetadata}
          showPlaythrough={showPlaythrough}
          showStatusIcon={showStatusIcon}
          showStatusSummary={showStatusSummary}
          trackingNumber={trackingNumbers?.get(item.id)}
          onOpen={() => onOpenDetail(item.id)}
        />
      ))}
    </div>
  );
}

/**
 * `selected` marks a work already chosen in a picker: the picture fades and a check sits over it. With `href`
 * the card is a link that opens the work's page elsewhere in a new tab instead of a button.
 */
export function PosterButton({
  title, badge, posterUrl, placeholder, onOpen, label, children, disabled = false, href, pressed, selected = false
}: {
  title: string;
  /** A few words beside the title that stay whole when the title is cut short. */
  badge?: string | null;
  posterUrl: string;
  placeholder: string;
  onOpen?: () => void;
  href?: string;
  label?: string;
  children?: ReactNode;
  disabled?: boolean;
  pressed?: boolean;
  selected?: boolean;
}) {
  const t = useT();
  const content = <>
    <span className={posterStyles.artwork}>
      {posterUrl ? <PosterImage key={posterUrl} url={posterUrl} /> : <span className={posterStyles.placeholder}>{placeholder}</span>}
      {selected && <span className={posterStyles.selectedMark}><FontAwesomeIcon icon={faCheck} /></span>}
      {children}
    </span>
    <PosterCardTitle badge={badge} title={title} />
  </>;
  const className = cx(posterStyles.card, selected && posterStyles.selected);
  if (href) return <a aria-label={label ?? title} className={className} href={href} rel="noreferrer" target="_blank">{content}</a>;
  return (
    <button aria-pressed={pressed} disabled={disabled} aria-label={label ?? t("common.posterCards.openDetail", { title })} className={className} onClick={onOpen} type="button">
      {content}
    </button>
  );
}

function PosterCard({
  inRail = false,
  item,
  onOpen,
  preferences,
  quickProgress,
  showDateMetadata,
  showNextRelease = false,
  showPlaythrough = false,
  showStatusIcon,
  showStatusSummary,
  trackingNumber
}: {
  /** Sizes the card for a horizontal rail instead of a grid cell. */
  inRail?: boolean;
  item: LibraryRecord;
  onOpen: () => void;
  preferences: UserPreferences;
  quickProgress: boolean;
  showDateMetadata: boolean;
  showNextRelease?: boolean;
  showPlaythrough?: boolean;
  showStatusIcon: boolean;
  showStatusSummary: boolean;
  trackingNumber?: number;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const progress = getProgressPercent(item);
  const posterDate = getPosterDate(item, preferences);
  const progressMutation = useMutation({
    mutationFn: (delta: -1 | 1) => adjustTrackingProgress(item.id, delta),
    onSuccess: (change) => void applyTrackingChange(queryClient, change)
  });
  const showQuickProgress = quickProgress && item.status === "in_progress";
  const trackingPlaythrough = getTrackingNumber(item);
  const playthrough = showPlaythrough && trackingPlaythrough > 1 ? trackingPlaythrough : null;
  const summaryText = [
    playthrough && playthroughLabel(t, item.item.media_type, playthrough),
    getPosterSummaryText(t, item, trackingNumber, { includeScore: !showQuickProgress, includeStatus: showStatusSummary })
  ].filter(Boolean).join(" · ");
  const nextRelease = getNextRelease(item);
  const nextReleaseSchedule = showNextRelease && nextRelease
    ? formatNextRelease(nextRelease, preferences)
    : null;
  const nextReleaseTime = nextRelease ? nextReleaseWhen(nextRelease) : undefined;
  // A last season's card can wait for the next season, which is then named.
  const nextReleaseSeason = nextRelease?.season_number ?? null;
  const otherSeason = item.scope.season_number !== null && nextReleaseSeason !== null && nextReleaseSeason !== item.scope.season_number;
  const nextReleaseText = showNextRelease && nextRelease
    ? t("common.posterCards.nextEpisode", { season: otherSeason ? `${seasonNumberLabel(t, nextReleaseSeason)} ` : "", episodes: episodeNumbersLabel(nextRelease.episode_numbers), schedule: nextReleaseSchedule ? ` · ${nextReleaseSchedule.relative}` : "" })
    : "";
  const { title } = item.item;
  const season = getRowSeasonLabel(t, item);
  const controlName = season ? `${title} ${season}` : title;
  const description = [season, summaryText].filter(Boolean).join(" · ");
  return (
    <article className={cx(posterStyles.cardSlot, inRail && posterStyles.inRail)}>
      <PosterButton badge={season} title={title} posterUrl={getRowPoster(item)} placeholder={getCategoryLabel(t, item.item.classification.effective).slice(0, 2)} onOpen={onOpen}
        label={t("common.posterCards.accessibleTitle", { title, description: description ? `: ${description}` : "", nextRelease: nextReleaseText ? t("common.posterCards.nextSchedule", { nextReleaseText }) : "" })}
      >
          {nextReleaseText ? (
            <span className={cx(posterStyles.statusMetadata, posterStyles.nextRelease)}>
              <Tooltip announce={false} content={nextReleaseSchedule?.exact ?? nextReleaseTime}>
                {(triggerProps) => (
                  <time {...triggerProps} dateTime={nextReleaseTime}>{nextReleaseText}</time>
                )}
              </Tooltip>
            </span>
          ) : (showStatusIcon || showDateMetadata && posterDate) && (
            <span className={posterStyles.statusMetadata}>
              {showStatusIcon && (
                <span className={cx(posterStyles.statusIcon, posterStyles[`status-${item.status}`])} title={getStatusLabel(t, item.status)}>
                  <FontAwesomeIcon className={posterStyles.statusGlyph} icon={getStatusIcon(item.status)} />
                </span>
              )}
              {showDateMetadata && posterDate && <time>{posterDate}</time>}
            </span>
          )}
          {item.status !== "completed" && (progress > 0 || showQuickProgress) && (
            <span className={posterStyles.progress} aria-hidden="true">
              <span style={{ transform: `scaleX(${progress / 100})` }} />
            </span>
          )}
      </PosterButton>
      {(showQuickProgress || summaryText) && (
        <div
          aria-label={showQuickProgress ? t("common.posterCards.quickProgress", { controlName }) : undefined}
          className={cx(posterStyles.metaRow, showQuickProgress ? posterStyles.hasQuickProgress : "")}
          role={showQuickProgress ? "group" : undefined}
        >
          {showQuickProgress && (
            <IconButton
              className={posterStyles.quickProgress}
              disabled={progressMutation.isPending || item.progress.value <= 0}
              label={t("common.posterCards.decreaseProgress", { controlName })}
              loading={progressMutation.isPending && progressMutation.variables === -1}
              loadingLabel={t("common.posterCards.decreaseProgress", { controlName })}
              onClick={() => progressMutation.mutate(-1)}
            >
              −
            </IconButton>
          )}
          {showQuickProgress ? (
            <span className={posterStyles.summary}><PosterProgressValue item={item} /></span>
          ) : (
            <OverflowText className={posterStyles.summary} tooltip={summaryText}>
              <PosterTrackingSummary item={item} playthrough={playthrough} showStatus={showStatusSummary} trackingNumber={trackingNumber} />
            </OverflowText>
          )}
          {showQuickProgress && (
            <IconButton
              className={posterStyles.quickProgress}
              disabled={progressMutation.isPending || (item.progress.total !== null && item.progress.value >= item.progress.total)}
              label={t("common.posterCards.increaseProgress", { controlName })}
              loading={progressMutation.isPending && progressMutation.variables === 1}
              loadingLabel={t("common.posterCards.increaseProgress", { controlName })}
              onClick={() => progressMutation.mutate(1)}
            >
              +
            </IconButton>
          )}
        </div>
      )}
      {progressMutation.error && <span className={posterStyles.quickProgressError} role="alert">{t("common.posterCards.changeFailed")}</span>}
    </article>
  );
}

export function PosterCardTitle({ badge, title }: { badge?: string | null; title: string }) {
  return (
    <span className={posterStyles.cardTitle}>
      <OverflowText as="strong" focusParent tooltip={title}>{title}</OverflowText>
      {badge && <span className={posterStyles.seasonBadge}>{badge}</span>}
    </span>
  );
}

function PosterTrackingSummary({ item, playthrough, showStatus = true, trackingNumber }: {
  item: LibraryRecord;
  /** The record's playthrough number, when only its latest is listed; shown from the second on. */
  playthrough?: number | null;
  showStatus?: boolean;
  trackingNumber?: number;
}) {
  const t = useT();
  const summaryText = getPosterSummaryText(t, item, trackingNumber, { includeScore: false, includeStatus: showStatus });
  return (
    <>
      {playthrough && <><FontAwesomeIcon icon={faRotateRight} /> {playthrough}{(summaryText || item.last_score !== null) && " · "}</>}
      {summaryText}
      {item.last_score !== null && <>{summaryText && " · "}<FontAwesomeIcon icon={faStar} /> {item.last_score}</>}
    </>
  );
}

function PosterProgressValue({ item }: { item: LibraryRecord }) {
  const t = useT();
  const { value, total } = item.progress;
  return (
    <span className={posterStyles.progressValue}>
      <span>{getRowProgressUnit(t, item)}</span>
      <NumberFlow
        format={{ maximumFractionDigits: item.item.media_type === "game" ? 1 : 0, useGrouping: false }}
        isolate
        opacityTiming={numberFlowOpacityTiming}
        spinTiming={numberFlowTransformTiming}
        transformTiming={numberFlowTransformTiming}
        value={value}
        willChange
      />
      {total !== null && (
        <>
          <span>/</span>
          <NumberFlow
            format={{ useGrouping: false }}
            opacityTiming={numberFlowOpacityTiming}
            spinTiming={numberFlowTransformTiming}
            transformTiming={numberFlowTransformTiming}
            value={total}
          />
        </>
      )}
    </span>
  );
}
