import { faCamera, faMinus, faPlus, faRotateLeft } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import Cropper, { type Area, type MediaSize, type Point, type Size } from "react-easy-crop";
import "react-easy-crop/react-easy-crop.css";

import { deleteLibraryArtwork, uploadLibraryArtwork } from "../../api";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, IconButton, LoadingSpinner, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import type { LibraryItem } from "../../types";

type ArtworkKind = "poster" | "backdrop";
type CropTarget = { file: File; kind: ArtworkKind };

const artworkConfig = {
  poster: { aspect: 2 / 3, height: 2400, label: "포스터", width: 1600 },
  backdrop: { aspect: 16 / 9, height: 1440, label: "배경", width: 2560 }
} as const;
const acceptedImageTypes = ["image/png", "image/jpeg", "image/webp"];
const maximumFileSize = 15 * 1024 * 1024;
const initialCrop: Point = { x: 0, y: 0 };
const maximumZoomRatio = 4;
const zoomStepRatio = 0.25;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function cropWindowSize(viewportWidth: number, viewportHeight: number, aspect: number): Size {
  const inset = viewportWidth < 440 ? 20 : 36;
  const availableWidth = Math.max(1, viewportWidth - inset * 2);
  const availableHeight = Math.max(1, viewportHeight - inset * 2);
  if (availableWidth / availableHeight > aspect) {
    return { height: Math.floor(availableHeight), width: Math.floor(availableHeight * aspect) };
  }
  return { height: Math.floor(availableWidth / aspect), width: Math.floor(availableWidth) };
}

function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("조정한 이미지를 만들지 못했습니다")),
      "image/webp",
      0.98
    );
  });
}

export function MediaArtworkDialog({ item, onClose }: { item: LibraryItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [cropTarget, setCropTarget] = useState<CropTarget>();
  const [selectionError, setSelectionError] = useState("");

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
    if (!acceptedImageTypes.includes(file.type)) {
      setSelectionError("PNG, JPEG, WebP 이미지만 사용할 수 있습니다");
      return;
    }
    if (file.size > maximumFileSize) {
      setSelectionError("15MB 이하 이미지를 선택해 주세요");
      return;
    }
    setCropTarget({ file, kind });
  };

  const busy = uploadMutation.isPending || resetMutation.isPending;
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
              onReset={() => resetMutation.mutate("poster")}
              onSelect={(file) => selectFile("poster", file)}
            />
            <ArtworkOption
              custom={item.has_custom_backdrop}
              imageUrl={item.backdrop_url}
              kind="backdrop"
              resetting={resetMutation.isPending && resetMutation.variables === "backdrop"}
              onReset={() => resetMutation.mutate("backdrop")}
              onSelect={(file) => selectFile("backdrop", file)}
            />
          </div>
          {(selectionError || resetMutation.error) && (
            <Notice state="error">{selectionError || resetMutation.error?.message}</Notice>
          )}
          <div className="artworkEditorFooter">
            <span>변경한 이미지는 이 계정에만 표시됩니다.</span>
            <ActionButton data-dialog-close disabled={busy}>닫기</ActionButton>
          </div>
        </>
      )}
    </DialogFrame>
  );
}

function ArtworkOption({
  custom,
  imageUrl,
  kind,
  onReset,
  onSelect,
  resetting
}: {
  custom: boolean;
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
        <ActionButton onClick={() => inputRef.current?.click()} size="compact">
          <FontAwesomeIcon icon={faCamera} />
          {custom ? "교체" : "업로드"}
        </ActionButton>
        {custom && (
          <ActionButton loading={resetting} loadingLabel="복원 중" onClick={onReset} size="compact">
            <FontAwesomeIcon icon={faRotateLeft} />
            기본으로 복원
          </ActionButton>
        )}
      </div>
    </section>
  );
}

