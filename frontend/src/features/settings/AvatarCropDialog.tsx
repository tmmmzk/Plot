import { faMinus, faPlus, faRotateLeft } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useId, useRef, useState } from "react";
import Cropper, { type Area, type Point } from "react-easy-crop";
import "react-easy-crop/react-easy-crop.css";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, IconButton, LoadingSpinner, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";

const CROP_OUTPUT_SIZE = 512;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;
const INITIAL_CROP: Point = { x: 0, y: 0 };

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function canvasToBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("조정한 사진을 만들지 못했습니다")),
      "image/webp",
      0.9
    );
  });
}

export function AvatarCropDialog({
  error,
  file,
  onClose,
  onSave,
  saving
}: {
  error?: string;
  file: File;
  onClose: () => void;
  onSave: (file: File) => Promise<void>;
  saving: boolean;
}) {
  const [imageUrl, setImageUrl] = useState("");
  const [imageLoaded, setImageLoaded] = useState(false);
  const [crop, setCrop] = useState<Point>(INITIAL_CROP);
  const [croppedArea, setCroppedArea] = useState<Area>();
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [interacting, setInteracting] = useState(false);
  const [cropError, setCropError] = useState("");
  const [processing, setProcessing] = useState(false);
  const zoomId = useId();
  const zoomLabelId = useId();
  const imageRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const nextUrl = URL.createObjectURL(file);
    setImageUrl(nextUrl);
    setImageLoaded(false);
    setCrop(INITIAL_CROP);
    setCroppedArea(undefined);
    setZoom(MIN_ZOOM);
    setCropError("");
    return () => URL.revokeObjectURL(nextUrl);
  }, [file]);

  const resetCrop = () => {
    setCrop(INITIAL_CROP);
    setZoom(MIN_ZOOM);
  };

  const saveCrop = async () => {
    const image = imageRef.current;
    if (!image || !croppedArea) return;
    setCropError("");
    setProcessing(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = CROP_OUTPUT_SIZE;
      canvas.height = CROP_OUTPUT_SIZE;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("사진을 처리할 수 없습니다");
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
        CROP_OUTPUT_SIZE,
        CROP_OUTPUT_SIZE
      );
      const blob = await canvasToBlob(canvas);
      const stem = file.name.replace(/\.[^.]+$/, "") || "avatar";
      await onSave(new File([blob], `${stem}-cropped.webp`, { type: blob.type, lastModified: Date.now() }));
    } catch (cropFailure) {
      setCropError(cropFailure instanceof Error ? cropFailure.message : "사진을 처리하지 못했습니다");
    } finally {
      setProcessing(false);
    }
  };

  const busy = saving || processing;
  const cropChanged = zoom > MIN_ZOOM || Math.abs(crop.x) > 0.5 || Math.abs(crop.y) > 0.5;

  return (
    <DialogFrame className="avatarCropDialog" closeDisabled={busy} onClose={onClose} title="프로필 사진 조정">
      <div className={`avatarCropViewport${interacting ? " isDragging" : ""}${busy ? " isBusy" : ""}`}>
        {!imageLoaded && !cropError && <LoadingSpinner label="사진을 불러오는 중입니다" />}
        {imageUrl && (
          <Cropper
            aspect={1}
            classes={{
              containerClassName: "avatarCropSurface",
              cropAreaClassName: "avatarCropGuide",
              mediaClassName: "avatarCropImage"
            }}
            crop={crop}
            cropShape="round"
            cropperProps={{
              "aria-disabled": busy || undefined,
              "aria-label": "프로필 사진 선택 영역. 방향키로 위치를 조정할 수 있습니다.",
              autoFocus: true,
              tabIndex: busy ? -1 : 0
            }}
            disableAutomaticStylesInjection
            image={imageUrl}
            keyboardStep={4}
            maxZoom={MAX_ZOOM}
            mediaProps={{
              alt: "",
              onError: () => setCropError("사진을 읽지 못했습니다")
            }}
            minZoom={MIN_ZOOM}
            onCropChange={(nextCrop) => {
              if (!busy) setCrop(nextCrop);
            }}
            onCropComplete={(_, nextArea) => setCroppedArea(nextArea)}
            onInteractionEnd={() => setInteracting(false)}
            onInteractionStart={() => {
              if (!busy) setInteracting(true);
            }}
            onMediaLoaded={() => setImageLoaded(true)}
            onTouchRequest={() => !busy}
            onWheelRequest={() => !busy}
            onZoomChange={(nextZoom) => {
              if (!busy) setZoom(clamp(nextZoom, MIN_ZOOM, MAX_ZOOM));
            }}
            roundCropAreaPixels
            setImageRef={(ref) => {
              imageRef.current = ref.current;
            }}
            showGrid={false}
            zoom={zoom}
          />
        )}
      </div>

      <div className="avatarCropZoom">
        <span id={zoomLabelId}>확대</span>
        <IconButton
          className="avatarCropZoomButton"
          disabled={!imageLoaded || busy || zoom <= MIN_ZOOM}
          label="축소"
          onClick={() => setZoom((current) => clamp(current - ZOOM_STEP, MIN_ZOOM, MAX_ZOOM))}
        >
          <FontAwesomeIcon icon={faMinus} />
        </IconButton>
        <input
          aria-labelledby={zoomLabelId}
          aria-valuetext={`${Math.round(zoom * 100)}%`}
          disabled={!imageLoaded || busy}
          id={zoomId}
          max={MAX_ZOOM}
          min={MIN_ZOOM}
          onChange={(event) => setZoom(Number(event.target.value))}
          step="0.01"
          type="range"
          value={zoom}
        />
        <IconButton
          className="avatarCropZoomButton"
          disabled={!imageLoaded || busy || zoom >= MAX_ZOOM}
          label="확대"
          onClick={() => setZoom((current) => clamp(current + ZOOM_STEP, MIN_ZOOM, MAX_ZOOM))}
        >
          <FontAwesomeIcon icon={faPlus} />
        </IconButton>
        <output htmlFor={zoomId}>{Math.round(zoom * 100)}%</output>
      </div>

      {(cropError || error) && <Notice state="error">{cropError || error}</Notice>}
      <div className="avatarCropActions">
        <ActionButton
          className="avatarCropReset"
          disabled={!imageLoaded || busy || !cropChanged}
          onClick={resetCrop}
          size="compact"
        >
          <FontAwesomeIcon icon={faRotateLeft} />
          초기화
        </ActionButton>
        <ActionButton data-dialog-close disabled={busy}>취소</ActionButton>
        <ActionButton
          disabled={!imageLoaded || !croppedArea || !!cropError}
          loading={busy}
          loadingLabel="처리 중"
          onClick={() => void saveCrop()}
          variant="primary"
        >
          변경 적용
        </ActionButton>
      </div>
    </DialogFrame>
  );
}
