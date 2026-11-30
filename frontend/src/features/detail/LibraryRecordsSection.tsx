import { useT } from "../../i18n";
import { faCalendarDays, faHourglassHalf, faPlus, faStar } from "@fortawesome/free-solid-svg-icons";

import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { ActionButton, DetailSection, IconButton, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { formatHourValue, formatRecordDates } from "../../lib/format";
import { getRecordProgressText, getRecordSectionLabel, playthroughLabel } from "../../lib/librarySelectors";
import { getStatusLabel } from "../../lib/mediaDefinitions";
import type { MediaItem, TrackingRecord } from "../../types/library";
import type { StoredMediaType } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import { RecordCardSkeleton } from "./DetailSkeleton";
import detailStyles from "./detail.module.css";
import statusStyles from "./tracking-status.module.css";

function RecordCardHeading({ mediaType, record }: { mediaType: StoredMediaType; record: TrackingRecord }) {
  const t = useT();
  return (
    <header>
      <strong>
        {getStatusLabel(t, record.status)}
        {record.scope.playthrough > 1 ? ` · ${playthroughLabel(t, mediaType, record.scope.playthrough)}` : ""}
      </strong>
    </header>
  );
}

export function LibraryRecordsSection({
  createDisabled,
  error,
  isGame,
  item,
  loading = false,
  preferences,
  records,
  onCreate,
  onEdit,
  onOpenActivity,
  onRetry
}: {
  createDisabled: boolean;
  error?: string;
  isGame: boolean;
  item: MediaItem;
  loading?: boolean;
  preferences: UserPreferences;
  records: TrackingRecord[];
  onCreate: () => void;
  onEdit: (record: TrackingRecord) => void;
  onOpenActivity: () => void;
  onRetry: () => void;
}) {
  const t = useT();
  const label = getRecordSectionLabel(item.media_type);
  // Each card's button names the record it edits, as its card shows it, so the buttons are told apart.
  const editLabel = (entry: TrackingRecord) => t("detail.records.edit", {
    label,
    record: [
      getStatusLabel(t, entry.status),
      entry.scope.playthrough > 1 ? playthroughLabel(t, item.media_type, entry.scope.playthrough) : "",
      formatRecordDates(entry.dates, preferences)
    ].filter(Boolean).join(", ")
  });

  return (
    <DetailSection className={detailStyles.recordsSection}>
      <DragScrollRail
        actions={
          // Records that could not be read are not known to be none, so adding one or reading their history waits for a retry.
          <div className={detailStyles.headingActions}>
            <ActionButton className={cx(detailStyles.headingButton, detailStyles.activityHistoryButton)} disabled={!!error} onClick={onOpenActivity}>
              {t("detail.records.activity")}</ActionButton>
            {!isGame && (
              <IconButton className={detailStyles.headingButton} disabled={createDisabled || loading || !!error} label={t("detail.records.add")} onClick={onCreate}>
                <FontAwesomeIcon icon={faPlus} />
              </IconButton>
            )}
          </div>
        }
        className={detailStyles.recordRail}
        heading={<h2>{label}</h2>}
        headingClassName={detailStyles.sectionHeading}
        hideEmpty={!loading}
        itemCount={records.length}
        label={label}
      >
        {loading && <RecordCardSkeleton />}
        {records.map((entry) =>
          isGame ? (
            <article className={cx(detailStyles.recordCard, detailStyles.gameRecordCard)} key={entry.id}>
              <button
                aria-label={editLabel(entry)}
                className={detailStyles.recordCardEditTarget}
                onClick={() => onEdit(entry)}
                type="button"
              />
              <header>
                <span className={cx(detailStyles.recordStatusBadge, statusStyles[entry.status])}>{getStatusLabel(t, entry.status)}</span>
              </header>
              <div className={detailStyles.gameRecordMetric}>
                <p className={detailStyles.gamePlaytimeValue}>
                  <strong>{formatHourValue(entry.progress.value)}</strong>
                  <small>{t("media.progressUnits.hour")}</small>
                </p>
              </div>
              <div className={detailStyles.gameRecordFoot}>
                <OverflowText tooltip={formatRecordDates(entry.dates, preferences)}>
                  <FontAwesomeIcon icon={faCalendarDays} />
                  {formatRecordDates(entry.dates, preferences)}
                </OverflowText>
              </div>
            </article>
          ) : (
            <article className={detailStyles.recordCard} key={entry.id}>
              <button
                aria-label={editLabel(entry)}
                className={detailStyles.recordCardEditTarget}
                onClick={() => onEdit(entry)}
                type="button"
              />
              <RecordCardHeading mediaType={item.media_type} record={entry} />
              <span>
                <FontAwesomeIcon icon={faCalendarDays} />
                {formatRecordDates(entry.dates, preferences)}
              </span>
              {entry.status === "completed" ? (
                <span>
                  <FontAwesomeIcon icon={faStar} />
                  {entry.score !== null ? entry.score : t("detail.rating.noScore")}
                </span>
              ) : (
                <span>
                  <FontAwesomeIcon icon={faHourglassHalf} />
                  {getRecordProgressText(t, entry)}
                </span>
              )}
            </article>
          )
        )}
      </DragScrollRail>
      {error && <Notice state="error">{error}<ActionButton onClick={onRetry}>{t("detail.retry")}</ActionButton></Notice>}
      {!loading && !error && !records.length && (
        <Notice>{t("detail.records.empty")}</Notice>
      )}
    </DetailSection>
  );
}
