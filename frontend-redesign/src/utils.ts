import { statusLabels } from "./constants";
import type { MediaItem, TrackingRecord } from "./types";

export function latestRecord(records: TrackingRecord[]) {
  return [...records].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
}

export function progressPercent(item: MediaItem, record?: TrackingRecord) {
  if (!record || !item.total || item.total <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (record.progress / item.total) * 100));
}

export function posterMeta(item: MediaItem, record?: TrackingRecord) {
  if (!record) {
    return "";
  }
  if (record.status === "completed") {
    return `완료 · ${record.score === null ? "점수 없음" : record.score}`;
  }
  if (record.status === "planned") {
    return "계획됨";
  }
  return `${statusLabels[record.status]} · ${record.progress} / ${item.total ?? "-"}`;
}

export function formatDate(value: string | null) {
  return value ? value.replaceAll("-", ". ") + "." : "날짜 없음";
}

export function formatDateRange(start: string | null, end: string | null) {
  if (!start && !end) {
    return "날짜 없음";
  }
  if (start && end) {
    return `${formatDate(start)} ~ ${formatDate(end)}`;
  }
  return `${formatDate(start ?? end)} ~`;
}

export function progressLabel(item: MediaItem, record: TrackingRecord) {
  if (item.progressUnit === "page") {
    return `${record.progress}페이지`;
  }
  if (item.progressUnit === "chapter") {
    return `${record.progress}화`;
  }
  if (item.progressUnit === "hour") {
    return `${record.progress}시간`;
  }
  return `${record.progress} / ${item.total ?? "-"}`;
}
