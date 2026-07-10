import type { MediaType, TrackingStatus } from "./types";

export const mediaTypes: Array<{ value: MediaType; label: string }> = [
  { value: "movie", label: "영화" },
  { value: "tv", label: "TV" },
  { value: "anime", label: "애니메이션" },
  { value: "manga", label: "만화" },
  { value: "game", label: "게임" },
  { value: "book", label: "도서" }
];

export const statusLabels: Record<TrackingStatus, string> = {
  planned: "계획됨",
  in_progress: "진행 중",
  completed: "완료",
  paused: "중단",
  dropped: "그만둠"
};

export const statusOrder: TrackingStatus[] = ["in_progress", "planned", "completed", "paused", "dropped"];

export const characterRoleLabels = {
  MAIN: "Main",
  SUPPORTING: "Supporting",
  BACKGROUND: "Background"
};

export function mediaTypeLabel(value: MediaType | "") {
  return mediaTypes.find((item) => item.value === value)?.label ?? "전체";
}
