import { useT } from "../../i18n";
import { faCalendarDays, faHourglassHalf, faPlus, faStar } from "@fortawesome/free-solid-svg-icons";

import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { ActionButton, DetailSection, IconButton, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { formatHourValue, formatRecordDates } from "../../lib/format";
import { getRecordProgressText, getRecordSectionLabel } from "../../lib/librarySelectors";
import { getStatusLabel } from "../../lib/mediaDefinitions";
import type { MediaItem, TrackingRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import { RecordCardSkeleton } from "./DetailSkeleton";
import detailStyles from "./detail.module.css";
import statusStyles from "./tracking-status.module.css";

function RecordCardHeading({ record }: { record: TrackingRecord }) {
  const t = useT();
  return (
    <header>
      <strong>
        {getStatusLabel(t, record.status)}
        {record.scope.playthrough > 1 ? ` · ${record.scope.playthrough}회차` : ""}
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
  onOpenActivity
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
}) {
  const t = useT();
  const label = getRecordSectionLabel(item.media_type);

  return (
    <DetailSection className={detailStyles.recordsSection}>
      <DragScrollRail
        actions={
          <div className={detailStyles.headingActions}>
            <ActionButton className={cx(detailStyles.headingButton, detailStyles.activityHistoryButton)} onClick={onOpenActivity}>
              활동 히스토리
            </ActionButton>
            {!isGame && (
              <IconButton className={detailStyles.headingButton} disabled={createDisabled || loading} label="기록 추가" onClick={onCreate}>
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
                aria-label={`${label} 수정`}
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
                  <small>시간</small>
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
                aria-label={`${label} 수정`}
                className={detailStyles.recordCardEditTarget}
                onClick={() => onEdit(entry)}
                type="button"
              />
              <RecordCardHeading record={entry} />
              <span>
                <FontAwesomeIcon icon={faCalendarDays} />
                {formatRecordDates(entry.dates, preferences)}
              </span>
              {entry.status === "completed" ? (
                <span>
                  <FontAwesomeIcon icon={faStar} />
                  {entry.score !== null ? entry.score : "점수 없음"}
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
      {error && <Notice state="error">{error}</Notice>}
      {!loading && !records.length && (
        <div className={detailStyles.emptyRecordsNotice}>
          <Notice>아직 기록이 없습니다</Notice>
        </div>
      )}
    </DetailSection>
  );
}
