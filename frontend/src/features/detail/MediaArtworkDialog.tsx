import { faCamera, faRotateLeft } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { deleteLibraryArtwork, uploadLibraryArtwork } from "../../api";
import { ArtworkCropStage } from "../../components/artwork/ArtworkCropStage";
import { artworkConfig, artworkSelectionError } from "../../lib/artwork";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import type { LibraryItem } from "../../types";

type ArtworkKind = "poster" | "backdrop";
type CropTarget = { file: File; kind: ArtworkKind };

export function MediaArtworkDialog({ item, onClose }: { item: LibraryItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [cropTarget, setCropTarget] = useState<CropTarget>();
  const [selectionError, setSelectionError] = useState("");
  const [cropProcessing, setCropProcessing] = useState(false);

  const applyUpdatedItem = (updated: LibraryItem) => {
    queryClient.setQueryData(["library", item.id], updated);
    void invalidateTrackingQueries(queryClient, updated.media_id);
  };
  const uploadMutation = useMutation({
    mutationFn: ({ file, kind }: CropTarget) => uploadLibraryArtwork(item.id, kind, file),
    onSuccess: (updated, variables) => {
      applyUpdatedItem(updated);
      setCropTarget(undefined);
      showToast(`${artworkConfig[variables.kind].label} 이미지를 변경했습니다`);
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
    const validationError = artworkSelectionError(file);
    if (validationError) {
      setSelectionError(validationError);
      return;
    }
    setCropTarget({ file, kind });
  };

  const busy = cropProcessing || uploadMutation.isPending || resetMutation.isPending;
  return (
    <DialogFrame
      className="mediaArtworkDialog"
      closeDisabled={busy}
      onBack={cropTarget ? () => setCropTarget(undefined) : undefined}
      onClose={onClose}
      title={cropTarget ? `${artworkConfig[cropTarget.kind].label} 자르기` : "이미지 변경"}
    >
      {cropTarget ? (
        <ArtworkCropStage
          error={uploadMutation.error?.message}
          file={cropTarget.file}
          kind={cropTarget.kind}
          saving={uploadMutation.isPending}
          onProcessingChange={setCropProcessing}
          onCancel={() => setCropTarget(undefined)}
          onSave={(file) => uploadMutation.mutateAsync({ file, kind: cropTarget.kind }).then(() => undefined)}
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
  onReset,
  onSelect,
  resetting
}: {
  custom: boolean;
  disabled: boolean;
  imageUrl: string;
  kind: ArtworkKind;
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
        {imageUrl ? <img alt={`${config.label} 미리보기`} src={imageUrl} /> : <span>이미지 없음</span>}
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
