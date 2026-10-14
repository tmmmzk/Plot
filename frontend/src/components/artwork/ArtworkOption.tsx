import { faCamera, faCrosshairs, faRotateLeft } from "@fortawesome/free-solid-svg-icons";
import { type ReactNode, useRef } from "react";
import { artworkConfig, type ArtworkFocus } from "../../lib/artwork";
import { ActionButton } from "../ui";
import { FontAwesomeIcon } from "../ui/FontAwesomeIcon";
import { cx } from "../../lib/cx";
import artworkStyles from "./artwork.module.css";

export function ArtworkOption({
  custom,
  disabled,
  imageUrl,
  kind,
  label,
  statusLabel,
  actionsDescription,
  preview,
  resetLabel = "기본으로 복원",
  focus,
  onAdjustFocus,
  onReset,
  onSelect,
  resetting
}: {
  custom: boolean;
  disabled: boolean;
  imageUrl: string;
  kind: "poster" | "backdrop" | "listCover";
  label?: string;
  statusLabel?: string;
  actionsDescription?: string;
  preview?: ReactNode;
  resetLabel?: string;
  focus?: ArtworkFocus;
  onAdjustFocus?: () => void;
  onReset: () => void;
  onSelect: (file?: File) => void;
  resetting: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const title = label ?? artworkConfig[kind].label;
  return (
    <section className={cx(artworkStyles.editorItem, artworkStyles[`is-${kind}`])}>
      <div className={artworkStyles.editorHeading}>
        <h3>{title}</h3>
        <span>{statusLabel ?? (custom ? "사용자 이미지" : "기본 이미지")}</span>
      </div>
      {preview ?? <div className={artworkStyles.editorPreview}>
        {imageUrl ? (
          <img
            alt={`${title} 미리보기`}
            src={imageUrl}
            style={focus ? { objectPosition: `${focus.x * 100}% ${focus.y * 100}%` } : undefined}
          />
        ) : <span>이미지 없음</span>}
      </div>}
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
      <div className={cx("artworkEditorActions", actionsDescription && artworkStyles.describedActions)}>
        <ActionButton disabled={disabled} onClick={() => inputRef.current?.click()} size="compact">
          <FontAwesomeIcon icon={faCamera} />
          {custom ? "교체" : "업로드"}
        </ActionButton>
        {custom && imageUrl && onAdjustFocus && (
          <ActionButton disabled={disabled} onClick={onAdjustFocus} size="compact">
            <FontAwesomeIcon icon={faCrosshairs} />
            위치 조정
          </ActionButton>
        )}
        {custom && (
          <ActionButton disabled={disabled} loading={resetting} loadingLabel="복원 중" onClick={onReset} size="compact">
            <FontAwesomeIcon icon={faRotateLeft} />
            {resetLabel}
          </ActionButton>
        )}
        {actionsDescription && <p className={artworkStyles.actionsDescription}>{actionsDescription}</p>}
      </div>
    </section>
  );
}
