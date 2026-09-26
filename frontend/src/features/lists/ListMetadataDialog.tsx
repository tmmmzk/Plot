import { type FormEvent, useCallback, useState } from "react";

import { ArtworkFocusStage } from "../../components/artwork/ArtworkFocusStage";
import { useObjectUrl } from "../../components/artwork/imageProcessing";
import { ArtworkOption } from "../../components/artwork/ArtworkOption";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, FormField, Notice, SegmentedControl } from "../../components/ui";
import {
  artworkFocusCoordinate,
  artworkSelectionError,
  defaultArtworkFocus,
  type ArtworkFocus
} from "../../lib/artwork";
import type { MediaList, MediaListKind, MediaListWrite } from "../../types/lists";
import { describeUnsavedListMetadata, type ListCoverUpdate, listMetadataFieldNames, unsavedListMetadataFields } from "./listMetadataChanges";

type ListCoverFocusTarget = { file?: File; imageUrl?: string; initialFocus: ArtworkFocus };

const kindCopy: Record<MediaListKind, { label: string; description: string }> = {
  manual: { label: "일반 리스트", description: "작품을 직접 골라 원하는 순서로 모아 둡니다." },
  smart: { label: "스마트 리스트", description: "조건을 정해 두면 라이브러리에서 맞는 작품이 자동으로 채워집니다." }
};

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
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [kind, setKind] = useState<MediaListKind>(initial?.kind ?? "manual");
  const [confirmingConvert, setConfirmingConvert] = useState(false);
  const busy = pending || convertPending;
  const otherKind: MediaListKind = kind === "smart" ? "manual" : "smart";
  const [focusTarget, setFocusTarget] = useState<ListCoverFocusTarget>();
  // Tied to its target, so a focus reported for an earlier stage never counts for the next one.
  const [focusDraft, setFocusDraft] = useState<{ target: ListCoverFocusTarget; focus: ArtworkFocus }>();
  const reportFocusDraft = useCallback((focus: ArtworkFocus) => {
    if (focusTarget) setFocusDraft({ target: focusTarget, focus });
  }, [focusTarget]);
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
  const changed = !initial
    || title !== initial.title
    || description !== initial.description
    || coverUpdate.kind !== "keep";
  const movedCoverFocus = Boolean(focusTarget && focusDraft?.target === focusTarget && (
    focusDraft.focus.x !== artworkFocusCoordinate(focusTarget.initialFocus.x)
    || focusDraft.focus.y !== artworkFocusCoordinate(focusTarget.initialFocus.y)
  ));
  const unsavedFields = unsavedListMetadataFields(baseline ?? initial, {
    title,
    description,
    cover: coverUpdate,
    pendingCover: Boolean(focusTarget?.file) || movedCoverFocus
  });

  const convertDescription = (otherKind === "manual"
    ? `지금 조건에 맞는 작품 ${initial?.item_count ?? 0}개가 순서 그대로 담기고 조건은 삭제됩니다. 이후에는 작품을 직접 추가하고 순서를 바꿀 수 있습니다.`
    : `직접 담은 작품 ${initial?.item_count ?? 0}개가 리스트에서 빠지고, 조건에 맞는 작품이 자동으로 채워집니다.${initial?.share_path ? " 공유 링크도 해제됩니다." : ""}`)
    + (unsavedFields.length ? ` 저장하지 않은 ${listMetadataFieldNames(unsavedFields)} 변경은 반영되지 않습니다.` : "");
  const dialogTitle = focusTarget ? "표지 위치 조정" : initial ? "리스트 수정" : "새 리스트";
  const back = focusTarget ? () => setFocusTarget(undefined) : undefined;

  return (
    <DialogFrame
      className={initial ? "mediaArtworkDialog listMetadataDialog" : "trackingDialog"}
      closeDisabled={busy}
      dirty={unsavedFields.length > 0}
      discardDescription={describeUnsavedListMetadata(unsavedFields, !initial)}
      onBack={back}
      onClose={onClose}
      question={confirmingConvert ? {
        confirmLabel: "전환",
        confirmVariant: otherKind === "manual" ? "primary" : "danger",
        description: convertDescription,
        error: convertError,
        loading: convertPending,
        onCancel: () => {
          onConvertDismiss?.();
          setConfirmingConvert(false);
        },
        onConfirm: () => onConvert?.(otherKind),
        subject: `${kindCopy[otherKind].label}로 전환`,
        title: "리스트 종류 전환"
      } : null}
      title={dialogTitle}
    >
      {focusTarget ? <ArtworkFocusStage
        busy={false}
        file={focusTarget.file}
        imageUrl={focusTarget.imageUrl}
        initialFocus={focusTarget.initialFocus}
        onCancel={() => setFocusTarget(undefined)}
        onFocusChange={reportFocusDraft}
        onSave={applyCoverFocus}
        previewKind="listCover"
        saveLabel="변경 적용"
      /> : <form className="trackingForm listMetadataForm" onSubmit={submit}>
        {!initial && <SegmentedControl
          ariaLabel="리스트 종류"
          options={[{ label: kindCopy.manual.label, value: "manual" }, { label: kindCopy.smart.label, value: "smart" }]}
          value={kind}
          onChange={setKind}
        />}
        {!initial && <p className="settingsDescription listKindDescription">{kindCopy[kind].description}{kind === "smart" && " 만든 뒤 리스트 화면에서 조건을 정합니다."}</p>}
        {initial && <div className="listMetadataArtwork">
          <ArtworkOption
            statusLabel={customCover ? "사용자 이미지" : "기본 표지"}
            kind="listCover" label="표지" resetLabel="기본 표지"
            actionsDescription="1600 × 800px (2:1) 권장 · JPG/PNG/WebP · 최대 15MB"
            focus={coverFocus} onAdjustFocus={adjustCover}
            custom={customCover} disabled={busy} imageUrl={previewUrl}
            preview={<div className="listCoverCard listCoverPreview">{previewUrl && <img alt="표지 미리보기" src={previewUrl} style={{ objectPosition: `${coverFocus.x * 100}% ${coverFocus.y * 100}%` }} />}</div>}
            resetting={false} onReset={() => setCoverUpdate({ kind: "remove" })} onSelect={selectCover}
          />
          {selectionError && <Notice state="error">{selectionError}</Notice>}
        </div>}
        <FormField className="notesField" label="제목">
          {(controlId) => <input autoFocus className="formControl" id={controlId} maxLength={160} required value={title} onChange={(event) => setTitle(event.target.value)} />}
        </FormField>
        <FormField className="notesField" label="설명">
          {(controlId) => <textarea className="formControl" id={controlId} maxLength={10000} placeholder="선택 사항" value={description} onChange={(event) => setDescription(event.target.value)} />}
        </FormField>
        {initial && onConvert && <div className="listKindRow">
          <div className="listKindCopy">
            <strong>{kindCopy[kind].label}</strong>
            <span>{kindCopy[kind].description}</span>
          </div>
          <ActionButton disabled={busy} onClick={() => setConfirmingConvert(true)} size="compact" variant="raised">{kindCopy[otherKind].label}로 전환</ActionButton>
        </div>}
        {error && <Notice state="error">{error}</Notice>}
        <div className="trackingActions">
          <ActionButton className="saveButton" disabled={!title.trim() || busy || !changed} loading={pending} loadingLabel="저장 중" type="submit" variant="primary">변경 저장</ActionButton>
        </div>
      </form>}
    </DialogFrame>
  );
}
