import { faCalendarDays, faHourglassHalf, faPlus, faStar } from "@fortawesome/free-solid-svg-icons";

import { PosterSeasonBadge } from "../../components/poster/PosterLayout";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { IconButton, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { formatHourValue, formatRecordDates } from "../../lib/format";
import { getRecordProgressText, getRecordSectionLabel } from "../../lib/librarySelectors";
import { getStatusLabel } from "../../lib/mediaDefinitions";
import type { MediaItem, TrackingRecord } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import detailStyles from "./detail.module.css";

function RecordCardHeading({ record }: { record: TrackingRecord }) {
  const status = getStatusLabel(record.status);
  const summary = record.scope.summary;
  if (summary) {
    return (
      <header className={detailStyles.recordCardSeasonHeading}>
        <PosterSeasonBadge>시즌 {summary.season_number}</PosterSeasonBadge>
        <strong>
          {status} · {summary.playthrough}회차
        </strong>
      </header>
    );
  }
  return (
    <header>
      <strong>
        {status}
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
  preferences: UserPreferences;
  records: TrackingRecord[];
  onCreate: () => void;
  onEdit: (record: TrackingRecord) => void;
  onOpenActivity: () => void;
}) {
  const label = getRecordSectionLabel(item.media_type);

  return (
    <section className={[detailStyles.recordsSection, "detailSection"].filter(Boolean).join(" ")}>
      <DragScrollRail
        actions={
          <div className={detailStyles.headingActions}>
            <button className={cx(detailStyles.headingButton, detailStyles.activityHistoryButton)} onClick={onOpenActivity} type="button">
              활동 히스토리
            </button>
            {!isGame && (
              <IconButton className={detailStyles.headingButton} disabled={createDisabled} label="기록 추가" onClick={onCreate}>
                <FontAwesomeIcon icon={faPlus} />
              </IconButton>
            )}
          </div>
        }
        className={detailStyles.recordRail}
        heading={<h2>{label}</h2>}
        headingClassName={detailStyles.sectionHeading}
        hideEmpty
        itemCount={records.length}
        label={label}
      >
        {records.map((entry) =>
          isGame ? (
            <article className={[detailStyles.recordCard, detailStyles.gameRecordCard].filter(Boolean).join(" ")} key={entry.id}>
              <button
                aria-label={`${label} 수정`}
                className={detailStyles.recordCardEditTarget}
                onClick={() => onEdit(entry)}
                type="button"
              />
              <header>
                <span className={[detailStyles.recordStatusBadge, `status-${entry.status}`].filter(Boolean).join(" ")}>{getStatusLabel(entry.status)}</span>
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
                  {getRecordProgressText(entry)}
                </span>
              )}
            </article>
          )
        )}
      </DragScrollRail>
      {error && <Notice state="error">{error}</Notice>}
      {!records.length && (
        <div className={detailStyles.emptyRecordsNotice}>
          <Notice>아직 기록이 없습니다</Notice>
        </div>
      )}
    </section>
  );
}
