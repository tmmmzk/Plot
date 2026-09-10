import { faCamera, faCrosshairs, faRotateLeft } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { deleteLibraryArtwork, updateLibraryBackdropFocus, uploadLibraryArtwork } from "../../api";
import { ArtworkCropStage } from "../../components/artwork/ArtworkCropStage";
import { BackdropFocusStage } from "../../components/artwork/BackdropFocusStage";
import {
  artworkConfig,
  artworkFocusCoordinate,
  artworkSelectionError,
  defaultArtworkFocus,
  type ArtworkFocus
} from "../../lib/artwork";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import type { LibraryItem } from "../../types";

type ArtworkKind = "poster" | "backdrop";
type CropTarget = { file: File; kind: ArtworkKind };
type UploadTarget = CropTarget & { focus?: ArtworkFocus };
type FocusTarget = { file?: File; imageUrl?: string; initialFocus: ArtworkFocus };

export function MediaArtworkDialog({ item, onClose }: { item: LibraryItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [cropTarget, setCropTarget] = useState<CropTarget>();
  const [focusTarget, setFocusTarget] = useState<FocusTarget>();
  const [selectionError, setSelectionError] = useState("");
  const [cropProcessing, setCropProcessing] = useState(false);

  const applyUpdatedItem = (updated: LibraryItem) => {
    queryClient.setQueryData(["library", item.id], updated);
    void invalidateTrackingQueries(queryClient, updated.media_id);
  };
  const uploadMutation = useMutation({
    mutationFn: ({ file, focus, kind }: UploadTarget) => uploadLibraryArtwork(item.id, kind, file, focus),
    onSuccess: (updated, variables) => {
      applyUpdatedItem(updated);
      setCropTarget(undefined);
      setFocusTarget(undefined);
      showToast(`${artworkConfig[variables.kind].label} 이미지를 변경했습니다`);
    }
  });
  const focusMutation = useMutation({
    mutationFn: (focus: ArtworkFocus) => updateLibraryBackdropFocus(item.id, focus),
    onSuccess: (updated) => {
      applyUpdatedItem(updated);
      setFocusTarget(undefined);
      showToast("배경 표시 위치를 변경했습니다");
    }
  });
  const resetMutation = useMutation({
    mutationFn: (kind: ArtworkKind) => deleteLibraryArtwork(item.id, kind),
    onSuccess: (updated, kind) => {
      applyUpdatedItem(updated);
      showToast(`${artworkConfig[kind].label} 이미지를 기본값으로 복원했습니다`);
    }
  });

  const selectFile = (kind: ArtworkKind, file?: File) => {
    if (!file) return;
    setSelectionError("");
    resetMutation.reset();
    uploadMutation.reset();
    focusMutation.reset();
    const validationError = artworkSelectionError(file);
    if (validationError) {
      setSelectionError(validationError);
      return;
    }
    setFocusTarget(undefined);
    setCropTarget({ file, kind });
  };

  const cancelAdjustment = () => {
    setCropTarget(undefined);
    setFocusTarget(undefined);
  };
  const goBack = () => {
    if (focusTarget) {
      setFocusTarget(undefined);
      return;
    }
    setCropTarget(undefined);
  };
  const adjustExistingBackdrop = () => {
    focusMutation.reset();
    setFocusTarget({
      imageUrl: item.backdrop_url,
      initialFocus: {
        x: artworkFocusCoordinate(item.backdrop_focus_x),
        y: artworkFocusCoordinate(item.backdrop_focus_y)
      }
    });
  };
  const saveBackdropFocus = async (focus: ArtworkFocus) => {
    if (!focusTarget) return;
    if (focusTarget.file) {
      await uploadMutation.mutateAsync({ file: focusTarget.file, focus, kind: "backdrop" });
      return;
    }
    await focusMutation.mutateAsync(focus);
  };

  const busy = cropProcessing || uploadMutation.isPending || focusMutation.isPending || resetMutation.isPending;
  const title = focusTarget
    ? "배경 위치 조정"
    : cropTarget ? `${artworkConfig[cropTarget.kind].label} 자르기` : "이미지 변경";
  return (
    <DialogFrame
      className="mediaArtworkDialog"
      closeDisabled={busy}
      onBack={focusTarget || cropTarget ? goBack : undefined}
      onClose={onClose}
      title={title}
    >
      {focusTarget ? (
        <BackdropFocusStage
          busy={uploadMutation.isPending || focusMutation.isPending}
          error={uploadMutation.error?.message || focusMutation.error?.message}
          file={focusTarget.file}
          imageUrl={focusTarget.imageUrl}
          initialFocus={focusTarget.initialFocus}
          onCancel={cancelAdjustment}
          onSave={saveBackdropFocus}
        />
      ) : cropTarget ? (
        <ArtworkCropStage
          error={cropTarget.kind === "poster" ? uploadMutation.error?.message : undefined}
          file={cropTarget.file}
          kind={cropTarget.kind}
          saveLabel={cropTarget.kind === "backdrop" ? "다음" : undefined}
          saving={cropTarget.kind === "poster" && uploadMutation.isPending}
          savingLabel={cropTarget.kind === "backdrop" ? "이미지 준비 중" : undefined}
          onProcessingChange={setCropProcessing}
          onCancel={cancelAdjustment}
          onSave={(file) => {
            if (cropTarget.kind === "backdrop") {
              setFocusTarget({ file, initialFocus: defaultArtworkFocus });
              return Promise.resolve();
            }
            return uploadMutation.mutateAsync({ file, kind: cropTarget.kind }).then(() => undefined);
          }}
        />
      ) : (
        <>
          <div className="artworkEditorGrid">
            <ArtworkOption
              custom={item.has_custom_poster}
              imageUrl={item.poster_url}
              kind="poster"
              resetting={resetMutation.isPending && resetMutation.variables === "poster"}
              disabled={busy}
              onReset={() => resetMutation.mutate("poster")}
              onSelect={(file) => selectFile("poster", file)}
            />
            <ArtworkOption
              custom={item.has_custom_backdrop}
              imageUrl={item.backdrop_url}
              kind="backdrop"
              resetting={resetMutation.isPending && resetMutation.variables === "backdrop"}
              disabled={busy}
              focus={{
                x: artworkFocusCoordinate(item.backdrop_focus_x),
                y: artworkFocusCoordinate(item.backdrop_focus_y)
              }}
              onAdjustFocus={adjustExistingBackdrop}
              onReset={() => resetMutation.mutate("backdrop")}
              onSelect={(file) => selectFile("backdrop", file)}
            />
          </div>
          {(selectionError || resetMutation.error) && (
            <Notice state="error">{selectionError || resetMutation.error?.message}</Notice>
          )}
          <div className="artworkEditorFooter">
            <ActionButton data-dialog-close disabled={busy}>닫기</ActionButton>
          </div>
        </>
      )}
    </DialogFrame>
  );
}

function ArtworkOption({
  custom,
  disabled,
  imageUrl,
  kind,
  focus,
  onAdjustFocus,
  onReset,
  onSelect,
  resetting
}: {
  custom: boolean;
  disabled: boolean;
  imageUrl: string;
  kind: ArtworkKind;
  focus?: ArtworkFocus;
  onAdjustFocus?: () => void;
  onReset: () => void;
  onSelect: (file?: File) => void;
  resetting: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const config = artworkConfig[kind];
  return (
    <section className={`artworkEditorItem is-${kind}`}>
      <div className="artworkEditorHeading">
        <h3>{config.label}</h3>
        <span>{custom ? "사용자 이미지" : "기본 이미지"}</span>
      </div>
      <div className="artworkEditorPreview">
        {imageUrl ? (
          <img
            alt={`${config.label} 미리보기`}
            src={imageUrl}
            style={focus ? { objectPosition: `${focus.x * 100}% ${focus.y * 100}%` } : undefined}
          />
        ) : <span>이미지 없음</span>}
      </div>
      <input
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(event) => {
          onSelect(event.target.files?.[0]);
          event.currentTarget.value = "";
        }}
        ref={inputRef}
        type="file"
      />
      <div className="artworkEditorActions">
        <ActionButton disabled={disabled} onClick={() => inputRef.current?.click()} size="compact">
          <FontAwesomeIcon icon={faCamera} />
          {custom ? "교체" : "업로드"}
        </ActionButton>
        {custom && kind === "backdrop" && onAdjustFocus && (
          <ActionButton disabled={disabled} onClick={onAdjustFocus} size="compact">
            <FontAwesomeIcon icon={faCrosshairs} />
            위치 조정
          </ActionButton>
        )}
        {custom && (
          <ActionButton disabled={disabled} loading={resetting} loadingLabel="복원 중" onClick={onReset} size="compact">
            <FontAwesomeIcon icon={faRotateLeft} />
            기본으로 복원
          </ActionButton>
        )}
      </div>
    </section>
  );
}
