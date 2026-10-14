import type { ReactNode } from "react";
import { applyTrackingChange } from "../../lib/trackingCache";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { faStar } from "@fortawesome/free-solid-svg-icons";
import NumberFlow from "@number-flow/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { adjustTrackingProgress } from "../../api/library";
import { formatNextRelease, nextReleaseWhen } from "../../lib/nextRelease";
import {
  getNextRelease,
  getPosterDate,
  getPosterSummaryText,
  getProgressPercent,
  getRowProgressUnit
} from "../../lib/librarySelectors";
import { getMediaTypeLabel, getStatusIcon, getStatusLabel } from "../../lib/mediaDefinitions";
import { DragScrollRail } from "../scroll/DragScrollRail";
import type { LibraryRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { LoadingSpinner, Notice, OverflowText, PosterShelfSkeleton, Tooltip } from "../ui";
import { numberFlowOpacityTiming, numberFlowTransformTiming } from "../../lib/numberFlow";
import { cx } from "../../lib/cx";
import posterStyles from "./poster.module.css";

export function PosterShelf({
  title,
  items,
  loading,
  emptyLabel,
  layout = "rail",
  onOpenDetail,
  preferences,
  quickProgress = false,
  showNextRelease = false,
  showDateMetadata = false,
  showStatusIcon = false,
  showStatusSummary = true,
  trackingNumbers
}: {
  title: string;
  items: LibraryRecord[];
  loading: boolean;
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
}) {
  if (loading) {
    return (
      <PosterShelfSkeleton
        count={layout === "grid" ? 10 : 7}
        layout={layout}
        quickProgress={quickProgress}
        showStatusMetadata={showDateMetadata || showStatusIcon}
        title={title}
      />
    );
  }
  const showStandaloneTitle = Boolean(title) && (!items.length || layout === "grid");
  return (
    <section className={posterStyles.shelf} data-poster-shelf="">
      {showStandaloneTitle && <h2>{title}</h2>}
      {!items.length && emptyLabel && <Notice>{emptyLabel}</Notice>}
      {!!items.length && (
        layout === "grid"
          ? <PosterGrid items={items} preferences={preferences} showDateMetadata={showDateMetadata} showStatusIcon={showStatusIcon} showStatusSummary={showStatusSummary} trackingNumbers={trackingNumbers} onOpenDetail={onOpenDetail} />
          : (
              <DragScrollRail variant="poster" heading={title ? <h2>{title}</h2> : undefined} itemCount={items.length} label={title || "작품 목록"}>
                {items.map((item) => (
                  <PosterCard inRail item={item} key={item.id} preferences={preferences} quickProgress={quickProgress} showDateMetadata={showDateMetadata} showNextRelease={showNextRelease} showStatusIcon={showStatusIcon} showStatusSummary={showStatusSummary} trackingNumber={trackingNumbers?.get(item.id)} onOpen={() => onOpenDetail(item.id)} />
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
  trackingNumbers
}: {
  items: LibraryRecord[];
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
  showDateMetadata?: boolean;
  showStatusIcon?: boolean;
  showStatusSummary?: boolean;
  trackingNumbers?: Map<number, number>;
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
          showStatusIcon={showStatusIcon}
          showStatusSummary={showStatusSummary}
          trackingNumber={trackingNumbers?.get(item.id)}
          onOpen={() => onOpenDetail(item.id)}
        />
      ))}
    </div>
  );
}

export function PosterButton({
  title, posterUrl, placeholder, onOpen, label, badge, children, disabled = false
}: {
  title: string;
  posterUrl: string;
  placeholder: string;
  onOpen: () => void;
  label?: string;
  badge?: string;
  children?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button disabled={disabled} aria-label={label ?? `${title} 상세 보기`} className={posterStyles.card} onClick={onOpen} type="button" data-poster-card="">
      <span className={posterStyles.artwork} data-poster-artwork="">
        {posterUrl ? <img alt="" loading="lazy" src={posterUrl} /> : <span className="posterPlaceholder">{placeholder}</span>}
        {children}
      </span>
      <PosterCardTitle badge={badge} title={title} />
    </button>
  );
}

export function PosterCard({
  inRail = false,
  item,
  onOpen,
  preferences,
  quickProgress,
  showDateMetadata,
  showNextRelease = false,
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
  showStatusIcon: boolean;
  showStatusSummary: boolean;
  trackingNumber?: number;
}) {
  const queryClient = useQueryClient();
  const progress = getProgressPercent(item);
  const posterDate = getPosterDate(item, preferences);
  const progressMutation = useMutation({
    mutationFn: (delta: -1 | 1) => adjustTrackingProgress(item.id, delta),
    onSuccess: (change) => void applyTrackingChange(queryClient, change)
  });
  const showQuickProgress = quickProgress && item.status === "in_progress";
  const summaryText = getPosterSummaryText(item, trackingNumber, { includeScore: !showQuickProgress, includeStatus: showStatusSummary });
  const nextRelease = getNextRelease(item);
  const nextReleaseSchedule = showNextRelease && nextRelease
    ? formatNextRelease(nextRelease, preferences)
    : null;
  const nextReleaseTime = nextRelease ? nextReleaseWhen(nextRelease) : undefined;
  const nextReleaseText = showNextRelease && nextRelease
    ? `에피소드 ${nextRelease.episode_number}${nextReleaseSchedule ? ` · ${nextReleaseSchedule.relative}` : ""}`
    : "";
  const { title } = item.item;
  return (
    <article className={cx(posterStyles.cardSlot, inRail && posterStyles.inRail)} data-poster-card-slot="">
      <PosterButton title={title} posterUrl={item.item.images.poster.url} placeholder={getMediaTypeLabel(item.item.classification.effective).slice(0, 2)} onOpen={onOpen}
        label={`${title}${summaryText ? `: ${summaryText}` : ""}${nextReleaseText ? `, 다음 일정 ${nextReleaseText}` : ""}`}
      >
          {nextReleaseText ? (
            <span className={[posterStyles.statusMetadata, posterStyles.nextRelease].filter(Boolean).join(" ")}>
              <Tooltip announce={false} content={nextReleaseSchedule?.exact ?? nextReleaseTime}>
                {(triggerProps) => (
                  <time {...triggerProps} dateTime={nextReleaseTime}>{nextReleaseText}</time>
                )}
              </Tooltip>
            </span>
          ) : (showStatusIcon || showDateMetadata && posterDate) && (
            <span className={posterStyles.statusMetadata}>
              {showStatusIcon && (
                <span className={[posterStyles.statusIcon, posterStyles[`status-${item.status}`] || `status-${item.status}`].filter(Boolean).join(" ")} title={getStatusLabel(item.status)}>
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
          aria-label={showQuickProgress ? `${title} 진행량 빠른 변경` : undefined}
          className={[posterStyles.metaRow, showQuickProgress ? posterStyles.hasQuickProgress : ""].filter(Boolean).join(" ")}
          role={showQuickProgress ? "group" : undefined}
        >
          {showQuickProgress && (
            <button
              aria-busy={progressMutation.isPending && progressMutation.variables === -1 || undefined}
              aria-label={`${title} 진행량 1 감소`}
              className={posterStyles.quickProgress}
              disabled={progressMutation.isPending || item.progress.value <= 0}
              onClick={() => progressMutation.mutate(-1)}
              type="button"
            >
              {progressMutation.isPending && progressMutation.variables === -1 ? <LoadingSpinner /> : "−"}
            </button>
          )}
          {showQuickProgress ? (
            <span className={posterStyles.summary} data-poster-summary=""><PosterProgressValue item={item} /></span>
          ) : (
            <OverflowText className={posterStyles.summary} tooltip={summaryText}>
              <PosterTrackingSummary item={item} showStatus={showStatusSummary} trackingNumber={trackingNumber} />
            </OverflowText>
          )}
          {showQuickProgress && (
            <button
              aria-busy={progressMutation.isPending && progressMutation.variables === 1 || undefined}
              aria-label={`${title} 진행량 1 증가`}
              className={posterStyles.quickProgress}
              disabled={progressMutation.isPending || (item.progress.total !== null && item.progress.value >= item.progress.total)}
              onClick={() => progressMutation.mutate(1)}
              type="button"
            >
              {progressMutation.isPending && progressMutation.variables === 1 ? <LoadingSpinner /> : "+"}
            </button>
          )}
        </div>
      )}
      {progressMutation.error && <span className={posterStyles.quickProgressError} role="alert">변경 실패</span>}
    </article>
  );
}

export function PosterCardTitle({ badge, title }: { badge?: string; title: string }) {
  return (
    <span className={posterStyles.cardTitle}>
      <OverflowText as="strong" focusParent tooltip={title}>{title}</OverflowText>
      {badge && <span className={posterStyles.seasonBadge}>{badge}</span>}
    </span>
  );
}

export function PosterTrackingSummary({ item, showStatus = true, trackingNumber }: { item: LibraryRecord; showStatus?: boolean; trackingNumber?: number }) {
  const summaryText = getPosterSummaryText(item, trackingNumber, { includeScore: false, includeStatus: showStatus });
  return (
    <>
      {summaryText}
      {item.score !== null && <>{summaryText && " · "}<FontAwesomeIcon icon={faStar} /> {item.score}</>}
    </>
  );
}

export function PosterProgressValue({ item }: { item: LibraryRecord }) {
  return (
    <span className={posterStyles.progressValue}>
      <span>{getRowProgressUnit(item)}</span>
      <NumberFlow
        format={{ maximumFractionDigits: item.item.media_type === "game" ? 1 : 0, useGrouping: false }}
        isolate
        opacityTiming={numberFlowOpacityTiming}
        spinTiming={numberFlowTransformTiming}
        transformTiming={numberFlowTransformTiming}
        value={item.progress.value}
        willChange
      />
      {item.progress.total !== null && (
        <>
          <span>/</span>
          <NumberFlow
            format={{ useGrouping: false }}
            opacityTiming={numberFlowOpacityTiming}
            spinTiming={numberFlowTransformTiming}
            transformTiming={numberFlowTransformTiming}
            value={item.progress.total}
          />
        </>
      )}
    </span>
  );
}
