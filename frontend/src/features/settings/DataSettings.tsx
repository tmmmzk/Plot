import { useT } from "../../i18n";
import { faDownload, faTrashCan, faUpload } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { backupFileSizeError, exportUserData, importUserData } from "../../api/auth";
import { clearSearchCache } from "../../api/catalog";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, SettingsSection } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { clearClientImageCaches } from "../../lib/cache";
import { queryKeys } from "../../lib/queryKeys";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import settingsStyles from "./settings.module.css";

export function DataSettings({ isStaff }: { isStaff: boolean }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [cacheDeleteConfirmOpen, setCacheDeleteConfirmOpen] = useState(false);
  const dataImportInputRef = useRef<HTMLInputElement>(null);
  const cacheClearMutation = useMutation({
    mutationFn: async () => {
      await Promise.all([clearSearchCache(), clearClientImageCaches()]);
    },
    onSuccess: () => {
      for (const queryKey of [
        queryKeys.providers.search,
        queryKeys.providers.catalog,
        queryKeys.library.structureRoot,
        queryKeys.providers.catalogStructure
      ])
        queryClient.removeQueries({ queryKey });
      setCacheDeleteConfirmOpen(false);
      showToast(t("settings.data.cacheDeleted"));
    }
  });
  const dataExportMutation = useMutation({
    mutationFn: exportUserData,
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      showToast(t("settings.data.exported"));
    },
    onError: (error) => showToast(error.message, "error")
  });
  const dataImportMutation = useMutation({
    mutationFn: importUserData,
    onSuccess: async (result) => {
      await Promise.all([
        invalidateTrackingQueries(queryClient),
        queryClient.invalidateQueries({ queryKey: queryKeys.preferences })
      ]);
      showToast(t("settings.data.imported", { mediaCount: result.media_count, trackingCount: result.tracking_count }));
    },
    onError: (error) => showToast(error.message, "error")
  });
  const selectDataImport = (file?: File) => {
    if (!file) return;
    const sizeError = backupFileSizeError(file);
    if (sizeError) showToast(sizeError, "error");
    else dataImportMutation.mutate(file);
  };

  return (
    <>
      <div className={settingsStyles.tabPanel}>
        <SettingsSection title={t("settings.tabs.data")}>
          <div className={settingsStyles.cacheSettingsCopy}>
            <p>{t("settings.data.exportDescription")}</p>
            <p>
              {t("settings.data.importDescription")}
            </p>
          </div>
          <div className={settingsStyles.dataTransferActions}>
            <ActionButton
              disabled={dataImportMutation.isPending}
              loading={dataExportMutation.isPending}
              onClick={() => dataExportMutation.mutate()}
            >
              <FontAwesomeIcon icon={faDownload} />
              {dataExportMutation.isPending ? t("settings.data.exporting") : t("settings.data.export")}
            </ActionButton>
            <input
              accept="application/json,.json"
              hidden
              onChange={(event) => {
                selectDataImport(event.target.files?.[0]);
                event.currentTarget.value = "";
              }}
              ref={dataImportInputRef}
              type="file"
            />
            <ActionButton
              disabled={dataExportMutation.isPending}
              loading={dataImportMutation.isPending}
              onClick={() => dataImportInputRef.current?.click()}
            >
              <FontAwesomeIcon icon={faUpload} />
              {dataImportMutation.isPending ? t("settings.data.importing") : t("settings.data.import")}
            </ActionButton>
          </div>
        </SettingsSection>
        <SettingsSection title={t("settings.data.cache")}>
          <div className={settingsStyles.cacheSettingsCopy}>
            <p>
              {t("settings.data.cacheDescription")}
            </p>
            <p>
              {t("settings.data.cacheImagesKept")}{isStaff && t("settings.data.adminCacheDescription")}
            </p>
          </div>
          <ActionButton
            className={settingsStyles.cacheClearButton}
            loading={cacheClearMutation.isPending}
            onClick={() => {
              cacheClearMutation.reset();
              setCacheDeleteConfirmOpen(true);
            }}
          >
            <FontAwesomeIcon icon={faTrashCan} />
            {cacheClearMutation.isPending ? t("settings.data.deleting") : t("settings.data.deleteCache")}
          </ActionButton>
        </SettingsSection>
      </div>
      <DialogPresence>{cacheDeleteConfirmOpen && (
        <DialogFrame
          size="compact"
          onClose={() => setCacheDeleteConfirmOpen(false)}
          title={t("settings.data.deleteCacheTitle")}
        >
          <DestructiveActionConfirm
            confirmLabel={t("settings.data.deleteCache")}
            description={
              <>{t("settings.data.deleteCacheDescription")}</>
            }
            error={cacheClearMutation.error?.message}
            loading={cacheClearMutation.isPending}
            loadingLabel={t("settings.data.deletingCache")}
            onCancel={() => {
              cacheClearMutation.reset();
              setCacheDeleteConfirmOpen(false);
            }}
            onConfirm={() => cacheClearMutation.mutate()}
          />
        </DialogFrame>
      )}</DialogPresence>
    </>
  );
}
