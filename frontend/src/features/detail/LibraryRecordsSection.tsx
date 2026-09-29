import { faCalendarDays, faHourglassHalf, faPlus, faStar } from "@fortawesome/free-solid-svg-icons";

import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { IconButton, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { formatDateRange, formatHourValue } from "../../lib/format";
import { getRecordProgressText, getRecordSectionLabel } from "../../lib/librarySelectors";
import { getStatusLabel } from "../../lib/mediaDefinitions";
import type { LibraryItem } from "../../types/library";
import type { UserPreferences } from "../../types/preferences";

function RecordCardHeading({ entry, attachedSeason }: { entry: LibraryItem; attachedSeason?: LibraryItem }) {
  const status = getStatusLabel(entry.status);
  if (attachedSeason?.season_number !== null && attachedSeason?.season_number !== undefined) {
    return (
      <header className="recordCardSeasonHeading">
        <span className="posterSeasonBadge">시즌 {attachedSeason.season_number}</span>
        <strong>
          {status} · {attachedSeason.playthrough}회차
        </strong>
      </header>
    );
  }
  return (
    <header>
      <strong>
        {status}
        {entry.playthrough > 1 ? ` · ${entry.playthrough}회차` : ""}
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
  seasonTrackingByParent,
  onCreate,
  onEdit,
  onOpenActivity
}: {
  createDisabled: boolean;
  error?: string;
  isGame: boolean;
  item: LibraryItem;
  preferences: UserPreferences;
  records: LibraryItem[];
  seasonTrackingByParent: ReadonlyMap<number, LibraryItem>;
  onCreate: () => void;
  onEdit: (entry: LibraryItem) => void;
  onOpenActivity: () => void;
}) {
  const label = getRecordSectionLabel(item.media_type);

  return (
    <section className="recordsSection detailSection">
      <DragScrollRail
        actions={
          <div className="detailHeadingActions">
            <button className="activityHistoryButton" onClick={onOpenActivity} type="button">
              활동 히스토리
            </button>
            {!isGame && (
              <IconButton disabled={createDisabled} label="기록 추가" onClick={onCreate}>
                <FontAwesomeIcon icon={faPlus} />
              </IconButton>
            )}
          </div>
        }
        className="recordRail"
        heading={<h2>{label}</h2>}
        headingClassName="detailSectionHeading"
        itemCount={records.length}
        label={label}
      >
        {records.map((entry) =>
          isGame ? (
            <article className="recordCard gameRecordCard" key={entry.id}>
              <button
                aria-label={`${label} 수정`}
                className="recordCardEditTarget"
                onClick={() => onEdit(entry)}
                type="button"
              />
              <header>
                <span className={`recordStatusBadge status-${entry.status}`}>{getStatusLabel(entry.status)}</span>
              </header>
              <div className="gameRecordMetric">
                <p className="gamePlaytimeValue">
                  <strong>{formatHourValue(entry.progress)}</strong>
                  <small>시간</small>
                </p>
              </div>
              <div className="gameRecordFoot">
                <OverflowText tooltip={formatDateRange(
                  entry.started_on,
                  entry.finished_on,
                  preferences,
                  entry.started_on_unknown,
                  entry.finished_on_unknown
                )}>
                  <FontAwesomeIcon icon={faCalendarDays} />
                  {formatDateRange(
                    entry.started_on,
                    entry.finished_on,
                    preferences,
                    entry.started_on_unknown,
                    entry.finished_on_unknown
                  )}
                </OverflowText>
              </div>
            </article>
          ) : (
            <article className="recordCard" key={entry.id}>
              <button
                aria-label={`${label} 수정`}
                className="recordCardEditTarget"
                onClick={() => onEdit(entry)}
                type="button"
              />
              <RecordCardHeading entry={entry} attachedSeason={seasonTrackingByParent.get(entry.id)} />
              <span>
                <FontAwesomeIcon icon={faCalendarDays} />
                {formatDateRange(
                  entry.started_on,
                  entry.finished_on,
                  preferences,
                  entry.started_on_unknown,
                  entry.finished_on_unknown
                )}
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
        <div className="emptyRecordsNotice">
          <Notice>아직 기록이 없습니다</Notice>
        </div>
      )}
    </section>
  );
}
