import { type Translate, useT } from "../../i18n";
import { applyItemChange, applyTrackingChange } from "../../lib/trackingCache";
import { faCalendarXmark, faTrashCan } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { additionSeed, addToLibrary, createPlaythrough, createSeasonTracking, deleteTracking, updateItemCategory, updateTracking } from "../../api/library";
import { DialogForm, DialogFormActions } from "../../components/dialog/DialogForm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import type { LibraryClassification, LibraryRecord, MediaItem, RecordDateInput, TrackingChange, TrackingInput, TrackingRecord } from "../../types/library";
import type { MediaCategory, SearchResult, StoredMediaType } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, FormField, FormFieldGroup, Notice, OverflowText, Select, TextArea, TextInput } from "../../components/ui";
import { getMediaByline } from "../../lib/mediaByline";
import { getCategoryLabel, mediaCategories, seasonNumberLabel, statusLabels, statusOrder, storedAsCategory, type TrackingStatus } from "../../lib/mediaDefinitions";
import { cx } from "../../lib/cx";
import { PartialSaveError, runOrderedSave, type SaveStep } from "../../lib/orderedSave";
import { queryKeys } from "../../lib/queryKeys";
import styles from "./tracking.module.css";

type TVSeasonTrackingOption = {
  nextPlaythrough: number;
  number: number;
  title: string;
  total: number | null;
};

