import { useT } from "../../i18n";
import { useEffect, useState } from "react";

import { DialogActions } from "../../components/dialog/DialogActions";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, LoadingState, Notice } from "../../components/ui";
import { renderCollage, saveImage } from "./collageImage";
import type { CellRecord, CollageSettings } from "./collageModel";
import type { BoardWork } from "./workShelfModel";
import styles from "./collage.module.css";

type RenderResult = { blob: Blob; url: string } | { error: string };
type Rendered = {
  cells: Array<BoardWork | null>;
  records: Map<string, CellRecord>;
  settings: CollageSettings;
  result: RenderResult;
};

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
  const t = useT();
  const [rendered, setRendered] = useState<Rendered | null>(null);
  // Library updates can change captions while this dialog is open. Never save the previous image during a redraw.
  const result = rendered?.cells === cells && rendered.records === records && rendered.settings === settings ? rendered.result : null;
  useEffect(() => {
    let cancelled = false;
    let url = "";
    renderCollage(settings, cells, records, { failed: t("tools.image.failed") })
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setRendered({ cells, records, settings, result: { blob, url } });
      })
      .catch((error: unknown) => {
        if (!cancelled) setRendered({ cells, records, settings, result: { error: error instanceof Error ? error.message : t("tools.export.failed") } });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [cells, records, settings, t]);

  return (
    <DialogFrame className={styles.exportDialog} onClose={onClose} title={t("tools.collage.export")}>
      <div className={styles.exportPreview}>
        {!result ? <LoadingState label={t("tools.export.loading")} />
          : "error" in result ? <Notice state="error">{result.error}</Notice>
            : <img alt={t("tools.export.preview")} src={result.url} />}
      </div>
      <DialogActions>
        <ActionButton data-dialog-close>{t("common.dialogFrame.close")}</ActionButton>
        <ActionButton disabled={!result || "error" in result} onClick={() => { if (result && "blob" in result) void saveImage(result.blob, imageFilename(new Date(), result.blob.type)); }} variant="primary">{t("common.artworkFocusStage.save")}</ActionButton>
      </DialogActions>
    </DialogFrame>
  );
}
