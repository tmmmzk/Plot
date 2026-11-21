import { useT } from "../../i18n";
import { faMinus, faPlus, faRotateLeft } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useId, useRef, useState } from "react";
import Cropper, { type Area, type MediaSize, type Point, type Size } from "react-easy-crop";
import "react-easy-crop/react-easy-crop.css";

import { artworkConfig } from "../../lib/artwork";
import { cropImageFile, useObjectUrl } from "./imageProcessing";
import { ActionButton, IconButton, LoadingSpinner, Notice } from "../ui";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import artworkStyles from "./artwork.module.css";

type ArtworkCropKind = keyof typeof artworkConfig;

const initialCrop: Point = { x: 0, y: 0 };
const maximumZoomRatio = 4;
const zoomStepRatio = 0.25;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function cropWindowSize(viewportWidth: number, viewportHeight: number, aspect: number): Size {
  const inset = viewportWidth < 440 ? 16 : 20;
  const availableWidth = Math.max(1, viewportWidth - inset * 2);
  const availableHeight = Math.max(1, viewportHeight - inset * 2);
  if (availableWidth / availableHeight > aspect) {
    return { height: Math.floor(availableHeight), width: Math.floor(availableHeight * aspect) };
  }
  return { height: Math.floor(availableWidth / aspect), width: Math.floor(availableWidth) };
}

export function ArtworkCropStage({
  error,
  file,
  kind,
  onCancel,
  onProcessingChange,
  onSave,
  saveLabel,
  savingLabel,
  saving
}: {
  error?: string;
  file: File;
  kind: ArtworkCropKind;
  onCancel: () => void;
  onProcessingChange?: (processing: boolean) => void;
  onSave: (file: File) => Promise<void>;
  saveLabel?: string;
  savingLabel?: string;
  saving: boolean;
}) {
  const t = useT();
  if (saveLabel === undefined) saveLabel = t("common.artworkCropStage.cropAndSave");
  if (savingLabel === undefined) savingLabel = t("common.artworkCropStage.saving");
  const config = artworkConfig[kind];
  const imageUrl = useObjectUrl(file);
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
    onProcessingChange?.(true);
    try {
      const outputScale = Math.min(
        1,
        config.width / croppedArea.width,
        config.height / croppedArea.height
      );
      await onSave(await cropImageFile({
        area: croppedArea,
        errorMessage: t("common.artworkCropStage.cannotProcessImage"),
        file,
        height: croppedArea.height * outputScale,
        image,
        quality: 0.98,
        width: croppedArea.width * outputScale
      }));
    } catch (failure) {
      setCropError(failure instanceof Error ? failure.message : t("common.artworkCropStage.imageProcessingFailed"));
    } finally {
      setProcessing(false);
      onProcessingChange?.(false);
    }
  };

  const busy = saving || processing;
  const cropChanged = relativeZoom > 1.001 || Math.abs(crop.x) > 0.5 || Math.abs(crop.y) > 0.5;
  const zoomStep = minimumZoom * zoomStepRatio;
  const zoomPercent = Math.round(relativeZoom * 100);
  return (
    <>
      <div
        className={cx(artworkStyles.cropViewport, artworkStyles[`is-${kind}`], interacting && artworkStyles.isDragging, busy && artworkStyles.isBusy)}
        ref={viewportRef}
      >
        {!imageLoaded && !cropError && <LoadingSpinner className={artworkStyles.cropSpinner} inverse label={t("common.artworkCropStage.loadingImage")} />}
        {imageUrl && (
          <Cropper
            aspect={config.aspect}
            classes={{
              containerClassName: artworkStyles.cropSurface,
              mediaClassName: artworkStyles.cropImage
            }}
            crop={crop}
            cropSize={cropWindow}
            cropperProps={{
              "aria-disabled": busy || undefined,
              "aria-label": t("common.artworkCropStage.cropArea", { label: t(config.label) }),
              autoFocus: true,
              tabIndex: busy ? -1 : 0
            }}
            disableAutomaticStylesInjection
            image={imageUrl}
            keyboardStep={4}
            maxZoom={maximumZoom}
            mediaProps={{ alt: "", onError: () => setCropError(t("common.artworkCropStage.imageReadFailed")) }}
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
      <div className={artworkStyles.cropZoom}>
        <span id={zoomLabelId}>{t("common.artworkCropStage.zoomLabel")}</span>
        <IconButton
          className={artworkStyles.zoomButton}
          disabled={!imageLoaded || busy || zoom <= minimumZoom}
          label={t("common.artworkCropStage.zoomOut")}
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
          className={artworkStyles.zoomButton}
          disabled={!imageLoaded || busy || zoom >= maximumZoom}
          label={t("common.artworkCropStage.zoomIn")}
          onClick={() => setZoom((current) => clamp(current + zoomStep, minimumZoom, maximumZoom))}
        >
          <FontAwesomeIcon icon={faPlus} />
        </IconButton>
        <output htmlFor={zoomId}>{zoomPercent}%</output>
      </div>
      {(cropError || error) && <Notice state="error">{cropError || error}</Notice>}
      <div className={artworkStyles.cropActions}>
        <ActionButton disabled={!imageLoaded || busy || !cropChanged} onClick={resetCrop} size="compact">
          <FontAwesomeIcon icon={faRotateLeft} />
          {t("common.artworkCropStage.resetAdjustments")}</ActionButton>
        <div className={artworkStyles.commitActions}>
          <ActionButton disabled={busy} onClick={onCancel}>{t("common.artworkCropStage.cancel")}</ActionButton>
          <ActionButton
            disabled={!imageLoaded || !croppedArea}
            loading={busy}
            loadingLabel={savingLabel}
            onClick={() => void saveCrop()}
            variant="primary"
          >
            {saveLabel}
          </ActionButton>
        </div>
      </div>
    </>
  );
}