type TrackingDraft = {
  libraryCategory: LibraryClassification["effective"] | "";
  automaticCategory: MediaCategory;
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
  const automaticCategory = item?.classification.automatic || result?.classification?.automatic || (result ? storedAsCategory(result.media_type) : "book");
  const contextCategory = result?.context_category;
  const isNew = createNew || !!result;
  const playthrough = record?.scope.playthrough ?? 1;
  const started = isNew ? null : record?.dates.started;
  const finished = isNew ? null : record?.dates.finished;
  return {
    libraryCategory: item?.classification.override ?? (contextCategory && contextCategory !== automaticCategory ? contextCategory : ""),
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
  const [baseline, setBaseline] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const update = <K extends keyof TrackingDraft>(key: K, value: TrackingDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  // Fills today as the server does (`fill_started_on`, `fill_finished_on`): only into an empty date, and only when it
  // keeps the start on or before the finish.
  const changeStatus = (status: TrackingStatus) => {
    const today = localDateValue(new Date());
    setDraft((current) => ({
      ...current,
      status,
      startedOn:
        status === "in_progress" && preferences.set_started_on_progress && !current.startedOn && !current.startedOnUnknown
          && (!current.finishedOn || today <= current.finishedOn)
          ? today
          : current.startedOn,
      finishedOn:
        status === "completed" && preferences.set_finished_on_complete && !current.finishedOn && !current.finishedOnUnknown
          && (!current.startedOn || current.startedOn <= today)
          ? today
          : current.finishedOn
    }));
  };
  // Once a save has stored the record but not the category, the form shows the record as saved and tells later edits
  // apart from it; the category chosen stays to be saved again.
  const recordSaved = (saved: TrackingDraft) => {
    setBaseline((current) => ({ ...saved, libraryCategory: current.libraryCategory }));
    setDraft((current) => ({ ...saved, libraryCategory: current.libraryCategory }));
  };
  return { baseline, changed: trackingDraftChanged(baseline, draft), draft, recordSaved, update, changeStatus };
}

export function TrackingEditDialog({
  createNew = false,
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
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const trackedSeason = createNew ? addingSeason : record?.scope.season_number ?? null;
  const editingSeries = !createNew && item.media_type === "tv" && trackedSeason === null;
  const isTopTVCreation = createNew && item.media_type === "tv" && addingSeason === null;
  const defaultSeason = [...seasonOptions].sort((a, b) => a.nextPlaythrough - b.nextPlaythrough || a.number - b.number)[0];
  const [seasonNumber, setSeasonNumber] = useState<number | null>(defaultSeason?.number ?? null);
  const [initialSeasonNumber] = useState(seasonNumber);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // The record this dialog added before its category failed to save; saving again edits it rather than adding another.
  const [addedId, setAddedId] = useState<number | null>(null);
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
    if (addedId !== null) return updateTracking(addedId, input);
    if (!createNew && record) return updateTracking(record.id, input);
    if (item.media_type === "tv") {
      const season = isTopTVCreation ? seasonNumber : addingSeason;
      if (season === null || parentEntryId === undefined) throw new Error(t("tracking.edit.chooseSeason"));
      return createSeasonTracking(parentEntryId, season, input);
    }
    if (!record) throw new Error(t("tracking.edit.missingRecord"));
    return createPlaythrough(record.id, input);
  };
  const tellSyncedSeasons = (change: TrackingChange) => {
    if (change.synced_season_count > 0) showToast(t("tracking.edit.completedSeasons", { count: change.synced_season_count }));
  };
  const mutation = useMutation({
    mutationFn: (draft: TrackingDraft) => {
      const steps: SaveStep<TrackingChange | null, "record" | "category">[] = [];
      // A category-only edit leaves the record, and when it was last updated, as it was.
      if ((createNew && addedId === null) || recordDraftChanged(form.baseline, draft)) {
        steps.push({ key: "record", run: async () => {
          const change = await saveRecord(toPayload(draft));
          void applyTrackingChange(queryClient, change);
          return change;
        } });
      }
      // The category belongs to the work and is saved on its own, after the record the server may still refuse.
      if (draft.libraryCategory !== form.baseline.libraryCategory) {
        steps.push({ key: "category", run: async (change) => {
          void applyItemChange(queryClient, await updateItemCategory(item.id, draft.libraryCategory || null));
          return change;
        } });
      }
      return runOrderedSave<TrackingChange | null, "record" | "category">(null, steps);
    },
    onSuccess: ({ value: change }) => {
      if (change) tellSyncedSeasons(change);
      onClose();
    },
    // A saved record leaves only the category to save again, which the dialog stays open for.
    onError: (error, draft) => {
      if (!(error instanceof PartialSaveError) || !error.completedSteps.includes("record")) return;
      const change = error.savedValue as TrackingChange;
      tellSyncedSeasons(change);
      // The server may have settled a value otherwise than it was sent, such as a new season's episode count.
      const saved = change.trackings.find((entry) => entry.id === change.entry_id);
      form.recordSaved(saved ? initialDraft({ item, record: saved }) : draft);
      if (createNew && change.entry_id !== null) setAddedId(change.entry_id);
    }
  });
  const saveError = mutation.error instanceof PartialSaveError && mutation.error.completedSteps.includes("record")
    ? t("tracking.edit.categorySaveFailed", { error: mutation.error.message })
    : mutation.error?.message;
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
      className={styles.dialog}
      closeDisabled={mutation.isPending}
      dirty={form.changed || (addedId === null && seasonNumber !== initialSeasonNumber)}
      discardDescription={createNew && addedId === null ? t("tracking.edit.unsavedNew") : t("tracking.edit.unsaved")}
      question={confirmingDelete ? {
        confirmLabel: t("tracking.edit.delete"),
        subject: item.title,
        description: <>{t("tracking.edit.deleteDescription")}{item.media_type === "tv" && (editingSeries ? t("tracking.edit.deleteSeasons") : t("tracking.edit.deleteWatches"))}</>,
        error: deleteMutation.error?.message,
        loading: deleteMutation.isPending,
        loadingLabel: t("tracking.edit.deleting"),
        onCancel: cancelDelete,
        onConfirm: () => deleteMutation.mutate(),
        title: t("tracking.edit.delete")
      } : null}
      title={createNew ? t("detail.records.add") : t("tracking.edit.title")}
      onClose={onClose}
    >
      <TrackingForm
        error={saveError}
        form={form}
        mediaType={item.media_type}
        progressUnit={item.progress_unit}
        pending={mutation.isPending}
        preferences={preferences}
        seasonField={isTopTVCreation ? seasonOptions.length ? (
          <FormField className={styles.seasonField} label={t("tracking.form.season")}>{(controlId) =>
            <Select disabled={addedId !== null || mutation.isPending} id={controlId} value={seasonNumber ?? ""} onChange={(event) => selectSeason(Number(event.target.value))}>
              {seasonOptions.map((season) => (
                <option key={season.number} value={season.number}>{season.title}</option>
              ))}
            </Select>
          }
          </FormField>
        ) : <Notice className={styles.seasonNotice} state="error">{t("tracking.edit.noSeasons")}</Notice> : trackedSeason !== null ? (
          <FormField label={t("tracking.form.season")}>{(controlId) => <TextInput id={controlId} readOnly value={seasonNumberLabel(t, trackedSeason)} />}</FormField>
        ) : undefined}
        progressReadOnly={!createNew && !!record?.scope.counts_seasons}
        showDelete={!createNew && !!record}
        showPlaythrough={!editingSeries}
        submitDisabled={isTopTVCreation && seasonNumber === null}
        onDelete={() => setConfirmingDelete(true)}
        onSubmit={() => mutation.mutate(form.draft)}
      />
    </DialogFrame>
  );
}

export function AddTrackingDialog({
  onAdded,
  onClose,
  preferences,
  result,
  submitDisabled = false
}: {
  onAdded: (entry: LibraryRecord) => void;
  onClose: () => void;
  preferences: UserPreferences;
  result: SearchResult;
  // While whether the library has the work is asked again, the form keeps what was entered but cannot add it.
  submitDisabled?: boolean;
}) {
  const t = useT();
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
      className={styles.dialog}
      closeDisabled={mutation.isPending}
      dirty={form.changed}
      discardDescription={t("tracking.edit.unsavedNew")}
      title={t("tracking.edit.addToLibrary")}
      onClose={onClose}
    >
      <div className={styles.mediaSummary}>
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
        submitDisabled={submitDisabled}
        onSubmit={() => mutation.mutate()}
      />
    </DialogFrame>
  );
}

