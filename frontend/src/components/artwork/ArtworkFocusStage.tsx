import { faRotateLeft } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState, type KeyboardEvent, type PointerEvent } from "react";

import {
  artworkFocusCoordinate,
  defaultArtworkFocus,
  type ArtworkFocus
} from "../../lib/artwork";
import { ActionButton, LoadingSpinner, Notice } from "../ui";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { useObjectUrl } from "./imageProcessing";
import artworkStyles from "./artwork.module.css";

const focusStep = 0.02;

function normalizedFocus(focus: ArtworkFocus): ArtworkFocus {
  return {
    x: artworkFocusCoordinate(focus.x),
    y: artworkFocusCoordinate(focus.y)
  };
}

export function ArtworkFocusStage({
  busy,
  error,
  file,
  imageUrl = "",
  initialFocus = defaultArtworkFocus,
  onCancel,
  onFocusChange,
  onSave,
  previewKind = "backdrop",
  saveLabel = "저장"
}: {
  busy: boolean;
  error?: string;
  file?: File;
  imageUrl?: string;
  initialFocus?: ArtworkFocus;
  onCancel: () => void;
  /** Reports the focus being chosen, so a parent can tell whether leaving now would lose it. */
  onFocusChange?: (focus: ArtworkFocus) => void;
  onSave: (focus: ArtworkFocus) => Promise<void>;
  previewKind?: "backdrop" | "listCover";
  saveLabel?: string;
}) {
  const [focus, setFocus] = useState(() => normalizedFocus(initialFocus));
  const fileUrl = useObjectUrl(file);
  const resolvedImageUrl = fileUrl || imageUrl;
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState("");
  const [sourceAspect, setSourceAspect] = useState(5 / 2);

  useEffect(() => {
    setImageLoaded(false);
    setImageError("");
  }, [file, imageUrl]);

  useEffect(() => {
    onFocusChange?.(focus);
  }, [focus, onFocusChange]);

  const setFocusFromPointer = (event: PointerEvent<HTMLButtonElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    setFocus({
      x: artworkFocusCoordinate((event.clientX - bounds.left) / bounds.width),
      y: artworkFocusCoordinate((event.clientY - bounds.top) / bounds.height)
    });
  };

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (busy || !imageLoaded) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setFocusFromPointer(event);
  };

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (busy || !imageLoaded || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    setFocusFromPointer(event);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (busy || !imageLoaded || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    setFocus((current) => ({
      x: artworkFocusCoordinate(
        current.x + (event.key === "ArrowLeft" ? -focusStep : event.key === "ArrowRight" ? focusStep : 0)
      ),
      y: artworkFocusCoordinate(
        current.y + (event.key === "ArrowUp" ? -focusStep : event.key === "ArrowDown" ? focusStep : 0)
      )
    }));
  };

  const focusPosition = `${focus.x * 100}% ${focus.y * 100}%`;
  const centered = Math.abs(focus.x - 0.5) < 0.001 && Math.abs(focus.y - 0.5) < 0.001;
  return (
    <div className={artworkStyles.focusStage}>
      <button
        aria-busy={!imageLoaded}
        aria-label={`주요하게 보여질 부분을 선택하세요. 현재 가로 ${Math.round(focus.x * 100)}%, 세로 ${Math.round(focus.y * 100)}%`}
        className={artworkStyles.focusSelector}
        data-dialog-initial-focus
        disabled={busy}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        style={{ aspectRatio: String(sourceAspect) }}
        type="button"
      >
        {!imageLoaded && !imageError && <LoadingSpinner label="이미지를 불러오는 중입니다" />}
        {resolvedImageUrl && (
          <img
            alt=""
            onError={() => setImageError("이미지를 읽지 못했습니다")}
            onLoad={(event) => {
              const image = event.currentTarget;
              if (image.naturalWidth && image.naturalHeight) {
                setSourceAspect(image.naturalWidth / image.naturalHeight);
              }
              setImageLoaded(true);
            }}
            src={resolvedImageUrl}
          />
        )}
        {imageLoaded && (
          <span
            aria-hidden="true"
            className={artworkStyles.focusMarker}
            style={{ left: `${focus.x * 100}%`, top: `${focus.y * 100}%` }}
          />
        )}
      </button>

      <div aria-live="polite" className={[artworkStyles.focusPreviews, previewKind === "listCover" ? artworkStyles["is-listCover"] : ""].filter(Boolean).join(" ")}>
        {previewKind === "listCover" ? (
          <figure>
            <figcaption><span>리스트 표지</span></figcaption>
            <div className={[artworkStyles.focusPreview, artworkStyles["is-listCover"]].filter(Boolean).join(" ")}>
              {resolvedImageUrl && (
                <img alt="리스트 표지 미리보기" src={resolvedImageUrl} style={{ objectPosition: focusPosition }} />
              )}
            </div>
          </figure>
        ) : <>
          <figure>
            <figcaption><span>PC</span></figcaption>
            <div className={[artworkStyles.focusPreview, artworkStyles["is-pc"]].filter(Boolean).join(" ")}>
              {resolvedImageUrl && (
                <img alt="PC 배경 미리보기" src={resolvedImageUrl} style={{ objectPosition: focusPosition }} />
              )}
            </div>
          </figure>
          <figure>
            <figcaption><span>모바일</span></figcaption>
            <div className={[artworkStyles.focusPreview, artworkStyles["is-mobile"]].filter(Boolean).join(" ")}>
              {resolvedImageUrl && (
                <img alt="모바일 배경 미리보기" src={resolvedImageUrl} style={{ objectPosition: focusPosition }} />
              )}
            </div>
          </figure>
        </>}
      </div>

      {(imageError || error) && <Notice state="error">{imageError || error}</Notice>}
      <div className={artworkStyles.focusActions}>
        <ActionButton
          disabled={busy || !imageLoaded || centered}
          onClick={() => setFocus(defaultArtworkFocus)}
          size="compact"
        >
          <FontAwesomeIcon icon={faRotateLeft} />
          가운데로
        </ActionButton>
        <div className={artworkStyles.commitActions}>
          <ActionButton disabled={busy} onClick={onCancel}>취소</ActionButton>
          <ActionButton
            disabled={!imageLoaded || !!imageError}
            loading={busy}
            loadingLabel="저장 중"
            onClick={() => void onSave(focus)}
            variant="primary"
          >
            {saveLabel}
          </ActionButton>
        </div>
      </div>
    </div>
  );
}
