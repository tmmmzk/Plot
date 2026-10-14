import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { OverflowText } from "../ui";
import { PosterCardTitle, PosterTrackingSummary } from "./PosterCards";
import { formatPartialDate } from "../../lib/format";
import { getPosterDate, getPosterSummaryText, getProgressPercent } from "../../lib/librarySelectors";
import { getStatusIcon, getStatusLabel } from "../../lib/mediaDefinitions";
import type { LibraryRecord, MediaStructure } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import posterStyles from "./poster.module.css";

export function TVSeasonCard({
  group,
  onOpen,
  preferences,
  showStatusIcon,
  showStatusSummary,
  tracking,
  trackingNumber,
  work
}: {
  group: MediaStructure["groups"][number];
  onOpen: () => void;
  preferences: UserPreferences;
  showStatusIcon: boolean;
  showStatusSummary: boolean;
  tracking?: LibraryRecord;
  trackingNumber?: number;
  work: LibraryRecord["item"];
}) {
  const progress = tracking ? getProgressPercent(tracking) : 0;
  const title = `${work.title} · ${group.title}`;
  const summary = tracking
    ? getPosterSummaryText(tracking, trackingNumber, { includeStatus: showStatusSummary })
    : showStatusSummary ? "기록 없음" : "";
  const posterDate = tracking ? getPosterDate(tracking, preferences) : group.released_at ? formatPartialDate(group.released_at, preferences) : "";
  return (
    <article className={posterStyles.cardSlot} data-poster-card-slot="">
      <button aria-label={`${title}${summary ? `: ${summary}` : ""}`} className={posterStyles.card} onClick={onOpen} type="button" data-poster-card="">
        <span className={posterStyles.artwork} data-poster-artwork="">
          {group.poster_url || work.images.poster.url
            ? <img alt="" loading="lazy" src={group.poster_url || work.images.poster.url} />
            : <span className="posterPlaceholder">TV</span>}
          {(showStatusIcon && tracking || posterDate) && (
            <span className={posterStyles.statusMetadata}>
              {showStatusIcon && tracking && (
                <span className={cx(posterStyles.statusIcon, posterStyles[`status-${tracking.status}`] || `status-${tracking.status}`)} title={getStatusLabel(tracking.status)}>
                  <FontAwesomeIcon className={posterStyles.statusGlyph} icon={getStatusIcon(tracking.status)} />
                </span>
              )}
              {posterDate && <time>{posterDate}</time>}
            </span>
          )}
          {tracking && tracking.status !== "completed" && progress > 0 && <span className={posterStyles.progress} aria-hidden="true"><span style={{ transform: `scaleX(${progress / 100})` }} /></span>}
        </span>
        <PosterCardTitle badge={`시즌 ${group.number}`} title={work.title} />
      </button>
      {summary && <div className={posterStyles.metaRow}><OverflowText className={posterStyles.summary} tooltip={summary}>{tracking ? <PosterTrackingSummary item={tracking} showStatus={showStatusSummary} trackingNumber={trackingNumber} /> : summary}</OverflowText></div>}
    </article>
  );
}
