import { useT } from "../../i18n";
import { faMinus, faPlus, faRotateLeft } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useId, useRef, useState } from "react";
import Cropper, { type Area, type Point } from "react-easy-crop";
import "react-easy-crop/react-easy-crop.css";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, FormError, IconButton, LoadingSpinner } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { cropImageFile, useObjectUrl } from "../../components/artwork/imageProcessing";
import { cx } from "../../lib/cx";
import settingsStyles from "./settings.module.css";

const CROP_OUTPUT_SIZE = 512;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;
const INITIAL_CROP: Point = { x: 0, y: 0 };

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function AvatarCropDialog({
  file,
  onClose,
  onSave,
  saving
}: {
  file: File;
  onClose: () => void;
  onSave: (file: File) => Promise<void>;
  saving: boolean;
}) {
  const t = useT();
  const imageUrl = useObjectUrl(file);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [crop, setCrop] = useState<Point>(INITIAL_CROP);
  const [croppedArea, setCroppedArea] = useState<Area>();
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [interacting, setInteracting] = useState(false);
  const [cropError, setCropError] = useState("");
  // A failed upload can be tried again, unlike a photo that cannot be read or cropped.
  const [saveError, setSaveError] = useState("");
  const [processing, setProcessing] = useState(false);
  const zoomId = useId();
  const zoomLabelId = useId();
  const imageRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setImageLoaded(false);
    setCrop(INITIAL_CROP);
    setCroppedArea(undefined);
    setZoom(MIN_ZOOM);
    setCropError("");
    setSaveError("");
  }, [file]);

  const resetCrop = () => {
    setCrop(INITIAL_CROP);
    setZoom(MIN_ZOOM);
  };

  const saveCrop = async () => {
    const image = imageRef.current;
    if (!image || !croppedArea) return;
    setCropError("");
    setSaveError("");
    setProcessing(true);
    try {
      let cropped: File;
      try {
        cropped = await cropImageFile({
          area: croppedArea,
          errorMessage: t("settings.avatarCrop.cannotProcess"),
          file,
          height: CROP_OUTPUT_SIZE,
          image,
          quality: 0.9,
          width: CROP_OUTPUT_SIZE
        });
      } catch (cropFailure) {
        setCropError(cropFailure instanceof Error ? cropFailure.message : t("settings.avatarCrop.processFailed"));
        return;
      }
      try {
        await onSave(cropped);
      } catch (saveFailure) {
        setSaveError(saveFailure instanceof Error ? saveFailure.message : t("settings.avatarCrop.saveFailed"));
      }
    } finally {
      setProcessing(false);
    }
  };

  const busy = saving || processing;
  const cropChanged = zoom > MIN_ZOOM || Math.abs(crop.x) > 0.5 || Math.abs(crop.y) > 0.5;

  return (
    <DialogFrame
      className={settingsStyles.avatarCropDialog}
      closeDisabled={busy}
      dirty={cropChanged}
      discardDescription={t("settings.avatarCrop.discard")}
      onClose={onClose}
      title={t("settings.avatarCrop.title")}
    >
      <div className={cx(settingsStyles.avatarCropViewport, interacting ? settingsStyles.isDragging : "", busy ? settingsStyles.isBusy : "")}>
        {!imageLoaded && !cropError && <LoadingSpinner className={settingsStyles.avatarCropSpinner} inverse label={t("settings.avatarCrop.loading")} />}
        {imageUrl && (
          <Cropper
            aspect={1}
            classes={{
              containerClassName: settingsStyles.avatarCropSurface,
              cropAreaClassName: settingsStyles.avatarCropGuide,
              mediaClassName: settingsStyles.avatarCropImage
            }}
            crop={crop}
            cropShape="round"
            cropperProps={{
              "aria-disabled": busy || undefined,
              "aria-label": t("settings.avatarCrop.cropArea"),
              autoFocus: true,
              tabIndex: busy ? -1 : 0
            }}
            disableAutomaticStylesInjection
            image={imageUrl}
            keyboardStep={4}
            maxZoom={MAX_ZOOM}
            mediaProps={{
              alt: "",
              onError: () => setCropError(t("settings.avatarCrop.readFailed"))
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

      <div className={settingsStyles.avatarCropZoom}>
        <span id={zoomLabelId}>{t("common.artworkCropStage.zoomLabel")}</span>
        <IconButton
          className={settingsStyles.avatarCropZoomButton}
          disabled={!imageLoaded || busy || zoom <= MIN_ZOOM}
          label={t("common.artworkCropStage.zoomOut")}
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
          className={settingsStyles.avatarCropZoomButton}
          disabled={!imageLoaded || busy || zoom >= MAX_ZOOM}
          label={t("common.artworkCropStage.zoomIn")}
          onClick={() => setZoom((current) => clamp(current + ZOOM_STEP, MIN_ZOOM, MAX_ZOOM))}
        >
          <FontAwesomeIcon icon={faPlus} />
        </IconButton>
        <output htmlFor={zoomId}>{Math.round(zoom * 100)}%</output>
      </div>

      <FormError message={cropError || saveError} />
      <div className={settingsStyles.avatarCropActions}>
        <ActionButton
          className={settingsStyles.avatarCropReset}
          disabled={!imageLoaded || busy || !cropChanged}
          onClick={resetCrop}
          size="compact"
        >
          <FontAwesomeIcon icon={faRotateLeft} />
          {t("settings.avatarCrop.reset")}
        </ActionButton>
        <ActionButton
          disabled={!imageLoaded || !croppedArea || !!cropError}
          loading={busy}
          loadingLabel={t("settings.avatarCrop.processing")}
          onClick={() => void saveCrop()}
          variant="primary"
        >
          {t("settings.avatarCrop.apply")}
        </ActionButton>
      </div>
    </DialogFrame>
  );
}
