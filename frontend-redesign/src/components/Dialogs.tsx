import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faTrashCan, faXmark } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";

import { statusLabels, statusOrder } from "../constants";
import type { MediaItem, TrackingRecord, TrackingStatus } from "../types";

function DialogFrame({
  children,
  className,
  title,
  onClose
}: {
  children: ReactNode;
  className: string;
  title: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <div className="modalBackdrop" role="presentation" onMouseDown={onClose}>
      <section className={`dialogPanel ${className}`} aria-modal="true" role="dialog" onMouseDown={(event) => event.stopPropagation()}>
        <header className="dialogHeader">
          <h2>{title}</h2>
          <button aria-label="닫기" className="dialogClose" onClick={onClose} type="button">
            <FontAwesomeIcon icon={faXmark} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function SynopsisDialog({ item, onClose }: { item: MediaItem; onClose: () => void }) {
  return (
    <DialogFrame className="synopsisDialog" title={item.title} onClose={onClose}>
      <p>{item.description}</p>
    </DialogFrame>
  );
}

export function TrackingDialog({
  item,
  record,
  onClose,
  onDelete,
  onSave
}: {
  item: MediaItem;
  record: TrackingRecord;
  onClose: () => void;
  onDelete: () => void;
  onSave: (record: TrackingRecord) => void;
}) {
  const [status, setStatus] = useState<TrackingStatus>(record.status);
  const [progress, setProgress] = useState(String(record.progress));
  const [score, setScore] = useState(record.score === null ? "" : String(record.score));
  const [startedOn, setStartedOn] = useState(record.startedOn ?? "");
  const [finishedOn, setFinishedOn] = useState(record.finishedOn ?? "");
  const [notes, setNotes] = useState(record.notes);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const numericProgress = toFiniteNumber(progress, 0);
    const numericScore = score === "" ? null : toFiniteNumber(score, 0);
    onSave({
      ...record,
      status,
      progress: Math.min(item.total ?? Number.POSITIVE_INFINITY, Math.max(0, numericProgress)),
      score: numericScore === null ? null : Math.min(10, Math.max(0, numericScore)),
      startedOn: startedOn || null,
      finishedOn: finishedOn || null,
      notes,
      updatedAt: new Date().toISOString()
    });
    onClose();
  };

  return (
    <DialogFrame className="trackingDialog" title="기록 편집" onClose={onClose}>
      <form className="trackingForm" onSubmit={submit}>
        <label>
          <span>상태</span>
          <select value={status} onChange={(event) => setStatus(event.target.value as TrackingStatus)}>
            {statusOrder.map((value) => (
              <option key={value} value={value}>
                {statusLabels[value]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>진행 상황</span>
          <input max={item.total ?? undefined} min="0" type="number" value={progress} onChange={(event) => setProgress(event.target.value)} />
        </label>
        <label className="scoreField">
          <span>점수</span>
          <input max="10" min="0" placeholder="0 - 10" step="0.1" type="number" value={score} onChange={(event) => setScore(event.target.value)} />
        </label>
        <label>
          <span>시작 날짜</span>
          <input type="date" value={startedOn} onChange={(event) => setStartedOn(event.target.value)} />
        </label>
        <label>
          <span>종료 날짜</span>
          <input type="date" value={finishedOn} onChange={(event) => setFinishedOn(event.target.value)} />
        </label>
        <label className="notesField">
          <span>노트</span>
          <textarea rows={5} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </label>
        <div className="trackingActions">
          <button
            className="deleteButton"
            onClick={() => {
              onDelete();
              onClose();
            }}
            type="button"
          >
            <FontAwesomeIcon icon={faTrashCan} />
            기록 삭제
          </button>
          <button className="saveButton" type="submit">
            저장
          </button>
        </div>
      </form>
    </DialogFrame>
  );
}

function toFiniteNumber(value: string, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