function TrackingForm({
  progressUnit,
  error,
  form,
  mediaType,
  onDelete,
  onSubmit,
  pending,
  preferences,
  progressReadOnly = false,
  seasonField,
  submitDisabled = false,
  showDelete = false,
  showPlaythrough = true
}: {
  error?: string;
  form: ReturnType<typeof useTrackingDraft>;
  mediaType: StoredMediaType;
  progressUnit?: string;
  onDelete?: () => void;
  onSubmit: () => void;
  pending: boolean;
  preferences: UserPreferences;
  /** Progress the record counts from its seasons, shown but not edited. */
  progressReadOnly?: boolean;
  seasonField?: ReactNode;
  showDelete?: boolean;
  showPlaythrough?: boolean;
  submitDisabled?: boolean;
}) {
  const t = useT();
  const { draft, update, changeStatus } = form;
  const isGame = mediaType === "game";
  const hasPlaythrough = !isGame && showPlaythrough;
  const maxProgress = draft.total === "" ? undefined : Math.max(Number(draft.total) || 0, 0);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!pending && !submitDisabled) onSubmit();
  };

  // The controls are held while the record saves, so what is shown afterwards is what was sent.
  return (
    <DialogForm onSubmit={submit}>
        {seasonField}
        <FormField label={t("detail.metadata.category")}>{(controlId) =>
          <Select disabled={pending} id={controlId} value={draft.libraryCategory} onChange={(event) => update("libraryCategory", event.target.value as TrackingDraft["libraryCategory"])}>
            <option value="">{t("tracking.form.automaticCategory", { category: getCategoryLabel(t, draft.automaticCategory) })}</option>
            {mediaCategories(t).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        }</FormField>
        <FormField label={t("tracking.form.status")}>{(controlId) =>
          <Select disabled={pending} id={controlId} value={draft.status} onChange={(event) => changeStatus(event.target.value as TrackingStatus)}>
            {statusOrder.map((status) => <option key={status} value={status}>{statusLabels(t)[status]}</option>)}
          </Select>
        }
        </FormField>
        <FormFieldGroup label={progressUnit === "page" ? t("tracking.form.pages") : progressUnit === "chapter" ? t("tracking.form.chapters") : progressLabel(t, mediaType)}>
          <span className={cx(styles.progressInputs, isGame && styles.single)}>
            <TextInput
              aria-label={mediaType === "game" ? t("tracking.form.playTime") : t("tracking.form.currentProgress")}
              disabled={pending}
              inputMode={mediaType === "game" ? "decimal" : "numeric"}
              max={maxProgress}
              min={0}
              readOnly={progressReadOnly}
              step={mediaType === "game" ? "0.1" : "1"}
              type="number"
              value={draft.progress}
              onChange={(event) => update("progress", event.target.value)}
            />
            {!isGame && <><span aria-hidden="true">/</span><TextInput aria-label={t("tracking.form.totalProgress")} disabled={pending} min={0} placeholder={t("tracking.form.total")} readOnly={progressReadOnly} type="number" value={draft.total} onChange={(event) => update("total", event.target.value)} /></>}
          </span>
        </FormFieldGroup>
        <div className={cx(styles.scoreRepeatRow, !hasPlaythrough && styles.scoreOnly)}>
          <FormField label={t("tracking.form.score")}>{(controlId) =>
            <TextInput disabled={pending} id={controlId} max={10} min={0} placeholder="0 - 10" step="0.1" type="number" value={draft.score} onChange={(event) => update("score", event.target.value)} />
          }
          </FormField>
          {hasPlaythrough && (
            <FormField label={t("tracking.form.playthrough")}>{(controlId) =>
              <TextInput aria-readonly="true" id={controlId} min={1} readOnly type="number" value={draft.playthrough} />
            }
            </FormField>
          )}
        </div>
        <DateField
          disabled={pending}
          label={t("tracking.form.startedOn")}
          locale={preferences.locale}
          unknown={draft.startedOnUnknown}
          value={draft.startedOn}
          onChange={(value) => { update("startedOn", value); update("startedOnUnknown", false); }}
          onUnknown={(checked) => { update("startedOnUnknown", checked); if (checked) update("startedOn", ""); }}
        />
        <DateField
          disabled={pending}
          label={t("tracking.form.finishedOn")}
          locale={preferences.locale}
          unknown={draft.finishedOnUnknown}
          value={draft.finishedOn}
          onChange={(value) => { update("finishedOn", value); update("finishedOnUnknown", false); }}
          onUnknown={(checked) => { update("finishedOnUnknown", checked); if (checked) update("finishedOn", ""); }}
        />
        <FormField className={styles.notesField} label={t("tracking.form.notes")}>{(controlId) =>
          <TextArea disabled={pending} id={controlId} rows={5} value={draft.notes} onChange={(event) => update("notes", event.target.value)} />
        }
        </FormField>
      {error && <Notice className={styles.formError} state="error">{error}</Notice>}
      <DialogFormActions>
        {showDelete && (
          <ActionButton variant="danger" className={styles.deleteButton} disabled={pending} onClick={onDelete} type="button">
            <FontAwesomeIcon icon={faTrashCan} />{t("tracking.edit.delete")}
          </ActionButton>
        )}
        <ActionButton variant="primary" disabled={submitDisabled} loading={pending} loadingLabel={t("common.artworkCropStage.saving")} type="submit">{t("common.artworkFocusStage.save")}</ActionButton>
      </DialogFormActions>
    </DialogForm>
  );
}

