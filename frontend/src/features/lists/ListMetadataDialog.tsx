import { useT, type Translate } from "../../i18n";
import { type FormEvent, useState } from "react";

import { ArtworkFocusStage } from "../../components/artwork/ArtworkFocusStage";
import { useObjectUrl } from "../../components/artwork/imageProcessing";
import { ArtworkOption } from "../../components/artwork/ArtworkOption";
import { useArtworkFocusDraft } from "../../components/artwork/useArtworkFocusDraft";
import { DialogForm, DialogFormActions } from "../../components/dialog/DialogForm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, Description, FormField, Notice, SegmentedControl, TextArea, TextInput } from "../../components/ui";
import {
  artworkFocusCoordinate,
  artworkSelectionError,
  defaultArtworkFocus,
  type ArtworkFocus
} from "../../lib/artwork";
import type { MediaList, MediaListKind, MediaListWrite } from "../../types/lists";
import { describeUnsavedListMetadata, type ListCoverUpdate, listMetadataFieldNames, unsavedListMetadataFields } from "./listMetadataChanges";
import { cx } from "../../lib/cx";
import styles from "./lists.module.css";

type ListCoverFocusTarget = { file?: File; imageUrl?: string; initialFocus: ArtworkFocus };

const listKindCopy = (t: Translate): Record<MediaListKind, { label: string; description: string }> => ({
  manual: { label: t("lists.metadata.manual"), description: t("lists.metadata.manualDescription") },
  smart: { label: t("lists.metadata.smart"), description: t("lists.metadata.smartDescription") }
});

