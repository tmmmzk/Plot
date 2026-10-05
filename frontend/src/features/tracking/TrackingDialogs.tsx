import { applyItemChange, applyTrackingChange } from "../../lib/trackingCache";
import { faCalendarXmark, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { additionSeed, addToLibrary, createPlaythrough, createSeasonTracking, deleteTracking, updateItemCategory, updateTracking } from "../../api/library";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import type { LibraryClassification, LibrarySummary, MediaItem, RecordDateInput, TrackingChange, TrackingInput, TrackingRecord } from "../../types/library";
import type { SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, FormField, Notice, OverflowText } from "../../components/ui";
import { getMediaByline } from "../../lib/mediaByline";
import { getMediaTypeLabel, mediaTypes } from "../../lib/mediaDefinitions";
import { queryKeys } from "../../lib/queryKeys";

type TrackingStatus = "planned" | "in_progress" | "completed" | "paused" | "dropped";

export type TVSeasonTrackingOption = {
  nextPlaythrough: number;
  number: number;
  title: string;
  total: number | null;
};

const statuses: Array<{ value: TrackingStatus; label: string }> = [
  { value: "in_progress", label: "진행 중" },
  { value: "planned", label: "계획됨" },
  { value: "completed", label: "완료" },
  { value: "paused", label: "중단" },
  { value: "dropped", label: "그만둠" }
];

type TrackingDraft = {
  libraryCategory: LibraryClassification["effective"] | "";
  automaticCategory: string;
  status: TrackingStatus;
  progress: string;
  total: string;
  score: string;
  playthrough: string;
  startedOn: string;
  finishedOn: string;
  startedOnUnknown: boolean;
  finishedOnUnknown: boolean;
  notes: string;
};

function initialDraft({ createNew = false, item, record, result }: {
  createNew?: boolean; item?: MediaItem; record?: TrackingRecord | null; result?: SearchResult;
}): TrackingDraft {
  const automaticCategory = item?.classification.automatic || result?.classification?.automatic || result?.media_type || "book";
  const contextCategory = result?.context_category;
  const isNew = createNew || !!result;
  const playthrough = record?.scope.summary?.playthrough ?? record?.scope.playthrough ?? 1;
  const started = isNew ? null : record?.dates.started;
  const finished = isNew ? null : record?.dates.finished;
  return {
    libraryCategory: item?.classification.override ?? (contextCategory && contextCategory !== automaticCategory ? contextCategory as LibraryClassification["effective"] : ""),
    automaticCategory,
    status: isNew ? "planned" : ((record?.status as TrackingStatus) ?? "planned"),
    progress: isNew ? "0" : String(record?.progress.value ?? 0),
    total: String(result?.total ?? record?.progress.total ?? ""),
    score: isNew ? "" : String(record?.score ?? ""),
    playthrough: String(createNew ? (record?.scope.playthrough ?? 0) + 1 : playthrough),
    startedOn: started?.date ?? "",
    finishedOn: finished?.date ?? "",
    startedOnUnknown: started?.unknown ?? false,
    finishedOnUnknown: finished?.unknown ?? false,
    notes: isNew ? "" : (record?.notes ?? "")
  };
}

function dateInput(date: string, unknown: boolean): RecordDateInput {
  if (unknown) return { unknown: true };
  return date ? { date } : null;
}

/** The record as the form would save it; the category is the work's and is saved apart. */
function toPayload(draft: TrackingDraft): TrackingInput {
  const parsedTotal = draft.total === "" ? null : Math.max(Number(draft.total) || 0, 0);
  return {
    status: draft.status,
    progress: { value: clamp(Number(draft.progress) || 0, 0, parsedTotal ?? undefined), total: parsedTotal },
    score: draft.score === "" ? null : clamp(Number(draft.score), 0, 10),
    dates: {
      started: dateInput(draft.startedOn, draft.startedOnUnknown),
      finished: dateInput(draft.finishedOn, draft.finishedOnUnknown)
    },
    notes: draft.notes
  };
}

/** Whether the record the draft would save differs from the one the form opened with. */
function recordDraftChanged(baseline: TrackingDraft, draft: TrackingDraft) {
  return JSON.stringify(toPayload(baseline)) !== JSON.stringify(toPayload(draft));
}

/** Whether saving the draft would store something other than the form it opened with. */
export function trackingDraftChanged(baseline: TrackingDraft, draft: TrackingDraft) {
  return baseline.libraryCategory !== draft.libraryCategory || recordDraftChanged(baseline, draft);
}

function useTrackingDraft(initial: TrackingDraft, preferences: UserPreferences) {
  const [baseline] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const update = <K extends keyof TrackingDraft>(key: K, value: TrackingDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const changeStatus = (status: TrackingStatus) => {
    const today = localDateValue(new Date());
    setDraft((current) => ({
      ...current,
      status,
      startedOn:
        status === "in_progress" && preferences.set_started_on_progress && !current.startedOn && !current.startedOnUnknown
          ? today
          : current.startedOn,
      finishedOn:
        status === "completed" && preferences.set_finished_on_complete && !current.finishedOn && !current.finishedOnUnknown
          ? today
          : current.finishedOn
    }));
  };
  return { baseline, changed: trackingDraftChanged(baseline, draft), draft, update, changeStatus };
}

export function TrackingEditDialog({
  createNew = false,
  initialFocus = null,
  initialTotal = null,
  item,
  onClose,
  onDeleted,
  parentEntryId,
  preferences,
  record,
  seasonNumber: addingSeason = null,
  seasonOptions = []
}: {
  createNew?: boolean;
  initialFocus?: "score" | null;
  // The total a new record starts from, such as the episode count on a season screen.
  initialTotal?: number | null;
  item: MediaItem;
  onClose: () => void;
  onDeleted: (change: TrackingChange) => void;
  // The series record TV season records are added under.
  parentEntryId?: number;
  preferences: UserPreferences;
  // The record being edited, or the latest one a new record follows.
  record: TrackingRecord | null;
  // The season a season screen adds to; the series screen chooses one.
  seasonNumber?: number | null;
  seasonOptions?: TVSeasonTrackingOption[];
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const trackedSeason = createNew
    ? addingSeason
    : record?.scope.summary?.season_number ?? record?.scope.season_number ?? null;
  const isTopTVCreation = createNew && item.media_type === "tv" && addingSeason === null;
  const defaultSeason = [...seasonOptions].sort((a, b) => a.nextPlaythrough - b.nextPlaythrough || a.number - b.number)[0];
  const [seasonNumber, setSeasonNumber] = useState<number | null>(defaultSeason?.number ?? null);
  const [initialSeasonNumber] = useState(seasonNumber);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const initial = initialDraft({ createNew, item, record });
  if (createNew && initialTotal !== null) initial.total = String(initialTotal);
  if (isTopTVCreation && defaultSeason) {
    initial.total = defaultSeason.total === null ? "" : String(defaultSeason.total);
    initial.playthrough = String(defaultSeason.nextPlaythrough);
  }
  const form = useTrackingDraft(initial, preferences);
  const selectSeason = (number: number) => {
    const option = seasonOptions.find((season) => season.number === number);
    setSeasonNumber(number);
    if (!option) return;
    form.update("total", option.total === null ? "" : String(option.total));
    form.update("playthrough", String(option.nextPlaythrough));
    if (option.total !== null && Number(form.draft.progress) > option.total) {
      form.update("progress", String(option.total));
    }
  };
  const saveRecord = (input: TrackingInput) => {
    if (!createNew && record) return updateTracking(record.id, input);
    if (item.media_type === "tv") {
      const season = isTopTVCreation ? seasonNumber : addingSeason;
      if (season === null || parentEntryId === undefined) throw new Error("기록을 추가할 시즌을 선택해 주세요");
      return createSeasonTracking(parentEntryId, season, input);
    }
    if (!record) throw new Error("기록을 추가할 작품 기록을 찾지 못했습니다");
    return createPlaythrough(record.id, input);
  };
  const mutation = useMutation({
    mutationFn: async () => {
      // A category-only edit leaves the record, and when it was last updated, as it was.
      const change = createNew || recordDraftChanged(form.baseline, form.draft) ? await saveRecord(toPayload(form.draft)) : null;
      if (change) void applyTrackingChange(queryClient, change);
      // The category belongs to the work and is saved on its own, after the record the server may still refuse.
      if (form.draft.libraryCategory !== form.baseline.libraryCategory) {
        try {
          void applyItemChange(queryClient, await updateItemCategory(item.id, form.draft.libraryCategory || null));
        } catch (error) {
          if (!change) throw error;
          showToast("기록은 저장했지만 분류를 저장하지 못했습니다", "error");
        }
      }
      return change;
    },
    onSuccess: (change) => {
      if (change && change.synced_season_count > 0) {
        showToast(`공개된 시즌 ${change.synced_season_count}개를 일괄 완료했습니다`);
      }
      onClose();
    }
  });
  const deleteMutation = useMutation({
    mutationFn: () => deleteTracking(record!.id),
    onSuccess: (change) => {
      void applyTrackingChange(queryClient, change);
      onClose();
      onDeleted(change);
    }
  });
  const cancelDelete = () => {
    if (deleteMutation.isPending) return;
    deleteMutation.reset();
    setConfirmingDelete(false);
  };

  return (
    <DialogFrame
      className="trackingDialog"
      closeDisabled={mutation.isPending}
      dirty={form.changed || seasonNumber !== initialSeasonNumber}
      discardDescription={createNew ? "입력한 기록은 저장되지 않습니다." : "기록 변경은 저장되지 않습니다."}
      question={confirmingDelete ? {
        confirmLabel: "기록 삭제",
        subject: item.title,
        description: <>이 기록을 삭제하면 되돌릴 수 없습니다.{item.media_type === "tv" && " 연결된 시즌과 시청 기록도 함께 삭제될 수 있습니다."}</>,
        error: deleteMutation.error?.message,
        loading: deleteMutation.isPending,
        loadingLabel: "기록 삭제 중",
        onCancel: cancelDelete,
        onConfirm: () => deleteMutation.mutate(),
        title: "기록 삭제"
      } : null}
      title={createNew ? "기록 추가" : "기록 편집"}
      onClose={onClose}
    >
      <TrackingForm
        error={mutation.error?.message}
        form={form}
        initialFocus={initialFocus}
        mediaType={item.media_type}
        progressUnit={item.progress_unit}
        pending={mutation.isPending}
        preferences={preferences}
        seasonField={isTopTVCreation ? seasonOptions.length ? (
          <FormField className="trackingSeasonField" label="시즌">{(controlId) =>
            <select className="formControl" id={controlId} value={seasonNumber ?? ""} onChange={(event) => selectSeason(Number(event.target.value))}>
              {seasonOptions.map((season) => (
                <option key={season.number} value={season.number}>{season.title}</option>
              ))}
            </select>
          }
          </FormField>
        ) : <Notice className="trackingSeasonNotice" state="error">선택할 수 있는 시즌 정보가 없습니다</Notice> : trackedSeason !== null ? (
          <FormField label="시즌">{(controlId) => <input className="formControl" id={controlId} readOnly value={`시즌 ${trackedSeason}`} />}</FormField>
        ) : undefined}
        showDelete={!createNew && !!record}
        submitDisabled={isTopTVCreation && seasonNumber === null}
        onDelete={() => setConfirmingDelete(true)}
        onSubmit={() => mutation.mutate()}
      />
    </DialogFrame>
  );
}

export function AddTrackingDialog({
  onAdded,
  onClose,
  preferences,
  result
}: {
  onAdded: (entry: LibrarySummary) => void;
  onClose: () => void;
  preferences: UserPreferences;
  result: SearchResult;
}) {
  const queryClient = useQueryClient();
  const form = useTrackingDraft(initialDraft({ result }), preferences);
  const byline = getMediaByline(result);
  const mutation = useMutation({
    mutationFn: () => addToLibrary({
      item: additionSeed(result), ...toPayload(form.draft), library_category_override: form.draft.libraryCategory || null
    }),
    onSuccess: (added) => {
      queryClient.setQueryData(queryKeys.library.item(added.media_id), added.item);
      void applyTrackingChange(queryClient, added);
      onClose();
      const entry = added.library.find((row) => row.id === added.entry_id);
      if (entry) onAdded(entry);
    }
  });

  return (
    <DialogFrame
      className="trackingDialog"
      closeDisabled={mutation.isPending}
      dirty={form.changed}
      discardDescription="입력한 기록은 저장되지 않습니다."
      title="라이브러리에 추가"
      onClose={onClose}
    >
      <div className="trackingMediaSummary">
        {result.images.poster.url ? <img alt="" src={result.images.poster.url} /> : <span />}
        <div><OverflowText as="strong" tooltip={result.title}>{result.title}</OverflowText>{byline && <OverflowText tooltip={byline}>{byline}</OverflowText>}</div>
      </div>
      <TrackingForm
        error={mutation.error?.message}
        form={form}
        mediaType={result.media_type}
        progressUnit={result.progress_unit}
        pending={mutation.isPending}
        preferences={preferences}
        onSubmit={() => mutation.mutate()}
      />
    </DialogFrame>
  );
}

function TrackingForm({
  progressUnit,
  error,
  form,
  initialFocus = null,
  mediaType,
  onDelete,
  onSubmit,
  pending,
  preferences,
  seasonField,
  submitDisabled = false,
  showDelete = false
}: {
  error?: string;
  form: ReturnType<typeof useTrackingDraft>;
  initialFocus?: "score" | null;
  mediaType: string;
  progressUnit?: string;
  onDelete?: () => void;
  onSubmit: () => void;
  pending: boolean;
  preferences: UserPreferences;
  seasonField?: ReactNode;
  showDelete?: boolean;
  submitDisabled?: boolean;
}) {
  const { draft, update, changeStatus } = form;
  const isGame = mediaType === "game" || mediaType === "boardgame";
  const maxProgress = draft.total === "" ? undefined : Math.max(Number(draft.total) || 0, 0);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!pending && !submitDisabled) onSubmit();
  };

  return (
    <form className="trackingForm" onSubmit={submit}>
        {seasonField}
        <FormField label="카테고리">{(controlId) =>
          <select className="formControl" id={controlId} value={draft.libraryCategory} onChange={(event) => update("libraryCategory", event.target.value as TrackingDraft["libraryCategory"])}>
            <option value="">자동 ({getMediaTypeLabel(draft.automaticCategory)})</option>
            {mediaTypes.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        }</FormField>
        <FormField className="trackingStatusField" label="상태">{(controlId) =>
          <select className="formControl" id={controlId} value={draft.status} onChange={(event) => changeStatus(event.target.value as TrackingStatus)}>
            {statuses.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        }
        </FormField>
        <fieldset className="formField formFieldGroup trackingProgressField">
          <legend className="formFieldLabel">{progressUnit === "page" ? "읽은 페이지" : progressUnit === "chapter" ? "진행 챕터" : progressUnit === "issue" ? "읽은 권" : progressLabel(mediaType)}</legend>
          <span className={isGame ? "trackingProgressInputs single" : "trackingProgressInputs"}>
            <input
              aria-label={mediaType === "game" ? "플레이 시간" : "현재 진행량"}
              className="formControl"
              inputMode={mediaType === "game" ? "decimal" : "numeric"}
              max={maxProgress}
              min={0}
              step={mediaType === "game" ? "0.1" : "1"}
              type="number"
              value={draft.progress}
              onChange={(event) => update("progress", event.target.value)}
            />
            {!isGame && <><span aria-hidden="true">/</span><input aria-label="전체 진행량" className="formControl" min={0} placeholder="전체" type="number" value={draft.total} onChange={(event) => update("total", event.target.value)} /></>}
          </span>
        </fieldset>
        <div className={isGame ? "trackingScoreRepeatRow scoreOnly" : "trackingScoreRepeatRow"}>
          <FormField className="trackingScoreField" label="점수">{(controlId) =>
            <input autoFocus={initialFocus === "score"} className="formControl" id={controlId} max={10} min={0} placeholder="0 - 10" step="0.1" type="number" value={draft.score} onChange={(event) => update("score", event.target.value)} />
          }
          </FormField>
          {!isGame && (
            <FormField className="trackingRepeatField" label="회차">{(controlId) =>
              <input aria-readonly="true" className="formControl" id={controlId} min={1} readOnly type="number" value={draft.playthrough} />
            }
            </FormField>
          )}
        </div>
        <DateField
          label="시작 날짜"
          locale={preferences.locale}
          unknown={draft.startedOnUnknown}
          value={draft.startedOn}
          onChange={(value) => { update("startedOn", value); update("startedOnUnknown", false); }}
          onUnknown={(checked) => { update("startedOnUnknown", checked); if (checked) update("startedOn", ""); }}
        />
        <DateField
          label="종료 날짜"
          locale={preferences.locale}
          unknown={draft.finishedOnUnknown}
          value={draft.finishedOn}
          onChange={(value) => { update("finishedOn", value); update("finishedOnUnknown", false); }}
          onUnknown={(checked) => { update("finishedOnUnknown", checked); if (checked) update("finishedOn", ""); }}
        />
        <FormField className="notesField" label="노트">{(controlId) =>
          <textarea className="formControl" id={controlId} rows={5} value={draft.notes} onChange={(event) => update("notes", event.target.value)} />
        }
        </FormField>
      {error && <Notice className="formError" state="error">{error}</Notice>}
      <div className="trackingActions">
        {showDelete && (
          <ActionButton variant="danger" className="deleteButton" disabled={pending} onClick={onDelete} type="button">
            <FontAwesomeIcon icon={faTrashCan} />기록 삭제
          </ActionButton>
        )}
        <ActionButton variant="primary" className="saveButton" disabled={submitDisabled} loading={pending} loadingLabel="저장 중" type="submit">저장</ActionButton>
      </div>
    </form>
  );
}

function DateField({ label, locale, onChange, onUnknown, unknown, value }: {
  label: string;
  locale: string;
  onChange: (value: string) => void;
  onUnknown: (checked: boolean) => void;
  unknown: boolean;
  value: string;
}) {
  const controlId = useId();
  return (
    <div className="trackingDateField">
      <label className="trackingDateLabel" htmlFor={controlId}>{label}</label>
      <div className="trackingDateControl">
        <input className="formControl" disabled={unknown} id={controlId} lang={locale} type="date" value={value} onChange={(event) => onChange(event.target.value)} />
        <label className={unknown ? "unknownDateToggle active" : "unknownDateToggle"} title={`${label} 미상`}>
          <input checked={unknown} onChange={(event) => onUnknown(event.target.checked)} type="checkbox" />
          <span><FontAwesomeIcon icon={faCalendarXmark} />미상</span>
        </label>
      </div>
    </div>
  );
}

function progressLabel(mediaType: string) {
  const labels: Record<string, string> = {
    anime: "진행 에피소드",
    tv: "진행 에피소드",
    manga: "진행 챕터",
    comic: "진행 이슈",
    book: "읽은 페이지",
    game: "플레이 시간",
    boardgame: "플레이 횟수"
  };
  return labels[mediaType] ?? "진행 상황";
}

function clamp(value: number, min: number, max?: number) {
  const safe = Number.isFinite(value) ? value : min;
  return Math.min(Math.max(safe, min), max ?? Number.POSITIVE_INFINITY);
}

function localDateValue(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}
