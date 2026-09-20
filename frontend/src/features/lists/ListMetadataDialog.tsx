import { type FormEvent, useEffect, useState } from "react";

import { ArtworkFocusStage } from "../../components/artwork/ArtworkFocusStage";
import { ArtworkOption } from "../../components/artwork/ArtworkOption";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, FormField, Notice } from "../../components/ui";
import {
  artworkFocusCoordinate,
  artworkSelectionError,
  defaultArtworkFocus,
  type ArtworkFocus
} from "../../lib/artwork";
import type { MediaList, MediaListWrite } from "../../types";

export type ListCoverUpdate =
  | { kind: "keep" }
  | { kind: "remove" }
  | { kind: "replace"; file: File; focus: ArtworkFocus }
  | { kind: "focus"; focus: ArtworkFocus };

type ListCoverFocusTarget = { file?: File; imageUrl?: string; initialFocus: ArtworkFocus };

export function ListMetadataDialog({
  dismiss,
  error,
  initial,
  onClose,
  onSave,
  pending
}: {
  dismiss: boolean;
  error?: string;
  initial?: MediaList;
  onClose: () => void;
  onSave: (payload: MediaListWrite, cover: ListCoverUpdate) => void;
  pending: boolean;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [focusTarget, setFocusTarget] = useState<ListCoverFocusTarget>();
  const [coverUpdate, setCoverUpdate] = useState<ListCoverUpdate>({ kind: "keep" });
  const [replacementPreviewUrl, setReplacementPreviewUrl] = useState("");
  const [selectionError, setSelectionError] = useState("");

  useEffect(() => {
    if (coverUpdate.kind !== "replace") {
      setReplacementPreviewUrl("");
      return;
    }
    const nextUrl = URL.createObjectURL(coverUpdate.file);
    setReplacementPreviewUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [coverUpdate]);

  const selectCover = (file?: File) => {
    if (!file) return;
    const validationError = artworkSelectionError(file);
    setSelectionError(validationError);
    if (!validationError) setFocusTarget({ file, initialFocus: defaultArtworkFocus });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || pending) return;
    onSave({ title, description }, coverUpdate);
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
    if (pending || !previewUrl || !customCover) return;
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

  return (
    <DialogFrame dismiss={dismiss} className={initial ? "mediaArtworkDialog listMetadataDialog" : "trackingDialog"} closeDisabled={pending} onBack={focusTarget ? () => setFocusTarget(undefined) : undefined} onClose={onClose} title={focusTarget ? "표지 위치 조정" : initial ? "리스트 수정" : "새 리스트"}>
      {focusTarget ? <ArtworkFocusStage
        busy={false}
        file={focusTarget.file}
        imageUrl={focusTarget.imageUrl}
        initialFocus={focusTarget.initialFocus}
        onCancel={() => setFocusTarget(undefined)}
        onSave={applyCoverFocus}
        previewKind="listCover"
        saveLabel="변경 적용"
      /> : <form className="trackingForm listMetadataForm" onSubmit={submit}>
        {initial && <div className="listMetadataArtwork">
          <ArtworkOption
            statusLabel={customCover ? "사용자 이미지" : "기본 표지"}
            kind="listCover" label="표지" resetLabel="기본 표지"
            actionsDescription="1600 × 800px (2:1) 권장 · JPG/PNG/WebP · 최대 15MB"
            focus={coverFocus} onAdjustFocus={adjustCover}
            custom={customCover} disabled={pending} imageUrl={previewUrl}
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
        {error && <Notice state="error">{error}</Notice>}
        <div className="trackingActions">
          <ActionButton data-dialog-close disabled={pending}>취소</ActionButton>
          <ActionButton className="saveButton" disabled={!title.trim() || pending || !changed} loading={pending} loadingLabel="저장 중" type="submit" variant="primary">변경 저장</ActionButton>
        </div>
      </form>}
    </DialogFrame>
  );
}
