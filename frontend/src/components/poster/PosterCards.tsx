import type { ReactNode } from "react";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { faStar } from "@fortawesome/free-solid-svg-icons";
import NumberFlow from "@number-flow/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { adjustLibraryProgress } from "../../api/library";
import { formatNextRelease, nextReleaseWhen } from "../../lib/nextRelease";
import {
  getPosterDate,
  getPosterSummaryText,
  getProgressPercent,
  getProgressUnit
} from "../../lib/librarySelectors";
import { getMediaTypeLabel, getStatusIcon, getStatusLabel } from "../../lib/mediaDefinitions";
import { DragScrollRail } from "../scroll/DragScrollRail";
import type { LibrarySummary } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { LoadingSpinner, Notice, OverflowText, PosterShelfSkeleton, Tooltip } from "../ui";
import { numberFlowOpacityTiming, numberFlowTransformTiming } from "../../lib/numberFlow";
import { queryKeys } from "../../lib/queryKeys";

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
  items: LibrarySummary[];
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
    <section className="posterShelf">
      {showStandaloneTitle && <h2>{title}</h2>}
      {!items.length && emptyLabel && <Notice>{emptyLabel}</Notice>}
      {!!items.length && (
        layout === "grid"
          ? <PosterGrid items={items} preferences={preferences} showDateMetadata={showDateMetadata} showStatusIcon={showStatusIcon} showStatusSummary={showStatusSummary} trackingNumbers={trackingNumbers} onOpenDetail={onOpenDetail} />
          : (
              <DragScrollRail className="posterRail" heading={title ? <h2>{title}</h2> : undefined} itemCount={items.length} label={title || "작품 목록"}>
                {items.map((item) => (
                  <PosterCard item={item} key={item.id} preferences={preferences} quickProgress={quickProgress} showDateMetadata={showDateMetadata} showNextRelease={showNextRelease} showStatusIcon={showStatusIcon} showStatusSummary={showStatusSummary} trackingNumber={trackingNumbers?.get(item.id)} onOpen={() => onOpenDetail(item.id)} />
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
  items: LibrarySummary[];
  onOpenDetail: (entryId: number) => void;
  preferences: UserPreferences;
  showDateMetadata?: boolean;
  showStatusIcon?: boolean;
  showStatusSummary?: boolean;
  trackingNumbers?: Map<number, number>;
}) {
  return (
    <div className="posterGrid" role="list">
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
    <button disabled={disabled} aria-label={label ?? `${title} 상세 보기`} className="posterCard" onClick={onOpen} type="button">
      <span className="posterArtwork">
        {posterUrl ? <img alt="" loading="lazy" src={posterUrl} /> : <span className="posterPlaceholder">{placeholder}</span>}
        {children}
      </span>
      <PosterCardTitle badge={badge} title={title} />
    </button>
  );
}

export function PosterCard({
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
  item: LibrarySummary;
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
    mutationFn: (delta: -1 | 1) => adjustLibraryProgress(item.id, delta),
    onSuccess: (updated) => {
      queryClient.setQueryData<LibrarySummary[]>(queryKeys.library.all, (current) => current?.map((entry) => entry.id === updated.id ? updated : entry));
      queryClient.setQueryData(queryKeys.library.detail(updated.id), updated);
      void invalidateTrackingQueries(queryClient, updated.media_id);
    }
  });
  const showQuickProgress = quickProgress && item.status === "in_progress";
  const summaryText = getPosterSummaryText(item, trackingNumber, { includeScore: !showQuickProgress, includeStatus: showStatusSummary });
  const nextReleaseSchedule = showNextRelease && item.next_release
    ? formatNextRelease(item.next_release, preferences)
    : null;
  const nextReleaseTime = item.next_release ? nextReleaseWhen(item.next_release) : undefined;
  const nextReleaseText = showNextRelease && item.next_release
    ? `에피소드 ${item.next_release.episode_number}${nextReleaseSchedule ? ` · ${nextReleaseSchedule.relative}` : ""}`
    : "";
  return (
    <article className="posterCardSlot">
      <PosterButton title={item.title} posterUrl={item.poster_url} placeholder={getMediaTypeLabel(item.classification.effective).slice(0, 2)} onOpen={onOpen}
        label={`${item.title}${summaryText ? `: ${summaryText}` : ""}${nextReleaseText ? `, 다음 일정 ${nextReleaseText}` : ""}`}
      >
          {nextReleaseText ? (
            <span className="posterStatusMetadata posterNextRelease">
              <Tooltip announce={false} content={nextReleaseSchedule?.exact ?? nextReleaseTime}>
                {(triggerProps) => (
                  <time {...triggerProps} dateTime={nextReleaseTime}>{nextReleaseText}</time>
                )}
              </Tooltip>
            </span>
          ) : (showStatusIcon || showDateMetadata && posterDate) && (
            <span className="posterStatusMetadata">
              {showStatusIcon && (
                <span className={`posterStatusIcon status-${item.status}`} title={getStatusLabel(item.status)}>
                  <FontAwesomeIcon className="posterStatusGlyph" icon={getStatusIcon(item.status)} />
                </span>
              )}
              {showDateMetadata && posterDate && <time>{posterDate}</time>}
            </span>
          )}
          {item.status !== "completed" && (progress > 0 || showQuickProgress) && (
            <span className="posterProgress" aria-hidden="true">
              <span style={{ transform: `scaleX(${progress / 100})` }} />
            </span>
          )}
      </PosterButton>
      {(showQuickProgress || summaryText) && (
        <div
          aria-label={showQuickProgress ? `${item.title} 진행량 빠른 변경` : undefined}
          className={`posterMetaRow${showQuickProgress ? " hasQuickProgress" : ""}`}
          role={showQuickProgress ? "group" : undefined}
        >
          {showQuickProgress && (
            <button
              aria-busy={progressMutation.isPending && progressMutation.variables === -1 || undefined}
              aria-label={`${item.title} 진행량 1 감소`}
              className="posterQuickProgress"
              disabled={progressMutation.isPending || item.progress <= 0}
              onClick={() => progressMutation.mutate(-1)}
              type="button"
            >
              {progressMutation.isPending && progressMutation.variables === -1 ? <LoadingSpinner /> : "−"}
            </button>
          )}
          {showQuickProgress ? (
            <span className="posterSummary"><PosterProgressValue item={item} /></span>
          ) : (
            <OverflowText className="posterSummary" tooltip={summaryText}>
              <PosterTrackingSummary item={item} showStatus={showStatusSummary} trackingNumber={trackingNumber} />
            </OverflowText>
          )}
          {showQuickProgress && (
            <button
              aria-busy={progressMutation.isPending && progressMutation.variables === 1 || undefined}
              aria-label={`${item.title} 진행량 1 증가`}
              className="posterQuickProgress"
              disabled={progressMutation.isPending || (item.total !== null && item.progress >= item.total)}
              onClick={() => progressMutation.mutate(1)}
              type="button"
            >
              {progressMutation.isPending && progressMutation.variables === 1 ? <LoadingSpinner /> : "+"}
            </button>
          )}
        </div>
      )}
      {progressMutation.error && <span className="posterQuickProgressError" role="alert">변경 실패</span>}
    </article>
  );
}

export function PosterCardTitle({ badge, title }: { badge?: string; title: string }) {
  return (
    <span className="posterCardTitle">
      <OverflowText as="strong" focusParent tooltip={title}>{title}</OverflowText>
      {badge && <span className="posterSeasonBadge">{badge}</span>}
    </span>
  );
}

export function PosterTrackingSummary({ item, showStatus = true, trackingNumber }: { item: LibrarySummary; showStatus?: boolean; trackingNumber?: number }) {
  const summaryText = getPosterSummaryText(item, trackingNumber, { includeScore: false, includeStatus: showStatus });
  return (
    <>
      {summaryText}
      {item.score !== null && <>{summaryText && " · "}<FontAwesomeIcon icon={faStar} /> {item.score}</>}
    </>
  );
}

export function PosterProgressValue({ item }: { item: LibrarySummary }) {
  return (
    <span className="posterProgressValue">
      <span>{getProgressUnit(item)}</span>
      <NumberFlow
        format={{ maximumFractionDigits: item.media_type === "game" ? 1 : 0, useGrouping: false }}
        isolate
        opacityTiming={numberFlowOpacityTiming}
        spinTiming={numberFlowTransformTiming}
        transformTiming={numberFlowTransformTiming}
        value={item.progress}
        willChange
      />
      {item.total !== null && (
        <>
          <span>/</span>
          <NumberFlow
            format={{ useGrouping: false }}
            opacityTiming={numberFlowOpacityTiming}
            spinTiming={numberFlowTransformTiming}
            transformTiming={numberFlowTransformTiming}
            value={item.total}
          />
        </>
      )}
    </span>
  );
}