export function ListMetadataDialog({
  baseline,
  convertError,
  convertPending = false,
  error,
  initial,
  onClose,
  onConvert,
  onConvertDismiss,
  onSave,
  pending
}: {
  /** The last saved list when it differs from `initial`, as after a partial save. */
  baseline?: MediaList;
  convertError?: string;
  convertPending?: boolean;
  error?: string;
  initial?: MediaList;
  onClose: () => void;
  onConvert?: (kind: MediaListKind) => void;
  /** The conversion question closed without converting, so its error can be cleared. */
  onConvertDismiss?: () => void;
  onSave: (payload: MediaListWrite, cover: ListCoverUpdate) => void;
  pending: boolean;
}) {
  const t = useT();
  const kindCopy = listKindCopy(t);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [kind, setKind] = useState<MediaListKind>(initial?.kind ?? "manual");
  const [confirmingConvert, setConfirmingConvert] = useState(false);
  const busy = pending || convertPending;
  const otherKind: MediaListKind = kind === "smart" ? "manual" : "smart";
  const [focusTarget, setFocusTarget] = useState<ListCoverFocusTarget>();
  const focusDraft = useArtworkFocusDraft(focusTarget);
  const [coverUpdate, setCoverUpdate] = useState<ListCoverUpdate>({ kind: "keep" });
  const [selectionError, setSelectionError] = useState("");
  const replacementPreviewUrl = useObjectUrl(coverUpdate.kind === "replace" ? coverUpdate.file : undefined);

  const selectCover = (file?: File) => {
    if (!file) return;
    const validationError = artworkSelectionError(file);
    setSelectionError(validationError);
    if (!validationError) setFocusTarget({ file, initialFocus: defaultArtworkFocus });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || busy) return;
    onSave(initial ? { title, description } : { title, description, kind }, coverUpdate);
  };
  const previewUrl = coverUpdate.kind === "replace"
    ? replacementPreviewUrl
    : coverUpdate.kind === "remove" ? "" : initial?.cover_url ?? "";
  const customCover = coverUpdate.kind === "replace"
    || coverUpdate.kind === "focus"
    || coverUpdate.kind === "keep" && Boolean(initial?.has_custom_cover);
  const coverFocus = coverUpdate.kind === "replace" || coverUpdate.kind === "focus"
    ? coverUpdate.focus
    : coverUpdate.kind === "remove" ? defaultArtworkFocus : {
        x: artworkFocusCoordinate(initial?.cover_focus_x),
        y: artworkFocusCoordinate(initial?.cover_focus_y)
      };
  const adjustCover = () => {
    if (busy || !previewUrl || !customCover) return;
    setSelectionError("");
    if (coverUpdate.kind === "replace") {
      setFocusTarget({ file: coverUpdate.file, initialFocus: coverFocus });
      return;
    }
    setFocusTarget({ imageUrl: previewUrl, initialFocus: coverFocus });
  };
  const applyCoverFocus = async (focus: ArtworkFocus) => {
    if (!focusTarget) return;
    setCoverUpdate(focusTarget.file
      ? { kind: "replace", file: focusTarget.file, focus }
      : { kind: "focus", focus });
    setFocusTarget(undefined);
  };
  // The list as opened, or as this dialog's partial save stored it: the save button and closing tell changes from it alike.
  const saved = baseline ?? initial;
  const changed = !saved
    || title !== saved.title
    || description !== saved.description
    || coverUpdate.kind !== "keep";
  const unsavedFields = unsavedListMetadataFields(saved, {
    title,
    description,
    cover: coverUpdate,
    pendingCover: Boolean(focusTarget?.file) || focusDraft.moved
  });

  const convertDescription = (otherKind === "manual"
    ? t("lists.metadata.convertManual", { count: initial?.item_count ?? 0 })
    : t("lists.metadata.convertSmart", { count: initial?.item_count ?? 0, shareWarning: initial?.share_path ? t("lists.metadata.shareWarning") : "" }))
    + (unsavedFields.length ? t("lists.metadata.unsavedConversion", { fields: listMetadataFieldNames(t, unsavedFields) }) : "");
  const dialogTitle = focusTarget ? t("lists.metadata.adjustCover") : initial ? t("lists.metadata.edit") : t("lists.metadata.create");
  const back = focusTarget ? () => setFocusTarget(undefined) : undefined;

  return (
    <DialogFrame
      className={styles.metadataDialog}
      closeDisabled={busy}
      dirty={unsavedFields.length > 0}
      discardDescription={describeUnsavedListMetadata(t, unsavedFields, !initial)}
      onBack={back}
      onClose={onClose}
      stage={focusTarget ? "cover-focus" : "details"}
      question={confirmingConvert ? {
        confirmLabel: t("lists.metadata.convert"),
        confirmVariant: otherKind === "manual" ? "primary" : "danger",
        description: convertDescription,
        error: convertError,
        loading: convertPending,
        onCancel: () => {
          onConvertDismiss?.();
          setConfirmingConvert(false);
        },
        onConfirm: () => onConvert?.(otherKind),
        subject: t("lists.metadata.convertTo", { kind: kindCopy[otherKind].label }),
        title: t("lists.metadata.convertTitle")
      } : null}
      title={dialogTitle}
    >
      {focusTarget ? <ArtworkFocusStage
        busy={false}
        file={focusTarget.file}
        imageUrl={focusTarget.imageUrl}
        initialFocus={focusTarget.initialFocus}
        onCancel={() => setFocusTarget(undefined)}
        onFocusChange={focusDraft.report}
        onSave={applyCoverFocus}
        previewKind="listCover"
        saveLabel={t("detail.artwork.apply")}
      /> : <DialogForm single onSubmit={submit}>
        {!initial && <SegmentedControl
          ariaLabel={t("lists.metadata.kind")}
          options={[{ label: kindCopy.manual.label, value: "manual" }, { label: kindCopy.smart.label, value: "smart" }]}
          value={kind}
          onChange={setKind}
        />}
        {!initial && <Description className={styles.kindDescription}>{kindCopy[kind].description}{kind === "smart" && t("lists.metadata.smartHint")}</Description>}
        {initial && <div className={styles.metadataArtwork}>
          <ArtworkOption
            statusLabel={customCover ? t("common.artworkOption.customImage") : t("lists.metadata.defaultCover")}
            kind="listCover" label={t("lists.metadata.cover")} resetLabel={t("lists.metadata.defaultCover")}
            actionsDescription={t("lists.metadata.coverRequirements")}
            focus={coverFocus} onAdjustFocus={adjustCover}
            custom={customCover} disabled={busy} imageUrl={previewUrl}
            preview={<div className={cx(styles.coverCard, styles.coverPreview)}>{previewUrl && <img alt={t("lists.metadata.coverPreview")} src={previewUrl} style={{ objectPosition: `${coverFocus.x * 100}% ${coverFocus.y * 100}%` }} />}</div>}
            resetting={false} onReset={() => setCoverUpdate({ kind: "remove" })} onSelect={selectCover}
          />
          {selectionError && <Notice state="error">{selectionError}</Notice>}
        </div>}
        <FormField label={t("lists.metadata.title")}>
          {(controlId) => <TextInput id={controlId} maxLength={160} required value={title} onChange={(event) => setTitle(event.target.value)} />}
        </FormField>
        <FormField label={t("lists.metadata.description")}>
          {(controlId) => <TextArea id={controlId} maxLength={10000} placeholder={t("lists.metadata.optional")} value={description} onChange={(event) => setDescription(event.target.value)} />}
        </FormField>
        {initial && onConvert && <div className={styles.kindRow}>
          <div className={styles.kindCopy}>
            <strong>{kindCopy[kind].label}</strong>
            <span>{kindCopy[kind].description}</span>
          </div>
          <ActionButton disabled={busy} onClick={() => setConfirmingConvert(true)} size="compact" variant="raised">{t("lists.metadata.convertTo", { kind: kindCopy[otherKind].label })}</ActionButton>
        </div>}
        {error && <Notice state="error">{error}</Notice>}
        <DialogFormActions>
          <ActionButton disabled={!title.trim() || busy || !changed} loading={pending} loadingLabel={t("common.artworkFocusStage.saving")} type="submit" variant="primary">{t("detail.artwork.save")}</ActionButton>
        </DialogFormActions>
      </DialogForm>}
    </DialogFrame>
  );
}