function ArtworkCropStage({
  error,
  file,
  kind,
  onCancel,
  onSave,
  saving
}: {
  error?: string;
  file: File;
  kind: ArtworkKind;
  onCancel: () => void;
  onSave: (file: File) => Promise<void>;
  saving: boolean;
}) {
  const config = artworkConfig[kind];
  const [imageUrl, setImageUrl] = useState("");
  const [imageLoaded, setImageLoaded] = useState(false);
  const [crop, setCrop] = useState<Point>(initialCrop);
  const [croppedArea, setCroppedArea] = useState<Area>();
  const [cropWindow, setCropWindow] = useState<Size>();
  const [mediaSize, setMediaSize] = useState<MediaSize>();
  const [zoom, setZoom] = useState(1);
  const [interacting, setInteracting] = useState(false);
  const [cropError, setCropError] = useState("");
  const [processing, setProcessing] = useState(false);
  const zoomId = useId();
  const zoomLabelId = useId();
  const imageRef = useRef<HTMLImageElement | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const previousMinimumZoomRef = useRef(1);

  const minimumZoom = cropWindow && mediaSize
    ? Math.max(cropWindow.width / mediaSize.width, cropWindow.height / mediaSize.height)
    : 1;
  const maximumZoom = minimumZoom * maximumZoomRatio;
  const relativeZoom = zoom / minimumZoom;

  useEffect(() => {
    const nextUrl = URL.createObjectURL(file);
    setImageUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [file]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const updateCropWindow = () => {
      const bounds = viewport.getBoundingClientRect();
      const nextSize = cropWindowSize(bounds.width, bounds.height, config.aspect);
      setCropWindow((current) => (
        current
        && Math.abs(current.width - nextSize.width) < 1
        && Math.abs(current.height - nextSize.height) < 1
          ? current
          : nextSize
      ));
    };
    updateCropWindow();
    const observer = new ResizeObserver(updateCropWindow);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [config.aspect]);

  useEffect(() => {
    const previousMinimum = previousMinimumZoomRef.current;
    setZoom((current) => (
      Math.abs(current - previousMinimum) < 0.01
        ? minimumZoom
        : clamp(current, minimumZoom, maximumZoom)
    ));
    previousMinimumZoomRef.current = minimumZoom;
  }, [maximumZoom, minimumZoom]);

  const resetCrop = () => {
    setCrop(initialCrop);
    setZoom(minimumZoom);
  };
  const saveCrop = async () => {
    const image = imageRef.current;
    if (!image || !croppedArea) return;
    setCropError("");
    setProcessing(true);
    try {
      const canvas = document.createElement("canvas");
      const outputScale = Math.min(
        1,
        config.width / croppedArea.width,
        config.height / croppedArea.height
      );
      canvas.width = Math.max(1, Math.round(croppedArea.width * outputScale));
      canvas.height = Math.max(1, Math.round(croppedArea.height * outputScale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("이미지를 처리할 수 없습니다");
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(
        image,
        croppedArea.x,
        croppedArea.y,
        croppedArea.width,
        croppedArea.height,
        0,
        0,
        canvas.width,
        canvas.height
      );
      const blob = await canvasToBlob(canvas);
      const stem = file.name.replace(/\.[^.]+$/, "") || kind;
      await onSave(new File([blob], `${stem}-cropped.webp`, { type: blob.type, lastModified: Date.now() }));
    } catch (failure) {
      setCropError(failure instanceof Error ? failure.message : "이미지를 처리하지 못했습니다");
    } finally {
      setProcessing(false);
    }
  };

  const busy = saving || processing;
  const cropChanged = relativeZoom > 1.001 || Math.abs(crop.x) > 0.5 || Math.abs(crop.y) > 0.5;
  const zoomStep = minimumZoom * zoomStepRatio;
  const zoomPercent = Math.round(relativeZoom * 100);
  return (
    <>
      <p className="artworkCropHelp">
        밝은 프레임 안에 보여줄 부분이 오도록 이미지를 드래그하세요. 프레임 안쪽만 저장됩니다.
      </p>
      <div
        className={`artworkCropViewport is-${kind}${interacting ? " isDragging" : ""}${busy ? " isBusy" : ""}`}
        ref={viewportRef}
      >
        {!imageLoaded && !cropError && <LoadingSpinner label="이미지를 불러오는 중입니다" />}
        {imageUrl && (
          <Cropper
            aspect={config.aspect}
            classes={{
              containerClassName: "artworkCropSurface",
              cropAreaClassName: "artworkCropGuide",
              mediaClassName: "artworkCropImage"
            }}
            crop={crop}
            cropSize={cropWindow}
            cropperProps={{
              "aria-disabled": busy || undefined,
              "aria-label": `${config.label} 저장 영역. 이미지를 드래그하거나 방향키로 위치를 조정할 수 있습니다.`,
              autoFocus: true,
              tabIndex: busy ? -1 : 0
            }}
            disableAutomaticStylesInjection
            image={imageUrl}
            keyboardStep={4}
            maxZoom={maximumZoom}
            mediaProps={{ alt: "", onError: () => setCropError("이미지를 읽지 못했습니다") }}
            minZoom={minimumZoom}
            onCropChange={(nextCrop) => { if (!busy) setCrop(nextCrop); }}
            onCropComplete={(_, nextArea) => setCroppedArea(nextArea)}
            onInteractionEnd={() => setInteracting(false)}
            onInteractionStart={() => { if (!busy) setInteracting(true); }}
            onMediaLoaded={(nextMediaSize) => {
              setMediaSize(nextMediaSize);
              setImageLoaded(true);
            }}
            onTouchRequest={() => !busy}
            onWheelRequest={() => !busy}
            onZoomChange={(nextZoom) => { if (!busy) setZoom(clamp(nextZoom, minimumZoom, maximumZoom)); }}
            roundCropAreaPixels
            setImageRef={(ref) => { imageRef.current = ref.current; }}
            showGrid
            zoom={zoom}
          />
        )}
      </div>
      <div className="artworkCropZoom">
        <span id={zoomLabelId}>확대</span>
        <IconButton
          disabled={!imageLoaded || busy || zoom <= minimumZoom}
          label="축소"
          onClick={() => setZoom((current) => clamp(current - zoomStep, minimumZoom, maximumZoom))}
        >
          <FontAwesomeIcon icon={faMinus} />
        </IconButton>
        <input
          aria-labelledby={zoomLabelId}
          aria-valuetext={`${zoomPercent}%`}
          disabled={!imageLoaded || busy}
          id={zoomId}
          max={maximumZoom}
          min={minimumZoom}
          onChange={(event) => setZoom(Number(event.target.value))}
          step="0.01"
          type="range"
          value={zoom}
        />
        <IconButton
          disabled={!imageLoaded || busy || zoom >= maximumZoom}
          label="확대"
          onClick={() => setZoom((current) => clamp(current + zoomStep, minimumZoom, maximumZoom))}
        >
          <FontAwesomeIcon icon={faPlus} />
        </IconButton>
        <output htmlFor={zoomId}>{zoomPercent}%</output>
      </div>
      {(cropError || error) && <Notice state="error">{cropError || error}</Notice>}
      <div className="artworkCropActions">
        <ActionButton disabled={!imageLoaded || busy || !cropChanged} onClick={resetCrop} size="compact">
          <FontAwesomeIcon icon={faRotateLeft} />
          조정 초기화
        </ActionButton>
        <ActionButton disabled={busy} onClick={onCancel}>취소</ActionButton>
        <ActionButton
          disabled={!imageLoaded || !croppedArea || !!cropError}
          loading={busy}
          loadingLabel="저장 중"
          onClick={() => void saveCrop()}
          variant="primary"
        >
          자르고 저장
        </ActionButton>
      </div>
    </>
  );
}