function DateField({ disabled, label, locale, onChange, onUnknown, unknown, value }: {
  disabled: boolean;
  label: string;
  locale: string;
  onChange: (value: string) => void;
  onUnknown: (checked: boolean) => void;
  unknown: boolean;
  value: string;
}) {
  const t = useT();
  const controlId = useId();
  return (
    <div className={styles.dateField}>
      <label className={styles.dateLabel} htmlFor={controlId}>{label}</label>
      <div className={styles.dateControl}>
        {/* What was done has already happened; the server holds the same line. */}
        <TextInput disabled={disabled || unknown} id={controlId} lang={locale} max={localDateValue(new Date())} type="date" value={value} onChange={(event) => onChange(event.target.value)} />
        <label className={cx(styles.unknownDateToggle, unknown && styles.active)} title={t("tracking.form.unknownLabel", { label: label })}>
          <input aria-label={t("tracking.form.unknownLabel", { label })} checked={unknown} disabled={disabled} onChange={(event) => onUnknown(event.target.checked)} type="checkbox" />
          <span><FontAwesomeIcon icon={faCalendarXmark} />{t("tracking.form.unknown")}</span>
        </label>
      </div>
    </div>
  );
}

function progressLabel(t: Translate, mediaType: StoredMediaType) {
  const labels: Record<string, string> = {
    anime: t("tracking.form.episodes"),
    tv: t("tracking.form.episodes"),
    manga: t("tracking.form.chapters"),
    book: t("tracking.form.pages"),
    game: t("tracking.form.playTime")
  };
  return labels[mediaType] ?? t("tracking.form.progress");
}

function clamp(value: number, min: number, max?: number) {
  const safe = Number.isFinite(value) ? value : min;
  return Math.min(Math.max(safe, min), max ?? Number.POSITIVE_INFINITY);
}

function localDateValue(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}
