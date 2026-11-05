import { useT } from "../../i18n";
import { faCamera, faCrosshairs, faRotateLeft } from "@fortawesome/free-solid-svg-icons";
import { type ReactNode, useRef } from "react";
import { artworkConfig, type ArtworkFocus } from "../../lib/artwork";
import { ActionButton, ButtonRow } from "../ui";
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
  resetLabel,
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
  const t = useT();
  if (resetLabel === undefined) resetLabel = t("common.artworkOption.reset");
  const inputRef = useRef<HTMLInputElement>(null);
  const title = label ?? t(artworkConfig[kind].label);
  return (
    <section className={cx(artworkStyles.editorItem, artworkStyles[`is-${kind}`])}>
      <div className={artworkStyles.editorHeading}>
        <h3>{title}</h3>
        <span>{statusLabel ?? (custom ? t("common.artworkOption.customImage") : t("common.artworkOption.defaultImage"))}</span>
      </div>
      {preview ?? <div className={artworkStyles.editorPreview}>
        {imageUrl ? (
          <img
            alt={t("common.artworkOption.preview", { title })}
            src={imageUrl}
            style={focus ? { objectPosition: `${focus.x * 100}% ${focus.y * 100}%` } : undefined}
          />
        ) : <span>{t("common.artworkOption.noImage")}</span>}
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
      <ButtonRow className={actionsDescription ? artworkStyles.describedActions : ""}>
        <ActionButton disabled={disabled} onClick={() => inputRef.current?.click()} size="compact">
          <FontAwesomeIcon icon={faCamera} />
          {custom ? t("common.artworkOption.replace") : t("common.artworkOption.upload")}
        </ActionButton>
        {custom && imageUrl && onAdjustFocus && (
          <ActionButton disabled={disabled} onClick={onAdjustFocus} size="compact">
            <FontAwesomeIcon icon={faCrosshairs} />
            {t("common.artworkOption.adjustPosition")}</ActionButton>
        )}
        {custom && (
          <ActionButton disabled={disabled} loading={resetting} loadingLabel={t("common.artworkOption.resetting")} onClick={onReset} size="compact">
            <FontAwesomeIcon icon={faRotateLeft} />
            {resetLabel}
          </ActionButton>
        )}
        {actionsDescription && <p className={artworkStyles.actionsDescription}>{actionsDescription}</p>}
      </ButtonRow>
    </section>
  );
}
