import { useEffect, useState } from "react";

import { DialogActions } from "../../components/dialog/DialogActions";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, LoadingState, Notice } from "../../components/ui";
import type { BoardWork, CellRecord, CollageSettings } from "./collageModel";
import { renderCollage, saveImage } from "./collageImage";
import styles from "./tools.module.css";

type Rendered = { blob: Blob; url: string } | { error: string } | null;

function imageFilename(now: Date, type: string) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `plot-collage-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.${type === "image/png" ? "png" : "jpg"}`;
}

/**
 * Draws the image when it opens and saves it on a press of its own, so the share sheet still has the tap it
 * needs once drawing is done.
 */
export function CollageExportDialog({ cells, onClose, records, settings }: {
  cells: Array<BoardWork | null>;
  onClose: () => void;
  records: Map<string, CellRecord>;
  settings: CollageSettings;
}) {
  const [rendered, setRendered] = useState<Rendered>(null);
  useEffect(() => {
    let cancelled = false;
    let url = "";
    renderCollage(settings, cells, records)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setRendered({ blob, url });
      })
      .catch((error: unknown) => {
        if (!cancelled) setRendered({ error: error instanceof Error ? error.message : "이미지를 만들지 못했습니다" });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [cells, records, settings]);

  return (
    <DialogFrame className={styles.exportDialog} onClose={onClose} title="이미지 만들기">
      <div className={styles.exportPreview}>
        {!rendered ? <LoadingState label="이미지를 만드는 중입니다" />
          : "error" in rendered ? <Notice state="error">{rendered.error}</Notice>
            : <img alt="만든 콜라주 이미지" src={rendered.url} />}
      </div>
      <DialogActions>
        <ActionButton data-dialog-close>닫기</ActionButton>
        <ActionButton disabled={!rendered || "error" in rendered} onClick={() => { if (rendered && "blob" in rendered) void saveImage(rendered.blob, imageFilename(new Date(), rendered.blob.type)); }} variant="primary">저장</ActionButton>
      </DialogActions>
    </DialogFrame>
  );
}
