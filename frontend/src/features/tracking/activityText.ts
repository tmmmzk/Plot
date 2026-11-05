import { type Translate } from "../../i18n";
import { formatDate } from "../../lib/format";
import { withParticle } from "../../lib/korean";
import { getProgressUnit } from "../../lib/librarySelectors";
import { getStatusLabel } from "../../lib/mediaDefinitions";
import type { TrackingEvent } from "../../types/library";
import type { ProgressUnit, StoredMediaType } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";

type ActivityEvent = Pick<TrackingEvent, "kind" | "change">;
type ActivityItem = { media_type: StoredMediaType; progress_unit?: ProgressUnit };

export function activityEventText(t: Translate, event: ActivityEvent, item: ActivityItem) {
  const from = event.change?.before;
  const to = event.change?.after;
  if (event.kind === "created") return "기록을 추가했어요";
  if (event.kind === "score_changed") {
    if (to === null || to === "") return "별점을 삭제했어요";
    if (from === null || from === "") return `별점 ${to}점을 추가했어요`;
    return `별점을 ${from}점에서 ${to}점으로 변경했어요`;
  }
  if (event.kind === "progress_changed") {
    const unit = getProgressUnit(t, item);
    if (item.media_type === "tv" || item.media_type === "anime") return `에피소드 ${to}까지 봤어요`;
    if (item.media_type === "manga") return `${unit} ${to}까지 읽었어요`;
    if (item.media_type === "book") return `${to}페이지까지 읽었어요`;
    if (item.media_type === "game") return `플레이 시간을 ${to}시간으로 변경했어요`;
    return `진행량을 ${withParticle(`${to}${unit}`, "으로")} 변경했어요`;
  }
  if (event.kind === "status_changed") return `상태를 ${getStatusLabel(t, String(to))} 상태로 변경했어요`;
  if (event.kind === "total_changed") return to === null ? "전체 진행량을 제거했어요" : `전체 진행량을 ${withParticle(String(to), "으로")} 변경했어요`;
  if (event.kind === "started_on_changed") return to ? `시작 날짜를 ${withParticle(String(to), "으로")} 변경했어요` : "시작 날짜를 삭제했어요";
  if (event.kind === "finished_on_changed") return to ? `종료 날짜를 ${withParticle(String(to), "으로")} 변경했어요` : "종료 날짜를 삭제했어요";
  if (event.kind === "notes_changed") return to ? "노트를 수정했어요" : "노트를 삭제했어요";
  if (event.kind === "repeats_changed") return `이전 반복 횟수를 ${withParticle(String(to), "으로")} 변경했어요`;
  if (event.kind.endsWith("_unknown_changed")) return "날짜의 미상 여부를 변경했어요";
  return "기록 정보를 변경했어요";
}

export function formatActivityTime(value: string, preferences: UserPreferences) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const datePart = formatDate(value, preferences);
  const timePart = new Intl.DateTimeFormat(preferences.locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: preferences.time_format === "12h" ? "h12" : "h23"
  }).format(date);
  return `${datePart} ${timePart}`;
}
