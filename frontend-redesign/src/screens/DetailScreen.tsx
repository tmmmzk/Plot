import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCalendarDays, faHourglassHalf, faPenToSquare, faStar } from "@fortawesome/free-solid-svg-icons";
import { useMemo, useState } from "react";

import { characterRoleLabels, mediaTypeLabel, statusLabels } from "../constants";
import { DragScrollRail } from "../components/DragScrollRail";
import { SynopsisDialog, TrackingDialog } from "../components/Dialogs";
import type { MediaItem, TrackingRecord } from "../types";
import { formatDateRange, latestRecord, progressLabel } from "../utils";

export function DetailScreen({
  item,
  records,
  onUpdateRecord,
  onDeleteRecord
}: {
  item: MediaItem;
  records: TrackingRecord[];
  onUpdateRecord: (record: TrackingRecord) => void;
  onDeleteRecord: (recordId: string) => void;
}) {
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<TrackingRecord | null>(null);
  const orderedRecords = useMemo(
    () => [...records].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    [records]
  );
  const currentRecord = latestRecord(records);

  return (
    <section className="detailScreen">
      <DetailHero item={item} record={currentRecord} onEdit={() => currentRecord && setEditingRecord(currentRecord)} onReadMore={() => setSynopsisOpen(true)} />
      <div className="detailBody">
        <RecordsSection item={item} records={orderedRecords} onEdit={setEditingRecord} />
        <FactsSection item={item} />
        <CharactersSection item={item} />
      </div>
      {synopsisOpen && <SynopsisDialog item={item} onClose={() => setSynopsisOpen(false)} />}
      {editingRecord && (
        <TrackingDialog
          item={item}
          record={editingRecord}
          onClose={() => setEditingRecord(null)}
          onDelete={() => onDeleteRecord(editingRecord.id)}
          onSave={onUpdateRecord}
        />
      )}
    </section>
  );
}

function DetailHero({
  item,
  record,
  onEdit,
  onReadMore
}: {
  item: MediaItem;
  record?: TrackingRecord;
  onEdit: () => void;
  onReadMore: () => void;
}) {
  return (
    <header className="detailHero">
      <div className="heroMedia" aria-hidden="true">
        <img alt="" src={item.backdropUrl} />
      </div>
      <div className="heroContent">
        <div className="heroCopy">
          <h1>{item.title}</h1>
          <p className="originalTitle">{item.originalTitle}</p>
          <div className="genreList">
            {item.genres.map((genre) => (
              <span key={genre}>{genre}</span>
            ))}
          </div>
          <p className="synopsisPreview">{item.description}</p>
          <button className="readMoreButton" onClick={onReadMore} type="button">
            더보기
          </button>
        </div>
        {record && (
          <button className={`heroStatus status-${record.status}`} onClick={onEdit} type="button">
            {statusLabels[record.status]}
            <FontAwesomeIcon icon={faPenToSquare} />
          </button>
        )}
      </div>
    </header>
  );
}

function RecordsSection({
  item,
  records,
  onEdit
}: {
  item: MediaItem;
  records: TrackingRecord[];
  onEdit: (record: TrackingRecord) => void;
}) {
  return (
    <section className="recordsSection detailSection">
      <h2>시청 기록</h2>
      <DragScrollRail className="recordRail" itemCount={records.length} label="시청 기록">
        {records.map((record) => (
          <article className="recordCard" key={record.id}>
            <header>
              <strong>{statusLabels[record.status]}</strong>
              <button aria-label="시청 기록 수정" onClick={() => onEdit(record)} type="button">
                <FontAwesomeIcon icon={faPenToSquare} />
              </button>
            </header>
            <span>
              <FontAwesomeIcon icon={faCalendarDays} />
              {formatDateRange(record.startedOn, record.finishedOn)}
            </span>
            <span>
              <FontAwesomeIcon icon={record.status === "completed" ? faStar : faHourglassHalf} />
              {record.status === "completed" ? record.score ?? "점수 없음" : progressLabel(item, record)}
            </span>
          </article>
        ))}
      </DragScrollRail>
    </section>
  );
}

function FactsSection({ item }: { item: MediaItem }) {
  const facts = [
    ["타입", mediaTypeLabel(item.mediaType)],
    ["방영 시작일", String(item.releaseYear)],
    ["시즌", item.season],
    ["방영 상태", item.releaseStatus],
    ["형식", item.format],
    ["원작", item.source],
    ["에피소드", item.total ? String(item.total) : "-"],
    ["러닝 타임", item.durationMinutes ? `${item.durationMinutes}분` : "-"],
    ["제작사", item.studio],
    ["평균 점수", item.averageScore ? String(item.averageScore) : "-"],
    ["공급자", item.providerName]
  ];

  return (
    <section className="factsSection detailSection">
      <h2>상세</h2>
      <dl className="factList">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function CharactersSection({ item }: { item: MediaItem }) {
  return (
    <section className="charactersSection detailSection">
      <h2>캐릭터</h2>
      {!item.characters.length && <p className="emptyState">캐릭터 정보가 없어요</p>}
      <div className="characterGrid">
        {item.characters.map((character) => (
          <article className="characterItem" key={character.id}>
            <span className="characterImage">
              <img alt={`${character.name} 캐릭터`} loading="lazy" src={character.imageUrl} />
            </span>
            <div>
              <strong>{character.name}</strong>
              <span>{characterRoleLabels[character.role]}</span>
              <em>VA: {character.voiceActor}</em>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
